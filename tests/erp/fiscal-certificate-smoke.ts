// Certificado A1: leitura do .pfx, senha errada, CNPJ, cifragem e situação do vencimento. Sem banco e sem rede.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import forge from 'node-forge'
import {certificateSituation,decryptBytes,decryptText,encryptBytes,encryptText,readPfx} from '../../src/products/erp/server/fiscal/certificados'
import {ErpDomainError} from '../../src/products/erp/shared/erpErrors'

function pfx(cnpj:string,senha:string,days:number){
 const keys=forge.pki.rsa.generateKeyPair(1024),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber='0a1b2c3d'
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+days*86400000)
 const attrs=[{name:'commonName',value:`EMPRESA TESTE LTDA:${cnpj}`},{name:'countryName',value:'BR'}]
 cert.setSubject(attrs);cert.setIssuer([{name:'commonName',value:'AC TESTE'}]);cert.sign(keys.privateKey,forge.md.sha256.create())
 const asn1=forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})
 return Buffer.from(forge.asn1.toDer(asn1).getBytes(),'binary')
}
const rejects=(fn:()=>unknown,text:RegExp)=>{try{fn();assert.fail('deveria recusar')}catch(error){assert(error instanceof ErpDomainError,String(error));assert.match(error.message,text)}}

const file=pfx('12345678000195','segredo',365)
const info=readPfx(file,'segredo')
assert.equal(info.cnpj,'12345678000195')
assert.equal(info.titular,'EMPRESA TESTE LTDA:12345678000195')
assert.equal(info.emissor,'AC TESTE')
assert.match(info.impressaoDigital,/^[0-9a-f]{64}$/)
rejects(()=>readPfx(file,'errada'),/senha do certificado está incorreta/)
rejects(()=>readPfx(randomBytes(500),'x'),/não é um certificado A1/)

const key=randomBytes(32)
assert.deepEqual(decryptBytes(encryptBytes(file,key),key),file)
const secret=encryptText('segredo',key)
assert.match(secret,/^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/)
assert.equal(decryptText(secret,key),'segredo')
rejects(()=>decryptBytes(encryptBytes(file,key),randomBytes(32)),/Não foi possível abrir/)

const now=new Date('2026-12-03T12:00:00Z')
assert.deepEqual(certificateSituation(null,now),{situacao:'ausente',dias_para_vencer:null})
assert.equal(certificateSituation(new Date('2027-06-01T00:00:00Z'),now).situacao,'valido')
assert.equal(certificateSituation(new Date('2026-12-20T00:00:00Z'),now).situacao,'vencendo')
assert.equal(certificateSituation(new Date('2026-12-01T00:00:00Z'),now).situacao,'vencido')
console.log('Certificado fiscal: leitura, senha, CNPJ, cifragem e vencimento ok.')
