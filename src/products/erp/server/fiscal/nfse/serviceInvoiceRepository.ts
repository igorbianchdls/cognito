import {saleHeaderDiscount} from '../../../shared/saleNotes'
import {spreadDiscount} from '../nfe/nfePayload'
import {isDryRun} from '@/lib/dryRun'
import { listKpiAggregates, listKpiClause } from '../../core/listKpis'
import { takeKpis } from '../../financeiro/financeKpis'
import {erpToday} from '../../core/businessDate'
import {createHash} from 'node:crypto'
import {withTransaction,runQuery,runErpSystemEffects,runWithErpTransactionClient,getErpTransactionClient,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {canonicalRequest} from '../../../shared/commercialContracts'
import {serviceInvoiceInputSchema,serviceInvoiceTotals,invoiceKeySchema,serviceInvoiceActionSchema,SIMULATION_NOTICE,
 type ServiceInvoiceInput,type ServiceInvoiceAction} from '../../../shared/serviceInvoiceContracts'
import {renderServiceInvoicePdf,SERVICE_INVOICE_PDF_LAYOUT_VERSION} from '../pdf/serviceInvoicePdf'
import {getFiscalProvider} from '../providers/registry'
import type {FiscalProviderResult} from '../../../shared/fiscalContracts'
import {noteScope,readFiscalConfig} from '../acesso'
import {danfseName,readOfficialDocument,renderStoredDanfse,storeOfficialDocuments} from '../documentosOficiais'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {buildDps,municipioDoCliente,nfseAccessKey,simulatedNfseXml,tomadorAddress} from './dps'
import {PROVEDOR_GOVERNO,rotaDaEmpresa} from './rotaEmissao'
import {openFiscalCertificate} from '../certificados'
import {montarXmlDps,type OpcoesGoverno} from '../governo/xmlDps'
import {financialCompositionSql,reverseErpPayment} from '../../core/repository'
import {assertErpPeriodOpen} from '../../contabilidade/periodRepository'
import {fiscalPdfPath,uploadFiscalPdf,readFiscalPdf} from '../pdf/fiscalPdfStorage'

type Row=Record<string,unknown>
// Provedor da nota: o simulador (sem validade fiscal) ou o governo (API nacional da NFS-e), conforme a configuração
// fiscal da empresa no momento em que a nota foi criada. Nota simulada nunca vira real.
const SIMULATOR='simulador_local'
const isSim=(row:Row)=>!row.provedor||row.provedor===SIMULATOR
const providerOf=(row:Row)=>getFiscalProvider(isSim(row)?SIMULATOR:String(row.provedor))
const ambienteOf=(row:Row)=>(row.ambiente==='producao'?'producao':'homologacao') as 'homologacao'|'producao'
type Extra={chave_idempotencia?:string;certificado?:{pfx:Buffer;senha:string}}
const request=(row:Row,payload:Record<string,unknown>={},extra:Extra={})=>({ambiente:ambienteOf(row),referencia_externa:String(row.referencia_externa),payload,
 ...(row.provedor_documento_id?{documento_provedor:String(row.provedor_documento_id)}:{}),...extra})
const markers={demo:true,simulado:true,sem_validade_fiscal:true,aviso:SIMULATION_NOTICE}
const markersOf=(row:Row)=>isSim(row)?markers:{}
const fingerprint=(value:unknown)=>createHash('sha256').update(canonicalRequest(value)).digest('hex')
function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}
async function query(client:SQLClient,sql:string,params:unknown[]){return (await client.query(getErpDatabaseContext()?.readOnly?sql.replace(/ FOR SHARE\b/g,''):sql,params)).rows}
async function noteRow(client:SQLClient,company:number,id:number,includeArchived=false){
 const rows=await query(client,`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo='nfse' AND direcao='saida'
 ${includeArchived?'':'AND excluido_em IS NULL'}${await noteScope(client,'notas_fiscais')} FOR UPDATE`,[company,id])
 if(!rows[0])throw new ErpDomainError('NOT_FOUND','Nota de serviço não encontrada.',404)
 return rows[0]
}
function publicRecord(row:Row):Row & {id:string}{
 const keys=['id','numero','status','versao','data_competencia','venda_id','entidade_id','modelo_emissao','codigo_municipio_prestacao','valor_total','emitida_em','autorizada_em','cancelada_em','erro_codigo','erro_mensagem','simulacao_cenario','modo_operacao','destinatario_snapshot','emitente_snapshot','numero_dps','serie_dps','codigo_verificacao','chave_acesso','protocolo','provedor','ambiente']
 const record=Object.fromEntries(keys.map(key=>[key,row[key]]))
 const sim=isSim(row),final=row.status==='emitida'||row.status==='cancelada',resposta=(row.resposta_provedor||{}) as Row
 const cancelamento=(resposta.cancelamento||null) as Row|null
 return {...record,id:String(row.id),cliente_id:Number(row.entidade_id),modo_operacao:sim?'simulacao':'real',aviso:sim?SIMULATION_NOTICE:null,
  cliente:String((row.destinatario_snapshot as Row)?.nome||''),observacoes:String((row.metadata as Row)?.observacoes||''),
  // Nota real: só há PDF e XML oficiais depois da autorização (vêm do provedor).
  pdf_url:sim||final?`/api/erp/notas-servico/${row.id}/pdf`:null,xml_url:final?`/api/erp/notas-servico/${row.id}/xml`:null,
  envio_incerto:(row.integracao_snapshot as Row)?.envio_incerto===true,
  // Por que a nota sai pela API do governo (ou o que impediu).
  rota_emissao:((row.integracao_snapshot as Row)?.rota||null) as Row|null,pelo_governo:row.provedor===PROVEDOR_GOVERNO,
  cancelamento_pendente:cancelamento?.pendente===true,cancelamento_mensagem:cancelamento?.mensagem??null,
  retencoes:(row.integracao_snapshot as Row)?.retencoes||null,resposta_provedor:{erros:row.status==='falha'?(resposta.erros||[]):[]}}
}
/** Histórico, retorno e baixa das retenções: consequências da nota, gravadas com o papel do servidor (PE-08). */
const effects=<T>(client:SQLClient,fn:()=>Promise<T>)=>runErpSystemEffects(client,'erp.vendas.gerenciar',fn)
async function history(client:SQLClient,company:number,actor:number,row:Row,event:string,previous:unknown,next:unknown,payload:Row={}){
 const sim=isSim(row),mark=markersOf(row)
 await effects(client,()=>client.query(`INSERT INTO erp.notas_fiscais_eventos(empresa_id,nota_fiscal_id,provedor,evento,status_anterior,status_novo,payload,metadata,criado_por,atualizado_por,processado_em)
 VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$9,now())`,[company,row.id,sim?SIMULATOR:row.provedor,(sim?'simulacao_':'')+event,previous,next,JSON.stringify({...mark,...payload}),JSON.stringify(mark),actor]))
}
/** Venda só de serviços: a situação da nota na venda acompanha a NFS-e que vale (a da venda com produtos é a da nota de produto). */
async function syncSale(client:SQLClient,company:number,row:Row){
 if(!row.venda_id)return
 await effects(client,()=>client.query(`UPDATE erp.vendas v SET fiscal_status=s.situacao
  FROM (SELECT coalesce((SELECT CASE n.status WHEN 'rascunho' THEN 'pronta_emissao' WHEN 'aguardando_retorno' THEN 'processando' ELSE n.status END FROM erp.notas_fiscais n
   WHERE n.empresa_id=$1 AND n.venda_id=$2 AND n.tipo='nfse' AND n.direcao='saida' AND n.excluido_em IS NULL AND n.status IN ('rascunho','aguardando_retorno','emitida','falha','cancelada')
   ORDER BY (n.status='emitida') DESC,(n.status<>'cancelada') DESC,n.id DESC LIMIT 1),'nao_emitida') AS situacao) s
  WHERE v.empresa_id=$1 AND v.id=$2 AND v.fiscal_status IS DISTINCT FROM s.situacao
   AND NOT EXISTS(SELECT 1 FROM erp.vendas_itens i WHERE i.empresa_id=v.empresa_id AND i.venda_id=v.id AND i.produto_id IS NOT NULL AND i.excluido_em IS NULL)`,[company,row.venda_id]))
}
async function pdf(client:SQLClient,company:number,actor:number,row:Row){
 context(company,actor)
 // Nota real: o PDF oficial vem do provedor depois da autorização (documentosOficiais).
 if(!isSim(row))return
 const existing=await query(client,'SELECT id FROM erp.notas_fiscais_pdfs WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND versao=$3 AND layout_versao=$4',[company,row.id,row.versao,SERVICE_INVOICE_PDF_LAYOUT_VERSION])
 if(existing.length)return
 const items=await query(client,'SELECT * FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL ORDER BY numero_item,id',[company,row.id])
 const totals=(await query(client,'SELECT * FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,row.id]))[0]
 const content=renderServiceInvoicePdf({numero:row.numero,status:row.status,data_competencia:row.data_competencia instanceof Date?row.data_competencia.toISOString():row.data_competencia,
  emitente_snapshot:row.emitente_snapshot,destinatario_snapshot:row.destinatario_snapshot,valor_total:row.valor_total,items,totals:totals||{},observacoes:(row.metadata as Row)?.observacoes,
  numero_dps:row.numero_dps,serie_dps:row.serie_dps,chave_acesso:row.chave_acesso,codigo_verificacao:row.codigo_verificacao,autorizada_em:row.autorizada_em,emitida_em:row.emitida_em,
  codigo_municipio_prestacao:row.codigo_municipio_prestacao,dps:((row.integracao_snapshot as Row)?.dps||null) as Row|null,
  consulta_url:new URL(`/erp/vendas/notas-fiscais?nota_id=${row.id}`,process.env.NEXT_PUBLIC_SITE_URL||process.env.CHATGPT_PLUGIN_RESOURCE||'https://cognito-seven.vercel.app').toString()})
 const hash=createHash('sha256').update(content).digest('hex'),layout=SERVICE_INVOICE_PDF_LAYOUT_VERSION,version=Number(row.versao),id=Number(row.id)
 const path=fiscalPdfPath(company,id,version,layout,hash),name=(String(row.numero).startsWith('DEMO-')?String(row.numero):'DEMO-NFSe-'+row.numero)+'-v'+version+'-layout'+layout+'.pdf'
 await uploadFiscalPdf({empresaId:company,notaId:id,versao:version,layoutVersao:layout,caminho:path,tamanho:content.length,hash},content)
 await client.query('SELECT erp.registrar_pdf_armazenado(empresa_id,$2,$3,$4,$5,$6,$7,$8) FROM (SELECT $1::bigint AS empresa_id) contexto',[company,id,version,layout,path,name,content.length,hash])
}
async function recordOperation(client:SQLClient,company:number,actor:number,row:Row,action:string,key:string,payload:Row){
 const mark=markersOf(row)
 await client.query(`INSERT INTO erp.notas_fiscais_tentativas(empresa_id,nota_fiscal_id,acao,chave_idempotencia,request_hash,provedor,ambiente,referencia_externa,payload_enviado,status,resposta_provedor,concluida_em,criado_por,atualizado_por)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'concluida',$10::jsonb,now(),$11,$11)`,
 [company,row.id,action,key,fingerprint(payload),isSim(row)?SIMULATOR:row.provedor,ambienteOf(row),row.referencia_externa,JSON.stringify({...payload,...mark}),JSON.stringify({...mark,status:row.status}),actor])
}
async function replay(client:SQLClient,company:number,actor:number,row:Row,action:string,key:string,payload:Row){
 const rows=await query(client,`SELECT request_hash,criado_por FROM erp.notas_fiscais_tentativas WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND acao=$3 AND chave_idempotencia=$4 AND numero_tentativa=1`,[company,row.id,action,key])
 if(!rows[0])return false
 if(rows[0].request_hash!==fingerprint(payload)||Number(rows[0].criado_por)!==actor)throw new ErpDomainError('IDEMPOTENCY_CONFLICT','A chave de operação já foi utilizada com outros dados.',409)
 return true
}
function version(row:Row,expected:number){if(Number(row.versao)!==expected)throw new ErpDomainError('STALE_VERSION','A nota mudou. Consulte os dados atuais antes de confirmar.',409)}
async function fiscalConfig(client:SQLClient,company:number){
 return (await readFiscalConfig(client,`SELECT id,cnpj,razao_social,nome_fantasia,inscricao_municipal,regime_tributario,ambiente,provedor,endereco_logradouro,endereco_numero,
  endereco_bairro,endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,serie_dps,aliquota_iss_padrao,ibscbs_cst_padrao,ibscbs_classificacao_padrao,
  nfse_rota,serie_dps_governo,serie_dps_governo_teste,governo_informar_im,percentual_tributos_aproximado,ibscbs_regime_regular
  FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company]))[0]||null
}
// MEI recolhe o ISS no DAS mensal: a nota não destaca alíquota nem valor de ISS, e não há ISS retido
// (o XML do governo também não leva pAliq para MEI). Vale na criação e na edição, venha da tela ou do conector.
function issDoRegime(config:Row|null,data:ReturnType<typeof serviceInvoiceInputSchema.parse>){
 return config?.regime_tributario==='mei'?{...data,aliquota_iss:0,iss_retido:false}:data
}
function issuerSnapshot(config:Row|null,company:number,sim=true){
 const markers=sim?markersOf({}):{}
 return config?{nome:config.razao_social,razao_social:config.razao_social,nome_fantasia:config.nome_fantasia,cnpj:config.cnpj,inscricao_municipal:config.inscricao_municipal,
  regime_tributario:config.regime_tributario,municipio:config.endereco_municipio,uf:config.endereco_uf,codigo_municipio:config.endereco_codigo_municipio,
  logradouro:config.endereco_logradouro,numero:config.endereco_numero,bairro:config.endereco_bairro,cep:config.endereco_cep,...markers}
  :{nome:'Empresa '+company+' - dados fiscais não cadastrados',cnpj:null,pendente:true,...markers}
}
// Cliente com endereço e e-mail principais das estruturas normalizadas (principal comercial primeiro);
// colunas legadas só como reserva. O código IBGE vem só do endereço normalizado. Na criação (lock) exige
// cliente ativo e trava a linha. A DPS usa a fotografia revisada no rascunho.
async function fiscalCustomer(client:SQLClient,company:number,id:number,lock:boolean){
 return (await query(client,`SELECT c.id,c.nome,c.documento,coalesce(nullif(ct.email,''),c.email) AS email,coalesce(nullif(ct.telefone,''),c.telefone) AS telefone,c.inscricao_municipal,
  coalesce(a.cep,c.cep) AS cep,coalesce(a.logradouro,c.logradouro) AS logradouro,coalesce(a.numero,c.numero) AS numero,coalesce(a.complemento,c.complemento) AS complemento,
  coalesce(a.bairro,c.bairro) AS bairro,coalesce(a.cidade,c.cidade) AS cidade,coalesce(a.uf,c.uf) AS uf,a.codigo_municipio
  FROM erp.entidades c
  LEFT JOIN LATERAL (SELECT * FROM erp.entidades_enderecos e WHERE e.empresa_id=c.empresa_id AND e.entidade_id=c.id AND e.ativo ORDER BY ('comercial'=ANY(e.principais)) DESC,e.id LIMIT 1) a ON true
  LEFT JOIN LATERAL (SELECT email,telefone FROM erp.entidades_contatos k WHERE k.empresa_id=c.empresa_id AND k.entidade_id=c.id AND k.ativo AND (nullif(k.email,'') IS NOT NULL OR nullif(k.telefone,'') IS NOT NULL) ORDER BY ('comercial'=ANY(k.principais)) DESC,k.id LIMIT 1) ct ON true
  WHERE c.empresa_id=$1 AND c.id=$2${lock?' AND c.eh_cliente AND c.ativo AND c.excluido_em IS NULL FOR SHARE OF c':''}`,[company,id]))[0]
}
async function references(client:SQLClient,company:number,input:ServiceInvoiceInput){
 const data=serviceInvoiceInputSchema.parse(input)
 const customer=await fiscalCustomer(client,company,data.cliente_id,true)
 if(!customer)throw new ErpDomainError('VALIDATION_ERROR','Escolha um cliente ativo desta empresa.')
 const ids=[...new Set(data.itens.map(i=>i.item_id))]
 const services=await query(client,'SELECT id,nome,codigo,codigo_servico_municipal,codigo_tributacao_nacional,codigo_nbs,ibscbs_cst,ibscbs_classificacao,ibscbs_indicador_operacao FROM erp.servicos WHERE empresa_id=$1 AND id=ANY($2::bigint[]) AND ativo AND excluido_em IS NULL FOR SHARE',[company,ids])
 if(services.length!==ids.length)throw new ErpDomainError('VALIDATION_ERROR','Escolha serviços ativos desta empresa.')
 let commercial:Row[]=[]
 if(data.venda_id){
  const sale=(await query(client,"SELECT id,cliente_id,status,tipo_documento FROM erp.vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR SHARE",[company,data.venda_id]))[0]
  if(!sale||Number(sale.cliente_id)!==data.cliente_id||sale.tipo_documento!=='venda'||sale.status==='cancelada')throw new ErpDomainError('VALIDATION_ERROR','A venda deve pertencer a esse cliente e estar disponível.')
  commercial=await query(client,'SELECT id,servico_id,quantidade FROM erp.vendas_itens WHERE empresa_id=$1 AND venda_id=$2 AND servico_id IS NOT NULL AND excluido_em IS NULL FOR SHARE',[company,data.venda_id])
  for(const id of ids){const requested=data.itens.filter(i=>i.item_id===id).reduce((sum,i)=>sum+i.quantidade,0),available=commercial.filter(i=>Number(i.servico_id)===id).reduce((sum,i)=>sum+Number(i.quantidade),0)
   if(requested>available+0.00001)throw new ErpDomainError('VALIDATION_ERROR','Os serviços e quantidades devem corresponder à venda vinculada.')}
 }
 return {data,customer,services,commercial}
}
/** O mesmo serviço da venda não sai em duas NFS-e reais do mesmo ambiente. Notas parciais valem, até a quantidade vendida.
 * Nota recusada não conta (pode ser trocada por outra); ao enviar, só contam as que já foram ao governo. */
async function conferirServicosDaVenda(client:SQLClient,company:number,data:{venda_id?:number|null;itens:{item_id:number;quantidade:number}[]},commercial:Row[],ambiente:'homologacao'|'producao',{nota=null,enviando=false}:{nota?:unknown;enviando?:boolean}={}){
 if(!data.venda_id)return
 // Uma venda por vez: dois pedidos simultâneos não passam juntos.
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:nfse-venda:${company}:${data.venda_id}`])
 const notas=await query(client,`SELECT n.id,n.numero,n.status,i.servico_id,sum(i.quantidade) AS quantidade FROM erp.notas_fiscais n
  JOIN erp.notas_fiscais_itens i ON i.empresa_id=n.empresa_id AND i.nota_fiscal_id=n.id AND i.excluido_em IS NULL
  WHERE n.empresa_id=$1 AND n.venda_id=$2 AND n.tipo='nfse' AND n.direcao='saida' AND n.modo_operacao='real' AND n.ambiente=$3 AND n.excluido_em IS NULL
   AND n.status=ANY($4::text[]) AND n.id IS DISTINCT FROM $5::bigint GROUP BY n.id,n.numero,n.status,i.servico_id ORDER BY n.id`,
  [company,data.venda_id,ambiente,enviando?['aguardando_retorno','emitida']:['rascunho','aguardando_retorno','emitida'],nota])
 for(const id of new Set(data.itens.map(i=>i.item_id))){
  const soma=(linhas:Row[])=>linhas.filter(i=>Number(i.servico_id)===id).reduce((total,i)=>total+Number(i.quantidade),0)
  const pedida=data.itens.filter(i=>i.item_id===id).reduce((total,i)=>total+i.quantidade,0),outra=notas.find(i=>Number(i.servico_id)===id)
  if(outra&&pedida+soma(notas)>soma(commercial)+0.00001)
   throw new ErpDomainError('INVALID_STATE',`Os serviços desta venda já estão em outra NFS-e (${outra.status==='emitida'?`nº ${outra.numero}, emitida`:String(outra.status).replaceAll('_',' ')}). Abra a nota existente.`,409,{nota_id:String(outra.id)})
 }
}
async function children(client:SQLClient,company:number,actor:number,row:Row,refs:Awaited<ReturnType<typeof references>>){
 const {data,services,commercial}=refs,totals=serviceInvoiceTotals(data)
 let previousIss=0
 for(const [index,item] of totals.items.entries()){
  const service=services.find(s=>Number(s.id)===item.item_id)!,source=commercial.find(i=>Number(i.servico_id)===item.item_id)
  const aggregateIss=serviceInvoiceTotals({...data,itens:data.itens.slice(0,index+1)}).valor_iss
  const itemIss=Math.round((aggregateIss-previousIss)*100)/100;previousIss=aggregateIss
  await client.query(`INSERT INTO erp.notas_fiscais_itens(empresa_id,nota_fiscal_id,tipo_item,servico_id,venda_item_id,numero_item,codigo_item,unidade,descricao,quantidade,valor_unitario,valor_total,desconto,base_iss,valor_iss,aliquota_iss,codigo_servico_municipal,payload_item,tributos,metadata,criado_por,atualizado_por)
  VALUES($1,$2,'servico',$3,$4,$5,$6,'UN',$7,$8,$9,$10,$11,$10,$12,$13,$14,$15::jsonb,$15::jsonb,$15::jsonb,$16,$16)`,
  [company,row.id,item.item_id,source?.id||null,index+1,service.codigo,item.descricao,item.quantidade,item.valor_unitario,item.total,item.desconto,itemIss,data.aliquota_iss,service.codigo_servico_municipal,JSON.stringify(markersOf(row)),actor])
 }
 await client.query(`INSERT INTO erp.notas_fiscais_totais(empresa_id,nota_fiscal_id,base_iss,valor_iss,iss_retido,retencao_iss,retencao_irrf,retencao_inss,retencao_pis,retencao_cofins,retencao_csll,valor_liquido,metadata,criado_por,atualizado_por)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$14)`,[company,row.id,totals.base_iss,totals.valor_iss,data.iss_retido,totals.retencao_iss,
  totals.retencoes_federais.irrf,totals.retencoes_federais.inss,totals.retencoes_federais.pis,totals.retencoes_federais.cofins,totals.retencoes_federais.csll,totals.valor_liquido,JSON.stringify(markersOf(row)),actor])
}
export async function createServiceInvoice(company:number,actor:number,input:ServiceInvoiceInput,key:string){
 context(company,actor);invoiceKeySchema.parse(key);const parsed=serviceInvoiceInputSchema.parse(input)
 return withTransaction(async client=>{
  const config=await fiscalConfig(client,company)
  const data=issDoRegime(config,parsed),total=serviceInvoiceTotals(data)
  // A nota nasce no provedor da configuração fiscal da empresa; sem configuração (ou no simulador), é simulada.
  const real=Boolean(config&&config.provedor&&config.provedor!==SIMULATOR)
  const external=(real?'nfse-':'sim-nfse-')+fingerprint({company,key})
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[external])
  const existing=(await query(client,'SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND referencia_externa=$2 FOR UPDATE',[company,external]))[0]
  if(existing){if(!await replay(client,company,actor,existing,'criar',key,data))throw new ErpDomainError('IDEMPOTENCY_CONFLICT','Referência de operação já existente.',409);return {record:publicRecord(existing),reused:true}}
  const refs=await references(client,company,data)
  let created:Row
  if(real){
   // Confere se a empresa pode emitir pelo governo (governo/README.md): regime, município, certificado e teste.
   const rota=await rotaDaEmpresa(client,company,config!)
   if(rota.destino==='bloqueada')throw new ErpDomainError('VALIDATION_ERROR',rota.motivo,422)
   await conferirServicosDaVenda(client,company,data,refs.commercial,ambienteOf(config!))
   const mark={}
   created=(await query(client,`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,configuracao_fiscal_id,tipo,direcao,status,referencia_externa,provedor,ambiente,modelo_emissao,data_competencia,codigo_municipio_emissao,codigo_municipio_prestacao,valor_servicos,valor_total,emitente_snapshot,destinatario_snapshot,integracao_snapshot,metadata,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,'nfse','saida','rascunho',$5,$6,$7,$8,$9,$10,$11,$12,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$17) RETURNING *`,
   [company,data.cliente_id,data.venda_id||null,config!.id,external,PROVEDOR_GOVERNO,config!.ambiente==='producao'?'producao':'homologacao',data.modelo_emissao,data.data_competencia,
    config!.endereco_codigo_municipio||null,data.codigo_municipio_prestacao,total.total,JSON.stringify(issuerSnapshot(config,company,false)),JSON.stringify({...refs.customer,...mark}),
    JSON.stringify({numeracao:'erp',rota:{destino:rota.destino,motivo:rota.motivo,decidida_em:new Date().toISOString()}}),JSON.stringify({observacoes:data.observacoes,retencoes_federais:data.retencoes_federais}),actor]))[0]
  }else{
   created=(await query(client,`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,tipo,direcao,status,numero,serie,referencia_externa,provedor,ambiente,modelo_emissao,data_competencia,codigo_municipio_emissao,codigo_municipio_prestacao,numero_dps,serie_dps,numero_rps,serie_rps,valor_servicos,valor_total,emitente_snapshot,destinatario_snapshot,integracao_snapshot,metadata,criado_por,atualizado_por)
   VALUES($1,$2,$3,'nfse','saida','rascunho',$4,'DEMO',$5,$6,'homologacao',$7,$8,COALESCE($17,'2304400'),$9,$10,'1',$10,'DEMO',$11,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$16) RETURNING *`,
   [company,data.cliente_id,data.venda_id||null,'DEMO-'+external.slice(-12).toUpperCase(),external,SIMULATOR,data.modelo_emissao,data.data_competencia,data.codigo_municipio_prestacao,external.slice(-12),total.total,
    JSON.stringify(issuerSnapshot(config,company)),JSON.stringify({...refs.customer,...markers}),JSON.stringify({...markers,sem_envio_externo:true}),JSON.stringify({...markers,observacoes:data.observacoes,retencoes_federais:data.retencoes_federais}),actor,config?.endereco_codigo_municipio||null]))[0]
  }
  await children(client,company,actor,created,refs);await history(client,company,actor,created,'criada',null,'rascunho')
  await recordOperation(client,company,actor,created,'criar',key,data);await pdf(client,company,actor,created);await syncSale(client,company,created)
  return {record:publicRecord(created),reused:false}
 })
}
export async function editServiceInvoice(company:number,actor:number,id:number,input:ServiceInvoiceInput,key:string,expected:number){
 context(company,actor);invoiceKeySchema.parse(key);const parsed=serviceInvoiceInputSchema.parse(input)
 return withTransaction(async client=>{
  const data=issDoRegime(await fiscalConfig(client,company),parsed),payload={dados:data,versao:expected}
  const row=await noteRow(client,company,id,true)
  if(await replay(client,company,actor,row,'editar',key,payload))return {record:publicRecord(row),reused:true}
  version(row,expected)
  // Nota real recusada pela prefeitura pode ser corrigida e reenviada; no simulador, só rascunho.
  const editable=isSim(row)?row.status==='rascunho':['rascunho','falha'].includes(String(row.status))
  if(!editable||row.excluido_em)throw new ErpDomainError('INVALID_STATE',isSim(row)?'Somente rascunhos disponíveis podem ser editados.':'Somente rascunhos ou notas recusadas podem ser editados.',409)
  if((row.integracao_snapshot as Row)?.envio_incerto===true)throw new ErpDomainError('INVALID_STATE','O envio desta nota ao provedor ficou incerto. Consulte antes de editar.',409)
  const refs=await references(client,company,data),total=serviceInvoiceTotals(data)
  if(!isSim(row))await conferirServicosDaVenda(client,company,data,refs.commercial,ambienteOf(row),{nota:row.id})
  await client.query('DELETE FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,id]);await client.query('DELETE FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,id])
  const mark=markersOf(row)
  const updated=(await query(client,`UPDATE erp.notas_fiscais SET entidade_id=$3,venda_id=$4,data_competencia=$5,codigo_municipio_prestacao=$6,modelo_emissao=$7,valor_servicos=$8,valor_total=$8,destinatario_snapshot=$9::jsonb,metadata=$10::jsonb,versao=versao+1,atualizado_por=$11 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,id,data.cliente_id,data.venda_id||null,data.data_competencia,data.codigo_municipio_prestacao,data.modelo_emissao,total.total,JSON.stringify({...refs.customer,...mark}),JSON.stringify({...mark,observacoes:data.observacoes,retencoes_federais:data.retencoes_federais}),actor]))[0]
  await children(client,company,actor,updated,refs);await history(client,company,actor,updated,'editada','rascunho','rascunho')
  await recordOperation(client,company,actor,updated,'editar',key,payload);await pdf(client,company,actor,updated)
  // A nota pode ter trocado de venda: as duas são conferidas.
  await syncSale(client,company,updated);if(row.venda_id!==updated.venda_id)await syncSale(client,company,row)
  return {record:publicRecord(updated),reused:false}
 })
}
export async function validateServiceInvoice(company:number,id:number){
 const detail=await getServiceInvoice(company,id),issues:{code:string;message:string}[]=[]
 if(Number(detail.record.valor_total)<=0)issues.push({code:'TOTAL_INVALIDO',message:'O total da nota deve ser maior que zero.'})
 const data=serviceInvoiceInputSchema.parse(detail.input)
 await withTransaction(client=>references(client,company,data))
 return {ready:issues.length===0,issues,modo_operacao:detail.record.modo_operacao,aviso:detail.record.aviso,totals:detail.totals}
}
// DPS no padrão NFS-e Nacional, validado como o provedor real validaria; número do DPS sequencial por série.
async function prepareDps(client:SQLClient,company:number,row:Row,detail:Awaited<ReturnType<typeof getServiceInvoice>>){
 const config=await fiscalConfig(client,company)
 const data=serviceInvoiceInputSchema.parse(detail.input),totals=serviceInvoiceTotals(data)
 const services=await query(client,'SELECT id,nome,codigo,codigo_servico_municipal,codigo_tributacao_nacional,codigo_nbs,ibscbs_cst,ibscbs_classificacao,ibscbs_indicador_operacao FROM erp.servicos WHERE empresa_id=$1 AND id=ANY($2::bigint[])',[company,data.itens.map(i=>i.item_id)])
 // Cadastro posterior não pode alterar silenciosamente o tomador já revisado.
 // Editar o rascunho atualiza essa mesma fotografia usada no PDF e no XML.
 const customer=(row.destinatario_snapshot||{}) as Row
 // Nota pela API do governo: série própria (produção ou teste), separada da série do simulador.
 const governo=row.provedor===PROVEDOR_GOVERNO
 const serie=governo?String((ambienteOf(row)==='producao'?config?.serie_dps_governo:config?.serie_dps_governo_teste)||(ambienteOf(row)==='producao'?'900':'901')):String(config?.serie_dps||'1')
 // O número fica com a nota (reenvio nunca duplica). Exceção: o governo disse que ele já foi usado por outra NFS-e fora
 // do ERP (DPS_NUMERO_EM_USO, conferido pela consulta da DPS); aí a nota recebe o próximo número livre da série.
 const numeroEmUso=row.status==='falha'&&row.erro_codigo==='DPS_NUMERO_EM_USO'
 let numero=/^\d+$/.test(String(row.numero_dps||''))&&row.serie_dps===serie&&!numeroEmUso?Number(row.numero_dps):0
 if(!numero){
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:dps:${company}:${serie}`])
  numero=Number((await query(client,`SELECT coalesce(max(numero_dps::bigint),0)+1 AS n FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo='nfse' AND serie_dps=$2 AND numero_dps ~ '^[0-9]+$'`,[company,serie]))[0].n)
 }
 const built=buildDps({ambiente:ambienteOf(row),serie,numero,competencia:data.data_competencia,emitidaEm:new Date().toISOString(),hoje:erpToday(),
  municipioPrestacao:data.codigo_municipio_prestacao,config,customer,items:totals.items.map(item=>({...item,servico:services.find(s=>Number(s.id)===item.item_id)||{}})),
  totals,aliquotaIss:data.aliquota_iss,issRetido:data.iss_retido,retencoesFederais:totals.retencoes_federais,observacoes:data.observacoes,governo})
 if(built.issues.length)throw new ErpDomainError('VALIDATION_ERROR',`A nota tem ${built.issues.length} campo(s) para corrigir: ${built.issues.map(i=>i.mensagem).join(' ')}`,422,{campos:built.issues})
 // Regras do governo além das do ERP (ex.: percentual de tributos, MEI sem retenção): recusadas antes do envio.
 const governoOpcoes=governo?opcoesGoverno(config):null
 if(governoOpcoes){
  const problemas=montarXmlDps(built.dps as unknown as {infDPS:Row},governoOpcoes).problemas
  if(problemas.length)throw new ErpDomainError('VALIDATION_ERROR',`A nota tem ${problemas.length} campo(s) que o governo recusaria: ${problemas.map(i=>i.mensagem).join(' ')}`,422,{campos:problemas})
 }
 return {...built,config,serie,numero,governo:governoOpcoes}
}

// Autorização: número da NFS-e, código de verificação e chave de acesso (50 posições, ambiente de homologação).
function authorization(row:Row){
 const snapshot=(row.integracao_snapshot||{}) as Row,dps=(snapshot.dps||{}) as {infDPS?:Row},inf=dps.infDPS||{},prest=(inf.prest||{}) as Row
 const competence=String(inf.dCompet||row.data_competencia||'').slice(0,10)
 const key=nfseAccessKey({municipio:String(inf.cLocEmi||row.codigo_municipio_emissao||'0'),ambiente:Number(inf.tpAmb)===1?'producao':'homologacao',
  cnpj:String(prest.CNPJ||''),numero:Number(row.numero_dps||0),competencia:competence||erpToday(),semente:String(row.referencia_externa)})
 return {numero:String(row.numero_dps),chave:key,codigo:createHash('sha256').update(key).digest('hex').slice(0,8).toUpperCase(),
  retido:Number(((snapshot.retencoes||{}) as Row).total||0)}
}

// O tomador retém os impostos e paga o líquido: o título da venda é abatido sem entrada de dinheiro.
export async function applyRetention(client:SQLClient,company:number,actor:number,row:Row,retained:number,simulated=true){
 const open=await query(client,`SELECT parcelas.id,composicao.saldo,parcelas.conta_financeira_id FROM erp.contas_receber contas
  JOIN erp.contas_receber_parcelas parcelas ON parcelas.empresa_id=contas.empresa_id AND parcelas.conta_receber_id=contas.id AND parcelas.excluido_em IS NULL
  ${financialCompositionSql('receber')}
  WHERE contas.empresa_id=$1 AND contas.venda_id=$2 AND contas.excluido_em IS NULL AND contas.status<>'cancelado'
   AND parcelas.status IN ('aberto','parcial','vencido') AND composicao.saldo>0 ORDER BY parcelas.data_vencimento,parcelas.id`,[company,row.venda_id])
 const account=(await query(client,'SELECT id FROM erp.contas_financeiras WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1',[company]))[0]?.id
 let remaining=Math.round(retained*100)
 const date=erpToday() // GE-01: data da empresa, não UTC
 if(open.length)await assertErpPeriodOpen(client,{tenantId:company,module:'financeiro',date})
 for(const parcel of open){
  if(remaining<=0||!account)break
  const part=Math.min(remaining,Math.round(Number(parcel.saldo)*100))
  await client.query(`INSERT INTO erp.pagamentos(empresa_id,tipo,conta_receber_parcela_id,conta_financeira_id,data_pagamento,valor,desconto,valor_liquido,origem,nota_fiscal_id,observacoes,chave_idempotencia,criado_por,atualizado_por)
   VALUES($1,'receber',$2,$3,$4,$5,$5,0,'retencao',$6,$7,$8,$9,$9)`,[company,parcel.id,parcel.conta_financeira_id||account,date,part/100,row.id,
   `Retenção de impostos na NFS-e ${row.numero}${simulated?' (simulação)':''}`,`retencao:${row.id}:${parcel.id}`,actor])
  remaining-=part
 }
}

// Cancelamento da NFS-e desfaz o abatimento das retenções (estorno das baixas sem dinheiro).
export async function reverseRetention(client:SQLClient,company:number,actor:number,row:Row,reason:string){
 const payments=await query(client,`SELECT id FROM erp.pagamentos WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND origem='retencao' AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL`,[company,row.id])
 await runWithErpTransactionClient(client,async()=>{
  for(const payment of payments)await reverseErpPayment({tenantId:company,actorId:actor,id:String(payment.id),idempotencyKey:`retencao-estorno:${payment.id}`,reason:`Cancelamento da NFS-e ${row.numero}: ${reason}`.slice(0,1000)})
 })
}

// XML da NFS-e simulada (DPS enviado + dados de autorização), como o arquivo que o provedor real devolve.
export async function getServiceInvoiceXml(company:number,id:number){
 const detail=await getServiceInvoice(company,id)
 // Nota real: o XML oficial do provedor, nunca montado aqui.
 if(detail.record.modo_operacao==='real'){
  if(!['emitida','cancelada'].includes(String(detail.record.status)))throw new ErpDomainError('NOT_FOUND','XML disponível só para notas autorizadas.',404)
  let file=await readOfficialDocument(company,id,'xml')
  if(!file){await fetchOfficialDocuments(company,id).catch(()=>undefined);file=await readOfficialDocument(company,id,'xml')}
  if(!file)throw new ErpDomainError('FILE_UNAVAILABLE','O XML oficial ainda não chegou do provedor. Tente de novo em instantes.',503)
  return {name:file.name,content:file.bytes.toString('utf8')}
 }
 const [row]=await runQuery<Row>(`SELECT numero,status,chave_acesso,codigo_verificacao,autorizada_em,integracao_snapshot FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2`,[company,id])
 if(!row||!['emitida','cancelada'].includes(String(row.status))||!row.chave_acesso)throw new ErpDomainError('NOT_FOUND','XML disponível só para notas autorizadas.',404)
 const xml=simulatedNfseXml({dps:((row.integracao_snapshot as Row)?.dps||{}) as Row,chave:String(row.chave_acesso),numero:String(row.numero),codigoVerificacao:String(row.codigo_verificacao),
  autorizadaEm:row.autorizada_em instanceof Date?row.autorizada_em.toISOString():String(row.autorizada_em),status:String(row.status)})
 return {name:`NFSe-${detail.record.numero}-simulada.xml`,content:xml}
}

export async function actOnServiceInvoice(company:number,actor:number,id:number,input:ServiceInvoiceAction){
 context(company,actor);const data=serviceInvoiceActionSchema.parse(input)
 const aninhada=Boolean(getErpTransactionClient())
 const out=await withTransaction(async (client):Promise<{record:Row&{id:string};reused:boolean;final:boolean;enviar?:Certificado}>=>{
  let row=await noteRow(client,company,id,true)
  if(await replay(client,company,actor,row,data.acao,data.chave_operacao,data))return {record:publicRecord(row),reused:true,final:false}
  version(row,data.versao)
  if(row.excluido_em)throw new ErpDomainError('INVALID_STATE','O rascunho foi excluído.',409)
  if(data.acao==='excluir'){
   if(row.status!=='rascunho')throw new ErpDomainError('INVALID_STATE','Só rascunhos podem ser excluídos. Para notas emitidas, use cancelamento.',409)
   if(!data.motivo)throw new ErpDomainError('VALIDATION_ERROR','Informe o motivo da exclusão.')
   await client.query('UPDATE erp.notas_fiscais SET excluido_em=now(),versao=versao+1,atualizado_por=$3 WHERE empresa_id=$1 AND id=$2',[company,id,actor])
   row=await noteRow(client,company,id,true);await recordOperation(client,company,actor,row,data.acao,data.chave_operacao,data)
   await history(client,company,actor,row,'excluida','rascunho','rascunho',{motivo:data.motivo});await syncSale(client,company,row)
   return {record:publicRecord(row),reused:false,final:false}
  }
  // Nota real: o provedor decide (assíncrono); nada de autorização calculada aqui.
  if(!isSim(row)){
   if(data.acao==='emitir'&&!aninhada&&!isDryRun()){
    const certificado=await certificadoDaEmpresa(client,company),preparada=(await prepararEnvio(client,company,actor,row,data))!
    await syncSale(client,company,preparada)
    return {record:publicRecord(preparada),reused:false,final:false,enviar:certificado}
   }
   const done=await realAction(client,company,actor,row,data)
   // A emissão registra a tentativa dentro de realAction (com a nota já "aguardando"); as demais, aqui.
   if(data.acao!=='emitir')await recordOperation(client,company,actor,done,data.acao,data.chave_operacao,data)
   await syncSale(client,company,done)
   return {record:publicRecord(done),reused:false,final:['emitida','cancelada'].includes(String(done.status))}
  }
  const provider=providerOf(row)
  let result
  if(data.acao==='emitir'){
   if(!['rascunho','falha'].includes(String(row.status)))throw new ErpDomainError('INVALID_STATE','A nota já foi enviada ou finalizada.',409)
   // Leitura dentro da mesma transação (a nota está travada para atualização).
   const detail=await runWithErpTransactionClient(client,()=>getServiceInvoice(company,id))
   await references(client,company,serviceInvoiceInputSchema.parse(detail.input))
   if(Number(row.valor_total)<=0)throw new ErpDomainError('VALIDATION_ERROR','O total da nota deve ser maior que zero.')
   const prepared=await prepareDps(client,company,row,detail)
   result=await provider.emit(request(row,{cenario:data.cenario,dps:prepared.dps}))
   // A tentativa exige o estado preparado; só o provedor simulado chega aqui.
   await client.query(`UPDATE erp.notas_fiscais SET status='aguardando_retorno',simulacao_cenario=$3,numero_dps=$4,serie_dps=$5,emitente_snapshot=$6::jsonb,
     integracao_snapshot=integracao_snapshot||$7::jsonb,payload_enviado=$8::jsonb,protocolo=$9,codigo_municipio_emissao=COALESCE($10,codigo_municipio_emissao) WHERE empresa_id=$1 AND id=$2`,
    [company,id,data.cenario,String(prepared.numero),prepared.serie,JSON.stringify(issuerSnapshot(prepared.config,company)),
     JSON.stringify({dps:prepared.dps,retencoes:prepared.retencoes,valor_liquido:prepared.valorLiquido}),JSON.stringify(prepared.dps),result.protocolo||null,prepared.config?.endereco_codigo_municipio||null])
   row={...row,numero_dps:String(prepared.numero),serie_dps:prepared.serie,
    integracao_snapshot:{...(row.integracao_snapshot as Row||{}),dps:prepared.dps,retencoes:prepared.retencoes,valor_liquido:prepared.valorLiquido}}
  }else if(data.acao==='consultar'){
   if(row.status!=='aguardando_retorno')throw new ErpDomainError('INVALID_STATE','A nota não está aguardando resultado. Use a consulta de detalhes.',409)
   result=await provider.consult(request(row))
  }else{
   if(row.status!=='emitida')throw new ErpDomainError('INVALID_STATE','Só notas simuladas emitidas podem ser canceladas.',409)
   // Leiaute nacional: código do motivo (1 erro na emissão, 2 serviço não prestado, 9 outros) e justificativa de 15 a 255 caracteres.
   if(!data.codigo_motivo)throw new ErpDomainError('VALIDATION_ERROR','Informe o código do motivo do cancelamento (1 erro na emissão, 2 serviço não prestado, 9 outros).',422,{campos:[{campo:'cMotivo',mensagem:'Obrigatório.'}]})
   if(!data.motivo||data.motivo.length<15)throw new ErpDomainError('VALIDATION_ERROR','A justificativa do cancelamento precisa ter ao menos 15 caracteres.',422,{campos:[{campo:'xMotivo',mensagem:'Mínimo de 15 caracteres.'}]})
   result=await provider.cancel(request(row,{codigo_motivo:data.codigo_motivo}))
   await effects(client,()=>reverseRetention(client,company,actor,row,data.motivo!))
  }
  const before=row.status
  const auth=result.status==='emitida'&&before!=='emitida'?authorization(row):null
  await recordOperation(client,company,actor,{...row,status:result.status},data.acao,data.chave_operacao,data)
  const returned={...markers,status:result.status,codigo:result.codigo,mensagem:result.mensagem,motivo:data.motivo||null}
  await effects(client,()=>client.query(`INSERT INTO erp.notas_fiscais_retornos(empresa_id,nota_fiscal_id,provedor,ambiente,referencia_externa,evento_externo_id,chave_deduplicacao,payload,status,tentativas_processamento,processado_em)
   VALUES($1,$2,$3,'homologacao',$4,$5,$6,$7::jsonb,'processado',1,now())`,[company,id,SIMULATOR,row.referencia_externa,'local-'+data.acao+'-'+fingerprint(data.chave_operacao),fingerprint({id,data}),JSON.stringify(returned)]))
  row=(await query(client,`UPDATE erp.notas_fiscais SET status=$3,resposta_provedor=$4::jsonb,erro_codigo=$5,erro_mensagem=$6,
   emitida_em=CASE WHEN $3='emitida' THEN COALESCE(emitida_em,now()) ELSE emitida_em END,
   autorizada_em=CASE WHEN $3='emitida' THEN COALESCE(autorizada_em,now()) ELSE autorizada_em END,
   cancelada_em=CASE WHEN $3='cancelada' THEN now() ELSE cancelada_em END,versao=versao+1,atualizado_por=$7,
   numero=COALESCE($8,numero),chave_acesso=COALESCE($9,chave_acesso),codigo_verificacao=COALESCE($10,codigo_verificacao)
   WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,id,result.status,JSON.stringify({...returned,...(result.erros?{erros:result.erros}:{})}),result.status==='falha'||result.codigo==='SIMULADO_TIMEOUT'?result.codigo:null,result.status==='falha'||result.codigo==='SIMULADO_TIMEOUT'?result.mensagem:null,actor,auth?.numero||null,auth?.chave||null,auth?.codigo||null]))[0]
  // Autorizada: número da NFS-e, código de verificação e chave de acesso; retenções abatidas no contas a receber.
  if(auth&&auth.retido>0&&row.venda_id)await effects(client,()=>applyRetention(client,company,actor,row,auth.retido))
  await history(client,company,actor,row,data.acao,before,result.status,returned);await pdf(client,company,actor,row);await syncSale(client,company,row)
  return {record:publicRecord(row),reused:false,final:false}
 })
 if(out.enviar){
  const done=await withTransaction(async client=>{
   const row=await noteRow(client,company,id)
   // Outra consulta já resolveu esta nota entre as duas etapas.
   if(row.status!=='aguardando_retorno'||snapshotOf(row).envio_incerto!==true)return row
   const enviada=(await refreshInTransaction(client,company,actor,row,out.enviar!,true)).row
   await syncSale(client,company,enviada)
   return enviada
  })
  out.record=publicRecord(done);out.final=['emitida','cancelada'].includes(String(done.status))
 }
 // Depois de gravada a autorização (ou o cancelamento), os arquivos oficiais vêm do provedor, fora da transação.
 if(out.final)await fetchOfficialDocuments(company,id).catch(()=>undefined)
 return {record:out.record,reused:out.reused}
}

// ---------------------------------------------------------------- provedor real

const cancelamentoOf=(row:Row)=>(((row.resposta_provedor||{}) as Row).cancelamento||null) as Row|null
const snapshotOf=(row:Row)=>(row.integracao_snapshot||{}) as Row

const opcoesGoverno=(config:Row|null):OpcoesGoverno=>({regime:String(config?.regime_tributario||''),informarIm:config?.governo_informar_im===true,regimeRegular:config?.ibscbs_regime_regular===true,
 percentualTributos:config?.percentual_tributos_aproximado==null?null:Number(config.percentual_tributos_aproximado)})
type Certificado={pfx:Buffer;senha:string}
/** O certificado A1 da empresa aberto em memória, na mesma transação (a nota está travada). */
const certificadoDaEmpresa=(client:SQLClient,company:number):Promise<Certificado>=>runWithErpTransactionClient(client,()=>openFiscalCertificate(company))

/** Antes do primeiro envio (ou do reenvio de nota recusada), confere de novo se a empresa pode emitir: certificado,
 * regime ou município podem ter mudado desde o rascunho. */
async function confirmRoute(client:SQLClient,company:number,row:Row){
 const config=await fiscalConfig(client,company)
 // A nota guarda o ambiente em que nasceu: um rascunho de produção não pode virar nota válida com a empresa em
 // homologação, nem o contrário.
 if(!config||config.provedor===SIMULATOR||ambienteOf(config)!==ambienteOf(row)||Number(config.id)!==Number(row.configuracao_fiscal_id))
  throw new ErpDomainError('INVALID_STATE',`A configuração fiscal mudou: esta nota foi criada para ${ambienteOf(row)==='producao'?'produção':'homologação (teste)'}. Nada foi enviado. Crie a nota de novo com a configuração atual.`,409)
 if(row.provedor_documento_id)return
 const rota=await rotaDaEmpresa(client,company,config)
 if(rota.destino==='bloqueada')throw new ErpDomainError('VALIDATION_ERROR',rota.motivo,422)
}

// Emissão em duas etapas, como na NF-e: 1) numa transação, a DPS (número e dados) fica gravada e a nota passa a
// "aguardando retorno"; 2) em outra, a DPS vai ao governo e o resultado é gravado. Assim nenhuma nota é autorizada sem o
// ERP saber: se algo cair no meio, a consulta acha a nota pela DPS. Dentro da transação de quem chamou (conector), as duas
// etapas rodam juntas.
/** Confere tudo e grava a DPS que vai ser enviada. Devolve null na prévia do chat. Nada vai ao governo aqui. */
async function prepararEnvio(client:SQLClient,company:number,actor:number,row:Row,data:ReturnType<typeof serviceInvoiceActionSchema.parse>):Promise<Row|null>{
 const before=String(row.status)
 if(!['rascunho','falha'].includes(before))throw new ErpDomainError('INVALID_STATE','A nota já foi enviada ou finalizada.',409)
 if(snapshotOf(row).envio_incerto===true)throw new ErpDomainError('INVALID_STATE','O envio desta nota ficou incerto. Use "Consultar" antes de enviar de novo.',409)
 await confirmRoute(client,company,row)
 const detail=await runWithErpTransactionClient(client,()=>getServiceInvoice(company,Number(row.id))),input=serviceInvoiceInputSchema.parse(detail.input)
 const {commercial}=await references(client,company,input)
 await conferirServicosDaVenda(client,company,input,commercial,ambienteOf(row),{nota:row.id,enviando:true})
 if(Number(row.valor_total)<=0)throw new ErpDomainError('VALIDATION_ERROR','O total da nota deve ser maior que zero.')
 const prepared=await prepareDps(client,company,row,detail)
 const customer=(row.destinatario_snapshot||{}) as Row
 const payload={dps:prepared.dps,tomador:{cidade:customer.cidade??null,uf:customer.uf??null},...(prepared.governo?{governo:prepared.governo}:{})}
 // Mesma nota com os mesmos dados → mesma chave: repetir o envio nunca gera outra nota no provedor.
 const chave=`${row.referencia_externa}:${fingerprint(payload).slice(0,24)}`
 if(isDryRun())return null
 const snapshot={dps:prepared.dps,retencoes:prepared.retencoes,valor_liquido:prepared.valorLiquido,envio:{payload,chave_idempotencia:chave},envio_incerto:true}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET status='aguardando_retorno',emitente_snapshot=$3::jsonb,integracao_snapshot=integracao_snapshot||$4::jsonb,payload_enviado=$5::jsonb,
  provedor_documento_id=CASE WHEN status='falha' THEN NULL ELSE provedor_documento_id END,resposta_provedor='{}'::jsonb,erro_codigo=NULL,erro_mensagem=NULL,
  codigo_municipio_emissao=COALESCE($6,codigo_municipio_emissao),versao=versao+1,atualizado_por=$7,
  numero_dps=COALESCE($8,numero_dps),serie_dps=COALESCE($9,serie_dps) WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,JSON.stringify(issuerSnapshot(prepared.config,company,false)),JSON.stringify(snapshot),JSON.stringify(payload),prepared.config?.endereco_codigo_municipio||null,actor,
  // Quem numera é o ERP (API do governo): o número e a série da DPS ficam na nota.
  prepared.numero?String(prepared.numero):null,prepared.numero?prepared.serie:null]))[0]
 await recordOperation(client,company,actor,updated,'emitir',data.chave_operacao,data)
 await history(client,company,actor,updated,'enviada',before,'aguardando_retorno',{serie_dps:updated.serie_dps,numero_dps:updated.numero_dps})
 return updated
}

/** Emitir, consultar ou cancelar uma nota real. Devolve a nota atualizada (ainda dentro da transação). */
async function realAction(client:SQLClient,company:number,actor:number,row:Row,data:ReturnType<typeof serviceInvoiceActionSchema.parse>):Promise<Row>{
 const provider=providerOf(row),certificado=await certificadoDaEmpresa(client,company),before=String(row.status)
 if(data.acao==='emitir'){
  const preparada=await prepararEnvio(client,company,actor,row,data)
  // Prévia do chat (dry run): as validações já rodaram; a nota real nunca sai daqui sem a confirmação.
  return preparada?(await refreshInTransaction(client,company,actor,preparada,certificado,true)).row:row
 }
 if(data.acao==='consultar'){
  const pendingCancel=before==='emitida'&&cancelamentoOf(row)?.pendente===true
  if(before!=='aguardando_retorno'&&!pendingCancel)throw new ErpDomainError('INVALID_STATE','A nota não está aguardando resultado do provedor.',409)
  // A consulta de nota com envio incerto reenvia o mesmo pedido: na prévia, nada vai ao provedor.
  if(isDryRun())return row
  return (await refreshInTransaction(client,company,actor,row,certificado)).row
 }
 // cancelar
 if(before!=='emitida')throw new ErpDomainError('INVALID_STATE','Só notas emitidas podem ser canceladas.',409)
 if(cancelamentoOf(row)?.pendente===true)throw new ErpDomainError('INVALID_STATE','O cancelamento desta nota já está em andamento na prefeitura.',409)
 if(!data.codigo_motivo)throw new ErpDomainError('VALIDATION_ERROR','Informe o código do motivo do cancelamento (1 erro na emissão, 2 serviço não prestado, 9 outros).',422,{campos:[{campo:'cMotivo',mensagem:'Obrigatório.'}]})
 if(!data.motivo||data.motivo.length<15)throw new ErpDomainError('VALIDATION_ERROR','A justificativa do cancelamento precisa ter ao menos 15 caracteres.',422,{campos:[{campo:'xMotivo',mensagem:'Mínimo de 15 caracteres.'}]})
 if(isDryRun())return row
 const result=await provider.cancel(request(row,{codigo_motivo:data.codigo_motivo,motivo:data.motivo},{certificado}))
 if(result.status==='falha')throw new ErpDomainError('PROVIDER_REJECTED',result.mensagem??'O provedor recusou o cancelamento.',422,{campos:result.erros??[]})
 if(result.status==='cancelada')return (await applyProviderResult(client,company,actor,row,result,{motivo:data.motivo})).row
 // Pedido aceito: a nota segue emitida até a prefeitura confirmar; o estorno das retenções só vem com a confirmação.
 const resposta={...((row.resposta_provedor||{}) as Row),cancelamento:{pendente:true,codigo_motivo:data.codigo_motivo,motivo:data.motivo,solicitado_em:new Date().toISOString(),
  incerto:result.status==='resultado_desconhecido'}}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,JSON.stringify(resposta),actor]))[0]
 await history(client,company,actor,updated,'cancelamento_solicitado','emitida','emitida',{codigo:result.codigo??null,mensagem:result.mensagem??null})
 return updated
}

/** Busca no provedor a situação da nota e aplica. Nota com envio incerto (sem id): reenvia exatamente o mesmo pedido,
 * com a mesma chave de idempotência — o provedor devolve a nota original em vez de criar outra. */
async function refreshInTransaction(client:SQLClient,company:number,actor:number,row:Row,certificado:Certificado,primeiroEnvio=false){
 const provider=providerOf(row),snapshot=snapshotOf(row),envio=(snapshot.envio||null) as Row|null
 if(!row.provedor_documento_id&&snapshot.envio_incerto===true&&envio){
  const result=await provider.emit(request(row,envio.payload as Record<string,unknown>,{certificado,chave_idempotencia:String(envio.chave_idempotencia)}))
  if(result.status==='resultado_desconhecido'&&!result.documento_provedor){
   if(!primeiroEnvio)return {row,result,aplicado:false}
   const updated=(await query(client,`UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
    [company,row.id,JSON.stringify({...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null}),actor]))[0]
   return {row:updated,result,aplicado:false}
  }
  if(result.status==='falha'&&!result.documento_provedor){
   const updated=(await query(client,`UPDATE erp.notas_fiscais SET status='falha',integracao_snapshot=integracao_snapshot||'{"envio_incerto":false}'::jsonb,
    resposta_provedor=$3::jsonb,erro_codigo=$4,erro_mensagem=$5,versao=versao+1,atualizado_por=$6 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
    [company,row.id,JSON.stringify({...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,...(result.erros?{erros:result.erros}:{})}),result.codigo??'REJEITADA',result.mensagem??'O provedor recusou a nota.',actor]))[0]
   await history(client,company,actor,updated,'retorno_falha','aguardando_retorno','falha',{codigo:result.codigo??null})
   return {row:updated,result,aplicado:true}
  }
  row=(await query(client,`UPDATE erp.notas_fiscais SET provedor_documento_id=$3,protocolo=COALESCE(protocolo,$3),integracao_snapshot=integracao_snapshot||'{"envio_incerto":false}'::jsonb,
   versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,[company,row.id,result.documento_provedor,actor]))[0]
  if(result.status==='aguardando_retorno')return {row,result,aplicado:true}
  return {...(await applyProviderResult(client,company,actor,row,result)),result}
 }
 const result=await provider.consult(request(row,{cancelamento_pendente:cancelamentoOf(row)?.pendente===true},{certificado}))
 return {...(await applyProviderResult(client,company,actor,row,result)),result}
}

/** Aplica um resultado do provedor a uma nota real: autorização, recusa, cancelamento confirmado ou recusado.
 * Só muda o que o estado atual permite; o resto fica como "sem mudança". */
async function applyProviderResult(client:SQLClient,company:number,actor:number,row:Row,result:FiscalProviderResult,extra:{motivo?:string}={}):Promise<{row:Row;aplicado:boolean;motivo?:string}>{
 const before=String(row.status),cancelamento=cancelamentoOf(row)
 const respostaBase={...((row.resposta_provedor||{}) as Row)}
 // Nota emitida com cancelamento pedido: recusa ou análise da prefeitura (a nota continua válida).
 if(before==='emitida'&&result.status==='emitida'){
  if(cancelamento?.pendente!==true||!String(result.codigo||'').startsWith('CANCELAMENTO_'))return {row,aplicado:false,motivo:'sem_mudanca'}
  const emAnalise=result.codigo==='CANCELAMENTO_EM_ANALISE'
  const resposta={...respostaBase,cancelamento:{...cancelamento,pendente:emAnalise,situacao:emAnalise?'em_analise':'recusado',mensagem:result.mensagem??null,erros:result.erros??[]}}
  const updated=(await query(client,`UPDATE erp.notas_fiscais SET resposta_provedor=$3::jsonb,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
   [company,row.id,JSON.stringify(resposta),actor]))[0]
  await history(client,company,actor,updated,emAnalise?'cancelamento_em_analise':'cancelamento_recusado','emitida','emitida',{mensagem:result.mensagem??null})
  return {row:updated,aplicado:true}
 }
 const awaiting=before==='aguardando_retorno'||(result.status==='cancelada'&&before==='emitida')
 if(!['emitida','falha','cancelada'].includes(result.status)||!awaiting)return {row,aplicado:false,motivo:'sem_mudanca'}
 const auth=result.autorizacao||{}
 if(result.status==='emitida'&&!auth.chave_acesso&&!auth.numero)return {row,aplicado:false,motivo:'autorizacao_incompleta'}
 const failed=result.status==='falha',cancelled=result.status==='cancelada'
 const resposta=cancelled?{...respostaBase,cancelamento:{...(cancelamento||{}),pendente:false,situacao:'cancelada',confirmado_em:new Date().toISOString()}}
  :{...result.resposta,codigo:result.codigo??null,mensagem:result.mensagem??null,...(result.erros?{erros:result.erros}:{})}
 const updated=(await query(client,`UPDATE erp.notas_fiscais SET status=$3,resposta_provedor=$4::jsonb,erro_codigo=$5,erro_mensagem=$6,
  emitida_em=CASE WHEN $3='emitida' THEN COALESCE(emitida_em,now()) ELSE emitida_em END,
  autorizada_em=CASE WHEN $3='emitida' THEN COALESCE(autorizada_em,now()) ELSE autorizada_em END,
  cancelada_em=CASE WHEN $3='cancelada' THEN now() ELSE cancelada_em END,
  numero=CASE WHEN $3='emitida' THEN COALESCE($7,numero) ELSE numero END,chave_acesso=CASE WHEN $3='emitida' THEN COALESCE($8,chave_acesso) ELSE chave_acesso END,
  codigo_verificacao=CASE WHEN $3='emitida' THEN COALESCE($9,codigo_verificacao) ELSE codigo_verificacao END,
  integracao_snapshot=CASE WHEN $3='cancelada' THEN integracao_snapshot ELSE integracao_snapshot||'{"envio_incerto":false}'::jsonb END,
  versao=versao+1,atualizado_por=$10 WHERE empresa_id=$1 AND id=$2 RETURNING *`,
  [company,row.id,result.status,JSON.stringify(resposta),failed?result.codigo??'REJEITADA':null,failed?result.mensagem??'A prefeitura recusou a nota.':null,
   auth.numero??null,auth.chave_acesso??null,auth.codigo_verificacao??null,actor]))[0]
 await effects(client,()=>client.query(`INSERT INTO erp.notas_fiscais_eventos(empresa_id,nota_fiscal_id,provedor,evento,status_anterior,status_novo,payload,metadata,criado_por,atualizado_por,processado_em)
  VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'{}'::jsonb,$8,$8,now())`,
  [company,row.id,row.provedor,'retorno_'+result.status,before,result.status,JSON.stringify({codigo:result.codigo??null,mensagem:result.mensagem??null}),actor]))
 const retained=Number((snapshotOf(updated).retencoes as Row|undefined)?.total||0)
 // Autorizada: retenções do tomador abatidas no contas a receber. Cancelada: abatimento desfeito.
 if(result.status==='emitida'&&retained>0&&updated.venda_id)await effects(client,()=>applyRetention(client,company,actor,updated,retained,false))
 if(cancelled)await effects(client,()=>reverseRetention(client,company,actor,updated,extra.motivo??String(cancelamento?.motivo??'Cancelamento confirmado pelo provedor')))
 return {row:updated,aplicado:true}
}

/** Consulta uma nota real no provedor e aplica o resultado (usado pela consulta automática). */
export async function refreshProviderNote(company:number,actor:number,id:number){
 context(company,actor)
 const out=await withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(isSim(row))return {aplicado:false,motivo:'simulada',status:String(row.status),final:false}
  const pending=row.status==='aguardando_retorno'||(row.status==='emitida'&&cancelamentoOf(row)?.pendente===true)
  if(!pending)return {aplicado:false,motivo:'sem_pendencia',status:String(row.status),final:false}
  const certificado=await certificadoDaEmpresa(client,company)
  const done=await refreshInTransaction(client,company,actor,row,certificado)
  await syncSale(client,company,done.row)
  return {aplicado:done.aplicado,status:String(done.row.status),final:done.aplicado&&['emitida','cancelada'].includes(String(done.row.status))}
 })
 if(out.final)await fetchOfficialDocuments(company,id).catch(()=>undefined)
 return out
}

/** Baixa do provedor os arquivos oficiais que ainda faltam (XML e PDF). */
export async function fetchOfficialDocuments(company:number,id:number){
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo='nfse' AND direcao='saida'`,[company,id])
 if(!row||isSim(row)||!['emitida','cancelada'].includes(String(row.status)))return {guardados:[],falhas:[]}
 // O certificado só é preciso para baixar o XML; o DANFSe sai do XML já guardado mesmo sem ele.
 const certificado=await openFiscalCertificate(company).catch(()=>null)
 return storeOfficialDocuments({company,note:row,provider:providerOf(row),...(certificado?{certificado}:{})})
}

/** XML autorizado pedido de novo ao governo, sem gravar (pacote do contador, quando o arquivo guardado falta ou falha). */
export async function downloadServiceInvoiceXml(company:number,id:number){
 const [row]=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo='nfse' AND direcao='saida' AND excluido_em IS NULL${await noteScope(null,'notas_fiscais')}`,[company,id])
 const provider=row&&!isSim(row)?providerOf(row):null
 if(!row?.provedor_documento_id||!provider?.download)return null
 return (await provider.download({ambiente:ambienteOf(row),referencia_externa:String(row.referencia_externa),documento_provedor:String(row.provedor_documento_id),certificado:await openFiscalCertificate(company)},'xml')).bytes
}

/** "Validar sem emitir": confere a nota (dados, município, ISS) sem enviar. */
export async function validateServiceInvoiceAtProvider(company:number,actor:number,id:number){
 context(company,actor)
 return withTransaction(async client=>{
  const row=await noteRow(client,company,id)
  if(isSim(row))throw new ErpDomainError('INVALID_STATE','Esta nota é simulada. Configure um provedor real nos dados fiscais.',409)
  const provider=providerOf(row)
  if(!provider.validate)throw new ErpDomainError('PROVIDER_UNAVAILABLE','Este provedor não oferece validação sem emitir.',503)
  const certificado=await certificadoDaEmpresa(client,company)
  const detail=await runWithErpTransactionClient(client,()=>getServiceInvoice(company,id))
  const prepared=await prepareDps(client,company,row,detail)
  const customer=(row.destinatario_snapshot||{}) as Row
  const validation=await provider.validate(request(row,{dps:prepared.dps,tomador:{cidade:customer.cidade??null,uf:customer.uf??null},...(prepared.governo?{governo:prepared.governo}:{})},{certificado}))
  return validation
 })
}

/** Os serviços da venda prontos para a NFS-e: cada item com a sua parte do desconto dado na venda inteira. */
async function saleServices(client:SQLClient,company:number,saleId:number){
 const sale=(await query(client,`SELECT v.id,v.numero,v.status,v.tipo_documento,v.data_venda::text AS data,v.total,v.frete,v.cliente_id,e.nome AS cliente,e.documento,e.email FROM erp.vendas v
  JOIN erp.entidades e ON e.empresa_id=v.empresa_id AND e.id=v.cliente_id WHERE v.empresa_id=$1 AND v.id=$2 AND v.excluido_em IS NULL`,[company,saleId]))[0]
 if(!sale)throw new ErpDomainError('NOT_FOUND','Venda não encontrada nesta empresa.',404)
 if(sale.tipo_documento!=='venda'||sale.status!=='confirmada')throw new ErpDomainError('INVALID_STATE',sale.status==='cancelada'?'A venda está cancelada.':'Confirme a venda antes de emitir a nota.',409)
 const rows=(await query(client,'SELECT servico_id,descricao,quantidade,valor_unitario,desconto FROM erp.vendas_itens WHERE empresa_id=$1 AND venda_id=$2 AND excluido_em IS NULL ORDER BY id',[company,saleId]))
  .map(i=>({servico_id:i.servico_id,descricao:String(i.descricao),quantidade:Number(i.quantidade),valor_unitario:Number(i.valor_unitario),desconto:Number(i.desconto||0)}))
 const shares=spreadDiscount(rows.map(i=>Math.round(i.quantidade*i.valor_unitario*100+1e-6)/100),saleHeaderDiscount(rows,Number(sale.total),Number(sale.frete||0)))
 const itens=rows.flatMap((i,index)=>i.servico_id?[{tipo:'servico' as const,item_id:Number(i.servico_id),descricao:i.descricao,quantidade:i.quantidade,valor_unitario:Math.round(i.valor_unitario*100)/100,
  desconto:Math.round((i.desconto+shares[index])*100)/100}]:[])
 if(!itens.length)throw new ErpDomainError('VALIDATION_ERROR','A venda não tem serviços para a nota.')
 return {id:Number(sale.id),numero:String(sale.numero),data:String(sale.data).slice(0,10),cliente:{id:Number(sale.cliente_id),nome:String(sale.cliente),documento:String(sale.documento||''),email:String(sale.email||'')},itens}
}

/** Sugestão para o formulário: local da prestação pelo endereço do cliente (ou o município da empresa), alíquota de ISS
 * da configuração e avisos do que falta no cadastro, para ninguém digitar código IBGE à mão. */
export async function suggestServiceInvoiceFields(company:number,escolha:{clienteId?:number;vendaId?:number}){
 context(company)
 return withTransaction(async client=>{
  const venda=escolha.vendaId?await saleServices(client,company,escolha.vendaId):null,clienteId=venda?.cliente.id??escolha.clienteId??0
  const [config,customer]=await Promise.all([fiscalConfig(client,company),fiscalCustomer(client,company,clienteId,false)])
  if(!customer)throw new ErpDomainError('NOT_FOUND','Cliente não encontrado nesta empresa.',404)
  const avisos:string[]=[],documento=limparDocumento(customer.documento)
  if(![11,14].includes(documento.length))avisos.push('O cliente está sem CPF/CNPJ no cadastro; a nota exige o documento do tomador.')
  const codigoCliente=municipioDoCliente(customer),doCliente=Boolean(codigoCliente)
  if(!doCliente)avisos.push(customer.cidade?`O endereço do cliente (${customer.cidade}${customer.uf?'/'+customer.uf:''}) não corresponde a um município: confira a cidade e a UF no cadastro. Usamos o município da empresa.`
   :'O cliente está sem endereço no cadastro. Usamos o município da empresa como local da prestação.')
  else if(!tomadorAddress(customer))avisos.push('O endereço do cliente está incompleto: sem CEP e logradouro, a nota sai sem o endereço dele.')
  const municipio=doCliente?{codigo:codigoCliente,nome:String(customer.cidade||''),uf:String(customer.uf||''),origem:'cliente' as const}
   :/^\d{7}$/.test(String(config?.endereco_codigo_municipio||''))?{codigo:String(config!.endereco_codigo_municipio),nome:String(config!.endereco_municipio||''),uf:String(config!.endereco_uf||''),origem:'empresa' as const}:null
  if(!municipio)avisos.push('Cadastre o município da empresa nos dados fiscais.')
  // MEI: sem alíquota (o ISS vai no DAS).
  return {...(venda?{venda}:{}),regime_tributario:config?.regime_tributario??null,modo_operacao:config?.provedor&&config.provedor!==SIMULATOR?'real':'simulacao',ambiente:config?.ambiente==='producao'?'producao':'homologacao',municipio,aliquota_iss:config?.regime_tributario==='mei'||config?.aliquota_iss_padrao==null?null:Number(config.aliquota_iss_padrao),avisos}
 })
}
export async function listServiceInvoices(company:number,input:{busca?:string;status?:string;inicio?:string;fim?:string;pagina?:number;por_pagina?:number;kpi?:string}={}){
 context(company);const page=input.pagina||1,size=input.por_pagina||20
 // Busca e competência valem para a tabela e para os cartões (Canceladas, Pendentes, Emitidas, Total); situação e cartão escolhido, só para a tabela.
 const base=`FROM erp.notas_fiscais n
  WHERE empresa_id=$1 AND tipo='nfse' AND direcao='saida' AND excluido_em IS NULL${await noteScope(null,'n')}
  AND ($2::text IS NULL OR numero ILIKE '%'||$2||'%' OR destinatario_snapshot->>'nome' ILIKE '%'||$2||'%' OR EXISTS(SELECT 1 FROM erp.vendas v WHERE v.empresa_id=n.empresa_id AND v.id=n.venda_id AND v.numero ILIKE '%'||$2||'%'))
  AND ($3::date IS NULL OR data_competencia>=$3) AND ($4::date IS NULL OR data_competencia<=$4)`
 const [rows,totals]=await Promise.all([
  runQuery<Row>(`SELECT n.*,(SELECT v.numero FROM erp.vendas v WHERE v.empresa_id=n.empresa_id AND v.id=n.venda_id) AS venda_numero,count(*) OVER()::int __total ${base} AND ($5::text IS NULL OR status=$5)${listKpiClause('notas',input.kpi)}
  ORDER BY criado_em DESC,id DESC LIMIT $6 OFFSET $7`,[company,input.busca||null,input.inicio||null,input.fim||null,input.status||null,size,(page-1)*size]),
  runQuery<Row>(`SELECT ${listKpiAggregates('notas')} ${base}`,[company,input.busca||null,input.inicio||null,input.fim||null]),
 ])
 const kpis=takeKpis({...(totals[0]||{})})
 // Modo atual da empresa (para o aviso da tela): notas novas saem no provedor da configuração fiscal.
 const [config]=await readFiscalConfig(null,`SELECT provedor,ambiente FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 const real=Boolean(config?.provedor&&config.provedor!==SIMULATOR)
 return {records:rows.map(row=>({...publicRecord(row),venda_numero:row.venda_numero??null} as ReturnType<typeof publicRecord>&{venda_numero:unknown})),total:Number(rows[0]?.__total||0),page,pageSize:size,hasMore:page*size<Number(rows[0]?.__total||0),
  modo_operacao:real?'real':'simulacao',aviso:real?null:SIMULATION_NOTICE,provedor:config?.provedor??SIMULATOR,ambiente:config?.ambiente??'homologacao',kpis}
}
export async function getServiceInvoice(company:number,id:number){
 context(company)
 const rows=await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo='nfse' AND direcao='saida' AND excluido_em IS NULL${await noteScope(null,'notas_fiscais')}`,[company,id])
 if(!rows[0])throw new ErpDomainError('NOT_FOUND','Nota de serviço não encontrada.',404)
 const row=rows[0]
 const items=await runQuery<Row>('SELECT id::text,servico_id::text,descricao,quantidade,valor_unitario,valor_total,desconto,aliquota_iss FROM erp.notas_fiscais_itens WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND excluido_em IS NULL ORDER BY numero_item,id',[company,id])
 const totals=(await runQuery<Row>('SELECT base_iss,valor_iss,retencao_iss,iss_retido,retencao_irrf,retencao_inss,retencao_pis,retencao_cofins,retencao_csll,valor_liquido FROM erp.notas_fiscais_totais WHERE empresa_id=$1 AND nota_fiscal_id=$2',[company,id]))[0]||{}
 const events=await runQuery<Row>('SELECT evento,status_anterior,status_novo,criado_em FROM erp.notas_fiscais_eventos WHERE empresa_id=$1 AND nota_fiscal_id=$2 ORDER BY id DESC LIMIT 100',[company,id])
 return {record:publicRecord(row),items,totals,events,input:{cliente_id:Number(row.entidade_id),venda_id:row.venda_id?Number(row.venda_id):undefined,data_competencia:row.data_competencia instanceof Date?row.data_competencia.toISOString().slice(0,10):String(row.data_competencia),codigo_municipio_prestacao:row.codigo_municipio_prestacao,modelo_emissao:row.modelo_emissao,aliquota_iss:Number(items[0]?.aliquota_iss||0),iss_retido:Boolean(totals.iss_retido),observacoes:String((row.metadata as Row)?.observacoes||''),retencoes_federais:((row.metadata as Row)?.retencoes_federais||{}) as Record<string,number>,itens:items.map(i=>({tipo:'servico',item_id:Number(i.servico_id),descricao:i.descricao,quantidade:Number(i.quantidade),valor_unitario:Number(i.valor_unitario),desconto:Number(i.desconto)}))}}
}
export async function getServiceInvoicePdf(company:number,id:number,requestedVersion?:number,requestedLayout?:number){
 const detail=await getServiceInvoice(company,id)
 // Nota real: o PDF oficial do provedor (guardado no nosso armazenamento depois da autorização).
 if(detail.record.modo_operacao==='real'){
  if(!['emitida','cancelada'].includes(String(detail.record.status)))throw new ErpDomainError('NOT_FOUND','O PDF da nota fica disponível depois da autorização.',404)
  // API do governo: o DANFSe é gerado pelo ERP a partir do XML (NT 008); a nota cancelada ganha o da marca CANCELADA.
  const atual=(name:string)=>detail.record.provedor!==PROVEDOR_GOVERNO||name===danfseName(detail.record as Row)
  let file:{name:string;bytes:Buffer;hash:string}|null=await readOfficialDocument(company,id,'pdf')
  if(!file||!atual(file.name)){await fetchOfficialDocuments(company,id).catch(()=>undefined);file=await readOfficialDocument(company,id,'pdf')??file}
  // Sem gravar (consulta só de leitura) o DANFSe sai na hora do XML guardado; é guardado na próxima ação que grava.
  if((!file||!atual(file.name))&&detail.record.provedor===PROVEDOR_GOVERNO)file=await renderStoredDanfse(company,detail.record as Row)??file
  if(!file)throw new ErpDomainError('FILE_UNAVAILABLE',detail.record.provedor===PROVEDOR_GOVERNO?'O XML autorizado ainda não chegou do governo. Tente de novo em instantes.'
   :'O PDF oficial ainda não chegou do provedor. Tente de novo em instantes.',503)
  return {name:file.name,bytes:file.bytes,hash:file.hash,version:Number(detail.record.versao),layoutVersion:1,source:'storage' as const}
 }
 const rows=await runQuery<Row>(`SELECT p.*,a.bucket,a.caminho,a.tamanho_bytes,a.hash_sha256 AS arquivo_hash FROM erp.notas_fiscais_pdfs p
 LEFT JOIN erp.arquivos a ON a.empresa_id=p.empresa_id AND a.id=p.arquivo_id AND a.excluido_em IS NULL
 WHERE p.empresa_id=$1 AND p.nota_fiscal_id=$2 AND ($3::integer IS NULL OR p.versao=$3) AND ($4::integer IS NULL OR p.layout_versao=$4)
 ORDER BY p.versao DESC,p.layout_versao DESC LIMIT 1`,[company,id,requestedVersion||null,requestedLayout||null])
 if(!rows[0])throw new ErpDomainError('NOT_FOUND','PDF ainda não disponível para esta nota demonstrativa.',404)
 const row=rows[0],hash=String(row.hash_sha256),version=Number(row.versao),layoutVersion=Number(row.layout_versao)
 if(row.arquivo_id&&(row.bucket!=='erp-fiscal'||row.arquivo_hash!==hash))throw new ErpDomainError('FILE_UNAVAILABLE','Metadados do PDF fiscal inconsistentes.',503)
 // Os bytes ficam só no Storage (migração 20261010110100): o banco guarda a referência e o hash.
 const bytes=await readFiscalPdf({empresaId:company,notaId:id,versao:version,layoutVersao:layoutVersion,caminho:String(row.caminho),tamanho:Number(row.tamanho_bytes),hash})
 if(!Buffer.isBuffer(bytes)||createHash('sha256').update(bytes).digest('hex')!==hash)throw new ErpDomainError('FILE_UNAVAILABLE','PDF fiscal indisponível ou inconsistente.',503)
 return {name:String(row.nome),bytes,hash,version,layoutVersion,source:'storage' as const}
}
export async function generateServiceInvoicePdf(company:number,actor:number,id:number){
 context(company,actor)
 return withTransaction(async client=>{const row=await noteRow(client,company,id)
  if(!isSim(row))throw new ErpDomainError('INVALID_STATE','O PDF de nota real vem do provedor depois da autorização.',409)
  await pdf(client,company,actor,row);return {pdf_url:`/api/erp/notas-servico/${id}/pdf`,modo_operacao:'simulacao'}})
}
