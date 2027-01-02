import type {FiscalProviderAdapter,FiscalProviderRequest,FiscalProviderResult,FiscalValidation} from '../../../shared/fiscalContracts'
import {abrirCertificado,assinarXml,type CertificadoAberto} from '../governo/assinatura'
import {alertasGoverno,chamarGoverno,compactar,descompactar,errosGoverno,FalhaRedeGoverno,type AmbienteGoverno} from '../governo/cliente'
import {CHAVE_NFSE,EVENTO_CANCELAMENTO,cnpjDaChave,lerNfse,montarXmlCancelamento,type MotivoCancelamento} from '../governo/eventos'
import {montarXmlDps,type OpcoesGoverno} from '../governo/xmlDps'
import {notasProdutoSefaz} from '../sefaz/notaProduto'

// Adapter da emissão real. A NF-e e a NFC-e (productInvoices) estão em ../sefaz; aqui fica a NFS-e pela API do governo
// (Sefin Nacional). Fino de propósito: o leiaute está em ../governo/xmlDps.ts, a
// assinatura em ../governo/assinatura.ts e o HTTP em ../governo/cliente.ts. Leia ../governo/README.md antes de mudar.
//
// O ERP numera a DPS (série própria do governo), a emissão é síncrona (volta emitida ou recusada
// na hora) e o id da nota no "provedor" é a chave de acesso de 50 dígitos.
// Envio incerto (rede caiu, governo fora do ar): antes de qualquer POST, GET /dps/{id} pergunta se aquela DPS já virou
// nota. Assim repetir o envio nunca cria nota duplicada.

type Row=Record<string,unknown>
const ID='governo_nacional'
const desconhecido=(mensagem:string,resposta:Row={}):FiscalProviderResult=>({status:'resultado_desconhecido',codigo:'GOVERNO_INDISPONIVEL',mensagem,resposta})
const falha=(codigo:string,mensagem:string,erros=[{codigo,campo:'',mensagem}],http_status?:number):FiscalProviderResult=>({status:'falha',codigo,mensagem,erros,resposta:{codigo,mensagem},...(http_status?{http_status}:{})})

function certificadoDe(request:Pick<FiscalProviderRequest,'certificado'>):CertificadoAberto|FiscalProviderResult{
 if(!request.certificado)return falha('CERTIFICADO_AUSENTE','Envie o certificado digital A1 da empresa em Configurações › Fiscal e certificado.')
 try{return abrirCertificado(request.certificado.pfx,request.certificado.senha)}
 catch(error){return falha('CERTIFICADO_INVALIDO',error instanceof Error?error.message:'Certificado digital inválido.')}
}
const ehResultado=(value:unknown):value is FiscalProviderResult=>Boolean(value&&typeof value==='object'&&'status' in value&&'resposta' in value)

/** Nota autorizada a partir do XML da NFS-e (base64 + gzip) e da chave. */
function emitida(chave:string,xmlBase64:unknown,extra:Row={}):FiscalProviderResult{
 const nfse=typeof xmlBase64==='string'&&xmlBase64?lerNfse(descompactar(xmlBase64)):{numero:null,dataProcessamento:null,codigoStatus:null,idDps:null}
 return {status:'emitida',documento_provedor:chave,protocolo:chave,
  autorizacao:{chave_acesso:chave,...(nfse.numero?{numero:nfse.numero}:{})},
  resposta:{chave_acesso:chave,numero:nfse.numero,processada_em:nfse.dataProcessamento,...extra}}
}

async function buscarNfse(ambiente:AmbienteGoverno,certificado:CertificadoAberto,chave:string){
 const resposta=await chamarGoverno({ambiente,servico:'sefin',metodo:'GET',caminho:`/nfse/${chave}`,certificado})
 return resposta
}
async function cancelamentoRegistrado(ambiente:AmbienteGoverno,certificado:CertificadoAberto,chave:string){
 const resposta=await chamarGoverno({ambiente,servico:'sefin',metodo:'GET',caminho:`/nfse/${chave}/eventos/${EVENTO_CANCELAMENTO}/1`,certificado})
 return resposta.status>=200&&resposta.status<300
}
// O GET /dps/{id} quer só os 42 dígitos do id (sem o prefixo "DPS"; com ele o governo responde 400, E2400).
const idConsulta=(id:string)=>id.replace(/^DPS/,'')
const ENTIDADES:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#34':'"','#39':"'"}
/** Resumo de uma DPS para saber se a nota achada pelo número é esta (e não outra que usou o mesmo número). Inclui o
 * serviço (descrição, local e observações): data, valor e cliente iguais não bastam, porque podem ser dois serviços. */
function resumoDps(xml:string){
 const dps=/<infDPS[\s\S]*?<\/infDPS>/.exec(xml)?.[0]??xml
 // O governo pode devolver o mesmo texto com outro espaçamento ou outro escape.
 const campo=(tag:string,trecho=dps)=>(new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(trecho)?.[1]??'').replace(/&(amp|lt|gt|quot|apos|#34|#39);/g,(_,nome:string)=>ENTIDADES[nome]).replace(/\s+/g,' ').trim()
 const toma=/<toma>[\s\S]*?<\/toma>/.exec(dps)?.[0]??''
 return [campo('dCompet'),Number(campo('vServ')||0).toFixed(2),campo('cTribNac'),campo('CNPJ',toma)||campo('CPF',toma)||campo('NIF',toma),
  campo('xDescServ'),campo('cLocPrestacao'),campo('xInfComp')].join('|')
}
/** A DPS (série e número) já virou nota? null: não; a chave quando é esta mesma DPS; 'alheia' quando o número foi
 * usado por outra nota (outro sistema ou o emissor web); ou o resultado a devolver (governo fora do ar, certificado). */
async function dpsExistente(ambiente:AmbienteGoverno,certificado:CertificadoAberto,montado:{id:string;xml:string}):Promise<null|{chave:string;xml:unknown}|'alheia'|FiscalProviderResult>{
 const existente=await chamarGoverno({ambiente,servico:'sefin',metodo:'GET',caminho:`/dps/${idConsulta(montado.id)}`,certificado})
 if(existente.status===401||existente.status===403)return falha('CERTIFICADO_RECUSADO','O governo recusou o certificado digital da empresa (nada foi enviado).',undefined,existente.status)
 // 404: a DPS não virou nota. 400: consulta recusada; seguir não duplica, porque o governo recusa DPS repetida (E0014).
 if(existente.status===404||existente.status===400)return null
 if(existente.status!==200||typeof existente.json?.chaveAcesso!=='string')
  return desconhecido(`O governo não respondeu à consulta da DPS (HTTP ${existente.status}). A nota fica aguardando e é consultada de novo.`,{http_status:existente.status,erros:errosGoverno(existente.json)})
 const chave=existente.json.chaveAcesso,nfse=await buscarNfse(ambiente,certificado,chave)
 const xml=nfse.json?.nfseXmlGZipB64
 if(nfse.status!==200||typeof xml!=='string')return desconhecido(`O governo não devolveu a nota da DPS (HTTP ${nfse.status}). A nota fica aguardando e é consultada de novo.`,{http_status:nfse.status})
 return resumoDps(descompactar(xml))===resumoDps(montado.xml)?{chave,xml}:'alheia'
}
const numeroEmUso=(montado:{id:string})=>falha('DPS_NUMERO_EM_USO',`O número ${Number(montado.id.slice(-15))} da série ${Number(montado.id.slice(-20,-15))} da DPS já foi usado em outra NFS-e, fora do ERP. Emita de novo: o ERP passa para o próximo número.`)
const opcoesDe=(payload:Row):OpcoesGoverno=>{
 const g=(payload.governo||{}) as Row
 return {regime:String(g.regime||''),informarIm:g.informarIm===true,regimeRegular:g.regimeRegular===true,percentualTributos:g.percentualTributos==null?null:Number(g.percentualTributos)}
}

// O governo compara o endereço do tomador com o cadastro do CNPJ ou CPF: E0244/E0245 (município) e E0653 (CEP).
const ERROS_ENDERECO=['E0244','E0245','E0653']
// Exigência do endereço: E0235, E0237, E0239, E0241 e E0243.
const ERROS_FALTA_ENDERECO=['E0235','E0237','E0239','E0241','E0243']
const grupoIbs=(xml:string)=>/<IBSCBS>[\s\S]*<\/IBSCBS>/.exec(xml)?.[0]??''
/** A mesma DPS (mesmo número) sem o endereço do tomador; null quando ele é obrigatório na nota ou quando tirar o
 * endereço mudaria o IBS/CBS (no MEI o grupo sairia da nota). */
function semEnderecoDoTomador(dps:{infDPS:Row},opcoes:OpcoesGoverno,original:{xml:string}){
 const toma={...(dps.infDPS.toma||{}) as Row}
 if(!toma.end)return null
 delete toma.end
 const montado=montarXmlDps({infDPS:{...dps.infDPS,toma}},opcoes)
 return montado.problemas.length||grupoIbs(montado.xml)!==grupoIbs(original.xml)?null:montado
}

export const governoNacionalProvider:FiscalProviderAdapter={
 id:ID,models:['nfse_nacional','nfe','nfce'],simulated:false,productInvoices:notasProdutoSefaz,rendersDanfseFromXml:true,

 async emit(request){
  const certificado=certificadoDe(request)
  if(ehResultado(certificado))return certificado
  const dps=request.payload.dps as {infDPS:Row}|undefined
  if(!dps?.infDPS)return falha('DPS_AUSENTE','A nota não tem DPS montado.')
  const montado=montarXmlDps(dps,opcoesDe(request.payload))
  if(montado.problemas.length)return {status:'falha',codigo:'VALIDACAO',mensagem:montado.problemas.map(p=>p.mensagem).join(' '),
   erros:montado.problemas.map(p=>({codigo:'VALIDACAO',campo:p.campo,mensagem:p.mensagem})),resposta:{codigo:'VALIDACAO'}}
  const ambiente=request.ambiente
  try{
   // 1) A DPS já virou nota? (reenvio depois de rede caída ou de governo fora do ar). Se o número foi usado por outra
   // nota fora do ERP, nada é enviado e a nota falha com DPS_NUMERO_EM_USO: a próxima emissão usa outro número.
   const existente=await dpsExistente(ambiente,certificado,montado)
   if(existente==='alheia')return numeroEmUso(montado)
   if(existente&&'chave' in existente)return emitida(existente.chave,existente.xml,{id_dps:montado.id,reenvio:true})
   if(existente)return existente
   // 2) Envio da DPS assinada (síncrono: volta autorizada ou recusada).
   const enviar=(xml:string)=>chamarGoverno({ambiente,servico:'sefin',metodo:'POST',caminho:'/nfse',corpo:{dpsXmlGZipB64:compactar(assinarXml(xml,'infDPS',certificado))},certificado})
   let resposta=await enviar(montado.xml),semEndereco=false
   // Recusou só o endereço do cliente (diferente do cadastro do CNPJ) e ele não é obrigatório nesta nota: envia de novo
   // sem ele. Recusa não gera nota, então o mesmo número pode ser usado. Se o governo exigir o endereço, vale a 1ª recusa.
   const recusas=resposta.status>=400&&resposta.status<500?errosGoverno(resposta.json):[]
   if(recusas.length&&recusas.every(e=>ERROS_ENDERECO.includes(e.codigo))){
    const reduzido=semEnderecoDoTomador(dps,opcoesDe(request.payload),montado)
    const segunda=reduzido?await enviar(reduzido.xml):null
    if(segunda&&!errosGoverno(segunda.json).some(e=>ERROS_FALTA_ENDERECO.includes(e.codigo))){resposta=segunda;semEndereco=true}
   }
   const json=resposta.json
   if(resposta.status>=200&&resposta.status<300&&typeof json?.chaveAcesso==='string')
    return emitida(json.chaveAcesso,json.nfseXmlGZipB64,{id_dps:montado.id,alertas:alertasGoverno(json),...(semEndereco?{sem_endereco_tomador:true}:{})})
   if(resposta.status>=500||resposta.status===0||resposta.status===429)return desconhecido(`O governo está instável (HTTP ${resposta.status}). A nota fica aguardando e é consultada de novo.`,{http_status:resposta.status})
   const erros=errosGoverno(json).map(e=>ERROS_ENDERECO.includes(e.codigo)?{...e,mensagem:`${e.mensagem} Nesta nota o endereço do cliente é obrigatório: use no cadastro dele a cidade e o CEP que constam na Receita e edite a nota.`}:e)
   // E0014: série e número já usados (corrida com outro envio). Confere de novo: a nota é esta ou de outro sistema.
   if(erros.some(e=>e.codigo==='E0014')){
    const achada=await dpsExistente(ambiente,certificado,montado)
    if(achada&&achada!=='alheia'&&'chave' in achada)return emitida(achada.chave,achada.xml,{id_dps:montado.id,reenvio:true})
    if(achada==='alheia')return numeroEmUso(montado)
   }
   if(!erros.length)return falha(resposta.status===401||resposta.status===403?'CERTIFICADO_RECUSADO':`HTTP_${resposta.status}`,
    resposta.status===401||resposta.status===403?'O governo recusou o certificado digital da empresa.':`O governo recusou o envio (HTTP ${resposta.status}).`,undefined,resposta.status)
   return {status:'falha',codigo:erros[0].codigo,mensagem:erros.map(e=>`${e.codigo}: ${e.mensagem}`).join(' ').slice(0,1000),erros,http_status:resposta.status,resposta:{id_dps:montado.id,erros}}
  }catch(error){
   if(error instanceof FalhaRedeGoverno)return desconhecido(`Sem resposta do governo: ${error.message} A nota fica aguardando e é consultada de novo.`)
   throw error
  }
 },

 async consult(request){
  const certificado=certificadoDe(request)
  if(ehResultado(certificado))return certificado
  const chave=request.documento_provedor
  if(!chave)return desconhecido('Nota sem chave de acesso: use o reenvio (consulta pela DPS).')
  const cancelamentoPendente=((request as FiscalProviderRequest).payload?.cancelamento_pendente)===true
  try{
   if(await cancelamentoRegistrado(request.ambiente,certificado,chave))return {status:'cancelada',documento_provedor:chave,resposta:{chave_acesso:chave,cancelada:true}}
   const nfse=await buscarNfse(request.ambiente,certificado,chave)
   if(nfse.status===200){
    const result=emitida(chave,nfse.json?.nfseXmlGZipB64)
    // Cancelamento pedido que não chegou ao governo: libera a nota para pedir de novo.
    return cancelamentoPendente?{...result,codigo:'CANCELAMENTO_NAO_REGISTRADO',mensagem:'O governo não registrou o cancelamento. Peça o cancelamento de novo.'}:result
   }
   return desconhecido(`O governo não devolveu a nota (HTTP ${nfse.status}).`,{http_status:nfse.status})
  }catch(error){
   if(error instanceof FalhaRedeGoverno)return desconhecido(`Sem resposta do governo: ${error.message}`)
   throw error
  }
 },

 async cancel(request){
  const certificado=certificadoDe(request)
  if(ehResultado(certificado))return certificado
  const chave=request.documento_provedor
  if(!chave||!CHAVE_NFSE.test(chave))return falha('CHAVE_AUSENTE','Nota sem chave de acesso do governo.')
  const codigo=Number(request.payload.codigo_motivo),motivo=String(request.payload.motivo||'')
  if(![1,2,9].includes(codigo))return falha('MOTIVO_INVALIDO','Código do motivo: 1 erro na emissão, 2 serviço não prestado, 9 outros.')
  const pedido=montarXmlCancelamento({chave,cnpj:cnpjDaChave(chave),ambiente:request.ambiente,codigoMotivo:codigo as MotivoCancelamento,motivo})
  try{
   const resposta=await chamarGoverno({ambiente:request.ambiente,servico:'sefin',metodo:'POST',caminho:`/nfse/${chave}/eventos`,
    corpo:{pedidoRegistroEventoXmlGZipB64:compactar(assinarXml(pedido.xml,'infPedReg',certificado))},certificado})
   if(resposta.status>=200&&resposta.status<300)return {status:'cancelada',documento_provedor:chave,resposta:{chave_acesso:chave,cancelada:true,evento:EVENTO_CANCELAMENTO}}
   if(resposta.status>=500||resposta.status===429)return desconhecido(`O governo está instável (HTTP ${resposta.status}). O cancelamento é conferido de novo.`)
   // Já cancelada antes (pedido repetido)? Confere o evento antes de dizer que falhou.
   if(await cancelamentoRegistrado(request.ambiente,certificado,chave).catch(()=>false))return {status:'cancelada',documento_provedor:chave,resposta:{chave_acesso:chave,cancelada:true}}
   const erros=errosGoverno(resposta.json)
   return {status:'falha',codigo:erros[0]?.codigo??`HTTP_${resposta.status}`,mensagem:erros.length?erros.map(e=>`${e.codigo}: ${e.mensagem}`).join(' ').slice(0,1000):`O governo recusou o cancelamento (HTTP ${resposta.status}).`,
    erros,http_status:resposta.status,resposta:{erros}}
  }catch(error){
   if(error instanceof FalhaRedeGoverno)return desconhecido(`Sem resposta do governo: ${error.message} O cancelamento é conferido de novo.`)
   throw error
  }
 },

 async download(request,tipo){
  const certificado=certificadoDe(request)
  if(ehResultado(certificado))throw new Error(certificado.mensagem)
  const chave=String(request.documento_provedor||'')
  if(tipo==='xml'){
   const nfse=await buscarNfse(request.ambiente,certificado,chave)
   if(nfse.status!==200||typeof nfse.json?.nfseXmlGZipB64!=='string')throw new Error(`XML da NFS-e indisponível no governo (HTTP ${nfse.status}).`)
   return {bytes:Buffer.from(descompactar(nfse.json.nfseXmlGZipB64),'utf8'),content_type:'application/xml'}
  }
  // O governo não entrega mais o PDF: a API do DANFSe no ADN foi suspensa em 03/08/2026 (NT 008, item 1). O ERP
  // monta o DANFSe a partir do XML autorizado (documentosOficiais.ts → pdf/danfse.ts).
  throw new Error('O governo não entrega o DANFSe: ele é gerado pelo ERP a partir do XML autorizado.')
 },

 // O governo não tem "validar sem emitir": conferimos o leiaute e as regras localmente e o certificado ao abrir.
 async validate(request):Promise<FiscalValidation>{
  const certificado=certificadoDe(request)
  const dps=request.payload.dps as {infDPS:Row}|undefined
  const {problemas,avisos}=dps?.infDPS?montarXmlDps(dps,opcoesDe(request.payload)):{problemas:[{campo:'DPS',mensagem:'A nota não tem DPS montado.'}],avisos:[]}
  const erros=[...(ehResultado(certificado)?certificado.erros??[]:[]),...problemas.map(p=>({codigo:'VALIDACAO',campo:p.campo,mensagem:p.mensagem}))]
  return {valida:!erros.length,pronta_para_emitir:!erros.length,certificado_configurado:!ehResultado(certificado),ambiente:request.ambiente,sistema:'Emissor Nacional (API do governo)',
   avisos:[...avisos,'Conferência local do leiaute 1.02 e das regras do governo. A validação final é feita pelo governo na emissão.'],erros}
 },
}
