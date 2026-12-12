import type {FiscalCorrectionResult,FiscalNumberDisableResult,FiscalProductInvoiceAdapter,FiscalProductInvoiceFile,FiscalProviderError,FiscalProviderFile,FiscalProviderResult,
 FiscalValidation} from '../../../shared/fiscalContracts'

// NF-e (modelo 55) e NFC-e (65) pela Notaas (https://docs.notaas.com.br/docs/nfe). O emitente vem da conta da empresa na
// Notaas (CNPJ, IE, série, certificado A1 e, na NFC-e, o CSC); o ERP manda destinatário, itens, pagamentos e
// transporte. Emissão, cancelamento e carta de correção são assíncronos: o resultado chega pelo aviso (nfe.*/nfce.*)
// ou pela consulta. Nenhum nome de campo da Notaas sai deste arquivo.

type Row=Record<string,unknown>
type Send=typeof fetch
const DEFAULT_BASE='https://platform.notaas.com.br/api/v1'
const TIMEOUT_MS=20000
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():typeof value==='number'?String(value):undefined
const obj=(value:unknown):Row=>value&&typeof value==='object'&&!Array.isArray(value)?value as Row:{}

/** Série e número saem da chave de acesso de 44 posições (cUF, AAMM, CNPJ, modelo, série, número, ...). */
export function nfeKeyParts(chave:unknown){
 const key=String(chave??'')
 if(!/^\d{44}$/.test(key))return null
 return {modelo:key.substring(20,22),serie:String(Number(key.substring(22,25))),numero:String(Number(key.substring(25,34)))}
}

const errorText=(body:Row)=>text(body.error)??text(obj(body.error).message)??text(body.message)??text(body.errorMessage)
const errorCode=(body:Row)=>text(obj(body.error).code)??text(body.code)??text(body.errorCode)
function fieldErrors(body:Row):FiscalProviderError[]{
 const campos=Array.isArray(body.campos)?body.campos:Array.isArray(obj(body.error).campos)?obj(body.error).campos as unknown[]:Array.isArray(body.errors)?body.errors:[]
 return campos.map(item=>typeof item==='string'?{codigo:'CAMPO',campo:item,mensagem:`Campo obrigatório ou inválido: ${item}`}
  :{codigo:String(obj(item).code??obj(item).codigo??'CAMPO'),campo:String(obj(item).campo??obj(item).field??obj(item).path??''),mensagem:String(obj(item).mensagem??obj(item).message??'Campo inválido.')})
}

/** Situação da NF-e na Notaas → situação do ERP. */
export function notaasNfeStatus(body:Row):FiscalProviderResult{
 const status=String(body.status||''),id=text(body.invoiceId)
 const documentos=body.xmlUrl||body.pdfUrl?{xml_url:text(body.xmlUrl)??null,pdf_url:text(body.pdfUrl)??null}:undefined
 const cStat=text(body.codigoStatus)??text(body.cStat),motivo=text(body.motivo)??text(body.xMotivo)
 const resposta={status,...(id?{invoiceId:id}:{}),...(cStat?{cStat}:{}),...(motivo?{xMotivo:motivo}:{}),...(body.tpAmb!=null?{tpAmb:body.tpAmb}:{}),
  ...(text(body.qrCode)?{qrCode:text(body.qrCode)}:{}),...(text(body.urlChave)?{urlChave:text(body.urlChave)}:{}),
  ...(Array.isArray(body.correcoes)?{correcoes:body.correcoes}:{}),...(text(body.correcaoStatus)?{correcaoStatus:text(body.correcaoStatus)}:{}),
  ...(text(body.cancelProt)?{cancelProt:text(body.cancelProt)}:{}),...(text(body.cancelledAt)?{cancelledAt:text(body.cancelledAt)}:{})}
 const base={resposta,...(id?{documento_provedor:id}:{}),...(documentos?{documentos}:{})}
 if(status==='queued'||status==='processing')return {...base,status:'aguardando_retorno',codigo:status.toUpperCase(),mensagem:'Nota na fila do provedor.'}
 if(status==='issued'||status==='cancelled'){
  const chave=text(body.chaveAcesso)??text(body.chNFe),parts=nfeKeyParts(chave)
  const numero=text(body.numero)??text(body.nNf)??parts?.numero,serie=text(body.serie)??parts?.serie,protocolo=text(body.protocolo)??text(body.nProt)
  const autorizacao={...(numero?{numero}:{}),...(serie?{serie}:{}),...(chave?{chave_acesso:chave}:{}),...(protocolo?{protocolo}:{})}
  if(status==='cancelled')return {...base,status:'cancelada',autorizacao,codigo:'CANCELADA',mensagem:'Cancelamento homologado pela SEFAZ.'}
  return {...base,status:'emitida',autorizacao,...(protocolo?{protocolo}:{}),codigo:'AUTORIZADA',mensagem:motivo??'Autorizado o uso da NF-e.'}
 }
 if(status==='error')return {...base,status:'falha',codigo:cStat?`SEFAZ_${cStat}`:errorCode(body)??'REJEITADA',
  mensagem:motivo??text(body.errorMessage)??'A SEFAZ recusou a nota.',erros:fieldErrors(body)}
 if(status==='inutilized')return {...base,status:'falha',codigo:'INUTILIZADA',mensagem:'O número desta nota foi inutilizado na SEFAZ.'}
 return {...base,status:'resultado_desconhecido',codigo:'SITUACAO_DESCONHECIDA',mensagem:`Situação "${status||'vazia'}" não reconhecida.`}
}

/** Erro HTTP → resultado. Incerto (rede, 5xx, 429, 404 na consulta) nunca vira falha: o ERP consulta antes de reenviar. */
function httpResult(httpStatus:number,body:Row,action:'emitir'|'consultar'|'cancelar'):FiscalProviderResult{
 const message=errorText(body),code=errorCode(body)
 const resposta={http_status:httpStatus,...(message?{error:message}:{}),...(code?{code}:{})}
 if(httpStatus===400)return {status:'falha',http_status:httpStatus,resposta,codigo:'DADOS_INVALIDOS',mensagem:message??'O provedor recusou os dados da nota.',erros:fieldErrors(body)}
 if(httpStatus===401)return {status:'falha',http_status:httpStatus,resposta,codigo:'CREDENCIAL_INVALIDA',mensagem:'A chave da Notaas foi recusada. Confira a chave nos dados fiscais.'}
 if(httpStatus===403)return {status:'falha',http_status:httpStatus,resposta,codigo:code==='CREDIT_LIMIT'?'SEM_CREDITOS':'ACESSO_RECUSADO',
  mensagem:message??'A conta da Notaas recusou o pedido (chave revogada, sem assinatura ou sem créditos).'}
 if(httpStatus===422)return {status:'falha',http_status:httpStatus,resposta,codigo:code??'PRE_CONDICAO',
  mensagem:code==='CERT_MISSING'?'Falta o certificado digital A1 da empresa na Notaas.':code==='CERT_EXPIRED'?'O certificado digital A1 da empresa na Notaas venceu.'
   :message??(action==='cancelar'?'A nota não pode ser cancelada agora (situação ou prazo).':'O provedor não aceitou o pedido agora.')}
 if(httpStatus===409)return {status:'falha',http_status:httpStatus,resposta,codigo:action==='emitir'?'IDEMPOTENCY_CONFLICT':'ESTADO_INVALIDO',
  mensagem:action==='emitir'?'O provedor já recebeu esta nota com outros dados.':message??'A nota não pode receber este pedido agora.'}
 if(httpStatus===404&&action!=='emitir')return {status:'resultado_desconhecido',http_status:httpStatus,resposta,codigo:'NAO_ENCONTRADA',mensagem:'O provedor não encontrou esta nota.'}
 return {status:'resultado_desconhecido',http_status:httpStatus,resposta,codigo:httpStatus===429?'LIMITE_REQUISICOES':'PROVEDOR_INDISPONIVEL',
  mensagem:'O provedor não respondeu de forma conclusiva. A nota será consultada antes de qualquer reenvio.'}
}

export function createNotaasNfeAdapter(options:{send?:Send;base?:string}={}):FiscalProductInvoiceAdapter{
 const base=()=>(options.base??process.env.NOTAAS_API_URL??DEFAULT_BASE).replace(/\/+$/,'')
 const send=()=>options.send??fetch
 async function call(method:string,path:string,credencial:string,body?:unknown,headers:Record<string,string>={}){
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
 const noId=(action:string):FiscalProviderResult=>({status:action==='consultar'?'resultado_desconhecido':'falha',resposta:{},codigo:'SEM_DOCUMENTO_PROVEDOR',mensagem:'A nota não tem o id do provedor.'})

 return {
  async emit({credencial,payload,chave_idempotencia}){
   const result=await call('POST','/nfe/emitir',credencial,payload,{'Idempotency-Key':chave_idempotencia})
   if(result.kind==='credential')return noCredential
   if(result.kind==='network')return network
   if(result.status===202||result.status===200){
    const id=text(result.body.invoiceId)
    if(!id)return {...network,http_status:result.status,codigo:'RESPOSTA_SEM_ID'}
    // Reenvio idempotente de nota que já falhou volta 200 com a mensagem de erro.
    const status=text(result.body.status)??(result.body.queued===false&&result.body.errorMessage?'error':'queued')
    return {...notaasNfeStatus({...result.body,invoiceId:id,status}),http_status:result.status}
   }
   return httpResult(result.status,result.body,'emitir')
  },
  async validate({credencial,payload}){
   const result=await call('POST','/nfe/emitir?dryRun=true',credencial,{...payload,dryRun:true})
   const empty:FiscalValidation={valida:false,pronta_para_emitir:false,certificado_configurado:null,avisos:[],erros:[]}
   if(result.kind==='credential')return {...empty,codigo:'SEM_CREDENCIAL',mensagem:noCredential.mensagem}
   if(result.kind==='network')return {...empty,codigo:'SEM_RESPOSTA',mensagem:'Sem resposta do provedor. Tente de novo.'}
   if(result.status!==200){const failed=httpResult(result.status,result.body,'emitir');return {...empty,codigo:failed.codigo,mensagem:failed.mensagem,erros:failed.erros??[]}}
   const body=result.body,valid=body.valid!==false
   const avisos=[...(Array.isArray(body.warnings)?body.warnings.map(String):[]),...(body.cscConfigured===false?['Falta o CSC da NFC-e na conta da Notaas.']:[])]
   return {valida:valid,pronta_para_emitir:body.readyToEmit===true||(valid&&body.readyToEmit===undefined&&body.certificateConfigured!==false),
    certificado_configurado:typeof body.certificateConfigured==='boolean'?body.certificateConfigured:null,ambiente:Number(body.tpAmb)===1||body.ambiente==='producao'?'producao':'homologacao',
    avisos,erros:fieldErrors(body),mensagem:text(body.note)??text(body.message)}
  },
  async consult({credencial,documento_provedor}){
   if(!UUID.test(documento_provedor||''))return noId('consultar')
   const result=await call('GET',`/nfe/invoices/${documento_provedor}/status`,credencial)
   if(result.kind==='credential')return noCredential
   if(result.kind==='network')return network
   if(result.status===200)return {...notaasNfeStatus({...result.body,invoiceId:result.body.invoiceId??documento_provedor}),http_status:200}
   return httpResult(result.status,result.body,'consultar')
  },
  async cancel({credencial,documento_provedor,motivo}){
   if(!UUID.test(documento_provedor||''))return noId('cancelar')
   const result=await call('POST','/nfe/cancelar',credencial,{invoiceId:documento_provedor,motivo:motivo.slice(0,255)})
   if(result.kind==='credential')return noCredential
   if(result.kind==='network')return network
   if(result.status===202||result.status===200)return {status:'aguardando_retorno',http_status:result.status,resposta:{status:'cancelling'},documento_provedor,
    codigo:'CANCELANDO',mensagem:'Cancelamento enviado à SEFAZ. O resultado chega pelo aviso ou pela consulta.'}
   return httpResult(result.status,result.body,'cancelar')
  },
  async correct({credencial,documento_provedor,correcao}):Promise<FiscalCorrectionResult>{
   if(!UUID.test(documento_provedor||''))return {status:'falha',codigo:'SEM_DOCUMENTO_PROVEDOR',mensagem:'A nota não tem o id do provedor.'}
   const result=await call('POST',`/nfe/invoices/${documento_provedor}/correcao`,credencial,{correcao:correcao.slice(0,1000)})
   if(result.kind==='credential')return {status:'falha',codigo:noCredential.codigo,mensagem:noCredential.mensagem}
   if(result.kind==='network')return {status:'resultado_desconhecido',codigo:'SEM_RESPOSTA',mensagem:'Sem resposta do provedor. Consulte a nota antes de mandar a carta de novo.'}
   const body=result.body,sequencial=Number(body.sequencial??body.seq)
   if(result.status===200&&body.success!==false)return {status:'registrada',http_status:200,...(Number.isInteger(sequencial)&&sequencial>0?{sequencial}:{}),
    ...(text(body.protocolo)?{protocolo:text(body.protocolo)}:{}),codigo:'CARTA_CORRECAO_REGISTRADA',mensagem:text(body.message)??'Carta de correção registrada na SEFAZ.'}
   if(result.status===202)return {status:'aguardando_retorno',http_status:202,codigo:'CARTA_CORRECAO_PROCESSANDO',mensagem:'Carta de correção enviada à SEFAZ.'}
   if(result.status===409)return {status:'falha',http_status:409,codigo:'CARTA_EM_ANDAMENTO',mensagem:errorText(body)??'Já há uma carta de correção em processamento para esta nota.'}
   if(result.status===200||result.status===400||result.status===422)return {status:'falha',http_status:result.status,codigo:errorCode(body)??'CARTA_RECUSADA',
    mensagem:errorText(body)??'A carta de correção foi recusada.',erros:fieldErrors(body)}
   const failed=httpResult(result.status,body,'cancelar')
   return {status:failed.status==='falha'?'falha':'resultado_desconhecido',http_status:result.status,codigo:failed.codigo,mensagem:failed.mensagem}
  },
  async download({credencial,documento_provedor},tipo:FiscalProductInvoiceFile,sequencial?:number):Promise<FiscalProviderFile>{
   if(!UUID.test(documento_provedor||''))throw new Error('Nota sem id do provedor.')
   if(!credencial)throw new Error('Chave da Notaas não configurada.')
   const query=tipo==='xml'?'':tipo==='xml_cancelamento'?'?type=cancel':tipo==='xml_correcao'?`?type=correcao${sequencial?`&seq=${sequencial}`:''}`:''
   const path=tipo==='danfe'?'danfe':'xml'
   const response=await send()(`${base()}/nfe/invoices/${documento_provedor}/${path}${query}`,{headers:{'x-api-key':credencial},redirect:'follow',signal:AbortSignal.timeout(30000)})
   if(!response.ok)throw new Error(`O provedor não entregou o ${tipo==='danfe'?'DANFE':'XML'} (HTTP ${response.status}).`)
   const bytes=Buffer.from(await response.arrayBuffer())
   if(!bytes.length||bytes.length>10*1024*1024)throw new Error('Arquivo do provedor vazio ou grande demais.')
   if(tipo==='danfe'&&bytes.subarray(0,4).toString('latin1')!=='%PDF')throw new Error('O provedor não devolveu um PDF.')
   if(tipo!=='danfe'&&!/^\s*(<\?xml|<)/.test(bytes.subarray(0,64).toString('utf8')))throw new Error('O provedor não devolveu um XML.')
   return {bytes,content_type:tipo==='danfe'?'application/pdf':'application/xml'}
  },
  // cStat 102: inutilização homologada; 563: a mesma faixa já foi inutilizada antes (vale como concluída).
  async disableNumbers({credencial,modelo,serie,ano,inicio,fim,justificativa}):Promise<FiscalNumberDisableResult>{
   const result=await call('POST','/nfe/inutilizar',credencial,{nNFIni:inicio,...(fim!==inicio?{nNFFin:fim}:{}),justificativa:justificativa.slice(0,255),modelo,
    ...(serie!=null?{serie}:{}),...(ano!=null?{ano:ano%100}:{})})
   if(result.kind==='credential')return {status:'falha',codigo:noCredential.codigo,mensagem:noCredential.mensagem!}
   if(result.kind==='network')return {status:'resultado_desconhecido',codigo:'SEM_RESPOSTA',mensagem:'Sem resposta do provedor. Tente de novo: pedir a mesma faixa outra vez não duplica.'}
   const body=result.body,cStat=text(body.cStat)
   if(result.status===200&&(body.inutilized===true||cStat==='102'||cStat==='563'))return {status:'concluida',http_status:200,codigo_status:cStat,
    protocolo:text(body.nProt)??text(body.idInut),mensagem:text(body.xMotivo)??'Numeração inutilizada na SEFAZ.',...(text(body.xml)?{xml:String(body.xml)}:{})}
   if(result.status===200)return {status:'falha',http_status:200,codigo_status:cStat,codigo:'INUTILIZACAO_RECUSADA',mensagem:text(body.xMotivo)??'A SEFAZ recusou a inutilização.'}
   if(result.status===409)return {status:'falha',http_status:409,codigo:'FAIXA_EM_USO',mensagem:errorText(body)??'Há nota emitida ou em processamento nessa faixa de números.'}
   if(result.status===400||result.status===422)return {status:'falha',http_status:result.status,codigo:errorCode(body)??'DADOS_INVALIDOS',mensagem:errorText(body)??'O provedor recusou o pedido de inutilização.'}
   const failed=httpResult(result.status,body,'cancelar')
   return {status:failed.status==='falha'?'falha':'resultado_desconhecido',http_status:result.status,codigo:failed.codigo,mensagem:failed.mensagem!}
  },
 }
}

/** Aviso nfe.* / nfce.* → resultado do ERP (a carta de correção vira um resultado "emitida" com o código da carta). */
export function notaasNfeWebhookResult(event:string,data:Row,id:string):FiscalProviderResult{
 const kind=event.split('.')[1]
 if(kind==='issued')return notaasNfeStatus({...data,invoiceId:id,status:'issued'})
 if(kind==='error')return notaasNfeStatus({...data,invoiceId:id,status:'error'})
 if(kind==='cancelled')return notaasNfeStatus({...data,invoiceId:id,status:'cancelled'})
 if(kind==='corrected'||kind==='correction_error'){
  const ok=kind==='corrected',sequencial=Number(data.sequencial)
  return {status:'emitida',documento_provedor:id,codigo:ok?'CARTA_CORRECAO_REGISTRADA':'CARTA_CORRECAO_RECUSADA',
   mensagem:ok?'Carta de correção registrada na SEFAZ.':text(data.errorMessage)??text(data.xMotivo)??'A SEFAZ recusou a carta de correção.',
   resposta:{evento:event,...(Number.isInteger(sequencial)?{sequencial}:{}),...(text(data.protocolo)?{protocolo:text(data.protocolo)}:{}),
    ...(text(data.correcao)?{correcao:text(data.correcao)}:{}),...(text(data.cStat)?{cStat:text(data.cStat)}:{})}}
 }
 return {status:'resultado_desconhecido',resposta:{evento:event},documento_provedor:id,codigo:'AVISO_SEM_MUDANCA',mensagem:`Aviso "${event}" sem mudança de situação.`}
}
