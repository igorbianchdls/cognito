import { erpListOrder } from '@/products/erp/shared/readQueries'
import { getCustomerCreditSummary } from '../vendas/commercialRules'
import { ERP_TODAY_SQL } from '@/products/erp/server/core/businessDate'
import { runQuery, type SQLClient } from '@/lib/postgres'
import { financialCompositionSql, getErpEntityRecord } from '@/products/erp/server/core/repository'
import { financialCompositionBulkSql, returnedAmountSql } from '@/products/erp/server/financeiro/financialComposition'
import { EM_ABERTO_SQL } from './repositoryCore'
import { ErpDomainError } from '../../shared/erpErrors'
import type { ErpReadPageQuery as PageQuery } from '../../shared/readQueries'

// Identificadores SQL vêm exclusivamente destas uniões, nunca de argumentos livres.
// 'todas': leitura de todas as parcelas da empresa (totais, painéis); 'poucas': uma ou algumas parcelas.
export function financialRows(side: 'pagar'|'receber', leitura: 'todas'|'poucas' = 'poucas') {
  const party = side === 'pagar' ? 'fornecedor' : 'cliente'
  return `SELECT parcelas.id, contas.id AS conta_id, contas.descricao, contas.numero_documento,
    entidades.nome AS ${party}, parcelas.numero_parcela AS parcela, parcelas.data_vencimento AS vencimento,
    composicao.valor, ${side==='receber'?`composicao.dinheiro-${returnedAmountSql()} AS valor_pago, ${returnedAmountSql()} AS valor_devolvido`:'composicao.dinheiro AS valor_pago, 0::numeric AS valor_devolvido'}, composicao.credito, composicao.transferido AS renegociado, composicao.saldo,
    (contas.tipo_lancamento IS NOT DISTINCT FROM 'previsao') AS previsao,
    CASE WHEN contas.status='cancelado' OR parcelas.status='cancelado' THEN 'cancelado'
      WHEN composicao.transferido>0 THEN 'renegociado' WHEN composicao.saldo=0 THEN 'pago'
      WHEN parcelas.data_vencimento<${ERP_TODAY_SQL} THEN 'vencido'
      WHEN composicao.dinheiro+composicao.credito>0 THEN 'parcial' ELSE parcelas.status END AS status,
    concat_ws(' ',contas.descricao,contas.numero_documento,entidades.nome,contas.status${side==='pagar'?',contas.origem':''}) AS searchable
    FROM erp.contas_${side} contas JOIN erp.contas_${side}_parcelas parcelas
      ON parcelas.empresa_id=contas.empresa_id AND parcelas.conta_${side}_id=contas.id AND parcelas.excluido_em IS NULL
    JOIN erp.entidades entidades ON entidades.empresa_id=contas.empresa_id AND entidades.id=contas.${party}_id
    ${leitura==='todas'?financialCompositionBulkSql(side):financialCompositionSql(side)} WHERE contas.empresa_id=$1 AND contas.excluido_em IS NULL`
}
function filtered(params:unknown[], input:PageQuery, dateColumn:string) {
  let sql=' WHERE true'
  if(input.query?.trim()) sql+=` AND searchable ILIKE $${params.push('%'+input.query.trim()+'%')}`
  if(input.filters?.status==='pendente'&&dateColumn==='vencimento') sql+=` AND ${EM_ABERTO_SQL}`
  else if(input.filters?.status) sql+=` AND status=$${params.push(input.filters.status)}`
  // CR-71: previsão com a data passada não é conta vencida.
  if(input.filters?.status==='vencido'&&dateColumn==='vencimento') sql+=' AND NOT previsao'
  if(input.filters?.situacao) sql+=` AND situacao=$${params.push(input.filters.situacao)}`
  const start=input.filters?.vencimento_inicio || input.filters?.inicio
  const end=input.filters?.vencimento_fim || input.filters?.fim
  if(start) sql+=` AND ${dateColumn}>=$${params.push(start)}::date`
  if(end) sql+=` AND ${dateColumn}<=$${params.push(end)}::date`
  return sql
}
export async function financialSummary(tenantId:number, side:'pagar'|'receber', input:PageQuery) {
  const params:unknown[]=[tenantId], where=filtered(params,input,'vencimento')
  const [row]=await runQuery(`WITH rows AS (${financialRows(side,'todas')}), filtered AS (SELECT * FROM rows ${where})
    SELECT ${ERP_TODAY_SQL}::text AS referencia, count(*)::int AS quantidade,
      COALESCE(sum(saldo) FILTER (WHERE NOT previsao AND status NOT IN ('cancelado','renegociado','pago')),0) AS em_aberto,
      COALESCE(sum(saldo) FILTER (WHERE NOT previsao AND status='vencido'),0) AS vencidas,
      COALESCE(sum(saldo) FILTER (WHERE NOT previsao AND vencimento>=${ERP_TODAY_SQL} AND vencimento<=${ERP_TODAY_SQL}+7 AND status NOT IN ('cancelado','renegociado','pago')),0) AS vence_em_7_dias,
      COALESCE(sum(saldo) FILTER (WHERE previsao AND status NOT IN ('cancelado','renegociado','pago')),0) AS previsoes,
      COALESCE(sum(valor) FILTER (WHERE NOT previsao),0) AS valor_total FROM filtered`,params)
  return row
}
export async function installmentDetails(tenantId:number, side:'pagar'|'receber', id:number) {
  const [raw]=await runQuery(`WITH rows AS (${financialRows(side)}) SELECT * FROM rows WHERE id=$2`,[tenantId,id])
  if(!raw)throw new ErpDomainError('NOT_FOUND','Parcela não disponível nesta empresa.',404)
  const record={...raw}; delete record.searchable; delete record.previsao
  // Conta sugerida para registrar a baixa: a da parcela ou a padrão da empresa.
  const [account]=await runQuery(`SELECT f.id::text,f.nome FROM erp.contas_financeiras f WHERE f.empresa_id=$1 AND f.ativo AND f.excluido_em IS NULL AND (f.id=(SELECT p.conta_financeira_id FROM erp.contas_${side}_parcelas p WHERE p.empresa_id=$1 AND p.id=$2) OR f.padrao) ORDER BY (f.id=(SELECT p.conta_financeira_id FROM erp.contas_${side}_parcelas p WHERE p.empresa_id=$1 AND p.id=$2)) DESC NULLS LAST,f.padrao DESC LIMIT 1`,[tenantId,id])
  Object.assign(record,{lado:side,conta_financeira_sugerida:account||null})
  const history=await runQuery(`SELECT pagamentos.id::text, pagamentos.data_pagamento, pagamentos.valor,
    pagamentos.valor_liquido, pagamentos.estornado_em, pagamentos.estorno_de_pagamento_id::text, financeiras.nome AS conta_financeira
    FROM erp.pagamentos pagamentos LEFT JOIN erp.contas_financeiras financeiras
      ON financeiras.empresa_id=pagamentos.empresa_id AND financeiras.id=pagamentos.conta_financeira_id
    WHERE pagamentos.empresa_id=$1 AND pagamentos.conta_${side}_parcela_id=$2 AND pagamentos.excluido_em IS NULL
    ORDER BY pagamentos.id DESC LIMIT 101`,[tenantId,id])
  return {record,history:history.slice(0,100),historyTruncated:history.length>100}
}
export async function registrationDetails(tenantId:number, type:'clientes'|'fornecedores'|'vendedores'|'produtos'|'servicos'|'categorias'|'contas-financeiras', id:number) {
  const record=await getErpEntityRecord({tenantId,entityId:type,id})
  const allowed=['id','nome','tipo','status','versao','documento','email','telefone','cidade','sku','codigo','categoria','categoria_id','preco','custo','descricao','controla_estoque','controla_lote','controla_serie','estoque_minimo','permite_estoque_negativo','ponto_reposicao','banco','agencia','conta','digito','saldo_inicial','data_saldo_inicial','padrao','codigo_tributacao_nacional','codigo_servico_municipal','codigo_nbs','ibscbs_cst','ibscbs_classificacao','ibscbs_indicador_operacao','ncm','cest','origem','cfop','cst_icms','csosn','aliquota_icms','reducao_base_icms','codigo_beneficio_fiscal','cst_pis_cofins','codigo_atividade_simples','limite_credito','bloqueio_comercial','bloqueio_motivo','tabela_preco_id','categoria_pai_id','dre_grupo_id','dre_grupo_codigo','fora_dre']
  const selected=Object.fromEntries(allowed.filter(k=>record[k]!==undefined).map(k=>[k,record[k]]))
  // Cliente: resumo de crédito (em aberto, vencido, limite, disponível) para quem vende, sem expor os títulos.
  if(type==='clientes'){const credito=await getCustomerCreditSummary(tenantId,id);if(credito)Object.assign(selected,{credito})}
  return {record:selected}
}
export async function financialTitle(tenantId:number,side:'pagar'|'receber',id:number,client?:Pick<SQLClient,'query'>){
  const query = client ? async (sql:string,params:unknown[]) => (await client.query(sql,params)).rows : runQuery
  const [record]=await query(`SELECT id::text,descricao,numero_documento,valor_total,status,origem,tipo_lancamento,data_competencia,data_emissao,categoria_id::text,centro_custo_id::text,${side==='pagar'?'fornecedor_id':'cliente_id'}::text,observacoes,(SELECT CASE WHEN count(DISTINCT p.conta_financeira_id)=1 AND count(*)=count(p.conta_financeira_id) THEN min(p.conta_financeira_id)::text ELSE NULL END FROM erp.contas_${side}_parcelas p WHERE p.empresa_id=$1 AND p.conta_${side}_id=$2 AND p.excluido_em IS NULL) AS conta_financeira_id FROM erp.contas_${side} WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL`,[tenantId,id])
  if(!record)throw new ErpDomainError('NOT_FOUND','Título não disponível nesta empresa.',404)
  const parts=await query(`WITH rows AS (${financialRows(side)}) SELECT id::text,parcela,vencimento,valor,valor_pago,credito,renegociado,saldo,status FROM rows WHERE conta_id=$2 ORDER BY parcela LIMIT 101`,[tenantId,id])
  const history=await query(`SELECT pagamentos.id::text,pagamentos.data_pagamento,pagamentos.valor,pagamentos.estornado_em,pagamentos.estorno_de_pagamento_id::text
    FROM erp.pagamentos pagamentos JOIN erp.contas_${side}_parcelas parcelas ON parcelas.empresa_id=pagamentos.empresa_id AND parcelas.id=pagamentos.conta_${side}_parcela_id
    WHERE pagamentos.empresa_id=$1 AND parcelas.conta_${side}_id=$2 AND pagamentos.excluido_em IS NULL ORDER BY pagamentos.id DESC LIMIT 101`,[tenantId,id])
  return {record,installments:parts.slice(0,100),installmentsTruncated:parts.length>100,history:history.slice(0,100),historyTruncated:history.length>100}
}
function commercialRows(type:'vendas'|'compras', document?:string, kind?:string) {
  const sale=type==='vendas',date=sale?'data_venda':'data_compra',party=sale?'cliente':'fornecedor'
  return `SELECT documentos.id, documentos.numero, documentos.${date} AS data, documentos.total, documentos.status,
    entidades.nome AS ${party}${sale?', documentos.tipo_documento, documentos.situacao, documentos.validade_em, documentos.atendimento_status, documentos.fiscal_status, (SELECT coalesce(sum(dv.valor_total),0) FROM erp.devolucoes dv WHERE dv.empresa_id=documentos.empresa_id AND dv.venda_id=documentos.id) AS valor_devolvido':", documentos.tipo_movimento, (documentos.metadata ? 'devolucao_fornecedor') AS devolvida"},
    concat_ws(' ',documentos.numero,entidades.nome,documentos.status${sale?'':',documentos.tipo_movimento'}) AS searchable
    FROM erp.${type} documentos JOIN erp.entidades entidades ON entidades.empresa_id=documentos.empresa_id AND entidades.id=documentos.${party}_id
    WHERE documentos.empresa_id=$1 AND documentos.excluido_em IS NULL${sale?(document==='orcamento'?" AND documentos.tipo_documento='orcamento'":" AND documentos.tipo_documento IN ('venda','pedido')"):''}${sale&&(kind==='produto'||kind==='servico')?` AND EXISTS (SELECT 1 FROM erp.vendas_itens itens WHERE itens.empresa_id=documentos.empresa_id AND itens.venda_id=documentos.id AND itens.excluido_em IS NULL AND itens.${kind}_id IS NOT NULL)`:''}`
}
export async function commercialPage(tenantId:number,type:'vendas'|'compras',input:PageQuery) {
  const params:unknown[]=[tenantId],where=filtered(params,input,'data'),order=`${erpListOrder('comercial',input.sort,'data DESC')},id DESC`
  const limit=input.limit,limited=limit!==undefined
  let cte=`WITH rows AS (${commercialRows(type,input.filters?.tipo_documento,input.filters?.tipo_item)}), filtered AS (SELECT * FROM rows ${where})`
  if(limited) {
    if(!Number.isInteger(limit)||limit<1||limit>50)throw new ErpDomainError('VALIDATION_ERROR','O limite deve ser um inteiro de 1 a 50.',400)
    params.push(limit)
    cte+=`, selected AS (SELECT * FROM filtered ORDER BY ${order} LIMIT $${params.length})`
  }
  const source=limited?'selected':'filtered'
  const [aggregate]=await runQuery(`${cte} SELECT count(*)::int AS quantidade,COALESCE(sum(total),0) AS valor_total,
    COALESCE(sum(total) FILTER (WHERE status NOT IN ('rascunho','cancelada')),0) AS valor_confirmado${type==='vendas'?',COALESCE(sum(valor_devolvido),0) AS valor_devolvido':''}${limited?',(SELECT count(*)::int FROM filtered) AS total_disponivel':''} FROM ${source}`,params)
  const {total_disponivel,...summary}=aggregate
  const total=Number(summary.quantidade),local=input.cardPagination&&total<40
  const page=input.cardPagination?(local?1:input.page||1):limited?1:input.page||1
  const pageSize=input.cardPagination?(local?Math.max(total,1):5):limited?limit:input.pageSize||20
  const rows=await runQuery(`${cte} SELECT * FROM ${source} ORDER BY ${order} LIMIT $${params.length+1} OFFSET $${params.length+2}`,
    [...params,pageSize,(page-1)*pageSize])
  return {records:rows.map(row=>{const r={...row};delete r.searchable;delete r.tipo_movimento;return {...r,id:String(r.id),data:r.data instanceof Date?r.data.toISOString().slice(0,10):r.data}}),total,page,pageSize,summary,
    ...(limited?{hasMore:false,selecao:{limite:limit,total_disponivel:Number(total_disponivel)}}:{}),
    ...(input.cardPagination?{hasMore:page*pageSize<total,paginacao:{modo:local?'local':'servidor',por_pagina:5}}:{})}
}
export async function analysis(tenantId:number,type:'vendas'|'compras'|'pagar'|'receber',from:string,to:string) {
  const financial=type==='pagar'||type==='receber',date=financial?'vencimento':'data',amount=financial?'saldo':'total'
  // The period goes inside the materialized rows: balances are computed only for installments due in it.
  const rows=financial?`${financialRows(type,'todas')} AND parcelas.data_vencimento BETWEEN $2::date AND $3::date`:commercialRows(type)
  const valid=financial?"NOT previsao AND status NOT IN ('cancelado','renegociado','pago')":type==='vendas'?"status IN ('confirmada','faturada') AND tipo_documento='venda'":"status IN ('confirmada','parcialmente_recebida','recebida') AND tipo_movimento='compra'"
  const params=[tenantId,from,to]
  // Financial balance expressions are evaluated once, and both totals and months
  // share one scan. Inlining and two separate queries repeated the RLS work.
  const cte=`WITH rows AS ${financial?'MATERIALIZED ':''}(${rows}), filtered AS (SELECT * FROM rows WHERE ${date}>=$2::date AND ${date}<=$3::date AND ${valid})`
  const aggregates=await runQuery(`${cte} SELECT to_char(${date},'YYYY-MM') AS periodo,count(*)::int AS quantidade,
    COALESCE(sum(${amount}),0) AS valor,COALESCE(avg(${amount}),0) AS valor_medio
    FROM filtered GROUP BY GROUPING SETS ((to_char(${date},'YYYY-MM')),()) ORDER BY periodo NULLS FIRST`,params)
  const total=aggregates.find(row=>row.periodo===null)!
  const summary={quantidade:total.quantidade,valor_total:total.valor,valor_medio:total.valor_medio}
  const groups=aggregates.filter(row=>row.periodo!==null).map(row=>({periodo:row.periodo,quantidade:row.quantidade,valor:row.valor}))
  return {tipo:type,inicio:from,fim:to,criterio:financial?'Saldo pendente por vencimento; exclui pagos, cancelados, renegociados e previsões.':'Documentos confirmados por data; exclui rascunhos, cancelados e orçamentos.',summary,records:groups}
}
