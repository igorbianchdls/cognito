import {runQuery} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../shared/erpErrors'
import {findFiscalProvider} from './providers/registry'
import {refreshProviderNote} from './nfse/serviceInvoiceRepository'
import {refreshProductInvoice} from './nfe/productInvoiceRepository'

type Row=Record<string,unknown>
export const PENDING_RETURN_MINUTES=10

function assertContext(company:number,actor:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

/** Consulta no governo as notas reais paradas em "aguardando retorno" (ou com cancelamento ou carta de correção sem
 * resposta) há mais de alguns minutos, e envia as NFC-e emitidas em contingência. Nunca cria outra nota: o envio incerto é
 * conferido pela chave antes de ser repetido. */
export async function consultPendingFiscalNotes(company:number,actor:number,limit=20){
 assertContext(company,actor)
 const notes=await runQuery<Row>(`SELECT id,provedor,tipo FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo IN ('nfse','nfe','nfce') AND direcao='saida'
  AND modo_operacao='real' AND excluido_em IS NULL AND atualizado_em<now()-make_interval(mins=>$2)
  AND (status='aguardando_retorno' OR (status='emitida' AND (resposta_provedor->'cancelamento'->>'pendente'='true'
   OR (tipo IN ('nfe','nfce') AND jsonb_typeof(resposta_provedor->'correcao_pendente')='object'))))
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
