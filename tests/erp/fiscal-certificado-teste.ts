// Certificado A1 de mentira (autoassinado) para os testes fiscais.
import forge from 'node-forge'

export const CNPJ_TESTE='11222333000181'
export function pfxDeTeste(cnpj=CNPJ_TESTE,senha='segredo'){
 const keys=forge.pki.rsa.generateKeyPair(2048),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber='0a1b2c3d'
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+365*86400000)
 cert.setSubject([{name:'commonName',value:`EMPRESA TESTE LTDA:${cnpj}`},{name:'countryName',value:'BR'}]);cert.setIssuer([{name:'commonName',value:'AC TESTE'}])
 cert.sign(keys.privateKey,forge.md.sha256.create())
 return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})).getBytes(),'binary')
}
