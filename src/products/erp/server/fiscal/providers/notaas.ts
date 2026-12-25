import {createHmac,timingSafeEqual} from 'node:crypto'
import type {FiscalEnvironment,FiscalProviderAdapter,FiscalProviderError,FiscalProviderFile,FiscalProviderRequest,FiscalProviderResult,
 FiscalValidation,FiscalWebhookEvent,FiscalWebhookRequest} from '../../../shared/fiscalContracts'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {createNotaasNfeAdapter,notaasNfeWebhookResult} from './notaasNfe'

// Provedor Notaas (https://docs.notaas.com.br). A Notaas monta o XML, numera o DPS/RPS, assina com o certificado A1
// da empresa (guardado nela) e transmite à prefeitura ou ao Ambiente Nacional. O ERP manda o DPS já validado,
// convertido para o JSON da Notaas, e guarda o que volta: número, chave, código de verificação, XML e PDF.
// Emissão e cancelamento são assíncronos: o resultado chega pelo aviso (webhook assinado) ou pela consulta.
// Em resultado incerto (rede, demora, 5xx) o ERP consulta antes de qualquer reenvio; a Idempotency-Key fixa por nota
// garante que repetir o mesmo pedido não gera outra nota.

type Row=Record<string,unknown>
type Send=typeof fetch
const DEFAULT_BASE='https://platform.notaas.com.br/api/v1'
const TIMEOUT_MS=20000
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const digits=(value:unknown)=>String(value??'').replace(/\D/g,'')
const text=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():undefined
const money=(value:unknown)=>Math.round(Number(value||0)*100)/100
const obj=(value:unknown):Row=>value&&typeof value==='object'&&!Array.isArray(value)?value as Row:{}

/** Idempotency-Key aceita pela Notaas: ^[A-Za-z0-9_.:-]{8,255}$. */
export function notaasIdempotencyKey(value:string){
 const clean=('otto:'+value).replace(/[^A-Za-z0-9_.:-]/g,'-').slice(0,255)
 return clean.length>=8?clean:clean.padEnd(8,'0')
}

/** Converte o DPS montado e validado pelo ERP (leiaute nacional) no corpo de POST /emitir da Notaas. O endereço do
 * tomador vai por cidade e UF (a Notaas resolve o IBGE); o local da prestação só vai quando difere do município do
 * prestador, como pede a documentação. Série e número ficam com a Notaas. */
export function notaasPayload(input:{dps:Row;referencia:string;tomador?:{cidade?:unknown;uf?:unknown}}){
 const inf=obj(obj(input.dps).infDPS),toma=obj(inf.toma),serv=obj(inf.serv),cServ=obj(serv.cServ),valores=obj(inf.valores)
 const trib=obj(valores.trib),tribMun=obj(trib.tribMun),tribFed=obj(trib.tribFed),piscofins=obj(tribFed.piscofins)
 const end=obj(toma.end),endNac=obj(end.endNac)
 const documento=text(toma.CNPJ)?{cnpj:limparDocumento(toma.CNPJ)}:text(toma.CPF)?{cpf:digits(toma.CPF)}:null
 const endereco=text(end.xLgr)?{logradouro:text(end.xLgr),numero:text(end.nro)||'S/N',...(text(end.xCpl)?{complemento:text(end.xCpl)}:{}),
  bairro:text(end.xBairro)||'-',cep:digits(endNac.CEP),...(text(input.tomador?.cidade)?{cidade:text(input.tomador?.cidade)}:{}),
  ...(text(input.tomador?.uf)?{uf:String(input.tomador?.uf).trim().toUpperCase()}:{})}:null
 const localPrestacao=text(obj(serv.locPrest).cLocPrestacao)
 // IBS/CBS (grupo IBSCBS do DPS) → valores.ibscbs. O indicador da operação só vai quando o DPS o trouxe (a Notaas
 // recusa cIndOp nos CST 400, 410 e 820); sem o grupo, a Notaas usa o padrão do projeto ou a tabela oficial.
 const grupo=obj(inf.IBSCBS),gIBSCBS=obj(obj(obj(grupo.valores).trib).gIBSCBS)
 const ibscbs=text(gIBSCBS.cClassTrib)?{classificacaoTributaria:String(gIBSCBS.cClassTrib),cst:String(gIBSCBS.CST),
  ...(text(grupo.cIndOp)?{indicadorOperacao:String(grupo.cIndOp)}:{}),...(text(cServ.cNBS)?{nbs:digits(cServ.cNBS)}:{}),
  consumidorFinal:Number(grupo.indFinal)===1,destinatarioPrincipal:'0'}:null
 const retencoes={retencaoIrrf:money(tribFed.vRetIRRF),retencaoCp:money(tribFed.vRetCP),retencaoCsll:money(tribFed.vRetCSLL),
  retencaoPis:money(piscofins.vPis),retencaoCofins:money(piscofins.vCofins)}
 return {
  referencia:input.referencia,
  ...(text(inf.dCompet)?{competencia:String(inf.dCompet).slice(0,10)}:{}),
  ...(documento?{tomador:{...documento,nome:text(toma.xNome),...(text(toma.email)?{email:text(toma.email)}:{}),...(endereco?{endereco}:{})}}:{}),
  servico:{descricao:text(cServ.xDescServ)||'Serviço',...(text(cServ.cTribNac)?{codigo:digits(cServ.cTribNac)}:{}),
   ...(text(cServ.cTribMun)?{codigoServico:text(cServ.cTribMun)}:{}),...(text(cServ.cNBS)?{nbs:digits(cServ.cNBS)}:{}),
   ...(localPrestacao&&localPrestacao!==text(inf.cLocEmi)?{localPrestacao}:{})},
  valores:{total:money(obj(valores.vServPrest).vServ),aliquotaIss:Number(tribMun.pAliq??0),issRetido:Number(tribMun.tpRetISSQN)===2,
   ...Object.fromEntries(Object.entries(retencoes).filter(([,value])=>value>0)),...(ibscbs?{ibscbs}:{})},
 }
}

/** Número curto da NFS-e: no Padrão Nacional a Notaas devolve o idDps ("NFS"+50) e o número fica na chave. */
export function notaasNumber(numeroNfe:unknown,chave:unknown){
 const key=text(chave),number=text(numeroNfe)
 if(key&&/^[0-9A-Z]{50}$/.test(key)&&(!number||number.startsWith('NFS')))return String(Number(key.substring(23,36)))
 return number
}

const errorsOf=(value:unknown):FiscalProviderError[]=>Array.isArray(value)?value.map(item=>{const row=obj(item)
 return {codigo:String(row.Codigo??row.codigo??'ERRO'),campo:String(row.Complemento??row.campo??''),mensagem:String(row.Descricao??row.mensagem??row.message??'Erro informado pelo provedor.')}}):[]

/** Situação da Notaas → situação do ERP, sem nenhum nome de campo da Notaas fora deste arquivo. */
export function notaasStatus(body:Row):FiscalProviderResult{
 const status=String(body.status||''),id=text(body.invoiceId)
 const documentos=body.xmlUrl||body.pdfUrl?{xml_url:text(body.xmlUrl)??null,pdf_url:text(body.pdfUrl)??null}:undefined
 const base={resposta:{status,...(id?{invoiceId:id}:{}),...(body.ambiente?{ambiente:body.ambiente}:{}),...(body.cancelOutcome?{cancelOutcome:body.cancelOutcome}:{})},
  ...(id?{documento_provedor:id,protocolo:id}:{}),...(documentos?{documentos}:{})}
 if(status==='queued'||status==='processing')return {...base,status:'aguardando_retorno',codigo:status.toUpperCase(),mensagem:'Nota na fila do provedor.'}
 if(status==='cancelling')return {...base,status:'aguardando_retorno',codigo:'CANCELANDO',mensagem:'Cancelamento em processamento na prefeitura.'}
 if(status==='cancelled')return {...base,status:'cancelada',codigo:'CANCELADA',mensagem:'Cancelamento homologado.'}
 if(status==='issued'){
  const chave=text(body.chNFSe),numero=notaasNumber(body.numeroNfe,chave)
  const autorizacao={...(numero?{numero}:{}),...(chave?{chave_acesso:chave}:{}),...(text(body.codigoVerificacaoSp)?{codigo_verificacao:text(body.codigoVerificacaoSp)}:{})}
  // Nota emitida com cancelamento recusado ou em análise: continua válida; o motivo vai junto.
  if(body.cancelOutcome==='rejected'||body.cancelOutcome==='pending_analysis')return {...base,status:'emitida',autorizacao,
   codigo:body.cancelOutcome==='rejected'?'CANCELAMENTO_RECUSADO':'CANCELAMENTO_EM_ANALISE',
   mensagem:text(body.errorMessage)??(body.cancelOutcome==='rejected'?'A prefeitura recusou o cancelamento; a nota continua emitida.':'O cancelamento está em análise na prefeitura; a nota continua válida.'),
   erros:errorsOf(body.errors??body.rejection_errors)}
  return {...base,status:'emitida',autorizacao,codigo:'EMITIDA',mensagem:'NFS-e autorizada.'}
 }
 if(status==='error')return {...base,status:'falha',codigo:text(body.errorCode)??text(body.cod_rejeicao)??'REJEITADA',
  mensagem:text(body.errorMessage)??text(body.msg_rejeicao)??'A prefeitura recusou a nota.',erros:errorsOf(body.errors??body.rejection_errors)}
 if(status==='validated')return {...base,status:'falha',codigo:'VALIDADA_SEM_NOTA',mensagem:'O município validou a nota em homologação sem gerar NFS-e.'}
 return {...base,status:'resultado_desconhecido',codigo:'SITUACAO_DESCONHECIDA',mensagem:`Situação "${status||'vazia'}" não reconhecida.`}
}

/** Erro HTTP da Notaas → resultado. Incerto (rede, 5xx, 429, 404 na consulta) nunca vira falha: o ERP consulta antes de reenviar. */
function httpResult(httpStatus:number,body:Row,action:'emitir'|'consultar'|'cancelar'):FiscalProviderResult{
 const resposta={http_status:httpStatus,...(text(body.error)?{error:text(body.error)}:{})}
 const message=text(body.error)
 if(httpStatus===400){
  const campos=Array.isArray(body.campos)?body.campos.map(String):[]
  return {status:'falha',http_status:httpStatus,resposta,codigo:'DADOS_INVALIDOS',mensagem:message??'O provedor recusou os dados da nota.',
   erros:campos.length?campos.map(campo=>({codigo:'CAMPO',campo,mensagem:`Campo obrigatório ou inválido: ${campo}`})):errorsOf(body.errors)}
 }
 if(httpStatus===401||httpStatus===403)return {status:'falha',http_status:httpStatus,resposta,codigo:'CREDENCIAL_INVALIDA',mensagem:'A chave da Notaas foi recusada. Confira a chave nos dados fiscais.'}
 if(httpStatus===402)return {status:'falha',http_status:httpStatus,resposta,codigo:'SEM_CREDITOS',mensagem:message??'A conta da Notaas está sem créditos ou sem plano para este ambiente.'}
 if(httpStatus===409&&action==='emitir')return {status:'falha',http_status:httpStatus,resposta,codigo:'IDEMPOTENCY_CONFLICT',mensagem:'O provedor já recebeu esta nota com outros dados.'}
 if(httpStatus===409&&action==='cancelar')return {status:'falha',http_status:httpStatus,resposta,codigo:'ESTADO_INVALIDO',mensagem:message??'A nota não pode ser cancelada agora.'}
 if(httpStatus===404)return {status:'resultado_desconhecido',http_status:httpStatus,resposta,codigo:'NAO_ENCONTRADA',mensagem:'O provedor não encontrou esta nota.'}
 return {status:'resultado_desconhecido',http_status:httpStatus,resposta,codigo:httpStatus===429?'LIMITE_REQUISICOES':'PROVEDOR_INDISPONIVEL',
  mensagem:'O provedor não respondeu de forma conclusiva. A nota será consultada antes de qualquer reenvio.'}
}

export function createNotaasProvider(options:{send?:Send;base?:string}={}):FiscalProviderAdapter{
 const base=()=>(options.base??process.env.NOTAAS_API_URL??DEFAULT_BASE).replace(/\/+$/,'')
 const send=()=>options.send??fetch
 async function call(method:string,path:string,credencial:string|undefined,body?:unknown,headers:Record<string,string>={}){
  if(!credencial)return {kind:'credential' as const}
  try{
   const response=await send()(base()+path,{method,headers:{'x-api-key':credencial,accept:'application/json',...(body===undefined?{}:{'content-type':'application/json'}),...headers},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(TIMEOUT_MS)})
   const raw=await response.text()
   let parsed:Row={}
   try{parsed=raw?obj(JSON.parse(raw)):{}}catch{parsed={}}
   return {kind:'http' as const,status:response.status,body:parsed}
  }catch{return {kind:'network' as const}}
 }
 const noCredential:FiscalProviderResult={status:'falha',resposta:{},codigo:'SEM_CREDENCIAL',mensagem:'Configure a chave da Notaas nos dados fiscais da empresa.'}
 const network:FiscalProviderResult={status:'resultado_desconhecido',resposta:{},codigo:'SEM_RESPOSTA',mensagem:'Sem resposta do provedor. A nota será consultada antes de qualquer reenvio.'}
 const validId=(id:string|undefined)=>Boolean(id&&UUID.test(id))

 async function emit(request:FiscalProviderRequest):Promise<FiscalProviderResult>{
  const payload=notaasPayload({dps:obj(request.payload.dps),referencia:request.referencia_externa,tomador:obj(request.payload.tomador)})
  const result=await call('POST','/emitir',request.credencial,payload,{'Idempotency-Key':notaasIdempotencyKey(request.chave_idempotencia||request.referencia_externa)})
  if(result.kind==='credential')return noCredential
  if(result.kind==='network')return network
  if(result.status===202||result.status===200){
   const id=text(result.body.invoiceId)
   if(!id)return {...network,http_status:result.status,codigo:'RESPOSTA_SEM_ID'}
   return {...notaasStatus({...result.body,invoiceId:id,status:result.body.status||'queued'}),http_status:result.status}
  }
  return httpResult(result.status,result.body,'emitir')
 }
 async function consult(request:Omit<FiscalProviderRequest,'payload'>):Promise<FiscalProviderResult>{
  // A Notaas responde 500 (e não 404) para id malformado: conferimos antes.
  if(!validId(request.documento_provedor))return {status:'resultado_desconhecido',resposta:{},codigo:'SEM_DOCUMENTO_PROVEDOR',mensagem:'A nota não tem o id do provedor para consultar.'}
  const result=await call('GET',`/invoices/${request.documento_provedor}/status`,request.credencial)
  if(result.kind==='credential')return noCredential
  if(result.kind==='network')return network
  if(result.status===200)return {...notaasStatus({...result.body,invoiceId:result.body.invoiceId??request.documento_provedor}),http_status:200}
  return httpResult(result.status,result.body,'consultar')
 }
 async function cancel(request:FiscalProviderRequest):Promise<FiscalProviderResult>{
  if(!validId(request.documento_provedor))return {status:'falha',resposta:{},codigo:'SEM_DOCUMENTO_PROVEDOR',mensagem:'A nota não tem o id do provedor para cancelar.'}
  const motivo=text(request.payload.motivo),codigo=Number(request.payload.codigo_motivo)
  const result=await call('POST','/cancelar',request.credencial,{invoiceId:request.documento_provedor,...(Number.isInteger(codigo)&&codigo>0?{codigoMotivo:codigo}:{}),
   ...(motivo&&motivo.length>=15?{motivo:motivo.slice(0,255)}:{})})
  if(result.kind==='credential')return noCredential
  if(result.kind==='network')return network
  if(result.status===202||result.status===200)return {status:'aguardando_retorno',http_status:result.status,resposta:{status:'cancelling'},documento_provedor:request.documento_provedor,
   codigo:'CANCELANDO',mensagem:'Cancelamento enviado à prefeitura. O resultado chega pelo aviso ou pela consulta.'}
  return httpResult(result.status,result.body,'cancelar')
 }
 async function validate(request:FiscalProviderRequest):Promise<FiscalValidation>{
  const payload=notaasPayload({dps:obj(request.payload.dps),referencia:request.referencia_externa,tomador:obj(request.payload.tomador)})
  const result=await call('POST','/emitir?dryRun=true',request.credencial,{...payload,dryRun:true})
  const empty={valida:false,pronta_para_emitir:false,certificado_configurado:null,avisos:[],erros:[]}
  if(result.kind==='credential')return {...empty,codigo:'SEM_CREDENCIAL',mensagem:noCredential.mensagem}
  if(result.kind==='network')return {...empty,codigo:'SEM_RESPOSTA',mensagem:'Sem resposta do provedor. Tente de novo.'}
  if(result.status!==200){const failed=httpResult(result.status,result.body,'emitir');return {...empty,codigo:failed.codigo,mensagem:failed.mensagem,erros:failed.erros??[]}}
  const body=result.body,municipio=obj(body.municipio),tributacao=obj(body.tributacao)
  const iss=tributacao.valorIssEstimadoCentavos==null?null:Number(tributacao.valorIssEstimadoCentavos)/100
  return {valida:body.valid===true,pronta_para_emitir:body.readyToEmit===true,certificado_configurado:typeof body.certificateConfigured==='boolean'?body.certificateConfigured:null,
   ambiente:body.ambiente==='producao'?'producao':'homologacao',municipio:text(municipio.codigoIbge)?{codigo:String(municipio.codigoIbge),nome:String(municipio.nome||'')}:null,
   sistema:text(body.sistemaNfse)??null,iss_estimado:iss,avisos:Array.isArray(body.warnings)?body.warnings.map(String):[],erros:[],mensagem:text(body.note)}
 }
 async function download(request:Omit<FiscalProviderRequest,'payload'>,tipo:'xml'|'pdf'):Promise<FiscalProviderFile>{
  if(!validId(request.documento_provedor))throw new Error('Nota sem id do provedor.')
  if(!request.credencial)throw new Error('Chave da Notaas não configurada.')
  const response=await send()(`${base()}/invoices/${request.documento_provedor}/${tipo}`,{headers:{'x-api-key':request.credencial},redirect:'follow',signal:AbortSignal.timeout(30000)})
  if(!response.ok)throw new Error(`O provedor não entregou o ${tipo.toUpperCase()} (HTTP ${response.status}).`)
  const bytes=Buffer.from(await response.arrayBuffer())
  if(!bytes.length||bytes.length>10*1024*1024)throw new Error(`${tipo.toUpperCase()} do provedor vazio ou grande demais.`)
  if(tipo==='pdf'&&bytes.subarray(0,4).toString('latin1')!=='%PDF')throw new Error('O provedor não devolveu um PDF.')
  if(tipo==='xml'&&!/^\s*(<\?xml|<)/.test(bytes.subarray(0,64).toString('utf8')))throw new Error('O provedor não devolveu um XML.')
  return {bytes,content_type:tipo==='pdf'?'application/pdf':'application/xml'}
 }
 async function verifyWebhook(request:FiscalWebhookRequest):Promise<FiscalWebhookEvent|null>{
  const secret=request.segredo
  const header=request.headers.get('x-notaas-signature')||''
  if(!secret||!header.startsWith('sha256='))return null
  const expected=Buffer.from('sha256='+createHmac('sha256',secret).update(request.body,'utf8').digest('hex'))
  const given=Buffer.from(header)
  if(given.length!==expected.length||!timingSafeEqual(given,expected))return null
  let payload:Row
  try{payload=obj(JSON.parse(request.body))}catch{return null}
  const event=String(payload.event||request.headers.get('x-notaas-event')||''),data=obj(payload.data)
  const id=text(data.invoiceId)
  const product=event.startsWith('nfe.')||event.startsWith('nfce.')
  if(!id||(!event.startsWith('nfse.')&&!product))return null
  const delivery=text(payload.deliveryId)??text(request.headers.get('x-notaas-delivery'))
  const ambiente:FiscalEnvironment=data.ambiente==='producao'||Number(data.tpAmb)===1?'producao':'homologacao'
  // NF-e/NFC-e: mesmo caminho dos retornos (a nota é achada pelo id do provedor); o documento vai no payload.
  if(product)return {ambiente,referencia_externa:'',documento_provedor:id,...(delivery?{evento_externo_id:`notaas:${delivery}`}:{}),
   resultado:notaasNfeWebhookResult(event,data,id),payload:{evento:event,documento:event.split('.')[0],dados:data}}
  const statusOf:Record<string,string>={'nfse.issued':'issued','nfse.error':'error','nfse.cancelled':'cancelled'}
  // nfse.error com cancelOutcome é recusa ou análise do cancelamento: a nota continua emitida.
  const status=event==='nfse.error'&&data.cancelOutcome?'issued':statusOf[event]
  const resultado:FiscalProviderResult=status?notaasStatus({...data,invoiceId:id,status,numeroNfe:data.nNFSe??data.numeroNfse})
   :{status:'resultado_desconhecido',resposta:{evento:event},documento_provedor:id,codigo:'AVISO_SEM_MUDANCA',mensagem:`Aviso "${event}" sem mudança de situação.`}
  return {ambiente,referencia_externa:'',documento_provedor:id,...(delivery?{evento_externo_id:`notaas:${delivery}`}:{}),resultado,payload:{evento:event,dados:data}}
 }
 async function configureWebhook(input:{credencial:string;url:string;segredo:string;id_existente?:string|null}){
  const body={url:input.url,events:['nfse.issued','nfse.error','nfse.cancelled','nfe.issued','nfe.error','nfe.cancelled','nfe.corrected','nfe.correction_error',
  'nfce.issued','nfce.error','nfce.cancelled'],secret:input.segredo}
  const result=input.id_existente?await call('PATCH',`/webhooks/endpoints/${encodeURIComponent(input.id_existente)}`,input.credencial,{...body,active:true})
   :await call('POST','/webhooks/endpoints',input.credencial,body)
  if(result.kind!=='http')throw new Error(result.kind==='credential'?'Chave da Notaas não configurada.':'Sem resposta da Notaas ao cadastrar o aviso.')
  if(result.status===404&&input.id_existente)return configureWebhook({...input,id_existente:null})
  if(result.status<200||result.status>=300)throw new Error(result.status===401||result.status===403?'A chave da Notaas foi recusada.':text(result.body.error)??`A Notaas recusou o cadastro do aviso (HTTP ${result.status}).`)
  const id=text(result.body.id)??text(obj(result.body.endpoint).id)??text(obj(result.body.data).id)??input.id_existente
  if(!id)throw new Error('A Notaas não devolveu o id do aviso cadastrado.')
  return {id}
 }
 return {id:'notaas',models:['nfse_nacional','nfse_municipal','nfe','nfce'],simulated:false,numbersDocuments:true,emit,consult,cancel,validate,download,verifyWebhook,configureWebhook,
  productInvoices:createNotaasNfeAdapter(options)}
}

export const notaasProvider=createNotaasProvider()
