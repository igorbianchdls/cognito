// Notas recebidas: NF-e emitidas contra o CNPJ da empresa, lidas do provedor fiscal (distribuição DF-e da SEFAZ).
// Sincronizar lê as páginas novas a partir do cursor guardado e grava cada nota uma vez (a mesma chave só atualiza).
// Manifestar grava "enviando" antes de ir ao provedor; sem resposta fica "incerta" e pode ser repetida (o mesmo evento
// não é registrado duas vezes na SEFAZ). Importar baixa o XML completo e cria a compra pela importação de NF-e de entrada.
import {z} from 'zod'
import {runQuery,withTransaction} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import type {FiscalProductInvoiceAdapter,FiscalReceivedInvoice} from '../../../shared/fiscalContracts'
import {importErpPurchaseInvoice} from '../../compras/purchasesRepository'
import {getFiscalProvider} from '../providers/registry'
import {providerCredential} from '../credenciais'

type Row=Record<string,unknown>
const SIMULATOR='simulador_local'
const MAX_PAGES=10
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

/** Provedor real ligado, com suporte a notas recebidas, e a chave da empresa nele. */
async function provider(company:number){
 const [config]=await runQuery<Row>(`SELECT id,provedor FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 const adapter=config?.provedor&&config.provedor!==SIMULATOR?getFiscalProvider(String(config.provedor))?.productInvoices:undefined
 if(!config||!adapter?.listReceived)throw new ErpDomainError('INVALID_STATE','Para ver as notas recebidas, ligue um provedor fiscal real (ex.: Notaas) em Configurações › Fiscal e certificado.',409)
 const credential=await providerCredential(null,company,config.id,String(config.provedor))
 if(!credential)throw new ErpDomainError('VALIDATION_ERROR','Configure a chave do provedor fiscal nos dados fiscais da empresa.',422)
 return {adapter:adapter as Required<Pick<FiscalProductInvoiceAdapter,'listReceived'|'receivedXml'|'manifestReceived'>>,credencial:credential.chave,provedor:String(config.provedor)}
}

export async function listReceivedInvoices(company:number,filters:{situacao?:string;pagina?:number}={}){
 context(company)
 const page=Math.max(1,filters.pagina??1),size=50
 const where=filters.situacao==='pendentes'?`AND manifestacao IS NULL AND situacao='autorizada'`:filters.situacao==='importadas'?'AND compra_id IS NOT NULL'
  :filters.situacao==='nao_importadas'?`AND compra_id IS NULL AND situacao='autorizada'`:''
 const [records,[count],[sync]]=await Promise.all([
  runQuery<Row>(`SELECT ${COLUMNS} FROM erp.notas_recebidas WHERE empresa_id=$1 ${where} ORDER BY data_emissao DESC NULLS LAST,id DESC LIMIT ${size} OFFSET ${(page-1)*size}`,[company]),
  runQuery<Row>(`SELECT count(*)::int AS total FROM erp.notas_recebidas WHERE empresa_id=$1 ${where}`,[company]),
  runQuery<Row>('SELECT sincronizada_em,mensagem FROM erp.notas_recebidas_sincronizacoes WHERE empresa_id=$1',[company]),
 ])
 // A tela só sincroniza sozinha (e só oferece o botão) com um provedor real que lê as notas recebidas.
 const [config]=await runQuery<Row>(`SELECT provedor FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 const provedorReal=Boolean(config?.provedor&&config.provedor!==SIMULATOR&&getFiscalProvider(String(config.provedor))?.productInvoices?.listReceived)
 return {records:records.map(publicRow),total:Number(count?.total??0),pagina:page,sincronizacao:sync??null,provedor_real:provedorReal}
}

const UPSERT=`INSERT INTO erp.notas_recebidas(empresa_id,provedor,tipo,chave_acesso,papel_empresa,emitente_documento,emitente_nome,serie,numero,data_emissao,valor_total,nsu,
  nivel_detalhe,tipo_operacao,finalidade,situacao,manifestacao,manifestacao_status,dados,sincronizada_em,atualizado_em)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,CASE WHEN $17::text IS NULL THEN NULL ELSE 'registrada' END,$18::jsonb,now(),now())
 ON CONFLICT(empresa_id,tipo,chave_acesso) DO UPDATE SET papel_empresa=COALESCE(EXCLUDED.papel_empresa,notas_recebidas.papel_empresa),
  emitente_documento=COALESCE(EXCLUDED.emitente_documento,notas_recebidas.emitente_documento),emitente_nome=COALESCE(EXCLUDED.emitente_nome,notas_recebidas.emitente_nome),
  serie=COALESCE(EXCLUDED.serie,notas_recebidas.serie),numero=COALESCE(EXCLUDED.numero,notas_recebidas.numero),data_emissao=COALESCE(EXCLUDED.data_emissao,notas_recebidas.data_emissao),
  valor_total=COALESCE(EXCLUDED.valor_total,notas_recebidas.valor_total),nsu=COALESCE(EXCLUDED.nsu,notas_recebidas.nsu),
  nivel_detalhe=CASE WHEN notas_recebidas.nivel_detalhe='completo' THEN 'completo' ELSE EXCLUDED.nivel_detalhe END,
  tipo_operacao=COALESCE(EXCLUDED.tipo_operacao,notas_recebidas.tipo_operacao),finalidade=COALESCE(EXCLUDED.finalidade,notas_recebidas.finalidade),
  situacao=CASE WHEN notas_recebidas.situacao='cancelada' THEN 'cancelada' ELSE EXCLUDED.situacao END,
  manifestacao=CASE WHEN notas_recebidas.manifestacao_status IN ('enviando','incerta') OR EXCLUDED.manifestacao IS NULL THEN notas_recebidas.manifestacao ELSE EXCLUDED.manifestacao END,
  manifestacao_status=CASE WHEN notas_recebidas.manifestacao_status IN ('enviando','incerta') OR EXCLUDED.manifestacao IS NULL THEN notas_recebidas.manifestacao_status ELSE 'registrada' END,
  dados=EXCLUDED.dados,sincronizada_em=now(),atualizado_em=now()`
const upsertParams=(company:number,provedor:string,item:FiscalReceivedInvoice)=>[company,provedor,item.tipo,item.chave,item.papel_empresa,item.emitente_documento,item.emitente_nome,
 item.serie,item.numero,item.data_emissao,item.valor_total,item.nsu,item.nivel_detalhe,item.tipo_operacao,item.finalidade,item.situacao,item.manifestacao,JSON.stringify(item.dados)]

/** Lê do provedor as páginas novas (até 10 por vez) e grava as notas. Uma sincronização por empresa de cada vez. */
export async function syncReceivedInvoices(company:number,actor?:number){
 context(company,actor)
 const {adapter,credencial,provedor}=await provider(company)
 const [state]=await runQuery<Row>('SELECT cursor FROM erp.notas_recebidas_sincronizacoes WHERE empresa_id=$1',[company])
 let cursor=state?.cursor?String(state.cursor):null,saved=0,pages=0,message:string|null=null,more=false
 while(pages<MAX_PAGES){
  const page=await adapter.listReceived({credencial,cursor,limite:100})
  pages++
  if(page.status!=='ok'){message=page.mensagem;break}
  await withTransaction(async client=>{
   for(const item of page.itens){await client.query(UPSERT,upsertParams(company,provedor,item));saved++}
   // Guarda onde parou: o próximo cursor, ou o da última página (relida da próxima vez, sem duplicar).
   await client.query(`INSERT INTO erp.notas_recebidas_sincronizacoes(empresa_id,cursor,sincronizada_em,mensagem,atualizado_em) VALUES($1,$2,now(),NULL,now())
    ON CONFLICT(empresa_id) DO UPDATE SET cursor=EXCLUDED.cursor,sincronizada_em=now(),mensagem=NULL,atualizado_em=now()`,[company,page.proximo??cursor])
  })
  if(!page.proximo||page.proximo===cursor)break
  cursor=page.proximo;more=pages>=MAX_PAGES
 }
 if(message)await runQuery(`INSERT INTO erp.notas_recebidas_sincronizacoes(empresa_id,mensagem,atualizado_em) VALUES($1,$2,now())
  ON CONFLICT(empresa_id) DO UPDATE SET mensagem=EXCLUDED.mensagem,atualizado_em=now()`,[company,message.slice(0,1000)])
 return {lidas:saved,paginas:pages,ha_mais:more,mensagem:message}
}

async function getRow(company:number,id:number){
 const [row]=await runQuery<Row>('SELECT * FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2',[company,id])
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota recebida não encontrada.',404)
 return row
}

export async function actOnReceivedInvoice(company:number,actor:number,id:number,input:ReceivedAction){
 context(company,actor)
 const action=receivedActionSchema.parse(input)
 // Nota de outra empresa (ou inexistente) responde "não encontrada" antes de qualquer conferência do provedor.
 const [exists]=await runQuery<Row>('SELECT 1 FROM erp.notas_recebidas WHERE empresa_id=$1 AND id=$2',[company,id])
 if(!exists)throw new ErpDomainError('NOT_FOUND','Nota recebida não encontrada.',404)
 return action.acao==='manifestar'?manifest(company,actor,id,action.evento,action.justificativa):importAsPurchase(company,actor,id,action)
}

async function manifest(company:number,actor:number,id:number,evento:'ciencia'|'confirmada'|'desconhecida'|'nao_realizada',justificativa?:string){
 if(evento==='nao_realizada'&&(justificativa??'').length<15)throw new ErpDomainError('VALIDATION_ERROR','Explique em pelo menos 15 caracteres por que a operação não foi realizada.',422)
 const {adapter,credencial}=await provider(company)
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
 const result=await adapter.manifestReceived({credencial,tipo:String(row.tipo),chave:String(row.chave_acesso),evento,justificativa})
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

async function importAsPurchase(company:number,actor:number,id:number,options:{gera_financeiro?:boolean;categoria_id?:number|null;data_vencimento?:string|null}){
 const row=await getRow(company,id)
 if(row.compra_id)return {record:await publicById(company,id),compra:{id:String(row.compra_id)},reaproveitada:true}
 if(row.situacao==='cancelada')throw new ErpDomainError('INVALID_STATE','A nota foi cancelada pelo emitente: não dá para importar como compra.',409)
 if(['desconhecida','nao_realizada'].includes(String(row.manifestacao))&&row.manifestacao_status==='registrada')
  throw new ErpDomainError('INVALID_STATE','A operação desta nota foi negada na manifestação: não dá para importar como compra.',409)
 const {adapter,credencial}=await provider(company)
 const file=await adapter.receivedXml({credencial,tipo:String(row.tipo),chave:String(row.chave_acesso)})
 if(file.status!=='ok')throw new ErpDomainError(file.status==='resumo'?'INVALID_STATE':'VALIDATION_ERROR',file.mensagem,file.status==='resumo'?409:422)
 const imported=await importErpPurchaseInvoice({tenantId:company,actorId:actor,values:{xml:file.xml,gerar_compra:true,gera_financeiro:options.gera_financeiro??true,
  ...(options.categoria_id?{categoria_id:options.categoria_id}:{}),...(options.data_vencimento?{data_vencimento:options.data_vencimento}:{})}})
 const invoice=imported.invoice as Row,purchaseId=invoice.compra_id??(imported as {purchase?:{id:string}|null}).purchase?.id??null
 await runQuery(`UPDATE erp.notas_recebidas SET nota_fiscal_id=$3,compra_id=$4,importada_em=now(),nivel_detalhe='completo',atualizado_em=now(),atualizado_por=$5 WHERE empresa_id=$1 AND id=$2`,
  [company,id,invoice.id,purchaseId,actor])
 return {record:await publicById(company,id),compra:purchaseId?{id:String(purchaseId)}:null,reaproveitada:Boolean(imported.reused)}
}
