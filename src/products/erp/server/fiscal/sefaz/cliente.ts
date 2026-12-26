import http from 'node:http'
import https from 'node:https'
import {XMLParser} from 'fast-xml-parser'
import type {CertificadoAberto} from '../governo/assinatura'
import {isDryRun} from '@/lib/dryRun'
import {autoridadesConfiaveis} from './autoridades'
import {OPERACOES,enderecoServico,type AmbienteSefaz,type Autorizador,type ServicoSefaz} from './enderecos'

// Cliente SOAP 1.2 da SEFAZ com autenticação mútua (mTLS) pelo certificado A1 da empresa.
// O que importa para quem chama é saber se a SEFAZ pode ter recebido o pedido:
//  - SefazForaDoAr: certeza de que não recebeu (não conectou, ou o servidor respondeu que está fora). Dá para reenviar.
//  - FalhaRedeSefaz: caiu depois de enviar ou esgotou o tempo. Não sabemos: consulte pela chave antes de qualquer reenvio.

export class FalhaRedeSefaz extends Error{constructor(message:string){super(message);this.name='FalhaRedeSefaz'}}
export class SefazForaDoAr extends Error{constructor(message:string){super(message);this.name='SefazForaDoAr'}}
export class CertificadoRecusado extends Error{constructor(message:string){super(message);this.name='CertificadoRecusado'}}

export const NFE_NS='http://www.portalfiscal.inf.br/nfe'
const TEMPO_LIMITE_MS=30_000,MAX_RESPOSTA=20*1024*1024
// Erros de conexão que acontecem antes de qualquer byte do pedido sair.
const SEM_CONEXAO=new Set(['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH'])

export type Certificado=Pick<CertificadoAberto,'chavePem'|'certificadoPem'|'cadeiaPem'>
export type No=Record<string,unknown>
const parser=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@',removeNSPrefix:true,parseTagValue:false,parseAttributeValue:false,trimValues:true,processEntities:true})
export const lerXml=(xml:string)=>parser.parse(xml) as No
export const no=(value:unknown,...caminho:string[]):No|null=>{
 let atual=value
 for(const passo of caminho){if(!atual||typeof atual!=='object')return null;atual=(atual as No)[passo];if(Array.isArray(atual))atual=atual[0]}
 return atual&&typeof atual==='object'?atual as No:null
}
export const lista=(value:unknown):No[]=>(Array.isArray(value)?value:value?[value]:[]).filter(item=>item&&typeof item==='object') as No[]
export const texto=(value:unknown,campo:string)=>{const v=(value as No|null)?.[campo];const item=Array.isArray(v)?v[0]:v;return item===undefined||item===null||typeof item==='object'?'':String(item)}
/** Trecho do XML original (sem reescrever nada: a assinatura depende dos bytes). */
export const trecho=(xml:string,tag:string,filtro:(parte:string)=>boolean=()=>true)=>
 [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>[\\s\\S]*?</(?:\\w+:)?${tag}>`,'g'))].map(m=>m[0]).find(filtro)??null

export type RespostaSefaz={xml:string;corpo:No;tag:string}

/** Chama o serviço e devolve o corpo da resposta. `resposta` é o nome do elemento esperado (ex.: retEnviNFe). */
export async function chamarSefaz(input:{autorizador:Autorizador;servico:ServicoSefaz;ambiente:AmbienteSefaz;dados:string;resposta:string;certificado:Certificado;tempoLimiteMs?:number}):Promise<RespostaSefaz>{
 // Trava final: numa prévia (dry run) nada vai à SEFAZ (autorização, evento, inutilização); "fora do ar" diz que não foi recebido.
 if(isDryRun())throw new SefazForaDoAr('Envio à SEFAZ bloqueado durante a prévia (nada foi enviado).')
 const {wsdl,operacao}=OPERACOES[input.servico],ns=`${NFE_NS}/wsdl/${wsdl}`
 // No Ambiente Nacional a operação de evento tem outro nome.
 const nome=input.autorizador==='an'&&input.servico==='evento'?'nfeRecepcaoEventoNF':operacao
 const mensagem=input.servico==='distribuicao'?`<${operacao} xmlns="${ns}"><nfeDadosMsg>${input.dados}</nfeDadosMsg></${operacao}>`:`<nfeDadosMsg xmlns="${ns}">${input.dados}</nfeDadosMsg>`
 const envelope=Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>${mensagem}</soap12:Body></soap12:Envelope>`,'utf8')
 const {status,corpo}=await enviar(new URL(enderecoServico(input.autorizador,input.servico,input.ambiente)),envelope,`${ns}/${nome}`,input.certificado,input.tempoLimiteMs??TEMPO_LIMITE_MS)
 if(status===401||status===403)throw new CertificadoRecusado(`A SEFAZ recusou o certificado digital da empresa (HTTP ${status}).`)
 const xml=trecho(corpo,input.resposta)
 if(xml)return {xml,corpo:no(lerXml(xml),input.resposta)??{},tag:input.resposta}
 if(status===502||status===503||status===504)throw new SefazForaDoAr(`O serviço da SEFAZ está fora do ar (HTTP ${status}).`)
 const falha=/<(?:\w+:)?(?:Text|faultstring)\b[^>]*>([\s\S]*?)</.exec(corpo)?.[1]?.trim()
 throw new FalhaRedeSefaz(falha?`A SEFAZ respondeu com erro: ${falha.slice(0,300)}`:`Resposta inesperada da SEFAZ (HTTP ${status}).`)
}

function enviar(url:URL,corpo:Buffer,action:string,certificado:Certificado,tempo:number){
 const seguro=url.protocol==='https:'
 const options:https.RequestOptions={method:'POST',hostname:url.hostname,port:url.port||(seguro?443:80),path:url.pathname+url.search,timeout:tempo,
  headers:{'Content-Type':`application/soap+xml; charset=utf-8; action="${action}"`,'Content-Length':corpo.length,Accept:'application/soap+xml, text/xml'},
  ...(seguro?{key:certificado.chavePem,cert:certificado.cadeiaPem,ca:autoridadesConfiaveis,rejectUnauthorized:true,minVersion:'TLSv1.2' as const}:{})}
 return new Promise<{status:number;corpo:string}>((resolve,reject)=>{
  let conectado=false
  const falhar=(error:Error&{code?:string})=>{
   if(error instanceof FalhaRedeSefaz||error instanceof SefazForaDoAr||error instanceof CertificadoRecusado)return reject(error)
   const code=String(error.code||'')
   if(!conectado&&(SEM_CONEXAO.has(code)||/^(ERR_TLS|CERT_|UNABLE_TO|SELF_SIGNED|DEPTH_ZERO)/.test(code)))return reject(new SefazForaDoAr(`Não foi possível conectar à SEFAZ (${code}).`))
   // Alerta de TLS (certificado do cliente recusado): a conversa nem começou.
   if(/^(ERR_SSL|EPROTO)/.test(code))return reject(new CertificadoRecusado('A SEFAZ recusou o certificado digital da empresa na conexão.'))
   reject(new FalhaRedeSefaz(error.message))
  }
  const req=(seguro?https:http).request(options,res=>{
   const partes:Buffer[]=[];let total=0
   res.on('data',(parte:Buffer)=>{total+=parte.length;if(total>MAX_RESPOSTA){req.destroy(new FalhaRedeSefaz('Resposta grande demais da SEFAZ.'));return}partes.push(parte)})
   res.on('end',()=>resolve({status:res.statusCode??0,corpo:Buffer.concat(partes).toString('utf8')}))
   res.on('error',falhar)
  })
  req.on('socket',socket=>{if(!socket.connecting)conectado=true;else socket.once(seguro?'secureConnect':'connect',()=>{conectado=true})})
  req.on('timeout',()=>req.destroy(conectado?new FalhaRedeSefaz(`A SEFAZ não respondeu em ${Math.round(tempo/1000)} s.`):new SefazForaDoAr(`Não foi possível conectar à SEFAZ em ${Math.round(tempo/1000)} s.`)))
  req.on('error',falhar)
  req.end(corpo)
 })
}
