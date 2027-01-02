import {SALE_FISCAL_STATUS} from '../../../shared/saleNotes'
import {createHash} from 'node:crypto'
import {withTransaction,runQuery,runErpSystemEffects,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {canonicalRequest} from '../../../shared/commercialContracts'
import type {FiscalProviderResult,ProductInvoiceContext} from '../../../shared/fiscalContracts'
import {productInvoiceActionSchema,productInvoiceCreateSchema,returnInvoiceCreateSchema,returnInvoiceOriginSchema,type ProductInvoiceAction,type ProductInvoiceCreate,type ReturnInvoiceCreate,type ReturnInvoiceOrigin} from '../../../shared/productInvoiceContracts'
import {erpToday} from '../../core/businessDate'
import {noteScope,readFiscalConfig} from '../acesso'
import {emContingencia,fetchProductInvoiceDocuments} from './arquivosNota'
import {SEM_EMISSAO_REAL,ambienteDe,configEmissor,contextoSefaz,emissorDeProdutos} from './emissorSefaz'
import {buildNfePayload,type NfeIssue,type NfeModel} from './nfePayload'
import {reservarNumero} from './numeracao'
import {chavesEnviadas,guardarArquivos,guardarAssinada,lerXmlGuardado} from './xmlNotas'

// NF-e (modelo 55) e NFC-e (65) de venda de produtos, direto na SEFAZ (../sefaz/README.md). A nota nasce da venda confirmada:
// o ERP monta o pedido a partir da venda e dos cadastros, dá o número, assina com o certificado da empresa e envia.
// Só notas reais: as NF-e do simulador (dados de demonstração antigos) não aparecem nem bloqueiam a venda.
// Envio incerto nunca vira outra nota: a consulta pela chave diz se chegou, e só então o mesmo XML é reenviado.

type Row=Record<string,unknown>
const SIMULATOR='simulador_local'
// Produto do item no formato que a montagem da NF-e lê.
const PRODUCT_JSON=`CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'nome',p.nome,'sku',p.sku,'codigo',p.codigo,'codigo_barras',p.codigo_barras,'unidade_medida',p.unidade_medida,
 'ncm',p.ncm,'cest',p.cest,'origem',p.origem,'cfop',p.cfop,'cst_icms',p.cst_icms,'csosn',p.csosn,'aliquota_icms',p.aliquota_icms,'reducao_base_icms',p.reducao_base_icms,'codigo_beneficio_fiscal',p.codigo_beneficio_fiscal,'cst_pis_cofins',p.cst_pis_cofins,
 'ibscbs_cst',p.ibscbs_cst,'ibscbs_classificacao',p.ibscbs_classificacao,'codigo_atividade_simples',p.codigo_atividade_simples) END AS produto`
const fingerprint=(value:unknown)=>createHash('sha256').update(canonicalRequest(value)).digest('hex')
const ambienteOf=ambienteDe
const modelOf=(row:Row):NfeModel=>row.tipo==='nfce'?65:55
const snapshotOf=(row:Row)=>(row.integracao_snapshot||{}) as Row
const respostaOf=(row:Row)=>(row.resposta_provedor||{}) as Row
const cancelamentoOf=(row:Row)=>(respostaOf(row).cancelamento||null) as Row|null

function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}
async function query(client:SQLClient,sql:string,params:unknown[]){return (await client.query(getErpDatabaseContext()?.readOnly?sql.replace(/ FOR (SHARE|UPDATE)\b/g,''):sql,params)).rows as Row[]}

/** Dados fiscais da empresa, com as regras fiscais ativas (cenários) em regras_fiscais. */
async function fiscalConfig(client:SQLClient,company:number){
 const config=await configEmissor(client,company)
 if(config)config.regras_fiscais=await query(client,'SELECT * FROM erp.regras_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY id',[company])
 return config
}
/** Cliente, fornecedor ou transportadora com o endereço comercial e o contato principal. */
async function personData(client:SQLClient,company:number,id:unknown){
 return id?(await query(client,`SELECT c.id,c.nome,c.documento,c.inscricao_estadual,c.indicador_inscricao_estadual,
  coalesce(nullif(ct.email,''),c.email) AS email,coalesce(nullif(ct.telefone,''),c.telefone) AS telefone,
  coalesce(a.cep,c.cep) AS cep,coalesce(a.logradouro,c.logradouro) AS logradouro,coalesce(a.numero,c.numero) AS numero,coalesce(a.complemento,c.complemento) AS complemento,
  coalesce(a.bairro,c.bairro) AS bairro,coalesce(a.cidade,c.cidade) AS cidade,coalesce(a.uf,c.uf) AS uf,a.codigo_municipio
  FROM erp.entidades c
  LEFT JOIN LATERAL (SELECT * FROM erp.entidades_enderecos e WHERE e.empresa_id=c.empresa_id AND e.entidade_id=c.id AND e.ativo ORDER BY ('comercial'=ANY(e.principais)) DESC,('comercial'=ANY(e.finalidades)) DESC,e.id LIMIT 1) a ON true
  LEFT JOIN LATERAL (SELECT email,telefone FROM erp.entidades_contatos k WHERE k.empresa_id=c.empresa_id AND k.entidade_id=c.id AND k.ativo ORDER BY ('comercial'=ANY(k.principais)) DESC,k.id LIMIT 1) ct ON true
  WHERE c.empresa_id=$1 AND c.id=$2`,[company,id]))[0]||null:null
}
/** Tudo o que a nota precisa da venda: cabeçalho, itens com produto, cliente (endereço normalizado), transportadora e parcelas. */
async function saleData(client:SQLClient,company:number,saleId:number,lock:boolean){
 const sale=(await query(client,`SELECT v.id,v.numero,v.cliente_id,v.status,v.tipo_documento,v.total,v.frete,v.modalidade_frete,v.volumes,v.especie_volumes,v.peso_bruto,v.peso_liquido,
  v.observacoes,v.transportadora_id,v.entrega_endereco,v.presenca_comprador,v.intermediador_cnpj,v.intermediador_id,(SELECT (o.dados->>'acrescimo')::numeric FROM erp.canais_pedidos o WHERE o.empresa_id=v.empresa_id AND o.venda_id=v.id) AS acrescimo,m.tipo AS metodo_tipo FROM erp.vendas v LEFT JOIN erp.metodos_pagamento m ON m.empresa_id=v.empresa_id AND m.id=v.metodo_pagamento_id
  WHERE v.empresa_id=$1 AND v.id=$2 AND v.excluido_em IS NULL${lock?' FOR SHARE OF v':''}`,[company,saleId]))[0]
 if(!sale)throw new ErpDomainError('NOT_FOUND','Venda não encontrada nesta empresa.',404)
 const items=await query(client,`SELECT i.id,i.descricao,i.quantidade,i.valor_unitario,i.desconto,i.produto_id,i.servico_id,
  ${PRODUCT_JSON}
  FROM erp.vendas_itens i LEFT JOIN erp.produtos p ON p.empresa_id=i.empresa_id AND p.id=i.produto_id
  WHERE i.empresa_id=$1 AND i.venda_id=$2 AND i.excluido_em IS NULL ORDER BY i.id`,[company,saleId])
 const [customer,carrier]=await Promise.all([personData(client,company,sale.cliente_id),personData(client,company,sale.transportadora_id)])
 // Parcelas combinadas na venda (sempre existem numa venda confirmada; a soma confere com o total).
 const parcels=await query(client,`SELECT p.numero_parcela,p.data_vencimento::text AS vencimento,p.valor,m.tipo AS metodo FROM erp.vendas_recebimentos_previstos p
  LEFT JOIN erp.metodos_pagamento m ON m.empresa_id=p.empresa_id AND m.id=p.metodo_pagamento_id
  WHERE p.empresa_id=$1 AND p.venda_id=$2 AND p.excluido_em IS NULL ORDER BY p.data_vencimento,p.numero_parcela`,[company,saleId])
 // Venda do PDV: as formas de pagamento reais, o troco e o CPF ou CNPJ pedido só para a nota. Lidas com o papel do servidor:
 // quem emite pela tela de vendas pode não ter acesso ao turno do caixa.
 const pdv=(await readFiscalConfig<Row>(client,`SELECT id,documento_nota,troco FROM erp.pdv_vendas WHERE empresa_id=$1 AND venda_id=$2`,[company,saleId]))[0]
 const pagos=pdv?(await readFiscalConfig<Row>(client,`SELECT tipo,valor,codigo_fiscal,bandeira,autorizacao FROM erp.pdv_transacoes WHERE empresa_id=$1 AND pdv_venda_id=$2 AND sentido='entrada' ORDER BY id`,[company,pdv.id])):[]
 const pagamentos=pagos.length?pagos.map(p=>({tipo:String(p.tipo),valor:Number(p.valor)+(p.tipo==='dinheiro'?Number(pdv.troco):0),troco:p.tipo==='dinheiro'?Number(pdv.troco):0,
  codigo:p.codigo_fiscal as string|null,bandeira:p.bandeira as string|null,autorizacao:p.autorizacao as string|null})):null
 const pessoa=customer||{}
 return {sale,items,customer:pdv?.documento_nota&&!limparDocumento(pessoa.documento)?{nome:pessoa.nome,documento:pdv.documento_nota}:pessoa,carrier,parcels,pagamentos}
}

function build(data:Awaited<ReturnType<typeof saleData>>,config:Row|null,modelo:NfeModel,referencia:string,extra:{natureza_operacao?:string;observacoes?:string}){
 const {sale,items,customer,carrier,parcels,pagamentos}=data
 return buildNfePayload({modelo,referencia,config,customer,carrier,hoje:erpToday(),rules:(config?.regras_fiscais as Row[]|undefined)??[],naturezaOperacao:extra.natureza_operacao,observacoes:extra.observacoes,
  sale:{numero:sale.numero,total:Number(sale.total),frete:Number(sale.frete||0),acrescimo:Number(sale.acrescimo||0),modalidade_frete:sale.modalidade_frete,volumes:sale.volumes,especie_volumes:sale.especie_volumes,
   peso_bruto:sale.peso_bruto,peso_liquido:sale.peso_liquido,observacoes:sale.observacoes,
   entrega_endereco:sale.entrega_endereco,presenca_comprador:sale.presenca_comprador,intermediador_cnpj:sale.intermediador_cnpj,intermediador_id:sale.intermediador_id},
  items:items.map(item=>({descricao:String(item.descricao||''),quantidade:Number(item.quantidade),valor_unitario:Number(item.valor_unitario),desconto:Number(item.desconto||0),
   produto:(item.produto||null) as Row|null,servico:Boolean(item.servico_id)})),
  parcels:parcels.map(parcel=>({numero:Number(parcel.numero_parcela),vencimento:String(parcel.vencimento).slice(0,10),valor:Number(parcel.valor),metodo:(parcel.metodo as string|null)??null})),
  paymentMethod:(sale.metodo_tipo as string|null)??null,pagamentos})
}
function assertSale(sale:Row){
 if(sale.tipo_documento!=='venda')throw new ErpDomainError('INVALID_STATE','NF-e só sai de venda (não de orçamento).',409)
 if(sale.status!=='confirmada')throw new ErpDomainError('INVALID_STATE',sale.status==='cancelada'?'A venda está cancelada.':'Confirme a venda antes de emitir a nota.',409)
}
const blocking=(issues:NfeIssue[])=>issues.filter(issue=>issue.gravidade==='erro')
type Montada=ReturnType<typeof buildNfePayload>
/** Junta o que falta nos cadastros com o que a conta oficial dos impostos e o estado da empresa exigem, e usa os totais dela. */
function conferir(built:Montada,config:Row|null){
 const real=Boolean(config?.provedor&&config.provedor!==SIMULATOR)
 if(!config||!real)return {issues:[...built.issues],totais:built.totais}
 const {problemas,totais}=emissorDeProdutos(config.provedor).check({payload:built.payload as Row,emitente:config,emissao:new Date()})
 // O mesmo campo já apontado pelos cadastros não aparece de novo com o texto da SEFAZ.
 const conhecidos=new Set(blocking(built.issues).map(issue=>issue.campo))
 const issues:NfeIssue[]=[...built.issues,...problemas.filter(item=>!conhecidos.has(item.campo)).map(item=>({...item,gravidade:'erro' as const}))]
 return {issues,totais:blocking(issues).length?built.totais:{...built.totais,total:totais.nota}}
}
function assertPronta(issues:NfeIssue[]){
 const errors=blocking(issues)
 if(errors.length)throw new ErpDomainError('VALIDATION_ERROR',`A nota tem ${errors.length} problema(s) para corrigir antes: ${errors.map(issue=>issue.mensagem).join(' ')}`,422,{campos:errors})
}

function publicRecord(row:Row){
 const resposta=respostaOf(row),cancelamento=cancelamentoOf(row),snapshot=snapshotOf(row),final=['emitida','cancelada'].includes(String(row.status))
 const correcoes=Array.isArray(resposta.correcoes)?resposta.correcoes as Row[]:[]
 return {id:String(row.id),tipo:String(row.tipo),modelo:modelOf(row),numero:row.numero??null,serie:row.serie??null,status:String(row.status),versao:Number(row.versao),
  venda_id:row.venda_id?String(row.venda_id):null,compra_id:row.compra_id?String(row.compra_id):null,finalidade:String(row.finalidade||'normal'),
  origem:((row.metadata||{}) as Row).origem??null,cliente:String((row.destinatario_snapshot as Row)?.nome||''),valor_total:Number(row.valor_total),
  natureza_operacao:row.natureza_operacao??null,chave_acesso:row.chave_acesso??null,protocolo:row.protocolo??null,ambiente:ambienteOf(row),provedor:row.provedor,
  emitida_em:row.emitida_em??null,autorizada_em:row.autorizada_em??null,cancelada_em:row.cancelada_em??null,criado_em:row.criado_em??null,
  erro_codigo:row.erro_codigo??null,erro_mensagem:row.erro_mensagem??null,erros:row.status==='falha'&&Array.isArray(resposta.erros)?resposta.erros:[],
  envio_incerto:row.status==='aguardando_retorno'&&snapshot.envio_incerto===true&&!emContingencia(row),cancelamento_pendente:cancelamento?.pendente===true,cancelamento_mensagem:(cancelamento?.mensagem as string|undefined)??null,
  correcao_pendente:Boolean(resposta.correcao_pendente),correcoes:correcoes.map(item=>({sequencial:Number(item.sequencial||0),correcao:String(item.correcao||''),protocolo:item.protocolo??null,registrada_em:item.registrada_em??null})),
  mensagem:row.status==='aguardando_retorno'?(resposta.mensagem as string|undefined)??null:((resposta.correcao_recusada as Row|null|undefined)?.mensagem as string|undefined)??null,
  contingencia:emContingencia(row),qr_code:envioDe(row)?.qr_code??null,
  danfe_url:final||emContingencia(row)?`/api/erp/notas-produto/${row.id}/danfe`:null,xml_url:final?`/api/erp/notas-produto/${row.id}/xml`:null,
  xml_cancelamento_url:row.status==='cancelada'?`/api/erp/notas-produto/${row.id}/xml-cancelamento`:null}
}
async function noteRow(client:SQLClient,company:number,id:number,lock=true){
 const row=(await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL${await noteScope(client,'notas_fiscais')}${lock?' FOR UPDATE':''}`,[company,id]))[0]
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 return row
}
async function history(client:SQLClient,company:number,actor:number,row:Row,event:string,previous:unknown,next:unknown,payload:Row={},retornoId?:string){
 // Histórico: consequência da operação, gravada com o papel do servidor (PE-08).
 await runErpSystemEffects(client,'erp.vendas.gerenciar',()=>client.query(`INSERT INTO erp.notas_fiscais_eventos(empresa_id,nota_fiscal_id,provedor,evento,status_anterior,status_novo,payload,metadata,criado_por,atualizado_por,processado_em,retorno_id)
  VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'{}'::jsonb,$8,$8,now(),$9)`,[company,row.id,row.provedor,event,previous,next,JSON.stringify(payload),actor,retornoId??null]))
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
 if(!row.venda_id||row.excluido_em||row.finalidade==='devolucao'||!SALE_FISCAL_STATUS[String(row.status)])return
 await client.query(`UPDATE erp.vendas SET fiscal_status=$3 WHERE empresa_id=$1 AND id=$2 AND fiscal_status IS DISTINCT FROM $3`,[company,row.venda_id,SALE_FISCAL_STATUS[String(row.status)]])
}
const saleLines=(data:Awaited<ReturnType<typeof saleData>>)=>data.items.filter(item=>item.produto&&!item.servico_id)
/** Itens e totais gravados da nota: uma linha por item enviado (da venda ou da devolução). */
async function children(client:SQLClient,company:number,actor:number,row:Row,products:Row[],payload:Row){
 await client.query('DELETE FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,row.id])
 await client.query('DELETE FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,row.id])
 const sent=Array.isArray(payload.items)?payload.items as Row[]:[]
 let discount=0
 for(const [index,item] of products.entries()){
  const line=sent[index]||{},product=(item.produto||{}) as Row
  discount+=Number(line.desconto||0)
  await client.query(`INSERT INTO erp.notas_fiscais_itens(empresa_id,nota_fiscal_id,tipo_item,produto_id,venda_item_id,numero_item,codigo_item,unidade,descricao,quantidade,valor_unitario,valor_total,desconto,
   ncm,cfop,cst,csosn,origem,cest,payload_item,tributos,metadata,criado_por,atualizado_por,compra_item_id)
   VALUES($1,$2,'produto',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,'{}'::jsonb,$21,$21,$22)`,
   [company,row.id,item.produto_id,item.venda_item_id??item.id??null,index+1,line.codigo??product.sku??null,line.unidade??'UN',line.descricao??item.descricao,Number(item.quantidade),Number(item.valor_unitario),
    Number(line.valorTotal??0),Number(line.desconto||0),line.ncm??null,line.cfop??null,line.cst??null,line.csosn??null,line.origem==null?null:String(line.origem),line.cest??null,
    JSON.stringify(line),JSON.stringify(line.ibscbs?{ibscbs:line.ibscbs}:{}),actor,item.compra_item_id??null])
 }
 await client.query(`INSERT INTO erp.notas_fiscais_totais(empresa_id,nota_fiscal_id,desconto,frete,valor_liquido,metadata,criado_por,atualizado_por)
  VALUES($1,$2,$3,$4,$5,'{}'::jsonb,$6,$6)`,[company,row.id,Math.round(discount*100)/100,Number(payload.valorFrete||0),Number(row.valor_total),actor])
}

/** Prévia da nota a partir da venda: o que vai na nota e o que falta nos cadastros. Não grava nada. */
export async function previewProductInvoice(company:number,saleId:number,modelo:NfeModel=55){
 context(company)
 return withTransaction(async client=>{
  const [config,data]=await Promise.all([fiscalConfig(client,company),saleData(client,company,saleId,false)])
  const built=build(data,config,modelo,'previa',{})
  const {issues,totais}=conferir(built,config)
  if(data.sale.tipo_documento!=='venda'||data.sale.status!=='confirmada')issues.unshift({campo:'venda',gravidade:'erro',mensagem:data.sale.status==='cancelada'?'A venda está cancelada.':'Confirme a venda antes de emitir a nota.'})
  const real=Boolean(config?.provedor&&config.provedor!==SIMULATOR)
  if(!real)issues.unshift({campo:'provedor',gravidade:'erro',mensagem:SEM_EMISSAO_REAL})
  const notes=(await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND venda_id=$2 AND tipo IN ('nfe','nfce') AND finalidade='normal' AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL ORDER BY id DESC`,[company,saleId])).map(publicRecord)
  return {pronta:!blocking(issues).length,issues,totais,interestadual:built.interestadual,provedor:config?.provedor??SIMULATOR,ambiente:config?.ambiente??'homologacao',
   natureza_operacao:String((built.payload as Row).naturezaOperacao),itens:((built.payload as Row).items as Row[]).map((item,index)=>({descricao:item.descricao,quantidade:item.quantidade,
    valor_total:item.valorTotal,desconto:item.desconto??0,ncm:item.ncm,cfop:item.cfop,cst:item.cst??null,csosn:item.csosn??null,ibscbs:item.ibscbs??null,atividade_simples:item.codigoAtividadeSimples??null,
    regra:built.regras.find(entry=>entry.item===index)?.nome??null,st:item.valorIcmsSt??null,ipi:(item.ipi as Row|undefined)?.valor??null,difal:item.gerarDifal===true})),notas:notes}
 })
}

/** Uma nota de produto por venda em cada ambiente: NF-e ou NFC-e, nunca as duas. A nota de teste não conta em produção.
 * A recusada conta só para o mesmo modelo (ela é corrigida e reenviada); ao enviar, só contam as que já foram à SEFAZ. */
async function conferirNotaUnica(client:SQLClient,company:number,saleId:unknown,tipo:string,ambiente:string,enviando:unknown=null){
 const open=(await query(client,`SELECT id,tipo,status,numero FROM erp.notas_fiscais WHERE empresa_id=$1 AND venda_id=$2 AND tipo IN ('nfe','nfce') AND ambiente=$3 AND finalidade='normal' AND direcao='saida'
  AND modo_operacao='real' AND excluido_em IS NULL AND status NOT IN ('cancelada','denegada') AND (tipo=$4 OR status<>'falha') AND ($5::bigint IS NULL OR (id<>$5 AND status NOT IN ('rascunho','falha')))
  ORDER BY (tipo=$4) DESC,id LIMIT 1`,[company,saleId,ambiente,tipo,enviando]))[0]
 if(!open)return
 throw new ErpDomainError('INVALID_STATE',`Esta venda já tem uma ${open.tipo==='nfce'?'NFC-e':'NF-e'} (${String(open.status).replaceAll('_',' ')}). ${open.tipo===tipo?'':'Uma venda leva NF-e ou NFC-e, não as duas. '}Abra a nota existente.`,409,{nota_id:String(open.id)})
}

/** Rascunho da nota de uma venda confirmada (uma por venda e ambiente, enquanto não cancelada). */
export async function createProductInvoice(company:number,actor:number,input:ProductInvoiceCreate,key:string){
 context(company,actor);const data=productInvoiceCreateSchema.parse(input),modelo:NfeModel=data.modelo===65?65:55,tipo=modelo===65?'nfce':'nfe'
 return withTransaction(async client=>{
  const config=await fiscalConfig(client,company)
  emissorDeProdutos(config?.provedor)
  const external=`${tipo}-${fingerprint({company,key})}`
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:nfe:${company}:${data.venda_id}`])
  const existing=(await query(client,'SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND referencia_externa=$2 FOR UPDATE',[company,external]))[0]
  if(existing){if(!await replay(client,company,actor,existing,'criar',key,data))throw new ErpDomainError('IDEMPOTENCY_CONFLICT','Referência de operação já existente.',409);return {record:publicRecord(existing),reused:true}}
  const sale=await saleData(client,company,data.venda_id,true)
  await conferirNotaUnica(client,company,data.venda_id,tipo,ambienteDe(config!))
  assertSale(sale.sale)
  const built=build(sale,config,modelo,external,data)
  const nota=conferir(built,config);assertPronta(nota.issues)
  const created=(await query(client,`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,configuracao_fiscal_id,tipo,direcao,status,natureza_operacao,referencia_externa,provedor,ambiente,modelo_emissao,
   valor_produtos,valor_total,destinatario_documento,emitente_snapshot,destinatario_snapshot,integracao_snapshot,metadata,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,'saida','rascunho',$6,$7,$8,$9,$5,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$17) RETURNING *`,
   [company,sale.sale.cliente_id,data.venda_id,config!.id,tipo,(built.payload as Row).naturezaOperacao,external,config!.provedor,config!.ambiente==='producao'?'producao':'homologacao',
    nota.totais.produtos,nota.totais.total,limparDocumento(sale.customer.documento)||null,JSON.stringify(issuer(config)),JSON.stringify(sale.customer),
    JSON.stringify({numeracao:'erp',payload:built.payload}),JSON.stringify({observacoes:data.observacoes??null,natureza_operacao:data.natureza_operacao??null}),actor]))[0]
  await children(client,company,actor,created,saleLines(sale),built.payload as Row)
  await history(client,company,actor,created,'criada',null,'rascunho')
  await recordOperation(client,company,actor,created,'criar',key,data)
  await syncSale(client,company,created)
  return {record:publicRecord(created),reused:false,avisos:nota.issues.filter(issue=>issue.gravidade==='aviso')}
 })
}
const issuer=(config:Row|null)=>config?{razao_social:config.razao_social,nome_fantasia:config.nome_fantasia,cnpj:config.cnpj,inscricao_estadual:config.inscricao_estadual,
 regime_tributario:config.regime_tributario,municipio:config.endereco_municipio,uf:config.endereco_uf,codigo_municipio:config.endereco_codigo_municipio}:{}

type Acao=ReturnType<typeof productInvoiceActionSchema.parse>
/** Emitir, consultar, cancelar, corrigir (carta de correção) ou excluir o rascunho. */
export async function actOnProductInvoice(company:number,actor:number,id:number,input:ProductInvoiceAction){
 context(company,actor);const data=productInvoiceActionSchema.parse(input)
 if(data.acao==='emitir')return emitir(company,actor,id,data)
 if(data.acao==='consultar')return consultar(company,actor,id,data)
 // O certificado é aberto antes da transação: ela não fica presa esperando o arquivo.
 const emissor=data.acao==='excluir'?null:await contextoSefaz(company,'erp.vendas.gerenciar')
 const out=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(await replay(client,company,actor,row,data.acao,data.chave_operacao,data))return {row,reused:true,arquivos:false}
  conferirVersao(row,data)
  let done:Row
  if(data.acao==='excluir'){
   if(row.status!=='rascunho')throw new ErpDomainError('INVALID_STATE','Só rascunhos podem ser excluídos. Para notas emitidas, use o cancelamento.',409)
   done=(await query(client,'UPDATE erp.notas_fiscais SET excluido_em=now(),versao=versao+1,atualizado_por=$3 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,id,actor]))[0]
   await history(client,company,actor,done,'excluida','rascunho','rascunho',{motivo:data.motivo??null})
   if(row.venda_id&&row.finalidade!=='devolucao')await client.query(`UPDATE erp.vendas SET fiscal_status='nao_emitida' WHERE empresa_id=$1 AND id=$2 AND fiscal_status='pronta_emissao'`,[company,row.venda_id])
  }else done=data.acao==='cancelar'?await cancelar(client,company,actor,row,data,contextoDaNota(emissor!.contexto,row)):await corrigir(client,company,actor,row,data,contextoDaNota(emissor!.contexto,row))
  await recordOperation(client,company,actor,done,data.acao,data.chave_operacao,data)
  await syncSale(client,company,done)
  return {row:done,reused:false,arquivos:['emitida','cancelada'].includes(String(done.status))}
 })
 if(out.arquivos)await fetchProductInvoiceDocuments(company,id).catch(()=>undefined)
 return {record:publicRecord(out.row),reused:out.reused}
}
function conferirVersao(row:Row,data:Acao){
 if(Number(row.versao)!==data.versao)throw new ErpDomainError('STALE_VERSION','A nota mudou. Consulte os dados atuais antes de confirmar.',409)
}
/** A nota fala com a SEFAZ no ambiente em que nasceu, mesmo que a empresa já tenha trocado de homologação para produção. */
const contextoDaNota=(contexto:ProductInvoiceContext,row:Row):ProductInvoiceContext=>({...contexto,ambiente:ambienteOf(row)})
const horasDesde=(value:unknown)=>(Date.now()-new Date(String(value)).getTime())/3_600_000

// ---------------------------------------------------------------- Emissão em duas etapas
// 1) Numa transação: número reservado, XML assinado e gravado, nota em "aguardando retorno". 2) Fora dela: envio à SEFAZ.
// 3) Em outra transação: o resultado. Se o servidor cair no meio, a nota fica aguardando e a consulta resolve pela chave.
/** O último envio da nota (integracao_snapshot.envio). `offline`: NFC-e emitida sem a SEFAZ, entregue ao cliente e enviada depois. */
type Envio={chave:string;serie:number;numero:number;emissao:string;enviada_em:string;offline:boolean;contingencia:{desde:string;motivo:string}|null;qr_code:string|null}
type Contingencia={offline:boolean;desde:Date;motivo:string}
const envioDe=(row:Row)=>(snapshotOf(row).envio??null) as Envio|null

async function emitir(company:number,actor:number,id:number,data:Acao){
 const emissor=await contextoSefaz(company,'erp.vendas.gerenciar')
 const pronta=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(await replay(client,company,actor,row,'emitir',data.chave_operacao,data))return {row,reused:true as const}
  conferirVersao(row,data)
  if(!['rascunho','falha'].includes(String(row.status)))throw new ErpDomainError('INVALID_STATE','A nota já foi enviada ou finalizada.',409)
  // A nota sai com os cadastros atuais (corrigir o produto ou o cliente e emitir de novo já vale).
  const config=await fiscalConfig(client,company)
  if(!config||config.provedor!==row.provedor||ambienteDe(config)!==ambienteOf(row))
   throw new ErpDomainError('INVALID_STATE','A configuração fiscal mudou (provedor ou ambiente). Exclua este rascunho e crie a nota de novo.',409)
  if(row.venda_id&&row.finalidade!=='devolucao'){
   await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:nfe:${company}:${row.venda_id}`])
   await conferirNotaUnica(client,company,row.venda_id,String(row.tipo),ambienteOf(row),row.id)
  }
  const {built,customer,lines}=await sourceFor(client,company,row,config),nota=conferir(built,config)
  assertPronta(nota.issues)
  // NFC-e já entregue ao cliente sem a SEFAZ e rejeitada depois: corrigida, sai com a mesma data e o mesmo aviso de contingência.
  const anterior=envioDe(row),offline=anterior?.offline&&anterior.contingencia?{offline:true,desde:new Date(anterior.contingencia.desde),motivo:anterior.contingencia.motivo}:null
  const updated=await preparar(client,company,actor,row,config,contextoDaNota(emissor.contexto,row),{payload:built.payload as Row,customer,produtos:nota.totais.produtos,
   emissao:offline?new Date(anterior!.emissao):new Date(),contingencia:offline})
  await children(client,company,actor,updated,lines,built.payload as Row)
  await history(client,company,actor,updated,'enviada',row.status,'aguardando_retorno',{numero:updated.numero,serie:updated.serie})
  await recordOperation(client,company,actor,updated,'emitir',data.chave_operacao,data)
  await syncSale(client,company,updated)
  return {row:updated,config,reused:false as const}
 })
 if(pronta.reused)return {record:publicRecord(pronta.row),reused:true}
 const row=await transmitir(company,actor,pronta.row,pronta.config,emissor.contexto)
 return {record:publicRecord(row),reused:false}
}

/** Reserva o número, monta e assina a nota e grava tudo como "aguardando retorno". Nada vai à SEFAZ aqui. */
async function preparar(client:SQLClient,company:number,actor:number,row:Row,config:Row,contexto:ProductInvoiceContext,
 nota:{payload:Row;customer?:Row;produtos?:number;emissao:Date;contingencia:Contingencia|null}):Promise<Row>{
 const {serie,numero}=await reservarNumero(client,company,config,row),anterior=envioDe(row)
 const codigo=anterior&&anterior.numero===numero&&anterior.serie===serie?anterior.chave.slice(35,43):undefined
 const pronta=emissorDeProdutos(row.provedor).prepare({contexto,payload:nota.payload,emitente:config,serie,numero,emissao:nota.emissao,contingencia:nota.contingencia,codigo})
 const envio:Envio={chave:pronta.chave,serie,numero,emissao:nota.emissao.toISOString(),enviada_em:new Date().toISOString(),offline:nota.contingencia?.offline===true,
  contingencia:nota.contingencia?{desde:nota.contingencia.desde.toISOString(),motivo:nota.contingencia.motivo}:null,qr_code:pronta.qr_code}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET status='aguardando_retorno',numero=$3,serie=$4,emitente_snapshot=$5::jsonb,destinatario_snapshot=COALESCE($6::jsonb,destinatario_snapshot),
  integracao_snapshot=integracao_snapshot||$7::jsonb,payload_enviado=$8::jsonb,provedor_documento_id=NULL,resposta_provedor='{}'::jsonb,erro_codigo=NULL,erro_mensagem=NULL,codigo_status_sefaz=NULL,motivo_status_sefaz=NULL,
  valor_produtos=COALESCE($9,valor_produtos),valor_total=$10,natureza_operacao=$11,versao=versao+1,atualizado_por=$12 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,String(numero),String(serie),JSON.stringify(issuer(config)),nota.customer?JSON.stringify(nota.customer):null,JSON.stringify({numeracao:'erp',payload:nota.payload,envio,envio_incerto:true,numero_perdido:false}),
   JSON.stringify(nota.payload),nota.produtos??null,pronta.total,nota.payload.naturezaOperacao,actor]))[0]
 await guardarAssinada(client,company,actor,row.id,pronta.chave,pronta.xml)
 return updated
}

/** Envia a nota já gravada e aplica o resultado. Com a SEFAZ fora do ar: a NF-e vai pelo servidor reserva e a NFC-e sai em contingência. */
async function transmitir(company:number,actor:number,row:Row,config:Row,base:ProductInvoiceContext):Promise<Row>{
 const adapter=emissorDeProdutos(row.provedor),contexto=contextoDaNota(base,row),envio=envioDe(row)!
 const xml=await lerXmlGuardado(null,company,row.id,'nfe_assinada',envio.chave)
 const result=await adapter.transmit({contexto,chave:envio.chave,xml:xml!})
 const foraDoAr=result.nao_recebida===true&&result.codigo==='SEFAZ_FORA_DO_AR'
 if(foraDoAr&&envio.offline)return (await aplicarEnvio(company,actor,row.id,envio.chave,{...result,status:'aguardando_retorno'})).row
 if(foraDoAr&&!envio.contingencia){
  const nfce=row.tipo==='nfce'
  if(nfce||await adapter.contingencyAvailable(contexto)){
   const refeita=await withTransaction(async client=>{
    const atual=await noteRow(client,company,Number(row.id))
    if(atual.status!=='aguardando_retorno'||envioDe(atual)?.chave!==envio.chave)return null
    const agora=new Date(),motivo=nfce?'SEFAZ fora do ar no momento da venda':'SEFAZ do estado fora do ar'
    const nova=await preparar(client,company,actor,atual,config,contexto,{payload:snapshotOf(atual).payload as Row,emissao:agora,contingencia:{offline:nfce,desde:agora,motivo}})
    await history(client,company,actor,nova,'contingencia','aguardando_retorno','aguardando_retorno',{motivo})
    return nova
   })
   if(!refeita)return row
   return nfce?refeita:transmitir(company,actor,refeita,config,base)
  }
 }
 return (await aplicarEnvio(company,actor,row.id,envio.chave,result)).row
}

/** Aplica o resultado do envio ou da consulta, se a nota ainda estiver esperando por esta chave. */
async function aplicarEnvio(company:number,actor:number,id:unknown,chave:string,result:FiscalProviderResult){
 const out=await withTransaction(async client=>{
  const row=await noteRow(client,company,Number(id))
  if(envioDe(row)?.chave!==chave)return {row,aplicado:false}
  // 539 com uma chave que é desta mesma nota (envio anterior que chegou): a autorizada é aquela.
  const existente=result.numero_perdido?String((result.resposta as Row).chave_existente??''):''
  if(existente&&existente!==chave&&(await chavesEnviadas(client,company,id)).includes(existente)){
   const envio={...envioDe(row)!,chave:existente}
   const outra=(await query(client,`UPDATE erp.notas_fiscais SET integracao_snapshot=integracao_snapshot||$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
    [company,id,JSON.stringify({envio}),actor]))[0]
   return {row:outra,aplicado:false,consultar:true}
  }
  if(['emitida','falha','cancelada'].includes(result.status))return applyProductInvoiceResult(client,company,actor,row,result)
  // Ainda sem resposta: guarda a explicação para a tela e tenta de novo depois.
  if(row.status!=='aguardando_retorno')return {row,aplicado:false}
  const updated=(await query(client,`UPDATE erp.notas_fiscais SET resposta_provedor=resposta_provedor||$3::jsonb,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
   [company,id,JSON.stringify({codigo:result.codigo??null,mensagem:result.mensagem??null}),actor]))[0]
  return {row:updated,aplicado:false}
 })
 if('consultar' in out&&out.consultar)return consultarEnvio(company,actor,out.row,(await contextoSefaz(company,'erp.vendas.gerenciar')).contexto)
 if(['emitida','cancelada'].includes(String(out.row.status)))await fetchProductInvoiceDocuments(company,Number(id)).catch(()=>undefined)
 return {row:out.row as Row,aplicado:out.aplicado}
}

/** NFC-e fora do prazo de envio na hora (5 minutos): não dá mais para mandar o mesmo XML. */
const PRAZO_NFCE_MINUTOS=4
/** Descobre o destino de uma nota "aguardando retorno": consulta pela chave e só reenvia com a certeza de que não chegou. */
async function consultarEnvio(company:number,actor:number,row:Row,base:ProductInvoiceContext):Promise<{row:Row;aplicado:boolean}>{
 const adapter=emissorDeProdutos(row.provedor),contexto=contextoDaNota(base,row),envio=envioDe(row)
 if(!envio)return {row,aplicado:false}
 const xml=await lerXmlGuardado(null,company,row.id,'nfe_assinada',envio.chave)
 const result=envio.offline&&xml?await adapter.transmit({contexto,chave:envio.chave,xml}):await adapter.consult({contexto,chave:envio.chave,xml})
 if(result.codigo==='NAO_RECEBIDA'&&xml){
  if(row.tipo==='nfce'&&horasDesde(envio.emissao)*60>PRAZO_NFCE_MINUTOS)
   return aplicarEnvio(company,actor,row.id,envio.chave,{status:'falha',codigo:'NAO_RECEBIDA',mensagem:'A SEFAZ não recebeu esta nota e o prazo de envio passou. Emita de novo: ela sai com o mesmo número.',resposta:{}})
  return aplicarEnvio(company,actor,row.id,envio.chave,semRecusa(await adapter.transmit({contexto,chave:envio.chave,xml})))
 }
 return aplicarEnvio(company,actor,row.id,envio.chave,semRecusa(result))
}
/** Na consulta, SEFAZ fora do ar ou certificado recusado não dizem nada sobre a nota: ela continua aguardando. */
const semRecusa=(result:FiscalProviderResult):FiscalProviderResult=>result.status==='falha'&&result.nao_recebida?{...result,status:'aguardando_retorno'}:result

const pendente=(row:Row)=>row.status==='aguardando_retorno'||(row.status==='emitida'&&(cancelamentoOf(row)?.pendente===true||Boolean(respostaOf(row).correcao_pendente)))
async function consultar(company:number,actor:number,id:number,data:Acao){
 const {row,reused}=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(await replay(client,company,actor,row,'consultar',data.chave_operacao,data))return {row,reused:true}
  conferirVersao(row,data)
  if(!pendente(row))throw new ErpDomainError('INVALID_STATE','A nota não está aguardando resultado da SEFAZ.',409)
  await recordOperation(client,company,actor,row,'consultar',data.chave_operacao,data)
  return {row,reused:false}
 })
 return {record:publicRecord(reused?row:(await resolver(company,actor,row)).row),reused}
}
async function resolver(company:number,actor:number,row:Row){
 const {contexto}=await contextoSefaz(company,'erp.vendas.gerenciar')
 return row.status==='aguardando_retorno'?consultarEnvio(company,actor,row,contexto):conferirEventos(company,actor,row,contexto)
}
/** Cancelamento ou carta de correção sem resposta: a consulta da nota diz se foram registrados. */
async function conferirEventos(company:number,actor:number,row:Row,base:ProductInvoiceContext){
 const chave=String(row.chave_acesso??''),result=await emissorDeProdutos(row.provedor).consult({contexto:contextoDaNota(base,row),chave})
 if(!['emitida','cancelada'].includes(result.status))return {row,aplicado:false}
 const out=await withTransaction(async client=>{
  const atual=await noteRow(client,company,Number(row.id))
  if(atual.status!=='emitida'||!pendente(atual))return {row:atual,aplicado:false}
  if(result.status==='cancelada')return applyProductInvoiceResult(client,company,actor,atual,result)
  const resposta={...respostaOf(atual)},carta=resposta.correcao_pendente as Row|null|undefined,correcoes=correcoesDe(atual)
  let evento='cancelamento_nao_registrado'
  if(cancelamentoOf(atual)?.pendente===true)resposta.cancelamento={...cancelamentoOf(atual),pendente:false,mensagem:'A SEFAZ não recebeu o pedido de cancelamento. A nota continua válida: cancele de novo.'}
  if(carta){
   const registrada=result.cartas?.find(item=>item.sequencial===Number(carta.sequencial??correcoes.length+1))
   evento=registrada?'carta_correcao_registrada':'carta_correcao_recusada';resposta.correcao_pendente=null
   if(registrada){resposta.correcoes=[...correcoes,{...registrada,registrada_em:new Date().toISOString()}];await guardarArquivos(client,company,actor,atual.id,chave,result.arquivos)}
   else resposta.correcao_recusada={mensagem:'A SEFAZ não recebeu a carta de correção. Envie de novo.',em:new Date().toISOString()}
  }
  const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,atual.id,JSON.stringify(resposta),actor]))[0]
  await history(client,company,actor,updated,evento,'emitida','emitida')
  return {row:updated,aplicado:true}
 })
 if(out.aplicado)await fetchProductInvoiceDocuments(company,Number(row.id)).catch(()=>undefined)
 return out
}
const correcoesDe=(row:Row)=>(Array.isArray(respostaOf(row).correcoes)?respostaOf(row).correcoes:[]) as Row[]

/** O envio do evento pode ser repetido sem risco (a SEFAZ recusa o segundo igual), por isso acontece com a nota travada. */
async function cancelar(client:SQLClient,company:number,actor:number,row:Row,data:Acao,contexto:ProductInvoiceContext){
 if(row.status!=='emitida')throw new ErpDomainError('INVALID_STATE',envioDe(row)?.offline?'Esta NFC-e ainda não chegou à SEFAZ. Consulte a nota e cancele depois da autorização.':'Só notas autorizadas podem ser canceladas.',409)
 if(cancelamentoOf(row)?.pendente===true)throw new ErpDomainError('INVALID_STATE','O cancelamento desta nota já foi pedido. Consulte a nota.',409)
 const motivo=String(data.motivo||'').trim()
 if(motivo.length<15)throw new ErpDomainError('VALIDATION_ERROR','A justificativa do cancelamento precisa ter ao menos 15 caracteres.',422,{campos:[{campo:'motivo',mensagem:'Mínimo de 15 caracteres.'}]})
 const result=await emissorDeProdutos(row.provedor).cancel({contexto,chave:String(row.chave_acesso),protocolo:String(row.protocolo??''),motivo})
 if(result.status==='falha')throw new ErpDomainError('PROVIDER_REJECTED',result.mensagem??'A SEFAZ recusou o cancelamento.',422,{campos:result.erros??[]})
 const resposta={...respostaOf(row),cancelamento:{pendente:true,motivo,solicitado_em:new Date().toISOString()}}
 if(result.status==='cancelada')return (await applyProductInvoiceResult(client,company,actor,{...row,resposta_provedor:resposta},result)).row
 const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,row.id,JSON.stringify(resposta),actor]))[0]
 await history(client,company,actor,updated,'cancelamento_solicitado','emitida','emitida',{codigo:result.codigo??null})
 return updated
}
/** Carta de correção (só NF-e; vale a última; até 20 por nota). */
async function corrigir(client:SQLClient,company:number,actor:number,row:Row,data:Acao,contexto:ProductInvoiceContext){
 if(row.tipo!=='nfe')throw new ErpDomainError('INVALID_STATE','A NFC-e não aceita carta de correção. Para corrigir, cancele e emita outra.',409)
 if(row.status!=='emitida'||cancelamentoOf(row)?.pendente===true)throw new ErpDomainError('INVALID_STATE','Só notas autorizadas (sem cancelamento em andamento) aceitam carta de correção.',409)
 if(respostaOf(row).correcao_pendente)throw new ErpDomainError('INVALID_STATE','Já há uma carta de correção em processamento. Consulte a nota.',409)
 const correcao=String(data.correcao||'').trim()
 if(correcao.length<15||correcao.length>1000)throw new ErpDomainError('VALIDATION_ERROR','O texto da carta de correção precisa ter de 15 a 1.000 caracteres.',422,{campos:[{campo:'correcao',mensagem:'De 15 a 1.000 caracteres.'}]})
 const correcoes=correcoesDe(row),sequencial=correcoes.length+1
 if(sequencial>20)throw new ErpDomainError('INVALID_STATE','A nota já tem 20 cartas de correção (o máximo).',409)
 const result=await emissorDeProdutos(row.provedor).correct({contexto,chave:String(row.chave_acesso),sequencial,correcao})
 if(result.status==='falha')throw new ErpDomainError('PROVIDER_REJECTED',result.mensagem??'A carta de correção foi recusada.',422,{campos:result.erros??[]})
 const registrada=result.status==='registrada',agora=new Date().toISOString()
 const resposta={...respostaOf(row),correcao_recusada:null,...(registrada?{correcoes:[...correcoes,{sequencial,correcao,protocolo:result.protocolo??null,registrada_em:agora}],correcao_pendente:null}:{correcao_pendente:{sequencial,correcao,solicitada_em:agora}})}
 const updated=(await query(client,'UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *',[company,row.id,JSON.stringify(resposta),actor]))[0]
 await guardarArquivos(client,company,actor,row.id,String(row.chave_acesso),result.arquivos)
 await history(client,company,actor,updated,registrada?'carta_correcao_registrada':'carta_correcao_solicitada','emitida','emitida',{sequencial})
 return updated
}

/** Aplica a resposta da SEFAZ: autorização, recusa ou cancelamento. */
async function applyProductInvoiceResult(client:SQLClient,company:number,actor:number,row:Row,result:FiscalProviderResult):Promise<{row:Row;aplicado:boolean}>{
 const before=String(row.status),resposta=respostaOf(row),cancelamento=cancelamentoOf(row)
 const awaiting=before==='aguardando_retorno'||(result.status==='cancelada'&&before==='emitida')
 if(!['emitida','falha','cancelada'].includes(result.status)||!awaiting)return {row,aplicado:false}
 const auth=result.autorizacao||{},failed=result.status==='falha',cancelled=result.status==='cancelada'
 if(!failed&&before==='aguardando_retorno'&&!auth.chave_acesso)return {row,aplicado:false}
 const next=cancelled?{...resposta,cancelamento:{...(cancelamento||{}),pendente:false,situacao:'cancelada',confirmado_em:new Date().toISOString()},
  ...(result.resposta.cancelProt?{cancelProt:result.resposta.cancelProt}:{})}
  :{...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,...(result.erros?{erros:result.erros}:{})}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET status=$3,resposta_provedor=$4::jsonb,erro_codigo=$5,erro_mensagem=$6,
  emitida_em=CASE WHEN $3='falha' THEN emitida_em ELSE COALESCE(emitida_em,$7::timestamptz,now()) END,autorizada_em=CASE WHEN $3='falha' THEN autorizada_em ELSE COALESCE(autorizada_em,now()) END,
  cancelada_em=CASE WHEN $3='cancelada' THEN now() ELSE cancelada_em END,
  chave_acesso=COALESCE(chave_acesso,$8),provedor_documento_id=COALESCE(provedor_documento_id,$8),protocolo=COALESCE(protocolo,$9),
  codigo_status_sefaz=COALESCE($10,codigo_status_sefaz),motivo_status_sefaz=COALESCE($11,motivo_status_sefaz),
  integracao_snapshot=CASE WHEN $13 THEN integracao_snapshot||$12::jsonb ELSE integracao_snapshot END,
  versao=versao+1,atualizado_por=$14 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,result.status,JSON.stringify(next),failed?result.codigo??'REJEITADA':null,failed?result.mensagem??'A SEFAZ recusou a nota.':null,envioDe(row)?.emissao??null,
   auth.chave_acesso??null,auth.protocolo??null,(result.resposta.cStat as string|undefined)??null,(result.resposta.xMotivo as string|undefined)??null,
   JSON.stringify({envio_incerto:false,...(failed?{numero_perdido:result.numero_perdido===true}:{})}),before==='aguardando_retorno',actor]))[0]
 const chave=String(updated.chave_acesso??envioDe(row)?.chave??'')
 if(!failed)await guardarArquivos(client,company,actor,row.id,chave,result.arquivos)
 await history(client,company,actor,updated,'retorno_'+result.status,before,result.status,{codigo:result.codigo??null,mensagem:result.mensagem??null})
 await syncSale(client,company,updated)
 return {row:updated,aplicado:true}
}

/** Consulta automática (relógio) de uma nota de produto pendente. */
export async function refreshProductInvoice(company:number,actor:number,id:number){
 context(company,actor)
 const row=await withTransaction(client=>noteRow(client,company,id))
 if(!pendente(row))return {aplicado:false,status:String(row.status)}
 const done=await resolver(company,actor,row)
 return {aplicado:done.aplicado,status:String(done.row.status)}
}

export async function listProductInvoices(company:number,input:{venda_id?:number;status?:string;busca?:string;pagina?:number;por_pagina?:number}={}){
 context(company);const page=input.pagina||1,size=input.por_pagina||20
 const rows=await runQuery<Row>(`SELECT n.*,count(*) OVER()::int __total FROM erp.notas_fiscais n WHERE empresa_id=$1 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL${await noteScope(null,'n')}
  AND ($2::bigint IS NULL OR venda_id=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR numero ILIKE '%'||$4||'%' OR destinatario_snapshot->>'nome' ILIKE '%'||$4||'%' OR chave_acesso LIKE '%'||$4||'%')
  ORDER BY criado_em DESC,id DESC LIMIT $5 OFFSET $6`,[company,input.venda_id??null,input.status??null,input.busca??null,size,(page-1)*size])
 const total=Number(rows[0]?.__total||0)
 return {records:rows.map(publicRecord),total,page,pageSize:size,hasMore:page*size<total}
}
export async function getProductInvoice(company:number,id:number){
 context(company)
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL${await noteScope(null,'notas_fiscais')}`,[company,id])
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 const [items,events]=await Promise.all([
  runQuery<Row>(`SELECT numero_item,descricao,quantidade,valor_unitario,valor_total,desconto,ncm,cfop,cst,csosn,unidade FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL ORDER BY numero_item,id`,[company,id]),
  runQuery<Row>('SELECT evento,status_anterior,status_novo,payload,criado_em FROM erp.notas_fiscais_eventos WHERE empresa_id=$1 AND nota_fiscal_id=$2 ORDER BY id DESC LIMIT 100',[company,id])])
 return {record:publicRecord(row),items,events}
}

// ---------------------------------------------------------------- NF-e de devolução
// Devolução de venda: a empresa emite NF-e de entrada (finalidade 4) citando a NF-e/NFC-e da venda, com os itens e as
// quantidades da devolução registrada. Devolução de compra: NF-e de saída para o fornecedor citando a NF-e dele
// importada na compra. Depois de criada, segue o mesmo caminho das outras notas (emitir, consultar, cancelar, carta).
type ReturnLine=Row&{quantidade:number;valor_unitario:number;ref:{chaveAcesso:string;nItem:number}|null}
async function returnData(client:SQLClient,company:number,origem:ReturnInvoiceOrigin,lock:boolean,config:Row|null){
 if(origem.tipo==='devolucao_venda'){
  const dev=(await query(client,`SELECT id,numero,venda_id,cliente_id FROM erp.devolucoes WHERE empresa_id=$1 AND id=$2${lock?' FOR SHARE':''}`,[company,origem.devolucao_id]))[0]
  if(!dev)throw new ErpDomainError('NOT_FOUND','Devolução não encontrada nesta empresa.',404)
  const sale=await saleData(client,company,Number(dev.venda_id),false)
  const notes=await query(client,`SELECT id,chave_acesso FROM erp.notas_fiscais WHERE empresa_id=$1 AND venda_id=$2 AND tipo IN ('nfe','nfce') AND finalidade='normal'
   AND direcao='saida' AND modo_operacao='real' AND ambiente=$3 AND status='emitida' AND chave_acesso ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$' AND excluido_em IS NULL ORDER BY id`,[company,dev.venda_id,ambienteDe(config??{})])
  const noteItems=notes.length?await query(client,`SELECT nota_fiscal_id,venda_item_id,numero_item FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=ANY($2::bigint[]) AND excluido_em IS NULL`,
   [company,notes.map(note=>note.id)]):[]
  const devItems=await query(client,`SELECT venda_item_id,quantidade,valor FROM erp.devolucoes_itens WHERE empresa_id=$1 AND devolucao_id=$2 ORDER BY id`,[company,dev.id])
  const lines=devItems.map((devItem):ReturnLine=>{
   const item:Row=sale.items.find(saleItem=>String(saleItem.id)===String(devItem.venda_item_id))||{}
   const noteItem=noteItems.find(entry=>String(entry.venda_item_id)===String(devItem.venda_item_id))
   const note=noteItem&&notes.find(entry=>String(entry.id)===String(noteItem.nota_fiscal_id))
   const quantidade=Number(devItem.quantidade)
   return {...item,venda_item_id:devItem.venda_item_id,quantidade,valor_unitario:Math.round(Number(devItem.valor)/quantidade*1e10)/1e10,desconto:0,
    ref:note?{chaveAcesso:String(note.chave_acesso),nItem:Number(noteItem!.numero_item)}:null}
  }).filter(line=>line.produto&&!line.servico_id)
  return {kind:'venda' as const,numero:`Devolução ${dev.numero??dev.id}`,venda_id:Number(dev.venda_id),compra_id:null,entidade_id:dev.cliente_id??sale.sale.cliente_id,
   customer:sale.customer,lines,chaves:[...new Set(lines.map(line=>line.ref?.chaveAcesso).filter(Boolean))] as string[]}
 }
 const purchase=(await query(client,`SELECT id,numero,fornecedor_id,metadata FROM erp.compras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL${lock?' FOR SHARE':''}`,[company,origem.compra_id]))[0]
 if(!purchase)throw new ErpDomainError('NOT_FOUND','Compra não encontrada nesta empresa.',404)
 const meta=(purchase.metadata||{}) as Row
 // CP-40: cada devolução de parte da compra tem a sua nota, só com o que voltou nela.
 const parcial=origem.parcial?((meta.devolucoes_parciais??[]) as Array<{n:number;itens:Array<{compra_item_id:number;quantidade:number}>}>).find(item=>item.n===origem.parcial):undefined
 if(origem.parcial?!parcial:!meta.devolucao_fornecedor)throw new ErpDomainError('INVALID_STATE','Registre a devolução da compra ao fornecedor antes de emitir a nota de devolução.',409)
 const entry=(await query(client,`SELECT id,chave_acesso FROM erp.notas_fiscais WHERE empresa_id=$1 AND (compra_id=$2 OR id=$3) AND direcao='entrada' AND chave_acesso ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$' AND excluido_em IS NULL ORDER BY id LIMIT 1`,[company,purchase.id,(meta.nota_religada as {nota_id?:number}|undefined)?.nota_id??null]))[0]
 const entryItems=entry?await query(client,`SELECT compra_item_id,numero_item FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL`,[company,entry.id]):[]
 const items=await query(client,`SELECT i.id AS compra_item_id,i.descricao,i.quantidade,i.valor_unitario,i.produto_id,i.servico_id,${PRODUCT_JSON}
  FROM erp.compras_itens i LEFT JOIN erp.produtos p ON p.empresa_id=i.empresa_id AND p.id=i.produto_id WHERE i.empresa_id=$1 AND i.compra_id=$2 AND (i.excluido_em IS NULL OR i.id=ANY($3::bigint[])) ORDER BY i.id`,[company,purchase.id,parcial?.itens.map(item=>item.compra_item_id)??[]])
 const devolvida=(item:Row)=>parcial?Number(parcial.itens.find(row=>String(row.compra_item_id)===String(item.compra_item_id))?.quantidade??0):Number(item.quantidade)
 const products=items.filter(item=>item.produto&&!item.servico_id)
 const lines=products.map((item,index):ReturnLine=>{
  const mapped=entryItems.find(row=>String(row.compra_item_id)===String(item.compra_item_id))
  return {...item,quantidade:devolvida(item),valor_unitario:Number(item.valor_unitario),desconto:0,
   ref:entry?{chaveAcesso:String(entry.chave_acesso),nItem:Number(mapped?.numero_item??index+1)}:null}
 }).filter(line=>line.quantidade>0)
 return {kind:'compra' as const,numero:`Devolução ${parcial?`${parcial.n} `:''}da compra ${purchase.numero??purchase.id}`,venda_id:null,compra_id:Number(purchase.id),entidade_id:purchase.fornecedor_id,
  customer:(await personData(client,company,purchase.fornecedor_id))||{},lines,chaves:entry?[String(entry.chave_acesso)]:[]}
}
function buildReturn(data:Awaited<ReturnType<typeof returnData>>,config:Row|null,referencia:string,observacoes?:string){
 const total=Math.round(data.lines.reduce((sum,line)=>sum+line.quantidade*line.valor_unitario,0)*100)/100
 return buildNfePayload({modelo:55,referencia,config,customer:data.customer,carrier:null,hoje:erpToday(),observacoes,rules:(config?.regras_fiscais as Row[]|undefined)??[],
  sale:{numero:data.numero,total,frete:0,modalidade_frete:'sem_frete'},parcels:[],
  items:data.lines.map(line=>({descricao:String(line.descricao||''),quantidade:line.quantidade,valor_unitario:line.valor_unitario,desconto:0,produto:(line.produto||null) as Row|null})),
  devolucao:{tipo:data.kind,chaves:data.chaves,referencias:data.lines.map(line=>line.ref)}})
}
/** A nota com os cadastros atuais: da venda ou, na devolução, da devolução registrada. */
async function sourceFor(client:SQLClient,company:number,row:Row,config:Row|null){
 const meta=(row.metadata||{}) as Row
 if(row.finalidade==='devolucao'){
  const data=await returnData(client,company,returnInvoiceOriginSchema.parse(meta.origem),true,config)
  return {built:buildReturn(data,config,String(row.referencia_externa),(meta.observacoes as string|undefined)??undefined),customer:data.customer,lines:data.lines as Row[]}
 }
 const sale=await saleData(client,company,Number(row.venda_id),true)
 assertSale(sale.sale)
 return {built:build(sale,config,modelOf(row),String(row.referencia_externa),{natureza_operacao:(meta.natureza_operacao as string|undefined)??undefined,observacoes:(meta.observacoes as string|undefined)??undefined}),
  customer:sale.customer,lines:saleLines(sale)}
}
const originKey=(origem:ReturnInvoiceOrigin)=>origem.tipo==='devolucao_venda'?`devolucao:${origem.devolucao_id}`:`compra:${origem.compra_id}${origem.parcial?`:${origem.parcial}`:''}`
async function returnNotes(client:SQLClient,company:number,origem:ReturnInvoiceOrigin){
 return (await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND finalidade='devolucao' AND tipo='nfe' AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL
  AND metadata->'origem'=$2::jsonb ORDER BY id DESC`,[company,JSON.stringify(origem)])).map(publicRecord)
}

/** Prévia da NF-e de devolução: o que vai na nota e o que falta. Não grava nada. */
export async function previewReturnInvoice(company:number,origemInput:unknown){
 context(company);const origem=returnInvoiceOriginSchema.parse(origemInput)
 return withTransaction(async client=>{
  const config=await fiscalConfig(client,company),data=await returnData(client,company,origem,false,config)
  const built=buildReturn(data,config,'previa'),{issues,totais}=conferir(built,config)
  if(!config?.provedor||config.provedor===SIMULATOR)issues.unshift({campo:'provedor',gravidade:'erro',mensagem:SEM_EMISSAO_REAL})
  if(!data.lines.length)issues.unshift({campo:'itens',gravidade:'erro',mensagem:'A devolução não tem produtos para a nota.'})
  const payload=built.payload as Row
  return {pronta:!blocking(issues).length,issues,totais,interestadual:built.interestadual,provedor:config?.provedor??SIMULATOR,ambiente:config?.ambiente??'homologacao',
   natureza_operacao:String(payload.naturezaOperacao),tipo_operacao:Number(payload.tipoOperacao),
   referencias:data.chaves,destinatario:String(data.customer.nome||''),
   itens:(payload.items as Row[]).map((item,index)=>({descricao:item.descricao,quantidade:item.quantidade,valor_total:item.valorTotal,ncm:item.ncm,cfop:item.cfop,cst:item.cst??null,csosn:item.csosn??null,
    nfe_referenciada:item.nfeReferenciada??null,regra:built.regras.find(entry=>entry.item===index)?.nome??null})),notas:await returnNotes(client,company,origem)}
 })
}

/** Rascunho da NF-e de devolução (uma por devolução, enquanto não cancelada). Emitir é a ação "emitir" da nota. */
export async function createReturnInvoice(company:number,actor:number,input:ReturnInvoiceCreate,key:string){
 context(company,actor);const data=returnInvoiceCreateSchema.parse(input)
 return withTransaction(async client=>{
  const config=await fiscalConfig(client,company)
  emissorDeProdutos(config?.provedor)
  const external=`nfe-${fingerprint({company,key})}`
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:nfe-devolucao:${company}:${originKey(data.origem)}`])
  const existing=(await query(client,'SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND referencia_externa=$2 FOR UPDATE',[company,external]))[0]
  if(existing){if(!await replay(client,company,actor,existing,'criar',key,data))throw new ErpDomainError('IDEMPOTENCY_CONFLICT','Referência de operação já existente.',409);return {record:publicRecord(existing),reused:true}}
  const open=(await returnNotes(client,company,data.origem)).find(note=>note.ambiente===ambienteDe(config!)&&!['cancelada','denegada'].includes(note.status))
  if(open)throw new ErpDomainError('INVALID_STATE',`Esta devolução já tem uma NF-e (${open.status.replaceAll('_',' ')}). Abra a nota existente.`,409,{nota_id:open.id})
  const source=await returnData(client,company,data.origem,true,config)
  if(!source.lines.length)throw new ErpDomainError('VALIDATION_ERROR','A devolução não tem produtos para a nota.',422)
  const built=buildReturn(source,config,external,data.observacoes)
  const nota=conferir(built,config);assertPronta(nota.issues)
  const created=(await query(client,`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,compra_id,configuracao_fiscal_id,tipo,direcao,finalidade,status,natureza_operacao,referencia_externa,provedor,ambiente,modelo_emissao,
   valor_produtos,valor_total,destinatario_documento,emitente_snapshot,destinatario_snapshot,integracao_snapshot,metadata,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,'nfe','saida','devolucao','rascunho',$6,$7,$8,$9,'nfe',$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$17) RETURNING *`,
   [company,source.entidade_id,source.venda_id,source.compra_id,config!.id,(built.payload as Row).naturezaOperacao,external,config!.provedor,config!.ambiente==='producao'?'producao':'homologacao',
    nota.totais.produtos,nota.totais.total,limparDocumento(source.customer.documento)||null,JSON.stringify(issuer(config)),JSON.stringify(source.customer),
    JSON.stringify({numeracao:'erp',payload:built.payload}),JSON.stringify({origem:data.origem,observacoes:data.observacoes??null}),actor]))[0]
  await children(client,company,actor,created,source.lines as Row[],built.payload as Row)
  await history(client,company,actor,created,'criada',null,'rascunho',{origem:data.origem})
  await recordOperation(client,company,actor,created,'criar',key,data)
  return {record:publicRecord(created),reused:false,avisos:nota.issues.filter(issue=>issue.gravidade==='aviso')}
 })
}
