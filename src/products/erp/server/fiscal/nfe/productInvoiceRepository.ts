import {createHash} from 'node:crypto'
import {withTransaction,runQuery,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {canonicalRequest} from '../../../shared/commercialContracts'
import type {FiscalProductInvoiceAdapter,FiscalProductInvoiceFile,FiscalProviderResult,FiscalValidation} from '../../../shared/fiscalContracts'
import {productInvoiceActionSchema,productInvoiceCreateSchema,type ProductInvoiceAction,type ProductInvoiceCreate} from '../../../shared/productInvoiceContracts'
import {erpToday} from '../../core/businessDate'
import {getFiscalProvider} from '../providers/registry'
import {providerCredential} from '../credenciais'
import {listOfficialFiles,readOfficialFile,storeOfficialFile,type Finalidade} from '../documentosOficiais'
import {buildNfePayload,type NfeModel} from './nfePayload'

// NF-e (modelo 55) e NFC-e (65) de venda de produtos, sempre por um provedor real (ex.: Notaas). A nota nasce da venda
// confirmada: o ERP monta o pedido a partir da venda e dos cadastros, o provedor numera, assina e transmite à SEFAZ.
// Só notas reais: as NF-e do simulador (dados de demonstração antigos) não aparecem nem bloqueiam a venda.
// O resultado é assíncrono (aviso ou consulta). Em envio incerto, a consulta reenvia o mesmo pedido com a mesma chave
// de idempotência: nunca sai outra nota. Número, chave, protocolo, XML e DANFE ficam no nosso banco e storage.

type Row=Record<string,unknown>
const SIMULATOR='simulador_local'
const fingerprint=(value:unknown)=>createHash('sha256').update(canonicalRequest(value)).digest('hex')
const ambienteOf=(row:Row)=>(row.ambiente==='producao'?'producao':'homologacao') as 'homologacao'|'producao'
const modelOf=(row:Row):NfeModel=>row.tipo==='nfce'?65:55
const snapshotOf=(row:Row)=>(row.integracao_snapshot||{}) as Row
const respostaOf=(row:Row)=>(row.resposta_provedor||{}) as Row
const cancelamentoOf=(row:Row)=>(respostaOf(row).cancelamento||null) as Row|null
const label=(row:Row)=>row.tipo==='nfce'?'NFC-e':'NF-e'
const SALE_STATUS:Record<string,string>={rascunho:'pronta_emissao',aguardando_retorno:'processando',emitida:'emitida',falha:'falha',cancelada:'cancelada'}

function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}
async function query(client:SQLClient,sql:string,params:unknown[]){return (await client.query(getErpDatabaseContext()?.readOnly?sql.replace(/ FOR (SHARE|UPDATE)\b/g,''):sql,params)).rows as Row[]}

async function fiscalConfig(client:SQLClient,company:number){
 return (await query(client,`SELECT id,cnpj,razao_social,nome_fantasia,inscricao_estadual,regime_tributario,ambiente,provedor,endereco_logradouro,endereco_numero,endereco_bairro,
  endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,serie_nfe,natureza_operacao_padrao,ibscbs_cst_padrao,ibscbs_classificacao_padrao,codigo_atividade_simples_padrao,ibscbs_regime_regular,aliquota_cbs,aliquota_ibs_estadual,aliquota_ibs_municipal,aliquota_ibs_simples,aliquota_cbs_simples
  FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company]))[0]||null
}
function adapterOf(provedor:unknown):FiscalProductInvoiceAdapter{
 const provider=provedor&&provedor!==SIMULATOR?getFiscalProvider(String(provedor)):null
 if(!provider?.productInvoices)throw new ErpDomainError('INVALID_STATE','Para emitir NF-e, ligue um provedor fiscal real (ex.: Notaas) em Notas de serviço › Dados fiscais. O simulador não emite NF-e.',409)
 return provider.productInvoices
}
async function credentialFor(client:SQLClient|null,company:number,row:Row){
 const credential=await providerCredential(client,company,row.configuracao_fiscal_id,String(row.provedor))
 if(!credential)throw new ErpDomainError('VALIDATION_ERROR','Configure a chave do provedor fiscal nos dados fiscais da empresa antes de emitir.',422)
 return credential
}

/** Tudo o que a nota precisa da venda: cabeçalho, itens com produto, cliente (endereço normalizado), transportadora e parcelas. */
async function saleData(client:SQLClient,company:number,saleId:number,lock:boolean){
 const sale=(await query(client,`SELECT v.id,v.numero,v.cliente_id,v.status,v.tipo_documento,v.total,v.frete,v.modalidade_frete,v.volumes,v.especie_volumes,v.peso_bruto,v.peso_liquido,
  v.observacoes,v.transportadora_id,m.tipo AS metodo_tipo FROM erp.vendas v LEFT JOIN erp.metodos_pagamento m ON m.empresa_id=v.empresa_id AND m.id=v.metodo_pagamento_id
  WHERE v.empresa_id=$1 AND v.id=$2 AND v.excluido_em IS NULL${lock?' FOR SHARE OF v':''}`,[company,saleId]))[0]
 if(!sale)throw new ErpDomainError('NOT_FOUND','Venda não encontrada nesta empresa.',404)
 const items=await query(client,`SELECT i.id,i.descricao,i.quantidade,i.valor_unitario,i.desconto,i.produto_id,i.servico_id,
  CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'nome',p.nome,'sku',p.sku,'codigo',p.codigo,'codigo_barras',p.codigo_barras,'unidade_medida',p.unidade_medida,
   'ncm',p.ncm,'cest',p.cest,'origem',p.origem,'cfop',p.cfop,'cst_icms',p.cst_icms,'csosn',p.csosn,'aliquota_icms',p.aliquota_icms,'cst_pis_cofins',p.cst_pis_cofins,
   'ibscbs_cst',p.ibscbs_cst,'ibscbs_classificacao',p.ibscbs_classificacao,'codigo_atividade_simples',p.codigo_atividade_simples) END AS produto
  FROM erp.vendas_itens i LEFT JOIN erp.produtos p ON p.empresa_id=i.empresa_id AND p.id=i.produto_id
  WHERE i.empresa_id=$1 AND i.venda_id=$2 AND i.excluido_em IS NULL ORDER BY i.id`,[company,saleId])
 const person=async(id:unknown)=>id?(await query(client,`SELECT c.id,c.nome,c.documento,c.inscricao_estadual,c.indicador_inscricao_estadual,
  coalesce(nullif(ct.email,''),c.email) AS email,coalesce(nullif(ct.telefone,''),c.telefone) AS telefone,
  coalesce(a.cep,c.cep) AS cep,coalesce(a.logradouro,c.logradouro) AS logradouro,coalesce(a.numero,c.numero) AS numero,coalesce(a.complemento,c.complemento) AS complemento,
  coalesce(a.bairro,c.bairro) AS bairro,coalesce(a.cidade,c.cidade) AS cidade,coalesce(a.uf,c.uf) AS uf,a.codigo_municipio
  FROM erp.entidades c
  LEFT JOIN LATERAL (SELECT * FROM erp.entidades_enderecos e WHERE e.empresa_id=c.empresa_id AND e.entidade_id=c.id AND e.ativo ORDER BY ('comercial'=ANY(e.principais)) DESC,('comercial'=ANY(e.finalidades)) DESC,e.id LIMIT 1) a ON true
  LEFT JOIN LATERAL (SELECT email,telefone FROM erp.entidades_contatos k WHERE k.empresa_id=c.empresa_id AND k.entidade_id=c.id AND k.ativo ORDER BY ('comercial'=ANY(k.principais)) DESC,k.id LIMIT 1) ct ON true
  WHERE c.empresa_id=$1 AND c.id=$2`,[company,id]))[0]||null:null
 const [customer,carrier]=await Promise.all([person(sale.cliente_id),person(sale.transportadora_id)])
 // Parcelas combinadas na venda (sempre existem numa venda confirmada; a soma confere com o total).
 const parcels=await query(client,`SELECT p.numero_parcela,p.data_vencimento::text AS vencimento,p.valor,m.tipo AS metodo FROM erp.vendas_recebimentos_previstos p
  LEFT JOIN erp.metodos_pagamento m ON m.empresa_id=p.empresa_id AND m.id=p.metodo_pagamento_id
  WHERE p.empresa_id=$1 AND p.venda_id=$2 AND p.excluido_em IS NULL ORDER BY p.data_vencimento,p.numero_parcela`,[company,saleId])
 return {sale,items,customer:customer||{},carrier,parcels}
}

function build(data:Awaited<ReturnType<typeof saleData>>,config:Row|null,modelo:NfeModel,referencia:string,extra:{natureza_operacao?:string;observacoes?:string}){
 const {sale,items,customer,carrier,parcels}=data
 return buildNfePayload({modelo,referencia,config,customer,carrier,hoje:erpToday(),naturezaOperacao:extra.natureza_operacao,observacoes:extra.observacoes,
  sale:{numero:sale.numero,total:Number(sale.total),frete:Number(sale.frete||0),modalidade_frete:sale.modalidade_frete,volumes:sale.volumes,especie_volumes:sale.especie_volumes,
   peso_bruto:sale.peso_bruto,peso_liquido:sale.peso_liquido,observacoes:sale.observacoes},
  items:items.map(item=>({descricao:String(item.descricao||''),quantidade:Number(item.quantidade),valor_unitario:Number(item.valor_unitario),desconto:Number(item.desconto||0),
   produto:(item.produto||null) as Row|null,servico:Boolean(item.servico_id)})),
  parcels:parcels.map(parcel=>({numero:Number(parcel.numero_parcela),vencimento:String(parcel.vencimento).slice(0,10),valor:Number(parcel.valor),metodo:(parcel.metodo as string|null)??null})),
  paymentMethod:(sale.metodo_tipo as string|null)??null})
}
function assertSale(sale:Row){
 if(sale.tipo_documento!=='venda')throw new ErpDomainError('INVALID_STATE','NF-e só sai de venda (não de orçamento).',409)
 if(sale.status!=='confirmada')throw new ErpDomainError('INVALID_STATE',sale.status==='cancelada'?'A venda está cancelada.':'Confirme a venda antes de emitir a nota.',409)
}
const blocking=(issues:ReturnType<typeof buildNfePayload>['issues'])=>issues.filter(issue=>issue.gravidade==='erro')

function publicRecord(row:Row){
 const resposta=respostaOf(row),cancelamento=cancelamentoOf(row),snapshot=snapshotOf(row),final=['emitida','cancelada'].includes(String(row.status))
 const correcoes=Array.isArray(resposta.correcoes)?resposta.correcoes as Row[]:[]
 return {id:String(row.id),tipo:String(row.tipo),modelo:modelOf(row),numero:row.numero??null,serie:row.serie??null,status:String(row.status),versao:Number(row.versao),
  venda_id:row.venda_id?String(row.venda_id):null,cliente:String((row.destinatario_snapshot as Row)?.nome||''),valor_total:Number(row.valor_total),
  natureza_operacao:row.natureza_operacao??null,chave_acesso:row.chave_acesso??null,protocolo:row.protocolo??null,ambiente:ambienteOf(row),provedor:row.provedor,
  emitida_em:row.emitida_em??null,autorizada_em:row.autorizada_em??null,cancelada_em:row.cancelada_em??null,criado_em:row.criado_em??null,
  erro_codigo:row.erro_codigo??null,erro_mensagem:row.erro_mensagem??null,erros:row.status==='falha'&&Array.isArray(resposta.erros)?resposta.erros:[],
  envio_incerto:snapshot.envio_incerto===true,cancelamento_pendente:cancelamento?.pendente===true,cancelamento_mensagem:(cancelamento?.mensagem as string|undefined)??null,
  correcao_pendente:Boolean(resposta.correcao_pendente),correcoes:correcoes.map(item=>({sequencial:Number(item.sequencial||0),correcao:String(item.correcao||''),protocolo:item.protocolo??null,registrada_em:item.registrada_em??null})),
  qr_code:(resposta.qrCode as string|undefined)??null,
  danfe_url:final?`/api/erp/notas-produto/${row.id}/danfe`:null,xml_url:final?`/api/erp/notas-produto/${row.id}/xml`:null,
  xml_cancelamento_url:row.status==='cancelada'?`/api/erp/notas-produto/${row.id}/xml-cancelamento`:null}
}
async function noteRow(client:SQLClient,company:number,id:number,lock=true){
 const row=(await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL${lock?' FOR UPDATE':''}`,[company,id]))[0]
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 return row
}
async function history(client:SQLClient,company:number,actor:number,row:Row,event:string,previous:unknown,next:unknown,payload:Row={},retornoId?:string){
 await client.query(`INSERT INTO erp.notas_fiscais_eventos(empresa_id,nota_fiscal_id,provedor,evento,status_anterior,status_novo,payload,metadata,criado_por,atualizado_por,processado_em,retorno_id)
  VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'{}'::jsonb,$8,$8,now(),$9)`,[company,row.id,row.provedor,event,previous,next,JSON.stringify(payload),actor,retornoId??null])
}
async function recordOperation(client:SQLClient,company:number,actor:number,row:Row,action:string,key:string,payload:unknown){
 await client.query(`INSERT INTO erp.notas_fiscais_tentativas(empresa_id,nota_fiscal_id,acao,chave_idempotencia,request_hash,provedor,ambiente,referencia_externa,payload_enviado,status,resposta_provedor,concluida_em,criado_por,atualizado_por)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'concluida',$10::jsonb,now(),$11,$11)`,
  [company,row.id,action,key,fingerprint(payload),row.provedor,ambienteOf(row),row.referencia_externa,JSON.stringify({acao:action}),JSON.stringify({status:row.status}),actor])
}
async function replay(client:SQLClient,company:number,actor:number,row:Row,action:string,key:string,payload:unknown){
 const rows=await query(client,`SELECT request_hash,criado_por FROM erp.notas_fiscais_tentativas WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND acao=$3 AND chave_idempotencia=$4 AND numero_tentativa=1`,[company,row.id,action,key])
 if(!rows[0])return false
 if(rows[0].request_hash!==fingerprint(payload)||Number(rows[0].criado_por)!==actor)throw new ErpDomainError('IDEMPOTENCY_CONFLICT','A chave de operação já foi utilizada com outros dados.',409)
 return true
}
async function syncSale(client:SQLClient,company:number,row:Row){
 if(!row.venda_id||row.excluido_em||!SALE_STATUS[String(row.status)])return
 await client.query(`UPDATE erp.vendas SET fiscal_status=$3 WHERE empresa_id=$1 AND id=$2 AND fiscal_status IS DISTINCT FROM $3`,[company,row.venda_id,SALE_STATUS[String(row.status)]])
}
async function children(client:SQLClient,company:number,actor:number,row:Row,data:Awaited<ReturnType<typeof saleData>>,payload:Row){
 await client.query('DELETE FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,row.id])
 await client.query('DELETE FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,row.id])
 const sent=Array.isArray(payload.items)?payload.items as Row[]:[]
 const products=data.items.filter(item=>item.produto&&!item.servico_id)
 let discount=0
 for(const [index,item] of products.entries()){
  const line=sent[index]||{},product=(item.produto||{}) as Row
  discount+=Number(line.desconto||0)
  await client.query(`INSERT INTO erp.notas_fiscais_itens(empresa_id,nota_fiscal_id,tipo_item,produto_id,venda_item_id,numero_item,codigo_item,unidade,descricao,quantidade,valor_unitario,valor_total,desconto,
   ncm,cfop,cst,csosn,origem,cest,payload_item,tributos,metadata,criado_por,atualizado_por)
   VALUES($1,$2,'produto',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,'{}'::jsonb,$21,$21)`,
   [company,row.id,item.produto_id,item.id,index+1,line.codigo??product.sku??null,line.unidade??'UN',line.descricao??item.descricao,Number(item.quantidade),Number(item.valor_unitario),
    Number(line.valorTotal??0),Number(line.desconto||0),line.ncm??null,line.cfop??null,line.cst??null,line.csosn??null,line.origem==null?null:String(line.origem),line.cest??null,
    JSON.stringify(line),JSON.stringify(line.ibscbs?{ibscbs:line.ibscbs}:{}),actor])
 }
 await client.query(`INSERT INTO erp.notas_fiscais_totais(empresa_id,nota_fiscal_id,desconto,frete,valor_liquido,metadata,criado_por,atualizado_por)
  VALUES($1,$2,$3,$4,$5,'{}'::jsonb,$6,$6)`,[company,row.id,Math.round(discount*100)/100,Number(payload.valorFrete||0),Number(row.valor_total),actor])
}

/** Prévia da nota a partir da venda: o pedido que iria ao provedor e o que falta nos cadastros. Não grava nada. */
export async function previewProductInvoice(company:number,saleId:number,modelo:NfeModel=55){
 context(company)
 return withTransaction(async client=>{
  const [config,data]=await Promise.all([fiscalConfig(client,company),saleData(client,company,saleId,false)])
  const built=build(data,config,modelo,'previa',{})
  const issues=[...built.issues]
  if(data.sale.tipo_documento!=='venda'||data.sale.status!=='confirmada')issues.unshift({campo:'venda',gravidade:'erro',mensagem:data.sale.status==='cancelada'?'A venda está cancelada.':'Confirme a venda antes de emitir a nota.'})
  const real=Boolean(config?.provedor&&config.provedor!==SIMULATOR)
  if(!real)issues.unshift({campo:'provedor',gravidade:'erro',mensagem:'Ligue um provedor fiscal real (ex.: Notaas) em Notas de serviço › Dados fiscais. O simulador não emite NF-e.'})
  const notes=(await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND venda_id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL ORDER BY id DESC`,[company,saleId])).map(publicRecord)
  return {pronta:!blocking(issues).length,issues,totais:built.totais,interestadual:built.interestadual,provedor:config?.provedor??SIMULATOR,ambiente:config?.ambiente??'homologacao',
   natureza_operacao:String((built.payload as Row).naturezaOperacao),itens:((built.payload as Row).items as Row[]).map(item=>({descricao:item.descricao,quantidade:item.quantidade,
    valor_total:item.valorTotal,desconto:item.desconto??0,ncm:item.ncm,cfop:item.cfop,cst:item.cst??null,csosn:item.csosn??null,ibscbs:item.ibscbs??null,atividade_simples:item.codigoAtividadeSimples??null})),notas:notes}
 })
}

/** Rascunho da NF-e de uma venda confirmada (um por venda e modelo, enquanto não cancelado). */
export async function createProductInvoice(company:number,actor:number,input:ProductInvoiceCreate,key:string){
 context(company,actor);const data=productInvoiceCreateSchema.parse(input),modelo:NfeModel=data.modelo===65?65:55,tipo=modelo===65?'nfce':'nfe'
 return withTransaction(async client=>{
  const config=await fiscalConfig(client,company)
  adapterOf(config?.provedor)
  const external=`${tipo}-${fingerprint({company,key})}`
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:nfe:${company}:${data.venda_id}`])
  const existing=(await query(client,'SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND referencia_externa=$2 FOR UPDATE',[company,external]))[0]
  if(existing){if(!await replay(client,company,actor,existing,'criar',key,data))throw new ErpDomainError('IDEMPOTENCY_CONFLICT','Referência de operação já existente.',409);return {record:publicRecord(existing),reused:true}}
  const open=(await query(client,`SELECT id,status FROM erp.notas_fiscais WHERE empresa_id=$1 AND venda_id=$2 AND tipo=$3 AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL AND status NOT IN ('cancelada','denegada')`,[company,data.venda_id,tipo]))[0]
  if(open)throw new ErpDomainError('INVALID_STATE',`Esta venda já tem uma ${tipo==='nfce'?'NFC-e':'NF-e'} (${String(open.status).replaceAll('_',' ')}). Abra a nota existente.`,409,{nota_id:String(open.id)})
  const sale=await saleData(client,company,data.venda_id,true)
  assertSale(sale.sale)
  const built=build(sale,config,modelo,external,data)
  const errors=blocking(built.issues)
  if(errors.length)throw new ErpDomainError('VALIDATION_ERROR',`A nota tem ${errors.length} problema(s) para corrigir antes: ${errors.map(issue=>issue.mensagem).join(' ')}`,422,{campos:errors})
  const created=(await query(client,`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,configuracao_fiscal_id,tipo,direcao,status,natureza_operacao,referencia_externa,provedor,ambiente,modelo_emissao,
   valor_produtos,valor_total,destinatario_documento,emitente_snapshot,destinatario_snapshot,integracao_snapshot,metadata,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,'saida','rascunho',$6,$7,$8,$9,$5,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$17) RETURNING *`,
   [company,sale.sale.cliente_id,data.venda_id,config!.id,tipo,(built.payload as Row).naturezaOperacao,external,config!.provedor,config!.ambiente==='producao'?'producao':'homologacao',
    built.totais.produtos,built.totais.total,String(sale.customer.documento||'').replace(/\D/g,'')||null,JSON.stringify(issuer(config)),JSON.stringify(sale.customer),
    JSON.stringify({numeracao:'provedor',payload:built.payload}),JSON.stringify({observacoes:data.observacoes??null,natureza_operacao:data.natureza_operacao??null}),actor]))[0]
  await children(client,company,actor,created,sale,built.payload as Row)
  await history(client,company,actor,created,'criada',null,'rascunho')
  await recordOperation(client,company,actor,created,'criar',key,data)
  await syncSale(client,company,created)
  return {record:publicRecord(created),reused:false,avisos:built.issues.filter(issue=>issue.gravidade==='aviso')}
 })
}
const issuer=(config:Row|null)=>config?{razao_social:config.razao_social,nome_fantasia:config.nome_fantasia,cnpj:config.cnpj,inscricao_estadual:config.inscricao_estadual,
 regime_tributario:config.regime_tributario,municipio:config.endereco_municipio,uf:config.endereco_uf,codigo_municipio:config.endereco_codigo_municipio}:{}

/** Emitir, consultar, cancelar, corrigir (carta de correção) ou excluir o rascunho. */
export async function actOnProductInvoice(company:number,actor:number,id:number,input:ProductInvoiceAction){
 context(company,actor);const data=productInvoiceActionSchema.parse(input)
 const out=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(await replay(client,company,actor,row,data.acao,data.chave_operacao,data))return {row,reused:true,arquivos:false}
  if(Number(row.versao)!==data.versao)throw new ErpDomainError('STALE_VERSION','A nota mudou. Consulte os dados atuais antes de confirmar.',409)
  let done:Row
  if(data.acao==='excluir'){
   if(row.status!=='rascunho')throw new ErpDomainError('INVALID_STATE','Só rascunhos podem ser excluídos. Para notas emitidas, use o cancelamento.',409)
   done=(await query(client,'UPDATE erp.notas_fiscais SET excluido_em=now(),versao=versao+1,atualizado_por=$3 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,id,actor]))[0]
   await history(client,company,actor,done,'excluida','rascunho','rascunho',{motivo:data.motivo??null})
   if(row.venda_id)await client.query(`UPDATE erp.vendas SET fiscal_status='nao_emitida' WHERE empresa_id=$1 AND id=$2 AND fiscal_status='pronta_emissao'`,[company,row.venda_id])
  }else done=await providerAction(client,company,actor,row,data)
  await recordOperation(client,company,actor,done,data.acao,data.chave_operacao,data)
  await syncSale(client,company,done)
  return {row:done,reused:false,arquivos:['emitida','cancelada'].includes(String(done.status))}
 })
 if(out.arquivos)await fetchProductInvoiceDocuments(company,id).catch(()=>undefined)
 return {record:publicRecord(out.row),reused:out.reused}
}

async function providerAction(client:SQLClient,company:number,actor:number,row:Row,data:ReturnType<typeof productInvoiceActionSchema.parse>):Promise<Row>{
 const adapter=adapterOf(row.provedor),credential=await credentialFor(client,company,row),before=String(row.status)
 if(data.acao==='emitir'){
  if(!['rascunho','falha'].includes(before))throw new ErpDomainError('INVALID_STATE','A nota já foi enviada ou finalizada.',409)
  if(snapshotOf(row).envio_incerto===true)throw new ErpDomainError('INVALID_STATE','O envio desta nota ficou incerto. Use "Consultar" antes de enviar de novo.',409)
  // A nota sai com os cadastros atuais (corrigir o produto ou o cliente e emitir de novo já vale).
  const config=await fiscalConfig(client,company)
  if(!config||config.provedor!==row.provedor||(config.ambiente==='producao'?'producao':'homologacao')!==ambienteOf(row))
   throw new ErpDomainError('INVALID_STATE','A configuração fiscal mudou (provedor ou ambiente). Exclua este rascunho e crie a nota de novo.',409)
  const sale=await saleData(client,company,Number(row.venda_id),true)
  assertSale(sale.sale)
  const meta=(row.metadata||{}) as Row
  const built=build(sale,config,modelOf(row),String(row.referencia_externa),{natureza_operacao:(meta.natureza_operacao as string|undefined)??undefined,observacoes:(meta.observacoes as string|undefined)??undefined})
  const errors=blocking(built.issues)
  if(errors.length)throw new ErpDomainError('VALIDATION_ERROR',`A nota tem ${errors.length} problema(s) para corrigir antes: ${errors.map(issue=>issue.mensagem).join(' ')}`,422,{campos:errors})
  const payload=built.payload as Row
  // Cada tentativa (rascunho ou reenvio depois de rejeição) tem a sua chave: dados + versão da nota. Um envio sem
  // resposta é refeito pela consulta com a chave gravada, então nunca sai outra nota; o duplo clique para na versão.
  const chave=`otto:${row.referencia_externa}:${fingerprint(payload).slice(0,20)}:v${row.versao}`.replace(/[^A-Za-z0-9_.:-]/g,'-').slice(0,255)
  const result=await adapter.emit({credencial:credential.chave,payload,chave_idempotencia:chave})
  const incerto=result.status==='resultado_desconhecido'&&!result.documento_provedor
  const status=result.status==='falha'?'falha':'aguardando_retorno'
  let updated=(await query(client,`UPDATE erp.notas_fiscais SET status=$3,emitente_snapshot=$4::jsonb,destinatario_snapshot=$5::jsonb,integracao_snapshot=integracao_snapshot||$6::jsonb,payload_enviado=$7::jsonb,
   provedor_documento_id=COALESCE($8,CASE WHEN status='falha' THEN NULL ELSE provedor_documento_id END),resposta_provedor=$9::jsonb,erro_codigo=$10,erro_mensagem=$11,
   valor_produtos=$12,valor_total=$13,natureza_operacao=$14,versao=versao+1,atualizado_por=$15 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
   [company,row.id,status,JSON.stringify(issuer(config)),JSON.stringify(sale.customer),JSON.stringify({payload,envio:{payload,chave_idempotencia:chave},envio_incerto:incerto}),JSON.stringify(payload),
    result.documento_provedor??null,JSON.stringify({...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,...(result.erros?{erros:result.erros}:{})}),
    status==='falha'?result.codigo??'REJEITADA':null,status==='falha'?result.mensagem??'O provedor recusou a nota.':null,built.totais.produtos,built.totais.total,payload.naturezaOperacao,actor]))[0]
  await children(client,company,actor,updated,sale,payload)
  await history(client,company,actor,updated,'enviada',before,status,{codigo:result.codigo??null,mensagem:result.mensagem??null,envio_incerto:incerto})
  if(result.status==='emitida'||result.status==='cancelada')updated=(await applyProductInvoiceResult(client,company,actor,updated,result)).row
  return updated
 }
 if(data.acao==='consultar'){
  const pending=before==='aguardando_retorno'||(before==='emitida'&&(cancelamentoOf(row)?.pendente===true||Boolean(respostaOf(row).correcao_pendente)))
  if(!pending)throw new ErpDomainError('INVALID_STATE','A nota não está aguardando resultado do provedor.',409)
  return (await refreshInTransaction(client,company,actor,row,adapter,credential.chave)).row
 }
 if(data.acao==='cancelar'){
  if(before!=='emitida')throw new ErpDomainError('INVALID_STATE','Só notas autorizadas podem ser canceladas.',409)
  if(cancelamentoOf(row)?.pendente===true)throw new ErpDomainError('INVALID_STATE','O cancelamento desta nota já está em andamento na SEFAZ.',409)
  const motivo=String(data.motivo||'').trim()
  if(motivo.length<15)throw new ErpDomainError('VALIDATION_ERROR','A justificativa do cancelamento precisa ter ao menos 15 caracteres.',422,{campos:[{campo:'motivo',mensagem:'Mínimo de 15 caracteres.'}]})
  const result=await adapter.cancel({credencial:credential.chave,documento_provedor:String(row.provedor_documento_id||''),motivo})
  if(result.status==='falha')throw new ErpDomainError('PROVIDER_REJECTED',result.mensagem??'O provedor recusou o cancelamento.',422,{campos:result.erros??[]})
  if(result.status==='cancelada')return (await applyProductInvoiceResult(client,company,actor,row,result)).row
  const resposta={...respostaOf(row),cancelamento:{pendente:true,motivo,solicitado_em:new Date().toISOString(),incerto:result.status==='resultado_desconhecido'}}
  const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,row.id,JSON.stringify(resposta),actor]))[0]
  await history(client,company,actor,updated,'cancelamento_solicitado','emitida','emitida',{codigo:result.codigo??null})
  return updated
 }
 // corrigir: carta de correção (só NF-e; vale a última; até 20 por nota).
 if(row.tipo!=='nfe')throw new ErpDomainError('INVALID_STATE','A NFC-e não aceita carta de correção. Para corrigir, cancele e emita outra.',409)
 if(before!=='emitida'||cancelamentoOf(row)?.pendente===true)throw new ErpDomainError('INVALID_STATE','Só notas autorizadas (sem cancelamento em andamento) aceitam carta de correção.',409)
 if(respostaOf(row).correcao_pendente)throw new ErpDomainError('INVALID_STATE','Já há uma carta de correção em processamento. Consulte a nota.',409)
 const correcao=String(data.correcao||'').trim()
 if(correcao.length<15||correcao.length>1000)throw new ErpDomainError('VALIDATION_ERROR','O texto da carta de correção precisa ter de 15 a 1.000 caracteres.',422,{campos:[{campo:'correcao',mensagem:'De 15 a 1.000 caracteres.'}]})
 const correcoes=Array.isArray(respostaOf(row).correcoes)?respostaOf(row).correcoes as Row[]:[]
 if(correcoes.length>=20)throw new ErpDomainError('INVALID_STATE','A nota já tem 20 cartas de correção (o máximo).',409)
 const result=await adapter.correct({credencial:credential.chave,documento_provedor:String(row.provedor_documento_id||''),correcao})
 if(result.status==='falha')throw new ErpDomainError('PROVIDER_REJECTED',result.mensagem??'A carta de correção foi recusada.',422,{campos:result.erros??[]})
 const resposta={...respostaOf(row),...(result.status==='registrada'?{correcoes:[...correcoes,{sequencial:result.sequencial??correcoes.length+1,correcao,protocolo:result.protocolo??null,registrada_em:new Date().toISOString()}],correcao_pendente:null}
  :{correcao_pendente:{correcao,solicitada_em:new Date().toISOString(),incerta:result.status==='resultado_desconhecido'}})}
 const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,row.id,JSON.stringify(resposta),actor]))[0]
 await history(client,company,actor,updated,result.status==='registrada'?'carta_correcao_registrada':'carta_correcao_solicitada','emitida','emitida',{sequencial:result.sequencial??null})
 return updated
}

/** Consulta a nota no provedor e aplica. Envio incerto (sem id): reenvia o mesmo pedido com a mesma chave. */
async function refreshInTransaction(client:SQLClient,company:number,actor:number,row:Row,adapter:FiscalProductInvoiceAdapter,credencial:string){
 const snapshot=snapshotOf(row),envio=(snapshot.envio||null) as Row|null
 if(!row.provedor_documento_id&&snapshot.envio_incerto===true&&envio){
  const result=await adapter.emit({credencial,payload:envio.payload as Row,chave_idempotencia:String(envio.chave_idempotencia)})
  if(result.status==='resultado_desconhecido'&&!result.documento_provedor)return {row,aplicado:false}
  if(result.status==='falha'&&!result.documento_provedor){
   const updated=(await query(client,`UPDATE erp.notas_fiscais SET status='falha',integracao_snapshot=integracao_snapshot||'{"envio_incerto":false}'::jsonb,resposta_provedor=$3::jsonb,erro_codigo=$4,erro_mensagem=$5,
    versao=versao+1,atualizado_por=$6 WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,row.id,JSON.stringify({...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,erros:result.erros??[]}),
    result.codigo??'REJEITADA',result.mensagem??'O provedor recusou a nota.',actor]))[0]
   await history(client,company,actor,updated,'retorno_falha','aguardando_retorno','falha',{codigo:result.codigo??null})
   return {row:updated,aplicado:true}
  }
  row=(await query(client,`UPDATE erp.notas_fiscais SET provedor_documento_id=$3,integracao_snapshot=integracao_snapshot||'{"envio_incerto":false}'::jsonb,versao=versao+1,atualizado_por=$4
   WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,row.id,result.documento_provedor,actor]))[0]
  if(result.status==='aguardando_retorno')return {row,aplicado:true}
  return applyProductInvoiceResult(client,company,actor,row,result)
 }
 const result=await adapter.consult({credencial,documento_provedor:String(row.provedor_documento_id||'')})
 // Carta de correção pendente: a consulta traz a lista de cartas registradas.
 const pendente=respostaOf(row).correcao_pendente as Row|null|undefined
 if(row.status==='emitida'&&pendente&&result.status==='emitida'){
  const listed=Array.isArray(result.resposta.correcoes)?result.resposta.correcoes as Row[]:[]
  const known=(Array.isArray(respostaOf(row).correcoes)?respostaOf(row).correcoes as Row[]:[]).length
  const accepted=listed.filter(item=>String(item.status||'').match(/^(registrad|autorizad|135|vinculad|ok|success)/i)||item.protocolo)
  if(accepted.length>known){
   const last=accepted[accepted.length-1]
   return applyProductInvoiceResult(client,company,actor,row,{status:'emitida',resposta:{sequencial:Number(last.seq??last.sequencial??known+1),protocolo:last.protocolo??null,correcao:last.xCorrecao??pendente.correcao},
    codigo:'CARTA_CORRECAO_REGISTRADA',mensagem:'Carta de correção registrada na SEFAZ.'})
  }
  if(result.resposta.correcaoStatus!=='processing'&&!pendente.incerta)
   return applyProductInvoiceResult(client,company,actor,row,{status:'emitida',resposta:{},codigo:'CARTA_CORRECAO_RECUSADA',mensagem:'A SEFAZ não registrou a carta de correção.'})
  return {row,aplicado:false}
 }
 return applyProductInvoiceResult(client,company,actor,row,result)
}

/** Aplica um resultado do provedor (consulta ou aviso): autorização, recusa, cancelamento e carta de correção. */
export async function applyProductInvoiceResult(client:SQLClient,company:number,actor:number,row:Row,result:FiscalProviderResult,extra:{retorno_id?:string}={}):Promise<{row:Row;aplicado:boolean;motivo?:string}>{
 const before=String(row.status),resposta=respostaOf(row),cancelamento=cancelamentoOf(row)
 const code=String(result.codigo||'')
 if(code.startsWith('CARTA_CORRECAO_')){
  if(before!=='emitida')return {row,aplicado:false,motivo:'sem_mudanca'}
  const correcoes=Array.isArray(resposta.correcoes)?resposta.correcoes as Row[]:[]
  const sequencial=Number(result.resposta.sequencial||0)
  if(code==='CARTA_CORRECAO_REGISTRADA'&&sequencial&&correcoes.some(item=>Number(item.sequencial)===sequencial))return {row,aplicado:false,motivo:'sem_mudanca'}
  const pendente=(resposta.correcao_pendente||null) as Row|null
  const next=code==='CARTA_CORRECAO_REGISTRADA'?{...resposta,correcoes:[...correcoes,{sequencial:sequencial||correcoes.length+1,correcao:result.resposta.correcao??pendente?.correcao??'',
   protocolo:result.resposta.protocolo??null,registrada_em:new Date().toISOString()}],correcao_pendente:null}
   :{...resposta,correcao_pendente:null,correcao_recusada:{mensagem:result.mensagem??null,em:new Date().toISOString()}}
  const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,row.id,JSON.stringify(next),actor]))[0]
  await history(client,company,actor,updated,code==='CARTA_CORRECAO_REGISTRADA'?'carta_correcao_registrada':'carta_correcao_recusada','emitida','emitida',{mensagem:result.mensagem??null},extra.retorno_id)
  return {row:updated,aplicado:true}
 }
 const awaiting=before==='aguardando_retorno'||(result.status==='cancelada'&&before==='emitida')
 if(!['emitida','falha','cancelada'].includes(result.status)||!awaiting)return {row,aplicado:false,motivo:'sem_mudanca'}
 const auth=result.autorizacao||{}
 if(result.status==='emitida'&&!auth.chave_acesso)return {row,aplicado:false,motivo:'autorizacao_incompleta'}
 const failed=result.status==='falha',cancelled=result.status==='cancelada'
 const next=cancelled?{...resposta,cancelamento:{...(cancelamento||{}),pendente:false,situacao:'cancelada',confirmado_em:new Date().toISOString()},
  ...(result.resposta.cancelProt?{cancelProt:result.resposta.cancelProt}:{})}
  :{...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,...(result.erros?{erros:result.erros}:{})}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET status=$3,resposta_provedor=$4::jsonb,erro_codigo=$5,erro_mensagem=$6,
  emitida_em=CASE WHEN $3='emitida' THEN COALESCE(emitida_em,now()) ELSE emitida_em END,autorizada_em=CASE WHEN $3='emitida' THEN COALESCE(autorizada_em,now()) ELSE autorizada_em END,
  cancelada_em=CASE WHEN $3='cancelada' THEN now() ELSE cancelada_em END,
  numero=CASE WHEN $3='emitida' THEN COALESCE($7,numero) ELSE numero END,serie=CASE WHEN $3='emitida' THEN COALESCE($8,serie) ELSE serie END,
  chave_acesso=CASE WHEN $3='emitida' THEN COALESCE($9,chave_acesso) ELSE chave_acesso END,protocolo=CASE WHEN $3='emitida' THEN COALESCE($10,protocolo) ELSE protocolo END,
  codigo_status_sefaz=COALESCE($11,codigo_status_sefaz),motivo_status_sefaz=COALESCE($12,motivo_status_sefaz),
  integracao_snapshot=CASE WHEN $3='cancelada' THEN integracao_snapshot ELSE integracao_snapshot||'{"envio_incerto":false}'::jsonb END,
  versao=versao+1,atualizado_por=$13 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,result.status,JSON.stringify(next),failed?result.codigo??'REJEITADA':null,failed?result.mensagem??'A SEFAZ recusou a nota.':null,
   auth.numero??null,auth.serie??null,auth.chave_acesso??null,auth.protocolo??null,(result.resposta.cStat as string|undefined)??null,(result.resposta.xMotivo as string|undefined)??null,actor]))[0]
 await history(client,company,actor,updated,'retorno_'+result.status,before,result.status,{codigo:result.codigo??null,mensagem:result.mensagem??null},extra.retorno_id)
 await syncSale(client,company,updated)
 return {row:updated,aplicado:true}
}

/** Consulta automática (relógio) ou manual de uma nota de produto pendente. */
export async function refreshProductInvoice(company:number,actor:number,id:number){
 context(company,actor)
 const out=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  const pending=row.status==='aguardando_retorno'||(row.status==='emitida'&&(cancelamentoOf(row)?.pendente===true||Boolean(respostaOf(row).correcao_pendente)))
  if(!pending)return {aplicado:false,motivo:'sem_pendencia',status:String(row.status),final:false}
  const credential=await credentialFor(client,company,row)
  const done=await refreshInTransaction(client,company,actor,row,adapterOf(row.provedor),credential.chave)
  return {aplicado:done.aplicado,status:String(done.row.status),final:done.aplicado&&['emitida','cancelada'].includes(String(done.row.status))}
 })
 if(out.final)await fetchProductInvoiceDocuments(company,id).catch(()=>undefined)
 return out
}

const fileName=(row:Row,suffix:string,ext:string)=>`${label(row).replace('-','')}-${String(row.numero||row.id).replace(/[^A-Za-z0-9-]/g,'')}${suffix}.${ext}`

/** Baixa do provedor e guarda os arquivos oficiais que faltam: XML autorizado, DANFE e, se cancelada, o XML do cancelamento. */
export async function fetchProductInvoiceDocuments(company:number,id:number){
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real'`,[company,id])
 if(!row||!['emitida','cancelada'].includes(String(row.status))||!row.provedor_documento_id)return {guardados:[],falhas:[]}
 const credential=await providerCredential(null,company,row.configuracao_fiscal_id,String(row.provedor))
 if(!credential)return {guardados:[],falhas:['credencial']}
 const adapter=adapterOf(row.provedor),existing=await listOfficialFiles(company,id)
 const has=(finalidade:string,nome?:string)=>existing.some(file=>file.finalidade===finalidade&&(!nome||file.nome===nome))
 const wanted:Array<{finalidade:Finalidade;tipo:FiscalProductInvoiceFile;nome:string;link?:{coluna:'xml_url'|'danfe_url';url:string};seq?:number}>=[
  {finalidade:'xml_autorizado',tipo:'xml',nome:fileName(row,'','xml'),link:{coluna:'xml_url',url:`/api/erp/notas-produto/${id}/xml`}},
  {finalidade:'documento_auxiliar',tipo:'danfe',nome:fileName(row,'-danfe','pdf'),link:{coluna:'danfe_url',url:`/api/erp/notas-produto/${id}/danfe`}},
  ...(row.status==='cancelada'?[{finalidade:'xml_evento' as const,tipo:'xml_cancelamento' as const,nome:fileName(row,'-cancelamento','xml')}]:[]),
  ...((Array.isArray(respostaOf(row).correcoes)?respostaOf(row).correcoes as Row[]:[]).map(item=>({finalidade:'xml_evento' as const,tipo:'xml_correcao' as const,
   nome:fileName(row,`-cce-${Number(item.sequencial)}`,'xml'),seq:Number(item.sequencial)})))]
 const guardados:string[]=[],falhas:string[]=[]
 for(const file of wanted){
  // O DANFE de nota cancelada muda (marca d'água): guarda de novo depois do cancelamento.
  const name=file.tipo==='danfe'&&row.status==='cancelada'?fileName(row,'-danfe-cancelada','pdf'):file.nome
  if(has(file.finalidade,file.finalidade==='xml_autorizado'?undefined:name))continue
  try{
   const downloaded=await adapter.download({credencial:credential.chave,documento_provedor:String(row.provedor_documento_id)},file.tipo,file.seq)
   await storeOfficialFile({company,noteId:id,finalidade:file.finalidade,nome:name,bytes:downloaded.bytes,...(file.link?{link:file.link}:{})})
   guardados.push(name)
  }catch(error){
   falhas.push(name)
   console.error(JSON.stringify({scope:'erp.fiscal.nfe.documentos',empresa:company,nota:String(id),arquivo:name,error:error instanceof Error?error.message.slice(0,200):'erro'}))
  }
 }
 return {guardados,falhas}
}

/** Arquivo oficial guardado (DANFE, XML, XML do cancelamento ou da carta); baixa do provedor se ainda faltar. */
export async function getProductInvoiceFile(company:number,id:number,tipo:'danfe'|'xml'|'xml-cancelamento'|'xml-correcao',sequencial?:number){
 context(company)
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL`,[company,id])
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 if(!['emitida','cancelada'].includes(String(row.status)))throw new ErpDomainError('NOT_FOUND','Os arquivos da nota ficam disponíveis depois da autorização.',404)
 const read=async()=>tipo==='danfe'?await readOfficialFile(company,id,'documento_auxiliar',row.status==='cancelada'?fileName(row,'-danfe-cancelada','pdf'):fileName(row,'-danfe','pdf'))??(row.status==='cancelada'?null:await readOfficialFile(company,id,'documento_auxiliar'))
  :tipo==='xml'?await readOfficialFile(company,id,'xml_autorizado')
  :tipo==='xml-cancelamento'?await readOfficialFile(company,id,'xml_evento',fileName(row,'-cancelamento','xml'))
  :await readOfficialFile(company,id,'xml_evento',fileName(row,`-cce-${Number(sequencial||0)}`,'xml'))
 let file=await read()
 if(!file){await fetchProductInvoiceDocuments(company,id).catch(()=>undefined);file=await read()}
 if(!file)throw new ErpDomainError('FILE_UNAVAILABLE','O arquivo oficial ainda não chegou do provedor. Tente de novo em instantes.',503)
 return {name:file.name,bytes:file.bytes,contentType:file.contentType}
}

/** "Validar sem emitir": o provedor confere a nota da venda sem certificado e sem gastar crédito. */
export async function validateProductInvoiceAtProvider(company:number,saleId:number,modelo:NfeModel=55):Promise<FiscalValidation>{
 context(company)
 return withTransaction(async client=>{
  const [config,data]=await Promise.all([fiscalConfig(client,company),saleData(client,company,saleId,false)])
  const adapter=adapterOf(config?.provedor)
  const credential=await providerCredential(client,company,config!.id,String(config!.provedor))
  if(!credential)throw new ErpDomainError('VALIDATION_ERROR','Configure a chave do provedor fiscal nos dados fiscais da empresa.',422)
  const built=build(data,config,modelo,'validacao',{})
  return adapter.validate({credencial:credential.chave,payload:built.payload as Row})
 })
}

export async function listProductInvoices(company:number,input:{venda_id?:number;status?:string;busca?:string;pagina?:number;por_pagina?:number}={}){
 context(company);const page=input.pagina||1,size=input.por_pagina||20
 const rows=await runQuery<Row>(`SELECT n.*,count(*) OVER()::int __total FROM erp.notas_fiscais n WHERE empresa_id=$1 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL
  AND ($2::bigint IS NULL OR venda_id=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR numero ILIKE '%'||$4||'%' OR destinatario_snapshot->>'nome' ILIKE '%'||$4||'%' OR chave_acesso LIKE '%'||$4||'%')
  ORDER BY criado_em DESC,id DESC LIMIT $5 OFFSET $6`,[company,input.venda_id??null,input.status??null,input.busca??null,size,(page-1)*size])
 const total=Number(rows[0]?.__total||0)
 return {records:rows.map(publicRecord),total,page,pageSize:size,hasMore:page*size<total}
}
export async function getProductInvoice(company:number,id:number){
 context(company)
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL`,[company,id])
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 const [items,events]=await Promise.all([
  runQuery<Row>(`SELECT numero_item,descricao,quantidade,valor_unitario,valor_total,desconto,ncm,cfop,cst,csosn,unidade FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL ORDER BY numero_item,id`,[company,id]),
  runQuery<Row>('SELECT evento,status_anterior,status_novo,payload,criado_em FROM erp.notas_fiscais_eventos WHERE empresa_id=$1 AND nota_fiscal_id=$2 ORDER BY id DESC LIMIT 100',[company,id])])
 return {record:publicRecord(row),items,events}
}
