// Notas recebidas: NF-e emitidas contra o CNPJ da empresa, lidas do serviço nacional da SEFAZ (distribuição DF-e).
// Sincronizar lê os lotes novos a partir do cursor guardado e grava cada nota uma vez (a mesma chave só atualiza). Lido
// tudo, a SEFAZ exige uma hora até a próxima consulta: antes disso o ERP nem chama (senão ela bloqueia a empresa).
// Manifestar grava "enviando" antes de ir à SEFAZ; sem resposta fica "incerta" e pode ser repetida (o mesmo evento
// não é registrado duas vezes na SEFAZ). Importar usa o XML completo e cria a compra pela importação de NF-e de entrada.
import {z} from 'zod'
import {runQuery,withTransaction,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import type {FiscalReceivedEvent,FiscalReceivedInvoice} from '../../../shared/fiscalContracts'
import {importErpPurchaseInvoice} from '../../compras/purchasesRepository'
import {readFiscalConfig} from '../acesso'
import {findFiscalProvider} from '../providers/registry'
import {manifestacaoDoEvento} from '../sefaz/distribuicao'
import {estadoValido,ESTADO_INVALIDO} from '../sefaz/estados'
import {ambienteDe,contextoSefaz,emissorDeProdutos} from './emissorSefaz'

type Row=Record<string,unknown>
/** Lotes (de até 50 notas) por sincronização. */
const MAX_LOTES=20
const CONCLUSIVE=['confirmada','desconhecida','nao_realizada']
export const receivedActionSchema=z.discriminatedUnion('acao',[
 z.object({acao:z.literal('manifestar'),evento:z.enum(['ciencia','confirmada','desconhecida','nao_realizada']),justificativa:z.string().trim().max(255).optional()}).strict(),
 z.object({acao:z.literal('importar'),gera_financeiro:z.boolean().optional().default(true),categoria_id:z.coerce.number().int().positive().nullable().optional(),
  data_vencimento:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()}).strict(),
])
export type ReceivedAction=z.input<typeof receivedActionSchema>

const COLUMNS=`id::text,tipo,chave_acesso,papel_empresa,emitente_documento,emitente_nome,serie,numero,data_emissao,valor_total,nsu,nivel_detalhe,tipo_operacao,finalidade,situacao,
 manifestacao,manifestacao_status,manifestacao_protocolo,manifestacao_mensagem,manifestada_em,nota_fiscal_id::text,compra_id::text,importada_em,sincronizada_em`
const publicRow=(row:Row)=>({...row,valor_total:row.valor_total==null?null:Number(row.valor_total)})
function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

/** Emissão real ligada e certificado aberto. */
async function servico(company:number){
 const {contexto,config}=await contextoSefaz(company,'erp.compras.gerenciar')
 if(!findFiscalProvider(String(config.provedor))?.productInvoices)throw new ErpDomainError('INVALID_STATE','Para ver as notas recebidas, ligue a emissão pelo governo em Configurações › Fiscal e certificado, passo 3.',409)
 if(!estadoValido(contexto.uf))throw new ErpDomainError('INVALID_STATE',ESTADO_INVALIDO,409)
 return {adapter:emissorDeProdutos(config.provedor),contexto,provedor:String(config.provedor),ambiente:ambienteDe(config)}
}

export async function listReceivedInvoices(company:number,filters:{situacao?:string;pagina?:number}={}){
 context(company)
 const page=Math.max(1,filters.pagina??1),size=50
 const where=filters.situacao==='pendentes'?`AND manifestacao IS NULL AND situacao='autorizada'`:filters.situacao==='importadas'?'AND compra_id IS NOT NULL'
  :filters.situacao==='nao_importadas'?`AND compra_id IS NULL AND situacao='autorizada'`:''
 const [records,[count],[sync]]=await Promise.all([
  runQuery<Row>(`SELECT ${COLUMNS} FROM erp.notas_recebidas WHERE empresa_id=$1 ${where} ORDER BY data_emissao DESC NULLS LAST,id DESC LIMIT ${size} OFFSET ${(page-1)*size}`,[company]),
  runQuery<Row>(`SELECT count(*)::int AS total FROM erp.notas_recebidas WHERE empresa_id=$1 ${where}`,[company]),
  runQuery<Row>('SELECT sincronizada_em,mensagem,aguardar_ate FROM erp.notas_recebidas_sincronizacoes WHERE empresa_id=$1',[company]),
 ])
 // A tela só sincroniza sozinha (e só oferece o botão) com a emissão real ligada, num estado atendido.
 const [config]=await readFiscalConfig<Row>(null,`SELECT provedor,endereco_uf FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 const provedorReal=Boolean(config?.provedor&&findFiscalProvider(String(config.provedor))?.productInvoices&&estadoValido(config.endereco_uf))
 return {records:records.map(publicRow),total:Number(count?.total??0),pagina:page,sincronizacao:sync??null,provedor_real:provedorReal}
}

const UPSERT=`INSERT INTO erp.notas_recebidas(empresa_id,provedor,tipo,chave_acesso,papel_empresa,emitente_documento,emitente_nome,serie,numero,data_emissao,valor_total,nsu,
  nivel_detalhe,tipo_operacao,finalidade,situacao,manifestacao,manifestacao_status,dados,xml,sincronizada_em,atualizado_em)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,CASE WHEN $17::text IS NULL THEN NULL ELSE 'registrada' END,$18::jsonb,$19,now(),now())
 ON CONFLICT(empresa_id,tipo,chave_acesso) DO UPDATE SET papel_empresa=COALESCE(EXCLUDED.papel_empresa,notas_recebidas.papel_empresa),
  emitente_documento=COALESCE(EXCLUDED.emitente_documento,notas_recebidas.emitente_documento),emitente_nome=COALESCE(EXCLUDED.emitente_nome,notas_recebidas.emitente_nome),
  serie=COALESCE(EXCLUDED.serie,notas_recebidas.serie),numero=COALESCE(EXCLUDED.numero,notas_recebidas.numero),data_emissao=COALESCE(EXCLUDED.data_emissao,notas_recebidas.data_emissao),
  valor_total=COALESCE(EXCLUDED.valor_total,notas_recebidas.valor_total),nsu=COALESCE(EXCLUDED.nsu,notas_recebidas.nsu),
  nivel_detalhe=CASE WHEN notas_recebidas.nivel_detalhe='completo' THEN 'completo' ELSE EXCLUDED.nivel_detalhe END,
  tipo_operacao=COALESCE(EXCLUDED.tipo_operacao,notas_recebidas.tipo_operacao),finalidade=COALESCE(EXCLUDED.finalidade,notas_recebidas.finalidade),
  situacao=CASE WHEN notas_recebidas.situacao='cancelada' THEN 'cancelada' ELSE EXCLUDED.situacao END,
  manifestacao=CASE WHEN notas_recebidas.manifestacao_status IN ('enviando','incerta') OR EXCLUDED.manifestacao IS NULL THEN notas_recebidas.manifestacao ELSE EXCLUDED.manifestacao END,
  manifestacao_status=CASE WHEN notas_recebidas.manifestacao_status IN ('enviando','incerta') OR EXCLUDED.manifestacao IS NULL THEN notas_recebidas.manifestacao_status ELSE 'registrada' END,
  dados=CASE WHEN EXCLUDED.nivel_detalhe='completo' OR notas_recebidas.nivel_detalhe<>'completo' THEN EXCLUDED.dados ELSE notas_recebidas.dados END,xml=COALESCE(notas_recebidas.xml,EXCLUDED.xml),sincronizada_em=now(),atualizado_em=now()`
const upsertParams=(company:number,provedor:string,item:FiscalReceivedInvoice)=>[company,provedor,item.tipo,item.chave,item.papel_empresa,item.emitente_documento,item.emitente_nome,
 item.serie,item.numero,item.data_emissao,item.valor_total,item.nsu,item.nivel_detalhe,item.tipo_operacao,item.finalidade,item.situacao,item.manifestacao,JSON.stringify(item.dados),item.xml]

/** Evento de uma nota já lida: o emitente cancelou, ou a empresa se manifestou por outro sistema. */
async function aplicarEvento(client:SQLClient,company:number,cnpj:string,evento:FiscalReceivedEvent){
 if(['110111','110112'].includes(evento.codigo))await client.query(`UPDATE erp.notas_recebidas SET situacao='cancelada',sincronizada_em=now(),atualizado_em=now() WHERE empresa_id=$1 AND chave_acesso=$2`,[company,evento.chave])
 const manifestacao=manifestacaoDoEvento(evento.codigo)
 if(manifestacao&&evento.autor===cnpj)await client.query(`UPDATE erp.notas_recebidas SET manifestacao=$3,manifestacao_status='registrada',manifestada_em=COALESCE(manifestada_em,$4::timestamptz,now()),atualizado_em=now()
  WHERE empresa_id=$1 AND chave_acesso=$2 AND NOT (manifestacao_status='registrada' AND (manifestacao=$3 OR $3='ciencia'))`,[company,evento.chave,manifestacao,evento.data])
}

/** Lê da SEFAZ os lotes novos e grava as notas. Lido tudo, só consulta de novo depois de uma hora (regra da SEFAZ). */
export async function syncReceivedInvoices(company:number,actor?:number){
 context(company,actor)
 const {adapter,contexto,provedor,ambiente}=await servico(company)
 const [state]=await runQuery<Row>('SELECT cursor,ambiente,aguardar_ate FROM erp.notas_recebidas_sincronizacoes WHERE empresa_id=$1',[company])
 const mesmo=state?.ambiente===ambiente,espera=mesmo&&state?.aguardar_ate?new Date(state.aguardar_ate as string):null
 if(espera&&espera.getTime()>Date.now())
  return {lidas:0,paginas:0,ha_mais:false,aguardar_ate:espera.toISOString(),mensagem:`A SEFAZ permite uma consulta por hora. A próxima é às ${espera.toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'})}.`}
 let cursor=mesmo&&state?.cursor?String(state.cursor):null,lidas=0,paginas=0,mensagem:string|null=null,mais=false,aguardar=false
 while(paginas<MAX_LOTES){
  const lote=await adapter.listReceived({contexto,cursor});paginas++
  if(lote.status!=='ok'){mensagem=lote.mensagem;aguardar=lote.aguardar===true;cursor=lote.cursor??cursor;await guardarPonto(null,company,ambiente,cursor,aguardar,mensagem);break}
  const ponto=lote.cursor
  await withTransaction(async client=>{
   for(const item of lote.itens){await client.query(UPSERT,upsertParams(company,provedor,item));lidas++}
   for(const evento of lote.eventos)await aplicarEvento(client,company,contexto.cnpj,evento)
   await guardarPonto(client,company,ambiente,ponto,lote.fim,null)
  })
  if(lote.fim||ponto===cursor)break
  cursor=ponto;mais=paginas>=MAX_LOTES
 }
 return {lidas,paginas,ha_mais:mais,mensagem}
}
async function guardarPonto(client:SQLClient|null,company:number,ambiente:string,cursor:string|null,aguardar:boolean,mensagem:string|null){
 const sql=`INSERT INTO erp.notas_recebidas_sincronizacoes(empresa_id,cursor,ambiente,aguardar_ate,sincronizada_em,mensagem,atualizado_em)
  VALUES($1,$2,$3,CASE WHEN $4 THEN now()+interval '61 minutes' END,CASE WHEN $5::text IS NULL THEN now() END,$5,now())
  ON CONFLICT(empresa_id) DO UPDATE SET cursor=EXCLUDED.cursor,ambiente=EXCLUDED.ambiente,aguardar_ate=EXCLUDED.aguardar_ate,sincronizada_em=COALESCE(EXCLUDED.sincronizada_em,notas_recebidas_sincronizacoes.sincronizada_em),mensagem=EXCLUDED.mensagem,atualizado_em=now()`
 const params=[company,cursor,ambiente,aguardar,mensagem?.slice(0,1000)??null]
 await (client?client.query(sql,params):runQuery(sql,params))
}

async function getRow(company:number,id:number){
 const [row]=await runQuery<Row>('SELECT * FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2',[company,id])
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota recebida não encontrada.',404)
 return row
}

export async function actOnReceivedInvoice(company:number,actor:number,id:number,input:ReceivedAction){
 context(company,actor)
 const action=receivedActionSchema.parse(input)
 // Nota de outra empresa (ou inexistente) responde "não encontrada" antes de abrir o certificado.
 const [exists]=await runQuery<Row>('SELECT 1 FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2',[company,id])
 if(!exists)throw new ErpDomainError('NOT_FOUND','Nota recebida não encontrada.',404)
 return action.acao==='manifestar'?manifest(company,actor,id,action.evento,action.justificativa):importAsPurchase(company,actor,id,action)
}

async function manifest(company:number,actor:number,id:number,evento:'ciencia'|'confirmada'|'desconhecida'|'nao_realizada',justificativa?:string){
 if(evento==='nao_realizada'&&(justificativa??'').length<15)throw new ErpDomainError('VALIDATION_ERROR','Explique em pelo menos 15 caracteres por que a operação não foi realizada.',422)
 const {adapter,contexto}=await servico(company)
 const row=await withTransaction(async client=>{
  const current=(await client.query('SELECT * FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2 FOR UPDATE',[company,id])).rows[0] as Row|undefined
  if(!current)throw new ErpDomainError('NOT_FOUND','Nota recebida não encontrada.',404)
  const retry=current.manifestacao===evento&&['incerta','falha'].includes(String(current.manifestacao_status))
  if(current.manifestacao_status==='enviando'&&Date.now()-new Date(String(current.atualizado_em)).getTime()<60000)throw new ErpDomainError('CONFLICT','Já há uma manifestação sendo enviada para esta nota. Aguarde um instante.',409)
  if(!retry&&current.manifestacao_status==='registrada'){
   if(current.manifestacao===evento)return {...current,ja_registrada:true}
   if(CONCLUSIVE.includes(String(current.manifestacao)))throw new ErpDomainError('INVALID_STATE','Esta nota já tem uma manifestação conclusiva registrada na SEFAZ.',409)
   if(evento==='ciencia')throw new ErpDomainError('INVALID_STATE','A ciência já foi registrada.',409)
  }
  if(current.situacao==='cancelada'&&evento==='confirmada')throw new ErpDomainError('INVALID_STATE','A nota foi cancelada pelo emitente: não dá para confirmar a operação.',409)
  return (await client.query(`UPDATE erp.notas_recebidas SET manifestacao=$3,manifestacao_status='enviando',manifestacao_justificativa=$4,manifestacao_mensagem=NULL,atualizado_em=now(),atualizado_por=$5
   WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,id,evento,evento==='nao_realizada'?justificativa:null,actor])).rows[0] as Row
 })
 if(row.ja_registrada)return {record:publicRow(await publicById(company,id)),ja_registrada:true}
 const result=await adapter.manifestReceived({contexto,chave:String(row.chave_acesso),evento,justificativa})
 const status=result.status==='registrada'?'registrada':result.status==='falha'?'falha':'incerta'
 // Falha ou sem resposta: fica marcada com a mensagem; repetir o mesmo evento reenvia.
 await runQuery(`UPDATE erp.notas_recebidas SET manifestacao_status=$3,manifestacao_protocolo=COALESCE($4,manifestacao_protocolo),manifestacao_mensagem=$5,
   manifestada_em=CASE WHEN $3='registrada' THEN now() ELSE manifestada_em END,atualizado_em=now(),atualizado_por=$6 WHERE empresa_id=$1 AND id=$2`,
  [company,id,status,result.protocolo??null,result.mensagem.slice(0,1000),actor])
 const record=await publicById(company,id)
 if(status==='falha')throw new ErpDomainError('VALIDATION_ERROR',result.mensagem,422)
 return {record,resultado:status}
}

async function publicById(company:number,id:number){
 const [row]=await runQuery<Row>(`SELECT ${COLUMNS} FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2`,[company,id])
 return publicRow(row)
}

/** O XML já lido na sincronização ou, se só veio o resumo, pedido à SEFAZ pela chave. */
async function xmlCompleto(company:number,row:Row):Promise<{status:'ok';xml:string}|{status:'resumo'|'falha';mensagem:string}>{
 if(row.xml)return {status:'ok',xml:String(row.xml)}
 const {adapter,contexto}=await servico(company)
 return adapter.receivedXml({contexto,chave:String(row.chave_acesso)})
}

async function importAsPurchase(company:number,actor:number,id:number,options:{gera_financeiro?:boolean;categoria_id?:number|null;data_vencimento?:string|null}){
 const row=await getRow(company,id)
 // Compra cancelada ou devolvida: a nota pode virar outra compra (CP-61).
 const ligada=row.compra_id?(await runQuery<Row>('SELECT status FROM erp.compras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[company,row.compra_id]))[0]:undefined
 if(ligada&&ligada.status!=='cancelada')return {record:await publicById(company,id),compra:{id:String(row.compra_id)},reaproveitada:true}
 if(row.situacao==='cancelada')throw new ErpDomainError('INVALID_STATE','A nota foi cancelada pelo emitente: não dá para importar como compra.',409)
 if(['desconhecida','nao_realizada'].includes(String(row.manifestacao))&&row.manifestacao_status==='registrada')
  throw new ErpDomainError('INVALID_STATE','A operação desta nota foi negada na manifestação: não dá para importar como compra.',409)
 const file=await xmlCompleto(company,row)
 if(file.status!=='ok')throw new ErpDomainError(file.status==='resumo'?'INVALID_STATE':'VALIDATION_ERROR',file.mensagem,file.status==='resumo'?409:422)
 const imported=await importErpPurchaseInvoice({tenantId:company,actorId:actor,values:{xml:file.xml,gerar_compra:true,gera_financeiro:options.gera_financeiro??true,
  ...(options.categoria_id?{categoria_id:options.categoria_id}:{}),...(options.data_vencimento?{data_vencimento:options.data_vencimento}:{})}})
 const invoice=imported.invoice as Row,purchaseId=invoice.compra_id??(imported as {purchase?:{id:string}|null}).purchase?.id??null
 await runQuery(`UPDATE erp.notas_recebidas SET nota_fiscal_id=$3,compra_id=$4,importada_em=now(),nivel_detalhe='completo',xml=COALESCE(xml,$6),atualizado_em=now(),atualizado_por=$5 WHERE empresa_id=$1 AND id=$2`,
  [company,id,invoice.id,purchaseId,actor,file.xml])
 return {record:await publicById(company,id),compra:purchaseId?{id:String(purchaseId)}:null,reaproveitada:Boolean(imported.reused),avisos:(imported as {avisos?:string[]}).avisos??[]}
}
