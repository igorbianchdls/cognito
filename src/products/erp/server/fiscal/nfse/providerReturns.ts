import {createHash} from 'node:crypto'
import {runQuery,withTransaction,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {canonicalRequest} from '../../../shared/commercialContracts'
import type {FiscalEnvironment,FiscalProviderResult} from '../../../shared/fiscalContracts'
import {findFiscalProvider} from '../providers/registry'
import {recordFiscalReturn} from '../integrationRepository'
import {applyRetention} from './serviceInvoiceRepository'

// Retornos de provedores reais (webhook ou consulta): cada retorno é gravado uma vez na caixa de entrada
// (notas_fiscais_retornos) e depois aplicado à nota que está aguardando. Nunca reenvia nem reemite.

type Row=Record<string,unknown>
const FINAL=new Set(['emitida','falha','cancelada'])
export const PENDING_RETURN_MINUTES=10
const fingerprint=(value:unknown)=>createHash('sha256').update(canonicalRequest(value)).digest('hex')

function assertContext(company:number,actor:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}

async function markReturn(client:SQLClient,company:number,id:string,status:'processado'|'ignorado'|'falha',noteId:unknown,error?:{codigo:string;mensagem:string}){
 await client.query(`UPDATE erp.notas_fiscais_retornos SET status=$3,nota_fiscal_id=COALESCE(nota_fiscal_id,$4),tentativas_processamento=tentativas_processamento+1,
  processado_em=CASE WHEN $3='falha' THEN processado_em ELSE now() END,erro_codigo=$5,erro_mensagem=$6 WHERE empresa_id=$1 AND id=$2`,
 [company,id,status,noteId??null,error?.codigo??null,error?.mensagem??null])
}

/** Aplica um retorno já gravado. Só mexe em nota real que está aguardando retorno; o resto fica registrado como ignorado. */
export async function applyFiscalReturn(company:number,actor:number,input:{retorno_id:string;provedor:string;ambiente:FiscalEnvironment;referencia_externa:string;resultado:FiscalProviderResult}){
 assertContext(company,actor)
 const {resultado}=input
 return withTransaction(async client=>{
  const note=(await client.query(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND provedor=$2 AND ambiente=$3 AND referencia_externa=$4
   AND tipo='nfse' AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL FOR UPDATE`,[company,input.provedor,input.ambiente,input.referencia_externa])).rows[0] as Row|undefined
  if(!note){await markReturn(client,company,input.retorno_id,'ignorado',null,{codigo:'NOTA_NAO_ENCONTRADA',mensagem:'Nenhuma nota real aguardando este retorno.'});return {aplicado:false,motivo:'nota_nao_encontrada'}}
  const awaiting=note.status==='aguardando_retorno'||(resultado.status==='cancelada'&&note.status==='emitida')
  if(!FINAL.has(resultado.status)||!awaiting){
   await markReturn(client,company,input.retorno_id,'ignorado',note.id,{codigo:'SEM_MUDANCA',mensagem:`Retorno "${resultado.status}" com a nota em "${note.status}".`})
   return {aplicado:false,motivo:'sem_mudanca',nota_id:String(note.id)}
  }
  const auth=resultado.autorizacao||{}
  if(resultado.status==='emitida'&&!auth.chave_acesso){
   await markReturn(client,company,input.retorno_id,'falha',note.id,{codigo:'AUTORIZACAO_INCOMPLETA',mensagem:'O provedor informou autorização sem chave de acesso.'})
   return {aplicado:false,motivo:'autorizacao_incompleta',nota_id:String(note.id)}
  }
  const failed=resultado.status==='falha'
  const updated=(await client.query(`UPDATE erp.notas_fiscais SET status=$3,resposta_provedor=$4::jsonb,erro_codigo=$5,erro_mensagem=$6,
   emitida_em=CASE WHEN $3='emitida' THEN COALESCE(emitida_em,now()) ELSE emitida_em END,
   autorizada_em=CASE WHEN $3='emitida' THEN COALESCE(autorizada_em,now()) ELSE autorizada_em END,
   cancelada_em=CASE WHEN $3='cancelada' THEN now() ELSE cancelada_em END,
   numero=COALESCE($7,numero),chave_acesso=COALESCE($8,chave_acesso),codigo_verificacao=COALESCE($9,codigo_verificacao),protocolo=COALESCE($10,protocolo),
   versao=versao+1,atualizado_por=$11 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,note.id,resultado.status,JSON.stringify({...resultado.resposta,...(resultado.erros?{erros:resultado.erros}:{})}),failed?resultado.codigo??'REJEITADA':null,failed?resultado.mensagem??'Nota rejeitada pelo provedor.':null,
   auth.numero??null,auth.chave_acesso??null,auth.codigo_verificacao??null,resultado.protocolo??null,actor])).rows[0] as Row
  await client.query(`INSERT INTO erp.notas_fiscais_eventos(empresa_id,nota_fiscal_id,provedor,evento,status_anterior,status_novo,payload,metadata,criado_por,atualizado_por,processado_em,retorno_id)
   VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'{}'::jsonb,$8,$8,now(),$9)`,
  [company,note.id,input.provedor,'retorno_'+resultado.status,note.status,resultado.status,JSON.stringify({codigo:resultado.codigo??null,mensagem:resultado.mensagem??null}),actor,input.retorno_id])
  // Autorizada: retenções do tomador abatidas no contas a receber, como na emissão simulada.
  const retained=Number((((updated.integracao_snapshot||{}) as Row).retencoes as Row|undefined)?.total||0)
  if(resultado.status==='emitida'&&retained>0&&updated.venda_id)await applyRetention(client,company,actor,updated,retained,false)
  await markReturn(client,company,input.retorno_id,'processado',note.id)
  return {aplicado:true,nota_id:String(note.id),status:resultado.status}
 })
}

/** Grava o retorno (deduplicado) e aplica. Um retorno repetido não é aplicado de novo. */
export async function receiveFiscalReturn(company:number,actor:number,input:{provedor:string;ambiente:FiscalEnvironment;referencia_externa:string;evento_externo_id?:string;resultado:FiscalProviderResult;payload:Record<string,unknown>}){
 const recorded=await recordFiscalReturn(company,{provedor:input.provedor,ambiente:input.ambiente,referencia_externa:input.referencia_externa,
  ...(input.evento_externo_id?{evento_externo_id:input.evento_externo_id}:{}),payload:JSON.parse(JSON.stringify(input.payload)) as Record<string,never>})
 if(recorded.duplicado&&recorded.status!=='pendente'&&recorded.status!=='falha')return {aplicado:false,motivo:'duplicado'}
 return applyFiscalReturn(company,actor,{retorno_id:String(recorded.id),provedor:input.provedor,ambiente:input.ambiente,referencia_externa:input.referencia_externa,resultado:input.resultado})
}

/** Rede de segurança do webhook: consulta no provedor as notas reais paradas em "aguardando retorno". */
export async function consultPendingFiscalNotes(company:number,actor:number,limit=20){
 assertContext(company,actor)
 const notes=await runQuery<Row>(`SELECT id,provedor,ambiente,referencia_externa FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo='nfse' AND direcao='saida'
  AND modo_operacao='real' AND status='aguardando_retorno' AND excluido_em IS NULL AND atualizado_em<now()-make_interval(mins=>$2)
  ORDER BY atualizado_em LIMIT $3`,[company,PENDING_RETURN_MINUTES,limit])
 const results:Array<{nota_id:string;status:string}>=[]
 for(const note of notes){
  const provider=findFiscalProvider(String(note.provedor))
  if(!provider||provider.simulated){results.push({nota_id:String(note.id),status:'provedor_indisponivel'});continue}
  const ambiente=String(note.ambiente) as FiscalEnvironment,referencia=String(note.referencia_externa)
  try{
   const resultado=await provider.consult({ambiente,referencia_externa:referencia,token_secret_ref:''})
   if(!FINAL.has(resultado.status)){results.push({nota_id:String(note.id),status:resultado.status});continue}
   const evento=`consulta-${resultado.status}-${fingerprint({referencia,status:resultado.status,protocolo:resultado.protocolo??null,autorizacao:resultado.autorizacao??null})}`
   const applied=await receiveFiscalReturn(company,actor,{provedor:provider.id,ambiente,referencia_externa:referencia,evento_externo_id:evento,resultado,payload:{origem:'consulta',...resultado.resposta}})
   results.push({nota_id:String(note.id),status:applied.aplicado?resultado.status:'sem_mudanca'})
  }catch(error){
   results.push({nota_id:String(note.id),status:'falha_consulta'})
   console.error(JSON.stringify({scope:'erp.fiscal.consulta',empresa:company,nota:String(note.id),error:error instanceof Error?error.message.slice(0,300):'erro'}))
  }
 }
 return {consultadas:notes.length,resultados:results}
}
