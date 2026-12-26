import http from 'node:http'
import https from 'node:https'
import {gunzipSync,gzipSync} from 'node:zlib'
import type {CertificadoAberto} from './assinatura'
import {isDryRun} from '@/lib/dryRun'

// Cliente HTTP da API do governo (Sefin Nacional e ADN) com autenticação mútua (mTLS) pelo certificado A1 da empresa.
// Endereços e versões: README desta pasta, "Referência da API". Sem certificado o governo responde 403 até na documentação.
//
// ERP_NFSE_GOVERNO_URL (só para testes e para o servidor falso): troca a base dos dois serviços, ex. http://127.0.0.1:4010.
// Com ela, o caminho vira <base>/sefin/... e <base>/adn/....

export type AmbienteGoverno='homologacao'|'producao'
export type ServicoGoverno='sefin'|'adn'
export const ENDERECOS:Record<AmbienteGoverno,Record<ServicoGoverno,string>>={
 // Em produção o leiaute 1.02 só entra pelo /v2; o /SefinNacional de lá segue no 1.01 e recusa o XML (E1235). Na produção
 // restrita o 1.02 entra pelo /SefinNacional, e o /v2 não existe. Por isso o teste em homologação não prova o caminho de produção.
 producao:{sefin:'https://sefin.nfse.gov.br/v2',adn:'https://adn.nfse.gov.br'},
 // "Produção restrita": o ambiente de testes do governo (notas sem validade fiscal).
 homologacao:{sefin:'https://sefin.producaorestrita.nfse.gov.br/SefinNacional',adn:'https://adn.producaorestrita.nfse.gov.br'},
}
export const TEMPO_LIMITE_MS=30_000
const MAX_RESPOSTA=12*1024*1024

export type RespostaGoverno={status:number;tipo:string;bytes:Buffer;json:Record<string,unknown>|null}
/** Falha de rede ou tempo esgotado: não sabemos se o governo recebeu. Quem chama trata como resultado desconhecido. */
export class FalhaRedeGoverno extends Error{constructor(message:string){super(message);this.name='FalhaRedeGoverno'}}

export function baseGoverno(ambiente:AmbienteGoverno,servico:ServicoGoverno){
 const teste=process.env.ERP_NFSE_GOVERNO_URL?.replace(/\/+$/,'')
 return teste?`${teste}/${servico}`:ENDERECOS[ambiente][servico]
}

export const compactar=(xml:string)=>gzipSync(Buffer.from(xml,'utf8')).toString('base64')
export const descompactar=(base64:string)=>gunzipSync(Buffer.from(base64,'base64')).toString('utf8')

export async function chamarGoverno(input:{ambiente:AmbienteGoverno;servico:ServicoGoverno;metodo:'GET'|'POST'|'HEAD';caminho:string;corpo?:Record<string,unknown>;
 certificado:Pick<CertificadoAberto,'chavePem'|'cadeiaPem'>;aceita?:string;tempoLimiteMs?:number}):Promise<RespostaGoverno>{
 // Trava final: numa prévia (dry run) nenhum envio ao governo sai (emissão, cancelamento); consultas GET continuam.
 if(isDryRun()&&input.metodo==='POST')throw new Error('Envio ao governo bloqueado durante a prévia (nada foi enviado).')
 const url=new URL(baseGoverno(input.ambiente,input.servico)+input.caminho)
 const corpo=input.corpo?Buffer.from(JSON.stringify(input.corpo),'utf8'):null
 const headers:Record<string,string|number>={Accept:input.aceita??'application/json'}
 if(corpo){headers['Content-Type']='application/json';headers['Content-Length']=corpo.length}
 const tempo=input.tempoLimiteMs??TEMPO_LIMITE_MS
 const seguro=url.protocol==='https:'
 const options:https.RequestOptions={method:input.metodo,hostname:url.hostname,port:url.port||(seguro?443:80),path:url.pathname+url.search,headers,timeout:tempo,
  // A chave e a cadeia vão em PEM (o .pfx antigo da ICP-Brasil não abre no TLS do Node). O servidor do governo usa
  // certificado de autoridade pública: a verificação padrão do Node vale.
  ...(seguro?{key:input.certificado.chavePem,cert:input.certificado.cadeiaPem,rejectUnauthorized:true}:{})}
 return new Promise((resolve,reject)=>{
  const req=(seguro?https:http).request(options,res=>{
   const partes:Buffer[]=[];let total=0
   res.on('data',(parte:Buffer)=>{total+=parte.length;if(total>MAX_RESPOSTA){req.destroy(new FalhaRedeGoverno('Resposta grande demais do governo.'));return}partes.push(parte)})
   res.on('end',()=>{
    const bytes=Buffer.concat(partes),tipo=String(res.headers['content-type']||'')
    let json:Record<string,unknown>|null=null
    if(/json/i.test(tipo)||/^\s*[{[]/.test(bytes.subarray(0,1).toString())){try{const parsed=JSON.parse(bytes.toString('utf8'));json=parsed&&typeof parsed==='object'?parsed:null}catch{json=null}}
    resolve({status:res.statusCode??0,tipo,bytes,json})
   })
   res.on('error',error=>reject(new FalhaRedeGoverno(error.message)))
  })
  req.on('timeout',()=>req.destroy(new FalhaRedeGoverno(`O governo não respondeu em ${Math.round(tempo/1000)} s.`)))
  req.on('error',error=>reject(error instanceof FalhaRedeGoverno?error:new FalhaRedeGoverno(error.message)))
  if(corpo)req.write(corpo)
  req.end()
 })
}

export type ErroGoverno={codigo:string;campo:string;mensagem:string}
/** Erros do governo ({erros:[{Codigo,Descricao,Complemento}]}, com ou sem maiúscula) no formato do ERP. */
export function errosGoverno(json:Record<string,unknown>|null):ErroGoverno[]{
 const lista=(json?.erros??json?.Erros??json?.erro??[]) as unknown
 const itens=Array.isArray(lista)?lista:lista&&typeof lista==='object'?[lista]:[]
 return itens.map(item=>{
  const row=(item||{}) as Record<string,unknown>
  const codigo=String(row.Codigo??row.codigo??'GOVERNO'),descricao=String(row.Descricao??row.descricao??'Recusado pelo governo.'),complemento=row.Complemento??row.complemento
  return {codigo,campo:'',mensagem:(complemento?`${descricao} (${String(complemento)})`:descricao).slice(0,500)}
 })
}
export const alertasGoverno=(json:Record<string,unknown>|null)=>errosGoverno({erros:json?.alertas??json?.Alertas??[]})
