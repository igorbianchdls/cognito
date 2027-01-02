import {noteScope} from '@/products/erp/server/fiscal/acesso'
import { createHash } from 'node:crypto'
import { runQuery, type SQLClient } from '@/lib/postgres'
import { updateErpEntityRecord,getErpEntityRecord,confirmErpSale,confirmErpPurchase,cancelErpSale,cancelErpPurchase,returnErpPurchase,
  settleReceivableInstallment,settlePayableInstallment,reverseErpPayment,updateErpSaleDraft,updateErpPurchaseDraft } from '@/products/erp/server/core/repository'
import { getErpTransactionClient } from '@/lib/postgres'
import { archiveRegistration,archiveCommercialDraft,changeManualFinancialTitle } from '@/products/erp/server/core/crudRepository'
import { attendStockForSale } from '@/products/erp/server/estoque/stockRepository'
import { receivePurchaseItems } from '@/products/erp/server/servicos/ordensServicoRepository'
import { convertQuoteToSale,runQuoteAction,runServiceOrderAction,createServiceOrder } from '@/products/erp/server/servicos/ordensServicoRepository'
import { lockCommercialConversion } from '@/products/erp/server/vendas/saleOrigin'
import {serviceOrderCreateSchema} from '@/products/erp/shared/professionalContracts'
import {archiveCommercialDocument} from '@/products/erp/server/vendas/documentos/commercialDocumentRepository'
import { createSaleReturn } from '@/products/erp/server/vendas/returnsRepository'
import { makePayableEffective } from '@/products/erp/server/financeiro/financeRepository'
import { PluginError } from '../../../shared/contracts'
import { purchaseValues,type Proposal } from '../schemas/actionContracts'
import {editServiceInvoice,actOnServiceInvoice} from '@/products/erp/server/fiscal/nfse/serviceInvoiceRepository'
import {serviceInvoiceInputSchema} from '@/products/erp/shared/serviceInvoiceContracts'
import {changeSalesContractState} from '@/products/erp/server/vendas/salesContracts'
import {editSnapshot,type EditSnapshot} from './editSnapshot'

const tables = {receber_compra:'compras',suspender_contrato:'contratos_vendas',retomar_contrato:'contratos_vendas',encerrar_contrato:'contratos_vendas',devolver_compra:'compras',editar_fornecedor:'entidades',editar_vendedor:'entidades',editar_servico:'servicos',editar_categoria:'categorias',editar_conta_financeira:'contas_financeiras',
  editar_ordem_servico:'ordens_servico',aprovar_ordem_servico:'ordens_servico',iniciar_ordem_servico:'ordens_servico',concluir_ordem_servico:'ordens_servico',cancelar_ordem_servico:'ordens_servico',gerar_orcamento_os:'ordens_servico',gerar_venda_os:'ordens_servico',arquivar_pdf_ordem_servico:'ordens_servico',
  enviar_orcamento:'vendas',aprovar_orcamento:'vendas',recusar_orcamento:'vendas',cancelar_orcamento:'vendas',arquivar_pdf_orcamento:'vendas',
  editar_nota_servico:'notas_fiscais',simular_nota_servico:'notas_fiscais',consultar_resultado_nota_servico:'notas_fiscais',cancelar_nota_servico:'notas_fiscais',excluir_nota_servico:'notas_fiscais',
  excluir_cliente:'entidades',excluir_fornecedor:'entidades',excluir_vendedor:'entidades',excluir_produto:'produtos',excluir_servico:'servicos',excluir_categoria:'categorias',excluir_conta_financeira:'contas_financeiras',
  editar_venda:'vendas',editar_orcamento:'vendas',excluir_venda:'vendas',excluir_orcamento:'vendas',editar_compra:'compras',excluir_compra:'compras',
  editar_conta_pagar:'contas_pagar',editar_conta_receber:'contas_receber',efetivar_conta_pagar:'contas_pagar',efetivar_conta_receber:'contas_receber',excluir_conta_pagar:'contas_pagar',excluir_conta_receber:'contas_receber',
  editar_cliente:'entidades',editar_produto:'produtos',confirmar_venda:'vendas',cancelar_venda:'vendas',
  atender_venda:'vendas',converter_orcamento:'vendas',devolucao_venda:'vendas',confirmar_compra:'compras',cancelar_compra:'compras',receber_parcela:'contas_receber_parcelas',
  pagar_parcela:'contas_pagar_parcelas',estornar_pagamento:'pagamentos'} as const
export type OperationSnapshot = {hash:string;registro_id:number;nome:string;status:string|null;valor:string|null;
  parcelas:{numero:unknown;vencimento:unknown;valor:unknown}[];conta_financeira:{id:string;nome:string}|null;campos?:Record<string,unknown>;
  resumo_exclusao?:{data:string|null;data_label:string;participante:{tipo:string;id:string;nome:string|null}|null};edicao?:EditSnapshot}
// The hash must not depend on key order: the preview builds some values in one order (pricing.ts puts
// the preserved fields first) and the confirmation re-reads them through zod, which uses the schema's order.
function canonicalJson(value:unknown):string{
  return JSON.stringify(value,(_key,current)=>current&&typeof current==='object'&&!Array.isArray(current)&&!(current instanceof Date)
    ?Object.fromEntries(Object.keys(current).sort().map(key=>[key,(current as Record<string,unknown>)[key]])):current)
}
export async function operationSnapshot(tenantId:number,proposal:Proposal,client?:SQLClient):Promise<OperationSnapshot|null> {
  if (!('registro_id' in proposal.dados)) return null
  const table=tables[proposal.tipo as keyof typeof tables]
  if(!table)throw new PluginError('INVALID_INPUT','Operação desconhecida.')
  if(client&&['converter_orcamento','gerar_orcamento_os','gerar_venda_os'].includes(proposal.tipo))await lockCommercialConversion(client,tenantId)
  const query=async(sql:string,params:unknown[])=>client ? (await client.query(sql,params)).rows : runQuery<Record<string,unknown>>(sql,params)
  const rows=await query(`SELECT * FROM erp.${table} WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL${table==='notas_fiscais'?await noteScope(client??null,'notas_fiscais'):''}${client?' FOR UPDATE':''}`,[tenantId,proposal.dados.registro_id])
  const row=rows[0]
  if(!row || (proposal.tipo==='editar_cliente' && !row.eh_cliente))throw new PluginError('INVALID_REFERENCE','Registro não disponível nesta empresa.')
  // Repetir não mudaria nada; responder "salvo" daria a entender que algo foi feito agora.
  if(proposal.tipo==='confirmar_venda'&&row.status==='confirmada')throw new PluginError('INVALID_STATE',`A venda ${row.numero||row.id} já está confirmada. Nada a fazer.`,409)
  if(proposal.tipo==='confirmar_compra'&&row.status==='confirmada')throw new PluginError('INVALID_STATE',`A compra ${row.numero||row.id} já está confirmada. Nada a fazer.`,409)
  if(proposal.tipo==='estornar_pagamento'&&(row.estornado_em||row.estorno_de_pagamento_id))throw new PluginError('INVALID_STATE',row.estornado_em?'Este pagamento já foi estornado. Nada a fazer.':'Este lançamento é o próprio estorno de um pagamento e não pode ser estornado.',409)
  const related:unknown[]=[]
  if(table==='ordens_servico'){
    related.push(await query(`SELECT * FROM erp.ordens_servico_itens WHERE empresa_id=$1 AND ordem_servico_id=$2 ORDER BY id${client?' FOR SHARE':''}`,[tenantId,proposal.dados.registro_id]))
    if(row.orcamento_id){
      related.push(await query('SELECT * FROM erp.vendas WHERE empresa_id=$1 AND id=$2',[tenantId,row.orcamento_id]))
      related.push(await query('SELECT * FROM erp.vendas_itens WHERE empresa_id=$1 AND venda_id=$2 ORDER BY id',[tenantId,row.orcamento_id]))
      related.push(await query('SELECT * FROM erp.vendas_recebimentos_previstos WHERE empresa_id=$1 AND venda_id=$2 ORDER BY id',[tenantId,row.orcamento_id]))
    }
  }
  if(table==='entidades'&&('email' in proposal.dados||'telefone' in proposal.dados)){
    // O contato principal entra no estado conferido: mudá-lo depois da prévia exige nova prévia.
    const contact=(await query(`SELECT email,telefone FROM erp.entidades_contatos WHERE empresa_id=$1 AND entidade_id=$2 AND ativo ORDER BY ('comercial'=ANY(principais)) DESC,id LIMIT 1`,[tenantId,proposal.dados.registro_id]))[0]
    related.push(contact||null);Object.assign(row,{email:contact?.email??null,telefone:contact?.telefone??null})
  }
  if(table==='notas_fiscais'){
    if(row.tipo!=='nfse'||row.direcao!=='saida')throw new PluginError('INVALID_REFERENCE','Escolha uma nota de serviço (NFS-e de saída) desta empresa.')
    related.push(await query('SELECT * FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL ORDER BY id',[tenantId,proposal.dados.registro_id]))
    related.push(await query('SELECT * FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[tenantId,proposal.dados.registro_id]))
  }
  const role=proposal.tipo.endsWith('_fornecedor')?'eh_fornecedor':proposal.tipo.endsWith('_vendedor')?'eh_vendedor':proposal.tipo.endsWith('_cliente')?'eh_cliente':null
  if(table==='entidades'&&role&&!row[role])throw new PluginError('INVALID_REFERENCE','Cadastro não possui o papel solicitado.')
  if(table==='vendas'&&proposal.tipo.includes('orcamento')&&row.tipo_documento!=='orcamento')throw new PluginError('INVALID_REFERENCE','O registro não é um orçamento.')
  if(table==='vendas'&&(proposal.tipo==='editar_venda'||proposal.tipo==='excluir_venda')&&row.tipo_documento==='orcamento')throw new PluginError('INVALID_REFERENCE','Use a operação de orçamento para este registro.')
  let parcelas:OperationSnapshot['parcelas']=[],contaFinanceira:OperationSnapshot['conta_financeira']=null
  if(table==='vendas'||table==='compras') {
    const foreign=table==='vendas'?'venda_id':'compra_id'
    related.push(await query(`SELECT * FROM erp.${table}_itens WHERE empresa_id=$1 AND ${foreign}=$2 ORDER BY id${client?' FOR SHARE':''}`,[tenantId,proposal.dados.registro_id]))
    const forecastTable=table==='vendas'?'vendas_recebimentos_previstos':'compras_parcelas_previstas'
    const forecasts=await query(`SELECT * FROM erp.${forecastTable} WHERE empresa_id=$1 AND ${foreign}=$2 AND excluido_em IS NULL ORDER BY numero_parcela,id${client?' FOR SHARE':''}`,[tenantId,proposal.dados.registro_id])
    related.push(forecasts)
    parcelas=forecasts.map(p=>({numero:p.numero_parcela,vencimento:p.data_vencimento,valor:p.valor}))
  }
  if(table==='contas_pagar'||table==='contas_receber'){
    const side=table==='contas_pagar'?'pagar':'receber'
    const parts=await query(`SELECT * FROM erp.${table}_parcelas WHERE empresa_id=$1 AND conta_${side}_id=$2 ORDER BY id${client?' FOR UPDATE':''}`,[tenantId,proposal.dados.registro_id])
    related.push(parts);parcelas=parts.filter(p=>!p.excluido_em).map(p=>({numero:p.numero_parcela,vencimento:p.data_vencimento,valor:p.valor}))
    if(side==='receber')related.push(await query('SELECT * FROM erp.cobrancas WHERE empresa_id=$1 AND conta_receber_parcela_id=ANY($2::bigint[]) ORDER BY id',[tenantId,parts.map(p=>p.id)]))
    for(const movement of ['pagamentos','adiantamentos_aplicacoes','renegociacoes_parcelas'])related.push(await query(`SELECT * FROM erp.${movement} WHERE empresa_id=$1 AND conta_${side}_parcela_id=ANY($2::bigint[]) ORDER BY id`,[tenantId,parts.map(p=>p.id)]))
  }
  if(proposal.tipo==='receber_parcela'||proposal.tipo==='pagar_parcela') {
    const accounts=await query(`SELECT * FROM erp.contas_financeiras WHERE empresa_id=$1 AND id=$2 AND ativo AND excluido_em IS NULL${client?' FOR SHARE':''}`,[tenantId,proposal.dados.conta_financeira_id])
    if(!accounts[0])throw new PluginError('INVALID_REFERENCE','Escolha uma conta financeira ativa desta empresa.')
    related.push(accounts[0])
    if(proposal.dados.metodo_pagamento_id){
      const methods=await query(`SELECT * FROM erp.metodos_pagamento WHERE empresa_id=$1 AND id=$2 AND ativo AND excluido_em IS NULL${client?' FOR SHARE':''}`,[tenantId,proposal.dados.metodo_pagamento_id])
      if(!methods[0])throw new PluginError('INVALID_REFERENCE','Escolha uma forma de pagamento ativa desta empresa (buscar_apoio tipo formas-pagamento).')
      if(proposal.tipo==='receber_parcela'&&methods[0].conta_maquininha_id&&Number(methods[0].conta_maquininha_id)!==Number(accounts[0].id))throw new PluginError('INVALID_REFERENCE','Esta forma é de cartão: o recebimento entra na conta da maquininha. Informe essa conta ou escolha outra forma.')
      related.push(methods[0])
    }
    contaFinanceira={id:String(accounts[0].id),nome:String(accounts[0].nome)}
  }
  let resumoExclusao:OperationSnapshot['resumo_exclusao']
  if(proposal.tipo.startsWith('excluir_')){
    const dateKey=table==='vendas'?'data_venda':table==='compras'?'data_compra':table==='notas_fiscais'?'data_competencia':'data_emissao'
    const date=row[dateKey],partyType=table==='compras'||table==='contas_pagar'?'fornecedor':'cliente'
    const partyId=table==='notas_fiscais'?row.entidade_id:['vendas','compras','contas_pagar','contas_receber'].includes(table)?row[partyType+'_id']:null
    const party=partyId?(await query(`SELECT nome FROM erp.entidades WHERE empresa_id=$1 AND id=$2${client?' FOR SHARE':''}`,[tenantId,partyId]))[0]:null
    resumoExclusao={data:date instanceof Date?date.toISOString().slice(0,10):date?String(date).slice(0,10):null,
      data_label:table==='vendas'?'Data da venda':table==='compras'?'Data da compra':table==='notas_fiscais'?'Competência':'Emissão',
      participante:partyId?{tipo:partyType,id:String(partyId),nome:party?.nome?String(party.nome):null}:null}
    related.push(resumoExclusao)
  }
  const edicao=proposal.tipo.startsWith('editar_')?await editSnapshot({tenantId,kind:proposal.tipo,table,row,values:proposal.dados as Record<string,unknown>,
    items:Array.isArray(related[0])?related[0]:[],parts:table==='vendas'||table==='compras'?Array.isArray(related[1])?related[1]:[]:table==='contas_pagar'||table==='contas_receber'?Array.isArray(related[0])?related[0]:[]:[],
    totals:table==='notas_fiscais'&&Array.isArray(related[1])?related[1][0]||{}:{},query,lock:Boolean(client)}):undefined
  if(edicao)related.push({campos:edicao.campos,referencias:edicao.referencias})
  // O modelo nunca fornece a versao: o servidor captura o estado a ser aprovado.
  const hash=createHash('sha256').update(canonicalJson([row,...related])).digest('hex')
  const mapping:Record<string,string>={preco:'preco_venda',custo:'custo_medio'}
  const campos=Object.fromEntries(Object.keys(proposal.dados).filter(k=>k!=='registro_id').map(k=>[k,k==='parcelas'?parcelas.map(p=>({data_vencimento:p.vencimento,valor:p.valor})):k==='itens'&&Array.isArray(related[0])?related[0].filter(i=>!i.excluido_em).map(i=>({tipo:i.servico_id?'servico':'produto',item_id:Number(i.servico_id||i.produto_id),quantidade:Number(i.quantidade),valor_unitario:Number(i.valor_unitario),desconto:Number(i.valor_desconto??i.desconto??0)})):row[k]??row[mapping[k]]??null]))
  if(table==='notas_fiscais'){
    const totals=(related[1] as Record<string,unknown>[])[0]||{}
    Object.assign(campos,{cliente_id:Number(row.entidade_id),observacoes:(row.metadata as Record<string,unknown>)?.observacoes||'',aliquota_iss:Number((related[0] as Record<string,unknown>[])[0]?.aliquota_iss||0),iss_retido:Boolean(totals.iss_retido)})
    if('itens' in campos)campos.itens=(related[0] as Record<string,unknown>[]).map(i=>({tipo:'servico',item_id:Number(i.servico_id),descricao:i.descricao,quantidade:Number(i.quantidade),valor_unitario:Number(i.valor_unitario),desconto:Number(i.valor_desconto??i.desconto??0)}))
  }
  if(edicao)Object.assign(campos,edicao.campos)
  return {hash,registro_id:Number(proposal.dados.registro_id),nome:String(row.nome||row.numero||row.descricao||`Registro ${row.id}`),parcelas,conta_financeira:contaFinanceira,campos,
    ...(resumoExclusao?{resumo_exclusao:resumoExclusao}:{}),
    ...(edicao?{edicao}:{}),
    status:row.status ? String(row.status):resumoExclusao&&typeof row.ativo==='boolean'?(row.ativo?'ativo':'inativo'):null,valor:row.total!==undefined?String(row.total):row.valor_total!==undefined?String(row.valor_total):row.valor!==undefined?String(row.valor):row.preco_venda!==undefined?String(row.preco_venda):resumoExclusao&&row.saldo_inicial!==undefined?String(row.saldo_inicial):null}
}
type Contact={id?:string;nome:string;cargo?:string;email?:string;telefone?:string;whatsapp?:boolean;finalidades:string[];principais:string[]}
async function registrationValues(tenantId:number,kind:Proposal['tipo'],current:Record<string,unknown>){
  const table=tables[kind as keyof typeof tables]
  if(!table)throw new PluginError('INVALID_INPUT','Cadastro desconhecido.')
  const [stored]=await runQuery(`SELECT * FROM erp.${table} WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL`,[tenantId,current.id])
  if(!stored)throw new PluginError('NOT_FOUND','Cadastro indisponível.')
  return {...Object.fromEntries(Object.entries(stored).map(([key,value])=>[key,value instanceof Date?value.toISOString().slice(0,10):value])),...current,
    ...(typeof stored.permite_estoque_negativo==='boolean'?{permite_estoque_negativo:stored.permite_estoque_negativo?'sim':'nao'}:{})}
}
/** Aplica e-mail/telefone ao contato comercial principal (ou cria um), preservando os demais contatos. */
function withContactChanges(current:Record<string,unknown>,changes:Record<string,unknown>):Record<string,unknown> {
  const {email,telefone,...rest}=changes
  if(email===undefined&&telefone===undefined)return {...current,...rest}
  // O registro traz os contatos como texto JSON em contatos_json.
  const raw=current.contatos_json??current.contatos
  const stored=(typeof raw==='string'?JSON.parse(raw):raw||[]) as Contact[]
  const contacts=stored.map(c=>({id:c.id,nome:c.nome,cargo:c.cargo||'',email:c.email||'',telefone:c.telefone||'',whatsapp:Boolean(c.whatsapp),finalidades:c.finalidades,principais:c.principais||[]}))
  const target=contacts.find(c=>c.principais.includes('comercial'))||contacts[0]
  if(target)Object.assign(target,email!==undefined?{email}:{},telefone!==undefined?{telefone}:{})
  else contacts.push({id:undefined,nome:String(rest.nome||current.nome),cargo:'',email:String(email||''),telefone:String(telefone||''),whatsapp:false,finalidades:['comercial'],principais:['comercial']})
  return {...current,...rest,...(email!==undefined?{email}:{}),...(telefone!==undefined?{telefone}:{}),contatos:contacts}
}
export async function executeOperation(tenantId:number,actorId:number,proposal:Proposal,key:string):Promise<string> {
  if(!('registro_id' in proposal.dados))throw new PluginError('INVALID_INPUT','Operação inválida.')
  const id=Number(proposal.dados.registro_id),input={tenantId,actorId,id,idempotencyKey:key}
  const client=getErpTransactionClient()
  const data=proposal.dados as Record<string,unknown>
  if(tables[proposal.tipo as keyof typeof tables]==='ordens_servico'){
    const [current]=await runQuery('SELECT versao FROM erp.ordens_servico WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[tenantId,id]);
    if(!current)throw new PluginError('NOT_FOUND','Ordem não encontrada.',404)
    if(proposal.tipo==='editar_ordem_servico'){
      const {registro_id:_id,...values}=data
      await createServiceOrder({tenantId,actorId,orderId:id,expectedVersion:Number(current.versao),values:serviceOrderCreateSchema.parse(values)})
    }else if(proposal.tipo==='arquivar_pdf_ordem_servico')await archiveCommercialDocument(tenantId,actorId,'ordem_servico',id,Number(current.versao))
    else{
      const actions:Record<string,string>={aprovar_ordem_servico:'aprovar',iniciar_ordem_servico:'iniciar',concluir_ordem_servico:'concluir',cancelar_ordem_servico:'cancelar',gerar_orcamento_os:'gerar_orcamento',gerar_venda_os:'gerar_venda'}
      const result=await runServiceOrderAction({tenantId,actorId,orderId:id,expectedVersion:Number(current.versao),action:actions[proposal.tipo],motivo:data.motivo as string|undefined})
      if(proposal.tipo==='gerar_orcamento_os'||proposal.tipo==='gerar_venda_os')return String(result.id)
    }
    return String(id)
  }
  if(['enviar_orcamento','aprovar_orcamento','recusar_orcamento','cancelar_orcamento','arquivar_pdf_orcamento'].includes(proposal.tipo)){
    const [current]=await runQuery('SELECT versao FROM erp.vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[tenantId,id]);
    if(!current)throw new PluginError('NOT_FOUND','Orçamento não encontrado.',404)
    if(proposal.tipo==='arquivar_pdf_orcamento')await archiveCommercialDocument(tenantId,actorId,'orcamento',id,Number(current.versao))
    else await runQuoteAction({tenantId,actorId,quoteId:id,expectedVersion:Number(current.versao),action:proposal.tipo.split('_')[0] as 'enviar'|'aprovar'|'recusar'|'cancelar',motivo:data.motivo as string|undefined})
    return String(id)
  }
  if(proposal.tipo.endsWith('_nota_servico')){
    const current=(await runQuery('SELECT versao FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2',[tenantId,id]))[0]
    if(!current)throw new PluginError('NOT_FOUND','Nota não encontrada.',404)
    if(proposal.tipo==='editar_nota_servico'){
      const {registro_id:_id,...changes}=data
      await editServiceInvoice(tenantId,actorId,id,serviceInvoiceInputSchema.parse(changes),key,Number(current.versao))
    }else{
      const actions:Record<string,'emitir'|'consultar'|'cancelar'|'excluir'>={simular_nota_servico:'emitir',consultar_resultado_nota_servico:'consultar',cancelar_nota_servico:'cancelar',excluir_nota_servico:'excluir'}
      const action=actions[proposal.tipo]
      await actOnServiceInvoice(tenantId,actorId,id,{acao:action,chave_operacao:key,versao:Number(current.versao),cenario:data.cenario as 'sucesso',motivo:data.motivo as string|undefined,codigo_motivo:data.codigo_motivo as '1'|'2'|'9'|undefined})
    }
    return String(id)
  }
  if(proposal.tipo.startsWith('excluir_')){
    if(!client)throw new Error('Exclusão exige transação de aprovação.')
    const entity=proposal.tipo.slice(8),registration={cliente:'clientes',fornecedor:'fornecedores',vendedor:'vendedores',produto:'produtos',servico:'servicos',categoria:'categorias',conta_financeira:'contas-financeiras'} as const
    if(entity in registration)return archiveRegistration(client,tenantId,actorId,registration[entity as keyof typeof registration],id,String(data.motivo))
    if(entity==='conta_pagar'||entity==='conta_receber')return changeManualFinancialTitle(client,tenantId,actorId,entity==='conta_pagar'?'pagar':'receber',id,data,true)
    return archiveCommercialDraft(client,tenantId,actorId,entity==='compra'?'compras':'vendas',id,String(data.motivo))
  }
  if(proposal.tipo==='efetivar_conta_pagar'||proposal.tipo==='efetivar_conta_receber'){
    await makePayableEffective({tenantId,actorId,payableId:id,side:proposal.tipo==='efetivar_conta_receber'?'receber':'pagar'})
    return String(id)
  }
  if(proposal.tipo==='editar_conta_pagar'||proposal.tipo==='editar_conta_receber'){
    if(!client)throw new Error('Edição exige transação de aprovação.')
    return changeManualFinancialTitle(client,tenantId,actorId,proposal.tipo==='editar_conta_pagar'?'pagar':'receber',id,data)
  }
  if(['editar_venda','editar_orcamento','editar_compra'].includes(proposal.tipo)){
    const sale=proposal.tipo!=='editar_compra',table=sale?'vendas':'compras'
    const schedule=await runQuery(`SELECT id FROM erp.${sale?'vendas_recebimentos_previstos':'compras_parcelas_previstas'} WHERE empresa_id=$1 AND ${sale?'venda_id':'compra_id'}=$2 AND excluido_em IS NULL LIMIT 2`,[tenantId,id])
    if(!sale&&schedule.length>1)throw new PluginError('INVALID_STATE','Compra com várias parcelas exige edição no ERP para preservar a condição de pagamento.');
    const [current]=await runQuery(`SELECT * FROM erp.${table} WHERE empresa_id=$1 AND id=$2`,[tenantId,id])
    if(!sale&&['desconto','frete','seguro','outras_despesas','impostos_retidos'].some(field=>Number(current[field]||0)!==0))throw new PluginError('INVALID_STATE','Compra com descontos ou despesas no cabeçalho exige edição no ERP.');
    const {registro_id:_id,...changes}=data
    const preserved=Object.fromEntries(Object.entries(current).map(([key,value])=>[key,value instanceof Date?value.toISOString().slice(0,10):value]))
    delete preserved.chave_idempotencia
    const values={...preserved,...changes}
    if(sale)await updateErpSaleDraft({...input,expectedVersion:Number(current.versao),values:{...values,tipo_documento:proposal.tipo==='editar_orcamento'?'orcamento':'venda'}})
    else await updateErpPurchaseDraft({...input,expectedVersion:Number(current.versao),values:{...purchaseValues(values),tipo_movimento:'cotacao',gera_financeiro:current.gera_financeiro}})
    return String(id)
  }
  const registrationEdit={editar_fornecedor:'fornecedores',editar_vendedor:'vendedores',editar_servico:'servicos',editar_categoria:'categorias',editar_conta_financeira:'contas-financeiras'} as const
  if(proposal.tipo in registrationEdit){
    const entityId=registrationEdit[proposal.tipo as keyof typeof registrationEdit],current=await getErpEntityRecord({tenantId,entityId,id}),{registro_id:_id,...changes}=data
    await updateErpEntityRecord({...input,entityId,expectedVersion:Number(current.versao),values:withContactChanges(await registrationValues(tenantId,proposal.tipo,current),changes)});return String(id)
  }
  switch(proposal.tipo) {
    case 'suspender_contrato': case 'retomar_contrato': case 'encerrar_contrato': {
      const [current]=await runQuery('SELECT versao FROM erp.contratos_vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[tenantId,id]);
      if(!current)throw new PluginError('NOT_FOUND','Contrato não encontrado.',404)
      await changeSalesContractState({tenantId,actorId,id,expectedVersion:Number(current.versao),action:proposal.tipo==='suspender_contrato'?'suspender':proposal.tipo==='retomar_contrato'?'retomar':'encerrar',motivo:proposal.dados.motivo});break
    }
    case 'devolver_compra': {
      const [current]=await runQuery('SELECT versao FROM erp.compras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[tenantId,id]);
      if(!current)throw new PluginError('NOT_FOUND','Compra não encontrada.',404)
      await returnErpPurchase({...input,expectedVersion:Number(current.versao),motivo:proposal.dados.motivo,itens:proposal.dados.itens});break
    }
    case 'editar_cliente': case 'editar_produto': {
      const entityId=proposal.tipo==='editar_cliente'?'clientes':'produtos'
      const current=await getErpEntityRecord({tenantId,entityId,id})
      if(!current)throw new PluginError('NOT_FOUND','Registro indisponível.',404)
      const {registro_id,...changes}=proposal.dados
      await updateErpEntityRecord({...input,entityId,expectedVersion:Number(current.versao),values:withContactChanges(await registrationValues(tenantId,proposal.tipo,current),changes)})
      break
    }
    case 'confirmar_venda': await confirmErpSale({tenantId,actorId,saleId:id,creditOverrideReason:proposal.dados.liberar_credito_motivo,entregarDepois:proposal.dados.entregar_depois});break
    case 'cancelar_venda': await cancelErpSale({...input,reason:proposal.dados.motivo,somenteRestante:proposal.dados.somente_restante});break
    case 'confirmar_compra': await confirmErpPurchase(input);break
    case 'receber_compra': {
      const {itens,data:date,observacoes}=proposal.dados
      await receivePurchaseItems({tenantId,actorId,purchaseId:id,idempotencyKey:key,values:{items:itens.map(item=>({...item,local_estoque_id:item.local_estoque_id??null})),data:date,observacoes}})
      break
    }
    case 'cancelar_compra': await cancelErpPurchase({...input,somenteRestante:proposal.dados.somente_restante});break
    case 'atender_venda': await attendStockForSale({tenantId,actorId,saleId:id});break
    case 'converter_orcamento': {
      // A venda criada é o registro resultante; repetir a conversão reaproveita a mesma venda.
      const [quote]=await runQuery('SELECT versao FROM erp.vendas WHERE empresa_id=$1 AND id=$2',[tenantId,id])
      if(!quote)throw new PluginError('NOT_FOUND','Orçamento não encontrado.',404)
      const converted=await convertQuoteToSale({tenantId,actorId,quoteId:id,expectedVersion:Number(quote.versao)})
      return String(converted.sale.id)
    }
    case 'devolucao_venda': {
      const {registro_id:_sale,valor_estimado:_estimate,...values}=proposal.dados
      const created=await createSaleReturn({tenantId,actorId,saleId:id,idempotencyKey:key,values})
      return String(created.record.id)
    }
    case 'receber_parcela': await settleReceivableInstallment({...input,values:proposal.dados});break
    case 'pagar_parcela': await settlePayableInstallment({...input,values:proposal.dados});break
    case 'estornar_pagamento': await reverseErpPayment({...input,reason:proposal.dados.motivo});break
    default:throw new PluginError('INVALID_INPUT','Operação inválida.')
  }
  return String(id)
}
