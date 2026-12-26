// Governo de mentira para os testes da NFS-e: Sefin em /sefin e ADN em /adn, num servidor HTTP local (ERP_NFSE_GOVERNO_URL).
// `next` manda na próxima emissão: 'E0312' (recusa), 'autorizada_e0014' (autoriza e responde duplicada) ou 'queda' (autoriza
// e corta a conexão). `conferir(xml)` recebe cada XML para conferir a assinatura.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {gunzipSync,gzipSync} from 'node:zlib'
import forge from 'node-forge'

/** Certificado A1 de mentira (autoassinado), para testes em .mjs. */
export function certificadoDeTeste(cnpj,senha='segredo'){
 const keys=forge.pki.rsa.generateKeyPair(2048),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber='0a1b2c3d'
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+365*86400000)
 cert.setSubject([{name:'commonName',value:`EMPRESA TESTE LTDA:${cnpj}`},{name:'countryName',value:'BR'}]);cert.setIssuer([{name:'commonName',value:'AC TESTE'}])
 cert.sign(keys.privateKey,forge.md.sha256.create())
 return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})).getBytes(),'binary')
}

export async function governoFalso({municipio:MUNICIPIO,cnpj:CNPJ,conferir=()=>{}}){
 /** @type {any} */
 const gov={dps:new Map(),nfse:new Map(),eventos:new Map(),posts:[],next:null,adn:{aderenteAmbienteNacional:1,aderenteEmissorNacional:1},consultasAdn:0,numero:0,chamadasDanfse:0}
 const server=createServer((req,res)=>{
  let body='';req.on('data',c=>{body+=c});req.on('end',()=>{
   const send=(status,json,type='application/json')=>{res.writeHead(status,{'content-type':type});res.end(type==='application/json'?JSON.stringify(json):json)}
   const url=new URL(req.url,'http://x'),path=url.pathname
   if(path===`/adn/parametrizacao/${MUNICIPIO}/convenio`){gov.consultasAdn++;return send(200,{parametrosConvenio:gov.adn})}
   // Como o governo real: o id da consulta tem só os 42 dígitos; com o prefixo "DPS" a resposta é 400 (E2400).
   let m=path.match(/^\/sefin\/dps\/(DPS)?(\d{42})$/)
   if(m&&m[1])return send(400,{erros:[{Codigo:'E2400',Descricao:'Identificador mal formado. O ID da DPS deve conter 42 números.'}]})
   if(m&&gov.consulta400){gov.consulta400=false;return send(400,{erros:[{Codigo:'E9999',Descricao:'Consulta recusada'}]})}
   if(m){const chave=gov.dps.get('DPS'+m[2]);return chave?send(200,{idDps:'DPS'+m[2],chaveAcesso:chave}):send(404,{erro:[{Codigo:'E404',Descricao:'DPS não encontrada'}]})}
   if(path==='/sefin/nfse'&&req.method==='POST'){
    const xml=gunzipSync(Buffer.from(JSON.parse(body).dpsXmlGZipB64,'base64')).toString('utf8')
    gov.posts.push(xml)
    conferir(xml)
    const id=/<infDPS Id="([^"]+)"/.exec(xml)[1],next=gov.next;gov.next=null
    if(gov.dps.has(id))return send(400,{idDPS:id,erros:[{Codigo:'E0014',Descricao:'Conjunto de Série, Número, Código do Município Emissor e CNPJ/CPF informado nesta DPS já existe em uma NFS-e gerada a partir de uma DPS enviada anteriormente.'}]})
    // Endereço do tomador diferente do cadastro do CNPJ (visto na produção restrita em 25/12/2026).
    if(gov.enderecoDiverge&&/<toma>[\s\S]*<end>[\s\S]*<\/toma>/.test(xml))return send(400,{idDPS:id,erros:[{Codigo:'E0244',Descricao:'O código do município informado na DPS para o endereço do tomador não corresponde ao município registrado em seus cadastros.'}]})
    if(gov.enderecoDiverge==='exige')return send(400,{idDPS:id,erros:[{Codigo:'E0241',Descricao:'O tomador deve ser identificado e seu endereço nacional informado.'}]})
    if(next==='E0312')return send(400,{idDPS:id,erros:[{Codigo:'E0312',Descricao:'Código de tributação nacional não administrado pelo município.',Complemento:'cTribNac'}]})
    const numero=++gov.numero,chave=MUNICIPIO+'2'+'2'+CNPJ+String(numero).padStart(13,'0')+'2612'+'00000'+'G6W0'+'4'
    const nfse=`<?xml version="1.0" encoding="UTF-8"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02"><infNFSe Id="NFS${chave}"><nNFSe>${numero}</nNFSe><dhProc>2026-12-13T12:00:00-03:00</dhProc>${xml.replace(/^<\?xml[^>]*>/,'')}</infNFSe></NFSe>`
    gov.dps.set(id,chave);gov.nfse.set(chave,nfse)
    // Governo autorizou, mas respondeu E0014 (visto na produção restrita em 15/12/2026).
    if(next==='autorizada_e0014')return send(400,{idDPS:id,erros:[{Codigo:'E0014',Descricao:'Conjunto de Série, Número, Código do Município Emissor e CNPJ/CPF informado nesta DPS já existe em uma NFS-e gerada a partir de uma DPS enviada anteriormente.'}]})
    // Governo processou, mas a resposta não chegou (conexão cortada).
    if(next==='queda')return req.socket.destroy()
    return send(201,{tipoAmbiente:2,idDps:id,chaveAcesso:chave,nfseXmlGZipB64:gzipSync(nfse).toString('base64'),alertas:[]})
   }
   m=path.match(/^\/sefin\/nfse\/([0-9A-Z]{50})\/eventos\/101101\/1$/)
   if(m)return gov.eventos.has(m[1])?send(200,{eventoXmlGZipB64:gzipSync('<evento/>').toString('base64')}):send(404,{erros:[{Codigo:'E404',Descricao:'Evento não encontrado'}]})
   m=path.match(/^\/sefin\/nfse\/([0-9A-Z]{50})\/eventos$/)
   if(m&&req.method==='POST'){
    const xml=gunzipSync(Buffer.from(JSON.parse(body).pedidoRegistroEventoXmlGZipB64,'base64')).toString('utf8')
    assert.match(xml,new RegExp(`<infPedReg Id="PRE${m[1]}101101">`));assert(xml.includes(`<CNPJAutor>${CNPJ}</CNPJAutor>`));conferir(xml)
    gov.eventos.set(m[1],xml);return send(201,{eventoXmlGZipB64:gzipSync('<evento/>').toString('base64')})
   }
   m=path.match(/^\/sefin\/nfse\/([0-9A-Z]{50})$/)
   if(m){const nfse=gov.nfse.get(m[1]);return nfse?send(200,{chaveAcesso:m[1],nfseXmlGZipB64:gzipSync(nfse).toString('base64')}):send(404,{})}
   // API do DANFSe no ADN suspensa (NT 008): o ERP não pode mais chamá-la.
   if(/^\/adn\/danfse\//.test(path)){gov.chamadasDanfse++;return send(404,{erros:[{Codigo:'E404',Descricao:'API suspensa'}]})}
   send(404,{erro:'rota desconhecida'})
  })
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 return Object.assign(gov,{url:`http://127.0.0.1:${server.address().port}`,fechar:()=>new Promise(r=>{server.closeAllConnections();server.close(r)})})
}
