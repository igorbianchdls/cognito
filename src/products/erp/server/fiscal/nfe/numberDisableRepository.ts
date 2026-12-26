// Inutilização de numeração da NF-e/NFC-e. O pedido é gravado antes de ir à SEFAZ ("enviando"); a resposta da SEFAZ
// fecha o registro (concluída ou falha). Sem resposta, fica "incerta" e pode ser repetido: pedir a mesma faixa de novo
// não duplica na SEFAZ (cStat 563 vale como concluída). A faixa não pode ter nota emitida ou em processamento.
import {z} from 'zod'
import {withTransaction,runQuery,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {erpToday} from '../../core/businessDate'
import {SEM_INUTILIZACAO} from '../sefaz/enderecos'
import {ambienteDe,configEmissor,contextoSefaz,emissorDeProdutos} from './emissorSefaz'
import {serieDe} from './numeracao'

type Row=Record<string,unknown>
export const numberDisableSchema=z.object({
 modelo:z.union([z.literal(55),z.literal(65)]).default(55),
 /** Sem série: a dos dados fiscais. */
 serie:z.number().int().min(0).max(889,'Série de 0 a 889.').nullable().optional(),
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
  const config=await configEmissor(client,company)
  emissorDeProdutos(config?.provedor)
  if(SEM_INUTILIZACAO.includes(String(config!.endereco_uf)))throw new ErpDomainError('INVALID_STATE',`A SEFAZ de ${config!.endereco_uf} não usa inutilização: os números pulados não precisam ser informados.`,409)
  const serie=data.serie??serieDe(config!,data.modelo),ambiente=ambienteDe(config!)
  await conflicts(client,company,ambiente,data.modelo,serie,data.numero_inicial,fim)
  return (await client.query(`INSERT INTO erp.inutilizacoes_nfe(empresa_id,configuracao_fiscal_id,provedor,ambiente,modelo,serie,ano,numero_inicial,numero_final,justificativa,chave_operacao,tentativas,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,$12) RETURNING *`,[company,config!.id,config!.provedor,ambiente,data.modelo,serie,ano,data.numero_inicial,fim,data.justificativa,key,actor])).rows[0] as Row
 })
 if(row.ja_concluida)return {record:await publicRow(company,row.id)}
 const {contexto}=await contextoSefaz(company,'erp.vendas.gerenciar').catch(async error=>{
  // Certificado ausente ou vencido: nada foi enviado, e o pedido não pode ficar "enviando".
  await withTransaction(client=>client.query(`UPDATE erp.inutilizacoes_nfe SET status='falha',mensagem=$3,atualizado_em=now() WHERE empresa_id=$1 AND id=$2`,[company,row.id,String((error as Error).message).slice(0,1000)]))
  throw error
 })
 const result=await emissorDeProdutos(row.provedor).disableNumbers({contexto:{...contexto,ambiente:ambienteDe(row)},modelo:Number(row.modelo) as 55|65,serie:Number(row.serie??1),ano:Number(row.ano),
  inicio:Number(row.numero_inicial),fim:Number(row.numero_final),justificativa:String(row.justificativa)})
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

async function conflicts(client:SQLClient,company:number,ambiente:string,modelo:number,serie:number,inicio:number,fim:number){
 const [note]=(await client.query(`SELECT numero FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo=$2 AND direcao='saida' AND modo_operacao='real' AND ambiente=$6
  AND status IN ('emitida','cancelada','aguardando_retorno') AND numero ~ '^[0-9]{1,9}$' AND numero::bigint BETWEEN $3 AND $4
  AND serie=$5::text LIMIT 1`,[company,modelo===65?'nfce':'nfe',inicio,fim,String(serie),ambiente])).rows as Row[]
 if(note)throw new ErpDomainError('CONFLICT',`O número ${note.numero} dessa faixa já é de uma nota emitida ou em processamento.`,409)
 const [done]=(await client.query(`SELECT numero_inicial,numero_final FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND modelo=$2 AND status='concluida' AND ambiente=$6
  AND serie=$3 AND numero_inicial<=$5 AND numero_final>=$4 LIMIT 1`,[company,modelo,serie,inicio,fim,ambiente])).rows as Row[]
 if(done)throw new ErpDomainError('CONFLICT',`A faixa ${done.numero_inicial} a ${done.numero_final} já foi inutilizada.`,409)
}
