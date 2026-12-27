// Cadastro das regras fiscais (cenários) da NF-e. A escolha da regra por item fica em fiscalRules.ts.
import {runQuery,withTransaction} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {fiscalRuleSchema,type FiscalRuleInput} from '../../../shared/fiscalRuleContracts'
import {FISCAL_RULE_TEMPLATES} from './fiscalRules'

type Row=Record<string,unknown>
const RATES=['aliquota_icms','reducao_base_icms','st_mva','st_aliquota','st_reducao_bc','aliquota_icms_uf_destino','aliquota_interestadual','fcp_uf_destino','ipi_aliquota','aliquota_pis','aliquota_cofins']
const FIELDS=['nome','ativo','prioridade','operacao','destino','uf_destino','contribuinte','ncm_prefixo','produto_id','natureza_operacao','cfop','cst_icms','csosn','aliquota_icms','reducao_base_icms','codigo_beneficio_fiscal',
 'st_mva','st_aliquota','st_reducao_bc','difal','aliquota_icms_uf_destino','aliquota_interestadual','fcp_uf_destino','ipi_cst','ipi_enquadramento','ipi_aliquota',
 'cst_pis','aliquota_pis','cst_cofins','aliquota_cofins','ibscbs_cst','ibscbs_classificacao','informacoes_complementares'] as const
function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}
const publicRule=(row:Row)=>({...row,id:String(row.id),produto_id:row.produto_id?String(row.produto_id):null,...Object.fromEntries(RATES.map(key=>[key,row[key]==null?null:Number(row[key])]))})

export async function listFiscalRules(company:number){
 context(company)
 const rows=await runQuery<Row>(`SELECT r.*,p.nome AS produto_nome FROM erp.regras_fiscais r LEFT JOIN erp.produtos p ON p.empresa_id=r.empresa_id AND p.id=r.produto_id
  WHERE r.empresa_id=$1 AND r.excluido_em IS NULL ORDER BY r.operacao,r.prioridade,r.id`,[company])
 return {records:rows.map(publicRule),modelos:FISCAL_RULE_TEMPLATES}
}

/** Cria (sem id) ou altera a regra; a alteração confere a versão. */
export async function saveFiscalRule(company:number,actor:number,input:FiscalRuleInput,id?:number,versao?:number){
 context(company,actor)
 const data=fiscalRuleSchema.parse(input)
 const values:Record<string,unknown>={...data,destino:data.destino||null,uf_destino:data.uf_destino||null,contribuinte:data.contribuinte||null,ncm_prefixo:data.ncm_prefixo||null,
  produto_id:data.produto_id??null,natureza_operacao:data.natureza_operacao||null,cfop:data.cfop||null,cst_icms:data.cst_icms||null,csosn:data.csosn||null,codigo_beneficio_fiscal:data.codigo_beneficio_fiscal||null,
  ipi_cst:data.ipi_cst||null,ipi_enquadramento:data.ipi_enquadramento||null,cst_pis:data.cst_pis||null,cst_cofins:data.cst_cofins||null,
  ibscbs_classificacao:data.ibscbs_classificacao||null,ibscbs_cst:data.ibscbs_classificacao?data.ibscbs_classificacao.slice(0,3):null,
  informacoes_complementares:data.informacoes_complementares||null}
 for(const key of RATES)values[key]=values[key]??null
 const params=FIELDS.map(key=>values[key])
 return withTransaction(async client=>{
  if(values.produto_id){
   const product=(await client.query('SELECT id FROM erp.produtos WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[company,values.produto_id])).rows[0]
   if(!product)throw new ErpDomainError('VALIDATION_ERROR','Produto da regra não encontrado.',422)
  }
  if(id===undefined){
   const row=(await client.query(`INSERT INTO erp.regras_fiscais(empresa_id,${FIELDS.join(',')},criado_por,atualizado_por) VALUES($1,${FIELDS.map((_,i)=>`$${i+2}`).join(',')},$${FIELDS.length+2},$${FIELDS.length+2}) RETURNING *`,
    [company,...params,actor])).rows[0] as Row
   return {record:publicRule(row)}
  }
  const row=(await client.query(`UPDATE erp.regras_fiscais SET ${FIELDS.map((key,i)=>`${key}=$${i+3}`).join(',')},versao=versao+1,atualizado_em=now(),atualizado_por=$${FIELDS.length+3}
   WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL AND ($${FIELDS.length+4}::int IS NULL OR versao=$${FIELDS.length+4}) RETURNING *`,[company,id,...params,actor,versao??null])).rows[0] as Row|undefined
  if(!row){
   const exists=(await client.query('SELECT 1 FROM erp.regras_fiscais WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[company,id])).rows[0]
   if(!exists)throw new ErpDomainError('NOT_FOUND','Regra não encontrada.',404)
   throw new ErpDomainError('STALE_VERSION','A regra mudou desde que foi aberta. Abra de novo antes de salvar.',409)
  }
  return {record:publicRule(row)}
 })
}

export async function deleteFiscalRule(company:number,actor:number,id:number){
 context(company,actor)
 const [row]=await runQuery<Row>(`UPDATE erp.regras_fiscais SET excluido_em=now(),ativo=false,versao=versao+1,atualizado_em=now(),atualizado_por=$3 WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL RETURNING id`,[company,id,actor])
 if(!row)throw new ErpDomainError('NOT_FOUND','Regra não encontrada.',404)
 return {id:String(row.id),excluida:true}
}
