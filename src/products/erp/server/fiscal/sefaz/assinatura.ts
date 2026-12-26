import {createSign} from 'node:crypto'
import {SignedXml} from 'xml-crypto'
import type {CertificadoAberto} from '../governo/assinatura'

// Assinatura da NF-e e dos eventos (Manual de Orientação do Contribuinte): envelopada no elemento com Id, RSA-SHA1,
// digest SHA-1, transformações enveloped + C14N 1.0, KeyInfo só com o X509Certificate e <Signature> logo depois do
// elemento. SHA-1 é exigência do leiaute 4.00 da NF-e (a NFS-e, em ../governo/assinatura.ts, usa SHA-256).

const C14N='http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
export type ElementoAssinado='infNFe'|'infEvento'|'infInut'

export function assinarNota(xml:string,elemento:ElementoAssinado,certificado:Pick<CertificadoAberto,'chavePem'|'certificadoPem'>){
 const id=new RegExp(`<${elemento}\\b[^>]*\\bId="([^"]+)"`).exec(xml)?.[1]
 if(!id)throw new Error(`Elemento ${elemento} sem Id.`)
 const sig=new SignedXml({privateKey:certificado.chavePem,publicCert:certificado.certificadoPem,signatureAlgorithm:'http://www.w3.org/2000/09/xmldsig#rsa-sha1',canonicalizationAlgorithm:C14N})
 sig.addReference({xpath:`//*[local-name(.)='${elemento}']`,transforms:['http://www.w3.org/2000/09/xmldsig#enveloped-signature',C14N],digestAlgorithm:'http://www.w3.org/2000/09/xmldsig#sha1',uri:`#${id}`})
 sig.computeSignature(xml,{location:{reference:`//*[local-name(.)='${elemento}']`,action:'after'}})
 return sig.getSignedXml()
}
/** Assinatura RSA-SHA1 de um texto, em base64 (QR Code da NFC-e emitida sem internet). */
export const assinarTexto=(texto:string,certificado:Pick<CertificadoAberto,'chavePem'>)=>createSign('RSA-SHA1').update(texto,'utf8').sign(certificado.chavePem,'base64')
