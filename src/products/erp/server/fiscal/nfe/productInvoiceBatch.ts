// Emissão de NF-e/NFC-e em lote: para cada venda confirmada escolhida, cria a nota (ou reaproveita a do mesmo lote) e
// manda emitir. Uma venda por vez; o erro de uma não para as outras. Repetir o lote com a mesma chave não emite duas
// vezes: cada venda usa uma chave derivada (lote + venda). Uma venda cuja nota foi recusada é reenviada (no mesmo lote
// repetido ou num lote novo), com os cadastros atuais.
import {z} from 'zod'
import {runQuery} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {ambienteDe,configEmissor} from './emissorSefaz'
import {actOnProductInvoice,createProductInvoice} from './productInvoiceRepository'

type Row=Record<string,unknown>
export const productInvoiceBatchSchema=z.object({
 chave_operacao:z.string().uuid(),
 modelo:z.union([z.literal(55),z.literal(65)]).optional().default(55),
 venda_ids:z.array(z.coerce.number().int().positive()).min(1,'Escolha ao menos uma venda.').max(50,'No máximo 50 vendas por lote.')
  .refine(ids=>new Set(ids).size===ids.length,'Venda repetida no lote.'),
}).strict()
export type ProductInvoiceBatch=z.input<typeof productInvoiceBatchSchema>

function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

/** Vendas confirmadas sem NF-e/NFC-e real em aberto ou emitida no ambiente atual (as que podem entrar no lote). */
export async function listBatchEligibleSales(company:number){
 context(company)
 const ambiente=ambienteDe(await configEmissor(null,company)??{})
 const rows=await runQuery<Row>(`SELECT v.id::text,v.numero,v.data_venda,v.total,v.fiscal_status,COALESCE(e.nome,v.cliente_snapshot->>'nome') AS cliente
  FROM erp.vendas v LEFT JOIN erp.entidades e ON e.empresa_id=v.empresa_id AND e.id=v.cliente_id
  WHERE v.empresa_id=$1 AND v.excluido_em IS NULL AND v.tipo_documento='venda' AND v.status='confirmada'
   AND NOT EXISTS(SELECT 1 FROM erp.notas_fiscais n WHERE n.empresa_id=v.empresa_id AND n.venda_id=v.id AND n.tipo IN ('nfe','nfce') AND n.finalidade='normal'
    AND n.direcao='saida' AND n.modo_operacao='real' AND n.ambiente=$2 AND n.excluido_em IS NULL AND n.status NOT IN ('falha','cancelada','rejeitada'))
  ORDER BY v.data_venda DESC,v.id DESC LIMIT 200`,[company,ambiente])
 return {records:rows.map(row=>({...row,total:Number(row.total??0)}))}
}

const message=(error:unknown)=>error instanceof Error?error.message:'Erro inesperado.'
/** A nota da venda neste lote: a criada (ou reaproveitada) pela chave do lote, ou a que já existe e foi recusada. */
async function noteFor(company:number,actor:number,sale:number,modelo:55|65,key:string):Promise<Row>{
 try{return (await createProductInvoice(company,actor,{venda_id:sale,modelo},`${key}:${sale}`)).record as Row}
 catch(error){
  const existing=error instanceof ErpDomainError&&error.code==='INVALID_STATE'?Number((error.details as {nota_id?:unknown}|undefined)?.nota_id):NaN
  if(!Number.isSafeInteger(existing))throw error
  const [row]=await runQuery<Row>(`SELECT id,status,versao FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL`,[company,existing])
  if(!row||row.status!=='falha')throw error
  return row
 }
}

export async function emitProductInvoiceBatch(company:number,actor:number,input:ProductInvoiceBatch){
 context(company,actor)
 const data=productInvoiceBatchSchema.parse(input)
 const results:Array<{venda_id:string;nota_id:string|null;status:'emitida'|'aguardando'|'falha';mensagem:string}>=[]
 for(const sale of data.venda_ids){
  let noteId:string|null=null
  try{
   const record=await noteFor(company,actor,sale,data.modelo,data.chave_operacao)
   noteId=String(record.id)
   // Rascunho: primeiro envio. Falha (recusada antes): reenvio com os cadastros atuais, uma chave por versão da nota.
   const sendKey=record.status==='rascunho'?`${data.chave_operacao}:${sale}:emitir`:`${data.chave_operacao}:${sale}:reenviar:v${record.versao}`
   const done=['rascunho','falha'].includes(String(record.status))?(await actOnProductInvoice(company,actor,Number(record.id),{acao:'emitir',chave_operacao:sendKey,versao:Number(record.versao)})).record as Row:record
   const status=String(done.status)
   results.push({venda_id:String(sale),nota_id:noteId,status:status==='emitida'?'emitida':['falha','rejeitada'].includes(status)?'falha':'aguardando',
    mensagem:status==='emitida'?'Autorizada.':['falha','rejeitada'].includes(status)?String(done.erro_mensagem??'Recusada pela SEFAZ.'):done.contingencia?'Emitida em contingência: a SEFAZ está fora do ar e a nota será enviada depois.':'Enviada; aguardando a resposta da SEFAZ.'})
  }catch(error){results.push({venda_id:String(sale),nota_id:noteId,status:'falha',mensagem:message(error)})}
 }
 const count=(status:string)=>results.filter(item=>item.status===status).length
 return {resultados:results,resumo:{emitidas:count('emitida'),aguardando:count('aguardando'),falhas:count('falha')}}
}
