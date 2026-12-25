// Inutilização de numeração da NF-e/NFC-e. O pedido é gravado antes de ir ao provedor ("enviando"); a resposta da SEFAZ
// fecha o registro (concluída ou falha). Sem resposta, fica "incerta" e pode ser repetido: pedir a mesma faixa de novo
// não duplica na SEFAZ (cStat 563 vale como concluída). A faixa não pode ter nota emitida ou em processamento.
import {z} from 'zod'
import {withTransaction,runQuery,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {readFiscalConfig} from '../acesso'
import {ErpDomainError} from '../../../shared/erpErrors'
import {erpToday} from '../../core/businessDate'
import {getFiscalProvider} from '../providers/registry'
import {providerCredential} from '../credenciais'

type Row=Record<string,unknown>
const SIMULATOR='simulador_local'
export const numberDisableSchema=z.object({
 modelo:z.union([z.literal(55),z.literal(65)]).default(55),
 serie:z.number().int().min(0).max(999).nullable().optional(),
 ano:z.number().int().min(2000).max(2099).optional(),
 numero_inicial:z.number().int().min(1).max(999999999),
 numero_final:z.number().int().min(1).max(999999999).optional(),
 justificativa:z.string().trim().min(15,'A justificativa precisa de pelo menos 15 caracteres.').max(255),
}).strict().refine(data=>(data.numero_final??data.numero_inicial)>=data.numero_inicial,{message:'O número final não pode ser menor que o inicial.',path:['numero_final']})
 .refine(data=>(data.numero_final??data.numero_inicial)-data.numero_inicial<1000,{message:'Inutilize no máximo 1.000 números por pedido.',path:['numero_final']})
export type NumberDisableInput=z.input<typeof numberDisableSchema>

const COLUMNS='id::text,chave_operacao::text,modelo,serie,ano,numero_inicial,numero_final,justificativa,status,protocolo,codigo_status,mensagem,(xml IS NOT NULL) AS tem_xml,tentativas,provedor,ambiente,concluida_em,criado_em'
function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

export async function listNumberDisables(company:number){
 context(company)
 return {items:await runQuery<Row>(`SELECT ${COLUMNS} FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 ORDER BY criado_em DESC,id DESC LIMIT 100`,[company])}
}

export async function getNumberDisableXml(company:number,id:number){
 context(company)
 const [row]=await runQuery<Row>('SELECT id,modelo,serie,numero_inicial,numero_final,xml FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND id=$2',[company,id])
 if(!row?.xml)throw new ErpDomainError('NOT_FOUND','XML da inutilização não encontrado.',404)
 return {xml:String(row.xml),nome:`inutilizacao-${row.modelo}-${row.serie??'padrao'}-${row.numero_inicial}-${row.numero_final}.xml`}
}

/** Pede a inutilização (nova ou repetição de uma incerta/falha pela mesma chave de operação). */
export async function disableNumbers(company:number,actor:number,input:NumberDisableInput,key:string){
 context(company,actor)
 if(!/^[0-9a-f-]{36}$/i.test(key))throw new ErpDomainError('VALIDATION_ERROR','Chave de operação inválida.',422)
 const data=numberDisableSchema.parse(input)
 const fim=data.numero_final??data.numero_inicial,today=erpToday(),ano=data.ano??Number(today.slice(0,4))
 const row=await withTransaction(async client=>{
  const existing=(await client.query(`SELECT * FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND chave_operacao=$2 FOR UPDATE`,[company,key])).rows[0] as Row|undefined
  if(existing){
   if(existing.status==='concluida')return {...existing,ja_concluida:true}
   if(existing.status==='enviando'&&Date.now()-new Date(String(existing.atualizado_em)).getTime()<60000)throw new ErpDomainError('CONFLICT','Este pedido já está sendo enviado. Aguarde um instante.',409)
   return (await client.query(`UPDATE erp.inutilizacoes_nfe SET status='enviando',tentativas=tentativas+1,atualizado_em=now(),atualizado_por=$3 WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,existing.id,actor])).rows[0] as Row
  }
  const config=(await readFiscalConfig(client,`SELECT id,provedor,ambiente,serie_nfe FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company]))[0] as Row|undefined
  if(!config||!config.provedor||config.provedor===SIMULATOR||!getFiscalProvider(String(config.provedor))?.productInvoices?.disableNumbers)
   throw new ErpDomainError('INVALID_STATE','Para inutilizar numeração, ligue um provedor fiscal real (ex.: Notaas) nos dados fiscais.',409)
  const serie=data.serie!==undefined?data.serie:data.modelo===55&&config.serie_nfe!=null?Number(config.serie_nfe):null
  await conflicts(client,company,data.modelo,serie,data.numero_inicial,fim)
  return (await client.query(`INSERT INTO erp.inutilizacoes_nfe(empresa_id,configuracao_fiscal_id,provedor,ambiente,modelo,serie,ano,numero_inicial,numero_final,justificativa,chave_operacao,tentativas,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,$12) RETURNING *`,[company,config.id,config.provedor,config.ambiente==='producao'?'producao':'homologacao',data.modelo,serie,ano,data.numero_inicial,fim,data.justificativa,key,actor])).rows[0] as Row
 })
 if(row.ja_concluida)return {record:await publicRow(company,row.id)}
 const adapter=getFiscalProvider(String(row.provedor))?.productInvoices
 const credential=await providerCredential(null,company,row.configuracao_fiscal_id,String(row.provedor))
 const result=!adapter?.disableNumbers||!credential
  ?{status:'falha' as const,mensagem:'Configure a chave do provedor fiscal nos dados fiscais da empresa.'}
  :await adapter.disableNumbers({credencial:credential.chave,modelo:Number(row.modelo) as 55|65,serie:row.serie==null?null:Number(row.serie),
    ano:Number(row.ano)===Number(today.slice(0,4))?null:Number(row.ano),inicio:Number(row.numero_inicial),fim:Number(row.numero_final),justificativa:String(row.justificativa)})
 const status=result.status==='concluida'?'concluida':result.status==='falha'?'falha':'incerta'
 await withTransaction(client=>client.query(`UPDATE erp.inutilizacoes_nfe SET status=$3,protocolo=$4,codigo_status=$5,mensagem=$6,xml=COALESCE($7,xml),
  concluida_em=CASE WHEN $3='concluida' THEN now() ELSE concluida_em END,atualizado_em=now(),atualizado_por=$8 WHERE empresa_id=$1 AND id=$2`,
  [company,row.id,status,'protocolo' in result?result.protocolo??(status==='concluida'?'sem-protocolo':null):null,'codigo_status' in result?result.codigo_status??null:null,
   String(result.mensagem).slice(0,1000),'xml' in result?result.xml??null:null,actor]))
 return {record:await publicRow(company,row.id)}
}

async function publicRow(company:number,id:unknown){
 return (await runQuery<Row>(`SELECT ${COLUMNS} FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND id=$2`,[company,id]))[0]
}

async function conflicts(client:SQLClient,company:number,modelo:number,serie:number|null,inicio:number,fim:number){
 const [note]=(await client.query(`SELECT numero FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo=$2 AND modo_operacao='real' AND excluido_em IS NULL
  AND status IN ('emitida','cancelada','aguardando_retorno') AND numero ~ '^[0-9]{1,9}$' AND numero::bigint BETWEEN $3 AND $4
  AND ($5::int IS NULL OR serie IS NULL OR serie !~ '^[0-9]{1,3}$' OR serie::int=$5::int) LIMIT 1`,[company,modelo===65?'nfce':'nfe',inicio,fim,serie])).rows as Row[]
 if(note)throw new ErpDomainError('CONFLICT',`O número ${note.numero} dessa faixa já é de uma nota emitida ou em processamento.`,409)
 const [done]=(await client.query(`SELECT numero_inicial,numero_final FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND modelo=$2 AND status='concluida'
  AND coalesce(serie,-1)=coalesce($3::int,-1) AND numero_inicial<=$5 AND numero_final>=$4 LIMIT 1`,[company,modelo,serie,inicio,fim])).rows as Row[]
 if(done)throw new ErpDomainError('CONFLICT',`A faixa ${done.numero_inicial} a ${done.numero_final} já foi inutilizada.`,409)
}
