import forge from 'node-forge'
import {SignedXml} from 'xml-crypto'
import {ErpDomainError} from '../../../shared/erpErrors'

// Assinatura XMLDSig da DPS e do pedido de evento (Manual do Contribuinte, seção de assinatura; README desta pasta,
// "Certificado"): assinatura envelopada no elemento com Id (infDPS ou infPedReg), RSA-SHA256, digest SHA-256,
// transformações enveloped + exc-c14n, KeyInfo só com o X509Certificate e <Signature> como irmão logo depois do
// elemento assinado. O .pfx é aberto com node-forge porque o TLS do Node 22 recusa o .pfx com cifra antiga (RC2/3DES),
// que é o formato comum dos A1 da ICP-Brasil.

const SIGNATURE='http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
const C14N='http://www.w3.org/2001/10/xml-exc-c14n#'
const DIGEST='http://www.w3.org/2001/04/xmlenc#sha256'
const ENVELOPED='http://www.w3.org/2000/09/xmldsig#enveloped-signature'

/** Chave e certificados em PEM, só em memória. Nunca grave nem registre. */
export type CertificadoAberto={chavePem:string;certificadoPem:string;cadeiaPem:string;validoAte:Date}

export function abrirCertificado(pfx:Buffer,senha:string):CertificadoAberto{
 let p12:forge.pkcs12.Pkcs12Pfx
 try{p12=forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')),false,senha)}
 catch{throw new ErpDomainError('VALIDATION_ERROR','Não foi possível abrir o certificado digital da empresa. Envie o certificado de novo em Configurações › Fiscal e certificado.',422)}
 const keyBags=[...(p12.getBags({bagType:forge.pki.oids.pkcs8ShroudedKeyBag})[forge.pki.oids.pkcs8ShroudedKeyBag]||[]),...(p12.getBags({bagType:forge.pki.oids.keyBag})[forge.pki.oids.keyBag]||[])]
 const key=keyBags.find(bag=>bag.key)?.key as forge.pki.rsa.PrivateKey|undefined
 const certs=(p12.getBags({bagType:forge.pki.oids.certBag})[forge.pki.oids.certBag]||[]).map(bag=>bag.cert).filter((cert):cert is forge.pki.Certificate=>!!cert)
 const cert=key?certs.find(item=>(item.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n)):undefined
 if(!key||!cert)throw new ErpDomainError('VALIDATION_ERROR','O certificado digital da empresa não traz a chave privada.',422)
 const certificadoPem=forge.pki.certificateToPem(cert)
 // Cadeia para o TLS: o certificado da empresa primeiro, depois as autoridades que vieram no .pfx.
 const cadeiaPem=[certificadoPem,...certs.filter(item=>item!==cert).map(item=>forge.pki.certificateToPem(item))].join('')
 return {chavePem:forge.pki.privateKeyToPem(key),certificadoPem,cadeiaPem,validoAte:cert.validity.notAfter}
}

/** Assina o elemento `elemento` (que tem o atributo Id) e põe a <Signature> logo depois dele. */
export function assinarXml(xml:string,elemento:'infDPS'|'infPedReg',certificado:Pick<CertificadoAberto,'chavePem'|'certificadoPem'>){
 const id=new RegExp(`<${elemento}\\b[^>]*\\bId="([^"]+)"`).exec(xml)?.[1]
 if(!id)throw new Error(`Elemento ${elemento} sem Id.`)
 const sig=new SignedXml({privateKey:certificado.chavePem,publicCert:certificado.certificadoPem,signatureAlgorithm:SIGNATURE,canonicalizationAlgorithm:C14N})
 sig.addReference({xpath:`//*[local-name(.)='${elemento}']`,transforms:[ENVELOPED,C14N],digestAlgorithm:DIGEST,uri:`#${id}`})
 sig.computeSignature(xml,{location:{reference:`//*[local-name(.)='${elemento}']`,action:'after'}})
 return sig.getSignedXml()
}

/** Confere a assinatura (usado nos testes e para conferir o XML que o governo devolve). */
export function conferirAssinatura(xml:string,certificadoPem:string){
 const match=/<Signature\b[\s\S]*?<\/Signature>/.exec(xml)
 if(!match)return false
 const sig=new SignedXml({publicCert:certificadoPem})
 sig.loadSignature(match[0])
 try{return sig.checkSignature(xml)}catch{return false}
}
