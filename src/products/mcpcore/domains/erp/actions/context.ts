import { runQuery } from '@/lib/postgres'
import type { Proposal } from '../schemas/actionContracts'

// Contexto só para o card da prévia: nomes no lugar de IDs e um resumo do documento que a operação afeta.
// Não valida nada (isso é de references.ts e operations.ts) e falha em silêncio: sem contexto o card mostra os IDs.
const nameTables:Record<string,string>={conta_financeira_id:'contas_financeiras',conta_origem_id:'contas_financeiras',conta_destino_id:'contas_financeiras',
  categoria_id:'categorias',categoria_pai_id:'categorias',centro_custo_id:'centros_custo',produto_id:'produtos',servico_id:'servicos',local_estoque_id:'locais_estoque',
  metodo_pagamento_id:'metodos_pagamento',tabela_preco_id:'tabelas_preco',cliente_id:'entidades',fornecedor_id:'entidades',vendedor_id:'entidades',responsavel_id:'entidades',transportadora_id:'entidades'}
const sales=['confirmar_venda','cancelar_venda','atender_venda','converter_orcamento','devolucao_venda','enviar_orcamento','aprovar_orcamento','recusar_orcamento','cancelar_orcamento','arquivar_pdf_orcamento']
const purchases=['confirmar_compra','cancelar_compra','receber_compra','devolver_compra']
const orders=['aprovar_ordem_servico','iniciar_ordem_servico','concluir_ordem_servico','cancelar_ordem_servico','gerar_orcamento_os','gerar_venda_os','arquivar_pdf_ordem_servico']
const contracts=['suspender_contrato','retomar_contrato','encerrar_contrato']
type Row=Record<string,unknown>
export type ProposalDocument={rotulo:string;numero:string|null;participante:string|null;participante_tipo:'cliente'|'fornecedor'|null;status:string|null;data:string|null;
  vencimento:string|null;parcelas:number;total:number|null;subtotal?:number|null;desconto?:number|null;saldo?:number|null;itens:{descricao:string;quantidade:number;total:number|null}[];itens_total:number;descricao?:string|null}
const iso=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):value?String(value).slice(0,10):null
const num=(value:unknown)=>value===null||value===undefined||value===''?null:Number(value)
const text=(value:unknown)=>value===null||value===undefined||value===''?null:String(value)

async function names(tenantId:number,data:Row){
  const result:Record<string,string>={}
  for(const [field,table] of Object.entries(nameTables)){
    const id=Number(data[field]);if(!Number.isSafeInteger(id)||id<=0)continue
    const [row]=await runQuery<{nome:string}>(`SELECT nome FROM erp.${table} WHERE empresa_id=$1 AND id=$2`,[tenantId,id])
    if(row?.nome)result[field]=row.nome
  }
  return result
}
// Desconto total do documento (itens + cabeçalho), para a prévia não parecer sem desconto.
async function discounts(tenantId:number,table:string,foreign:string,id:number){
  if(table!=='compras_itens'&&table!=='vendas_itens')return {}
  const [row]=await runQuery<Row>(`SELECT d.total,d.frete,(SELECT sum(i.quantidade*i.valor_unitario) FROM erp.${table} i WHERE i.empresa_id=d.empresa_id AND i.${foreign}=d.id AND i.excluido_em IS NULL) AS bruto,
      (SELECT sum(i.total) FROM erp.${table} i WHERE i.empresa_id=d.empresa_id AND i.${foreign}=d.id AND i.excluido_em IS NULL) AS itens,d.subtotal,d.desconto${table==='vendas_itens'?',d.tipo_desconto':''}
    FROM erp.${table==='compras_itens'?'compras':'vendas'} d WHERE d.empresa_id=$1 AND d.id=$2`,[tenantId,id])
  if(!row)return {}
  const header=row.tipo_desconto==='percentual'?Number(row.itens||0)*Number(row.desconto||0)/100:Number(row.desconto||0)
  const desconto=Math.round((Number(row.bruto||0)-Number(row.itens||0)+header)*100)/100
  return desconto>0?{subtotal:Math.round(Number(row.bruto)*100)/100,desconto}:{}
}
async function items(tenantId:number,table:string,foreign:string,id:number){
  const rows=await runQuery<Row>(`SELECT descricao,quantidade,total,count(*) OVER() AS quantos FROM erp.${table} WHERE empresa_id=$1 AND ${foreign}=$2 AND excluido_em IS NULL ORDER BY id LIMIT 5`,[tenantId,id])
  return {...await discounts(tenantId,table,foreign,id),itens:rows.map(row=>({descricao:String(row.descricao||'Item'),quantidade:Number(row.quantidade||0),total:num(row.total)})),itens_total:Number(rows[0]?.quantos||0)}
}
async function installments(tenantId:number,table:string,foreign:string,id:number){
  const [row]=await runQuery<Row>(`SELECT min(data_vencimento) AS vencimento,count(*) AS parcelas FROM erp.${table} WHERE empresa_id=$1 AND ${foreign}=$2 AND excluido_em IS NULL`,[tenantId,id])
  return {vencimento:iso(row?.vencimento),parcelas:Number(row?.parcelas||0)}
}
async function document(tenantId:number,proposal:Proposal):Promise<ProposalDocument|null>{
  const data=proposal.dados as Row,id=Number(data.registro_id)
  if(!Number.isSafeInteger(id)||id<=0)return null
  if(sales.includes(proposal.tipo)){
    const [row]=await runQuery<Row>(`SELECT v.numero,v.tipo_documento,v.status,v.data_venda,v.total,c.nome AS participante FROM erp.vendas v LEFT JOIN erp.entidades c ON c.empresa_id=v.empresa_id AND c.id=v.cliente_id WHERE v.empresa_id=$1 AND v.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:row.tipo_documento==='orcamento'?'Orçamento':'Venda',numero:text(row.numero),participante:text(row.participante),participante_tipo:'cliente',status:text(row.status),data:iso(row.data_venda),total:num(row.total),
      ...await installments(tenantId,'vendas_recebimentos_previstos','venda_id',id),...await items(tenantId,'vendas_itens','venda_id',id)}
  }
  if(purchases.includes(proposal.tipo)){
    const [row]=await runQuery<Row>(`SELECT p.numero,p.status,p.data_compra,p.total,f.nome AS participante FROM erp.compras p LEFT JOIN erp.entidades f ON f.empresa_id=p.empresa_id AND f.id=p.fornecedor_id WHERE p.empresa_id=$1 AND p.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:'Compra',numero:text(row.numero),participante:text(row.participante),participante_tipo:'fornecedor',status:text(row.status),data:iso(row.data_compra),total:num(row.total),
      ...await installments(tenantId,'compras_parcelas_previstas','compra_id',id),...await items(tenantId,'compras_itens','compra_id',id)}
  }
  if(orders.includes(proposal.tipo)){
    const [row]=await runQuery<Row>(`SELECT o.numero,o.status,o.data_inicio,o.previsao_entrega,o.total,o.equipamento,c.nome AS participante FROM erp.ordens_servico o LEFT JOIN erp.entidades c ON c.empresa_id=o.empresa_id AND c.id=o.cliente_id WHERE o.empresa_id=$1 AND o.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:'Ordem de serviço',numero:text(row.numero),participante:text(row.participante),participante_tipo:'cliente',status:text(row.status),data:iso(row.data_inicio),total:num(row.total),
      vencimento:null,parcelas:0,descricao:text(row.equipamento),...await items(tenantId,'ordens_servico_itens','ordem_servico_id',id)}
  }
  if(contracts.includes(proposal.tipo)){
    const [row]=await runQuery<Row>(`SELECT k.numero,k.descricao,k.status,k.data_inicio,k.periodicidade,c.nome AS participante FROM erp.contratos_vendas k LEFT JOIN erp.entidades c ON c.empresa_id=k.empresa_id AND c.id=k.cliente_id WHERE k.empresa_id=$1 AND k.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:'Contrato',numero:text(row.numero),participante:text(row.participante),participante_tipo:'cliente',status:text(row.status),data:iso(row.data_inicio),total:null,vencimento:null,parcelas:0,itens:[],itens_total:0,descricao:text(row.descricao)}
  }
  if(proposal.tipo==='pagar_parcela'||proposal.tipo==='receber_parcela'){
    const side=proposal.tipo==='pagar_parcela'?'pagar':'receber',party=side==='pagar'?'fornecedor':'cliente'
    const [row]=await runQuery<Row>(`SELECT p.numero_parcela,p.status,p.data_vencimento,p.valor,coalesce(p.valor_pago,0) AS valor_pago,t.descricao,t.numero_documento,e.nome AS participante,(SELECT count(*) FROM erp.contas_${side}_parcelas x WHERE x.empresa_id=p.empresa_id AND x.conta_${side}_id=p.conta_${side}_id AND x.excluido_em IS NULL) AS parcelas
      FROM erp.contas_${side}_parcelas p JOIN erp.contas_${side} t ON t.empresa_id=p.empresa_id AND t.id=p.conta_${side}_id LEFT JOIN erp.entidades e ON e.empresa_id=t.empresa_id AND e.id=t.${party}_id WHERE p.empresa_id=$1 AND p.id=$2`,[tenantId,id])
    if(!row)return null
    const total=num(row.valor)
    return {rotulo:'Parcela '+String(row.numero_parcela||1)+(Number(row.parcelas)>1?' de '+String(row.parcelas):''),numero:text(row.numero_documento),participante:text(row.participante),participante_tipo:party,status:text(row.status),data:null,
      vencimento:iso(row.data_vencimento),parcelas:0,total,saldo:total===null?null:Math.round((total-Number(row.valor_pago))*100)/100,itens:[],itens_total:0,descricao:text(row.descricao)}
  }
  if(proposal.tipo==='estornar_pagamento'){
    const [row]=await runQuery<Row>(`SELECT g.valor,g.data_pagamento,g.tipo,f.nome AS conta,coalesce(tp.descricao,tr.descricao) AS descricao,coalesce(ep.nome,er.nome) AS participante,CASE WHEN g.conta_pagar_parcela_id IS NOT NULL THEN 'fornecedor' ELSE 'cliente' END AS papel
      FROM erp.pagamentos g LEFT JOIN erp.contas_financeiras f ON f.empresa_id=g.empresa_id AND f.id=g.conta_financeira_id
      LEFT JOIN erp.contas_pagar_parcelas pp ON pp.empresa_id=g.empresa_id AND pp.id=g.conta_pagar_parcela_id LEFT JOIN erp.contas_pagar tp ON tp.empresa_id=pp.empresa_id AND tp.id=pp.conta_pagar_id LEFT JOIN erp.entidades ep ON ep.empresa_id=tp.empresa_id AND ep.id=tp.fornecedor_id
      LEFT JOIN erp.contas_receber_parcelas rp ON rp.empresa_id=g.empresa_id AND rp.id=g.conta_receber_parcela_id LEFT JOIN erp.contas_receber tr ON tr.empresa_id=rp.empresa_id AND tr.id=rp.conta_receber_id LEFT JOIN erp.entidades er ON er.empresa_id=tr.empresa_id AND er.id=tr.cliente_id
      WHERE g.empresa_id=$1 AND g.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:row.papel==='fornecedor'?'Pagamento':'Recebimento',numero:null,participante:text(row.participante),participante_tipo:row.papel==='fornecedor'?'fornecedor':'cliente',status:null,data:iso(row.data_pagamento),
      vencimento:null,parcelas:0,total:num(row.valor),itens:[],itens_total:0,descricao:[text(row.descricao),text(row.conta)].filter(Boolean).join(' · ')||null}
  }
  if(proposal.tipo==='efetivar_conta_pagar'||proposal.tipo==='efetivar_conta_receber'){
    const side=proposal.tipo.endsWith('pagar')?'pagar':'receber',party=side==='pagar'?'fornecedor':'cliente'
    const [row]=await runQuery<Row>(`SELECT t.descricao,t.numero_documento,t.status,t.valor_total,e.nome AS participante FROM erp.contas_${side} t LEFT JOIN erp.entidades e ON e.empresa_id=t.empresa_id AND e.id=t.${party}_id WHERE t.empresa_id=$1 AND t.id=$2`,[tenantId,id])
    if(!row)return null
    return {rotulo:side==='pagar'?'Conta a pagar':'Conta a receber',numero:text(row.numero_documento),participante:text(row.participante),participante_tipo:party,status:text(row.status),data:null,total:num(row.valor_total),
      ...await installments(tenantId,`contas_${side}_parcelas`,`conta_${side}_id`,id),itens:[],itens_total:0,descricao:text(row.descricao)}
  }
  return null
}
export async function proposalContext(tenantId:number,proposal:Proposal){
  const [nomes,documento]=await Promise.all([names(tenantId,proposal.dados as Row).catch(()=>({})),document(tenantId,proposal).catch(()=>null)])
  return {nomes,...(documento?{documento}:{})}
}
