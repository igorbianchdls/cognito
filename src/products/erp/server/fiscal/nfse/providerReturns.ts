import {runQuery,withTransaction,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import type {FiscalEnvironment,FiscalProviderResult} from '../../../shared/fiscalContracts'
import {findFiscalProvider} from '../providers/registry'
import {recordFiscalReturn} from '../integrationRepository'
import {applyProviderResult,refreshProviderNote} from './serviceInvoiceRepository'
import {applyProductInvoiceResult,refreshProductInvoice} from '../nfe/productInvoiceRepository'

// Retornos de provedores reais (webhook ou consulta): cada retorno é gravado uma vez na caixa de entrada
// (notas_fiscais_retornos) e depois aplicado à nota que está aguardando. Nunca reenvia nem reemite.

type Row=Record<string,unknown>
export const PENDING_RETURN_MINUTES=10

function assertContext(company:number,actor:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

async function markReturn(client:SQLClient,company:number,id:string,status:'processado'|'ignorado'|'falha',noteId:unknown,error?:{codigo:string;mensagem:string}){
 await client.query(`UPDATE erp.notas_fiscais_retornos SET status=$3,nota_fiscal_id=COALESCE(nota_fiscal_id,$4),tentativas_processamento=tentativas_processamento+1,
  processado_em=CASE WHEN $3='falha' THEN processado_em ELSE now() END,erro_codigo=$5,erro_mensagem=$6 WHERE empresa_id=$1 AND id=$2`,
 [company,id,status,noteId??null,error?.codigo??null,error?.mensagem??null])
}

/** Aplica um retorno já gravado à nota real que ele identifica (pela referência do ERP ou pelo id do provedor). */
export async function applyFiscalReturn(company:number,actor:number,input:{retorno_id:string;provedor:string;ambiente:FiscalEnvironment;referencia_externa:string;documento_provedor?:string;resultado:FiscalProviderResult}){
 assertContext(company,actor)
 return withTransaction(async client=>{
  const byDocument=!input.referencia_externa&&input.documento_provedor
  const note=(await client.query(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND provedor=$2 AND ${byDocument?'provedor_documento_id=$3':'ambiente=$4 AND referencia_externa=$3'}
   AND tipo IN ('nfse','nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL FOR UPDATE`,
   byDocument?[company,input.provedor,input.documento_provedor]:[company,input.provedor,input.referencia_externa,input.ambiente])).rows[0] as Row|undefined
  if(!note){await markReturn(client,company,input.retorno_id,'ignorado',null,{codigo:'NOTA_NAO_ENCONTRADA',mensagem:'Nenhuma nota real aguardando este retorno.'});return {aplicado:false,motivo:'nota_nao_encontrada'}}
  // O retorno passa a apontar para a nota antes do evento (o banco confere que evento e retorno são da mesma nota).
  await client.query('UPDATE erp.notas_fiscais_retornos SET nota_fiscal_id=COALESCE(nota_fiscal_id,$3) WHERE empresa_id=$1 AND id=$2',[company,input.retorno_id,note.id])
  // NFS-e e NF-e/NFC-e têm regras próprias de aplicação (a NF-e tem carta de correção, por exemplo).
  const applied=note.tipo==='nfse'?await applyProviderResult(client,company,actor,note,input.resultado,{retorno_id:input.retorno_id})
   :await applyProductInvoiceResult(client,company,actor,note,input.resultado,{retorno_id:input.retorno_id})
  if(!applied.aplicado){
   const motivo=applied.motivo??'sem_mudanca'
   await markReturn(client,company,input.retorno_id,motivo==='autorizacao_incompleta'?'falha':'ignorado',note.id,
    motivo==='autorizacao_incompleta'?{codigo:'AUTORIZACAO_INCOMPLETA',mensagem:'O provedor informou autorização sem número nem chave.'}:{codigo:'SEM_MUDANCA',mensagem:`Retorno "${input.resultado.status}" com a nota em "${note.status}".`})
   return {aplicado:false,motivo,nota_id:String(note.id),tipo:String(note.tipo)}
  }
  await markReturn(client,company,input.retorno_id,'processado',note.id)
  return {aplicado:true,nota_id:String(note.id),tipo:String(note.tipo),status:String(applied.row.status)}
 })
}

/** Grava o retorno (deduplicado) e aplica. Um retorno repetido não é aplicado de novo. */
export async function receiveFiscalReturn(company:number,actor:number,input:{provedor:string;ambiente:FiscalEnvironment;referencia_externa:string;documento_provedor?:string;evento_externo_id?:string;resultado:FiscalProviderResult;payload:Record<string,unknown>}){
 const recorded=await recordFiscalReturn(company,{provedor:input.provedor,ambiente:input.ambiente,referencia_externa:input.referencia_externa||`doc:${input.documento_provedor}`,
  ...(input.evento_externo_id?{evento_externo_id:input.evento_externo_id}:{}),payload:JSON.parse(JSON.stringify(input.payload)) as Record<string,never>})
 if(recorded.duplicado&&recorded.status!=='pendente'&&recorded.status!=='falha')return {aplicado:false,motivo:'duplicado'}
 return applyFiscalReturn(company,actor,{retorno_id:String(recorded.id),provedor:input.provedor,ambiente:input.ambiente,referencia_externa:input.referencia_externa,
  ...(input.documento_provedor?{documento_provedor:input.documento_provedor}:{}),resultado:input.resultado})
}

/** Rede de segurança do aviso: consulta no provedor as notas reais paradas em "aguardando retorno" (ou com
 * cancelamento pedido) há mais de alguns minutos. Nunca reemite: envio incerto é refeito com a mesma chave. */
export async function consultPendingFiscalNotes(company:number,actor:number,limit=20){
 assertContext(company,actor)
 const notes=await runQuery<Row>(`SELECT id,provedor,tipo FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo IN ('nfse','nfe','nfce') AND direcao='saida'
  AND modo_operacao='real' AND excluido_em IS NULL AND atualizado_em<now()-make_interval(mins=>$2)
  AND (status='aguardando_retorno' OR (status='emitida' AND (resposta_provedor->'cancelamento'->>'pendente'='true'
   OR (tipo='nfe' AND jsonb_typeof(resposta_provedor->'correcao_pendente')='object'))))
  ORDER BY atualizado_em LIMIT $3`,[company,PENDING_RETURN_MINUTES,limit])
 const results:Array<{nota_id:string;status:string}>=[]
 for(const note of notes){
  const provider=findFiscalProvider(String(note.provedor))
  if(!provider||provider.simulated){results.push({nota_id:String(note.id),status:'provedor_indisponivel'});continue}
  try{
   const out=note.tipo==='nfse'?await refreshProviderNote(company,actor,Number(note.id)):await refreshProductInvoice(company,actor,Number(note.id))
   results.push({nota_id:String(note.id),status:out.aplicado?out.status:'sem_mudanca'})
  }catch(error){
   results.push({nota_id:String(note.id),status:'falha_consulta'})
   console.error(JSON.stringify({scope:'erp.fiscal.consulta',empresa:company,nota:String(note.id),error:error instanceof Error?error.message.slice(0,300):'erro'}))
  }
 }
 return {consultadas:notes.length,resultados:results}
}
