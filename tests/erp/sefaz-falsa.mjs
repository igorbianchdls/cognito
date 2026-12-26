// SEFAZ de mentira para os testes: um servidor HTTP local que guarda notas, eventos, inutilizações e notas recebidas.
// Use com ERP_SEFAZ_URL. `proxima` manda na próxima resposta de cada serviço:
//  'queda' (recebe e cai sem responder), 'perdida' (cai sem receber), 'fora' (HTTP 503) ou {cStat,xMotivo} (rejeição).
// `recusar(xml)` decide nota a nota.
import http from 'node:http'
import {gzipSync} from 'node:zlib'

const NS='http://www.portalfiscal.inf.br/nfe'
const tag=(xml,nome)=>new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1]
const agora=()=>new Date().toISOString().slice(0,19)+'-03:00'

export async function sefazFalsa(){
 /** @type {any} */
 const s={notas:new Map(),numeros:new Map(),inutilizadas:new Set(),eventos:new Map(),distribuicao:[],completas:new Map(),pedidos:[],proxima:{},protocolo:100}
 const protocolo=()=>'1262600000'+String(++s.protocolo).padStart(5,'0')
 const partes=chave=>({modelo:chave.slice(20,22),numero:chave.slice(6,20)+chave.slice(20,22)+chave.slice(22,34)})
 const protNFe=nota=>`<protNFe xmlns="${NS}" versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><chNFe>${nota.chave}</chNFe><dhRecbto>${nota.em}</dhRecbto><nProt>${nota.protocolo}</nProt><digVal>${nota.digest}</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>`
 const servicos={
  autorizacao(xml,onde){
   const nota=/<NFe\b[\s\S]*<\/NFe>/.exec(xml)[0],chave=/Id="NFe([0-9A-Z]{44})"/.exec(nota)[1],{numero}=partes(chave),ret=(cStat,xMotivo,prot='')=>`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cStat>${prot||cStat==='x'?'104':cStat}</cStat><xMotivo>${prot?'Lote processado':xMotivo}</xMotivo><cUF>26</cUF><dhRecbto>${agora()}</dhRecbto>${prot}</retEnviNFe>`
   const rejeita=(cStat,xMotivo)=>ret('x','',`<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>${agora()}</dhRecbto><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo></infProt></protNFe>`)
   if(s.notas.has(chave))return rejeita('204',`Rejeição: Duplicidade de NF-e [nRec:0]`)
   if(s.numeros.has(numero))return rejeita('539',`Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso [chNFe: ${s.numeros.get(numero)}]`)
   if(s.inutilizadas.has(numero))return rejeita('206','Rejeição: NF-e já está inutilizada na Base de Dados da SEFAZ')
   const forcada=s.proxima.rejeicao??s.recusar?.(nota);if(forcada){delete s.proxima.rejeicao;return forcada.lote?ret(forcada.cStat,forcada.xMotivo):rejeita(forcada.cStat,forcada.xMotivo)}
   const guardada={chave,xml:nota,digest:tag(nota,'DigestValue'),protocolo:protocolo(),em:agora(),onde,cancelada:false};s.notas.set(chave,guardada);s.numeros.set(numero,chave)
   return ret('104','',protNFe(guardada))
  },
  consulta(xml,onde){
   const chave=tag(xml,'chNFe'),nota=s.notas.get(chave),ret=(cStat,xMotivo,resto='')=>`<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><cUF>26</cUF><chNFe>${chave}</chNFe>${resto}</retConsSitNFe>`
   if(!nota||(nota.onde!==onde&&!nota.repassada))return ret('217','Rejeição: NF-e não consta na base de dados da SEFAZ')
   const eventos=(s.eventos.get(chave)??[]).map(e=>`<procEventoNFe versao="1.00">${e.pedido}${e.recibo}</procEventoNFe>`).join('')
   return nota.cancelada?ret('101','Cancelamento de NF-e homologado',protNFe(nota)+eventos):ret('100','Autorizado o uso da NF-e',protNFe(nota)+eventos)
  },
  evento(xml,onde){
   const pedido=/<evento\b[\s\S]*<\/evento>/.exec(xml)[0],chave=tag(pedido,'chNFe'),tipo=tag(pedido,'tpEvento'),seq=tag(pedido,'nSeqEvento')
   const recibo=(cStat,xMotivo,prot)=>`<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cOrgao>26</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><chNFe>${chave}</chNFe><tpEvento>${tipo}</tpEvento><nSeqEvento>${seq}</nSeqEvento><dhRegEvento>${agora()}</dhRegEvento>${prot?`<nProt>${prot}</nProt>`:''}</infEvento></retEvento>`
   const ret=r=>`<retEnvEvento xmlns="${NS}" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cOrgao>26</cOrgao><cStat>128</cStat><xMotivo>Lote de Evento Processado</xMotivo>${r}</retEnvEvento>`
   const forcada=s.proxima.rejeicao;if(forcada){delete s.proxima.rejeicao;return ret(recibo(forcada.cStat,forcada.xMotivo))}
   const nota=s.notas.get(chave),feitos=s.eventos.get(chave)??[]
   if(onde!=='an'&&(!nota||(nota.onde!==onde&&!nota.repassada)))return ret(recibo('494','Rejeição: Chave de Acesso inexistente'))
   if(feitos.some(e=>e.tipo===tipo&&e.seq===seq))return ret(recibo('573','Rejeição: Duplicidade de evento'))
   if(tipo==='110111'){if(tag(pedido,'nProt')!==nota.protocolo)return ret(recibo('222','Rejeição: Protocolo de Autorização de Uso difere do cadastrado'));nota.cancelada=true}
   if(tipo==='210240'&&!(tag(pedido,'xJust')?.length>=15))return ret(recibo('215','Rejeição: Falha no schema XML'))
   const aceito=recibo('135','Evento registrado e vinculado a NF-e',protocolo());s.eventos.set(chave,[...feitos,{tipo,seq,pedido,recibo:aceito}])
   return ret(aceito)
  },
  inutilizacao(xml){
   const inf=/<infInut\b[\s\S]*<\/infInut>/.exec(xml)[0],inicio=Number(tag(inf,'nNFIni')),fim=Number(tag(inf,'nNFFin')),base=inf=>tag(inf,'CNPJ')+tag(inf,'mod')+tag(inf,'serie').padStart(3,'0')
   const ret=(cStat,xMotivo,resto='')=>`<retInutNFe xmlns="${NS}" versao="4.00"><infInut><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><cUF>26</cUF>${resto}</infInut></retInutNFe>`
   const numeros=Array.from({length:fim-inicio+1},(_,i)=>base(inf)+String(inicio+i).padStart(9,'0'))
   if(numeros.some(n=>s.numeros.has(n)))return ret('241','Rejeição: Um número da faixa já foi utilizado')
   if(numeros.every(n=>s.inutilizadas.has(n)))return ret('563','Rejeição: Já existe pedido de Inutilização com a mesma faixa de inutilização',`<nProt>126260000000777</nProt>`)
   numeros.forEach(n=>s.inutilizadas.add(n));return ret('102','Inutilização de número homologado',`<ano>26</ano><nProt>${protocolo()}</nProt>`)
  },
  status(){return `<retConsStatServ xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cStat>${s.semReserva?'108':'107'}</cStat><xMotivo>${s.semReserva?'Serviço paralisado':'Serviço em Operação'}</xMotivo><cUF>26</cUF></retConsStatServ>`},
  // Cada documento: {esquema,xml}; o NSU é a posição. Lotes de 2, para testar a continuação.
  distribuicao(xml){
   const zip=(doc,nsu)=>`<docZip NSU="${String(nsu).padStart(15,'0')}" schema="${doc.esquema}">${gzipSync(doc.xml).toString('base64')}</docZip>`,maximo=s.distribuicao.length
   const ret=(cStat,xMotivo,ultimo,docs='')=>`<retDistDFeInt xmlns="${NS}" versao="1.01"><tpAmb>2</tpAmb><verAplic>FALSA</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><dhResp>${agora()}</dhResp><ultNSU>${String(ultimo).padStart(15,'0')}</ultNSU><maxNSU>${String(maximo).padStart(15,'0')}</maxNSU>${docs?`<loteDistDFeInt>${docs}</loteDistDFeInt>`:''}</retDistDFeInt>`
   const forcada=s.proxima.rejeicao;if(forcada){delete s.proxima.rejeicao;return ret(forcada.cStat,forcada.xMotivo,tag(xml,'ultNSU')??0)}
   const chave=tag(xml,'chNFe')
   if(chave){
    const ciente=(s.eventos.get(chave)??[]).length>0,completa=s.completas.get(chave)
    return completa?ret('138','Documento localizado',0,zip(ciente?{esquema:'procNFe_v4.00.xsd',xml:completa.xml}:{esquema:'resNFe_v1.01.xsd',xml:completa.resumo},0)):ret('632','Rejeição: Solicitação fora de prazo',0)
   }
   const inicio=Number(tag(xml,'ultNSU')),docs=s.distribuicao.slice(inicio,inicio+2)
   return docs.length?ret('138','Documento(s) localizado(s)',inicio+docs.length,docs.map((doc,i)=>zip(doc,inicio+i+1)).join('')):ret('137','Nenhum documento localizado',inicio)
  },
 }
 const server=http.createServer((req,res)=>{
  const partes=[];req.on('data',p=>partes.push(p));req.on('end',()=>{
   const [,onde,servico]=req.url.split('/'),corpo=Buffer.concat(partes).toString('utf8'),modo=s.proxima[servico]
   s.pedidos.push({onde,servico,corpo})
   if(modo)delete s.proxima[servico]
   if(modo==='perdida')return req.socket.destroy()
   if(modo==='fora'||s.fora?.has(onde)){res.writeHead(503);return res.end('fora')}
   if(modo&&typeof modo==='object')s.proxima.rejeicao=modo
   const resposta=servicos[servico](corpo,onde)
   if(modo==='queda')return req.socket.destroy()
   res.writeHead(200,{'Content-Type':'application/soap+xml; charset=utf-8'})
   res.end(`<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg xmlns="${NS}/wsdl/Falsa">${resposta}</nfeResultMsg></soap:Body></soap:Envelope>`)
  })
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 return Object.assign(s,{url:`http://127.0.0.1:${server.address().port}`,fechar:()=>new Promise(r=>{server.closeAllConnections();server.close(r)})})
}

/** NF-e de fornecedor (XML completo e resumo) para a distribuição de notas recebidas. */
export function notaDeFornecedor({chave,emitente='11222333000181',destinatario,nome='Fornecedor Ltda',numero=1,valor=100,emissao='2026-12-20T10:00:00-03:00',itens=''}){
 const resumo=`<resNFe xmlns="${NS}" versao="1.01"><chNFe>${chave}</chNFe><CNPJ>${emitente}</CNPJ><xNome>${nome}</xNome><IE>123456</IE><dhEmi>${emissao}</dhEmi><tpNF>1</tpNF><vNF>${valor.toFixed(2)}</vNF><digVal>x</digVal><dhRecbto>${emissao}</dhRecbto><nProt>126260000000001</nProt><cSitNFe>1</cSitNFe></resNFe>`
 const xml=`<nfeProc xmlns="${NS}" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00"><ide><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${emissao}</dhEmi><tpNF>1</tpNF><tpAmb>2</tpAmb><finNFe>1</finNFe></ide><emit><CNPJ>${emitente}</CNPJ><xNome>${nome}</xNome></emit><dest><CNPJ>${destinatario}</CNPJ></dest>${itens}<total><ICMSTot><vProd>${valor.toFixed(2)}</vProd><vNF>${valor.toFixed(2)}</vNF></ICMSTot></total></infNFe></NFe><protNFe versao="4.00"><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`
 return {resumo,xml}
}
