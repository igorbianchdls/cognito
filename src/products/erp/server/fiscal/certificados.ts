import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto'
import forge from 'node-forge'
import {z} from 'zod'
import {runQuery,withTransaction} from '@/lib/postgres'
import {readFiscalConfig} from './acesso'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {isDryRun} from '@/lib/dryRun'
import {ErpDomainError} from '../../shared/erpErrors'
import {formatarDocumento} from '../../shared/cpfCnpj'
import {FISCAL_PDF_BUCKET,fiscalStorageConfiguration} from './pdf/fiscalPdfStorage'

// Certificado digital A1 (.pfx) da empresa. O arquivo é validado no upload, cifrado com AES-256-GCM e guardado no
// bucket privado; a senha fica cifrada no banco. A chave (ERP_FISCAL_CERT_KEY) só existe no servidor.

type Row=Record<string,unknown>
type StorageConfiguration={base?:string;key?:string;databaseUrl?:string;send?:typeof fetch}
export const CERTIFICATE_MAX_BYTES=64*1024
export const CERTIFICATE_WARNING_DAYS=30
const KEY_VERSION=1
const DAY=24*60*60*1000

export const certificateUploadSchema=z.object({
 arquivo_base64:z.string().trim().min(100,'Envie o arquivo do certificado (.pfx).').max(Math.ceil(CERTIFICATE_MAX_BYTES/3)*4+8,'O certificado tem no máximo 64 KB.')
  .regex(/^[A-Za-z0-9+/]+={0,2}$/,'Arquivo do certificado inválido.'),
 senha:z.string().min(1,'Informe a senha do certificado.').max(200),
}).strict()
export type CertificateUpload=z.infer<typeof certificateUploadSchema>

function encryptionKey(){
 const raw=process.env.ERP_FISCAL_CERT_KEY
 const key=raw?Buffer.from(raw,'base64'):null
 if(!key||key.length!==32)throw new ErpDomainError('STORAGE_UNAVAILABLE','O armazenamento do certificado digital não está configurado.',503)
 return key
}
/** Formato binário do arquivo: versão (1 byte), IV (12), tag (16) e conteúdo cifrado. */
export function encryptBytes(plain:Buffer,key:Buffer=encryptionKey()){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(plain),cipher.final()])
 return Buffer.concat([Buffer.from([KEY_VERSION]),iv,cipher.getAuthTag(),body])
}
export function decryptBytes(data:Buffer,key:Buffer=encryptionKey()){
 if(data.length<30||data[0]!==KEY_VERSION)throw new ErpDomainError('FILE_UNAVAILABLE','Certificado armazenado em formato desconhecido.',503)
 try{const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(1,13));decipher.setAuthTag(data.subarray(13,29));return Buffer.concat([decipher.update(data.subarray(29)),decipher.final()])}
 catch{throw new ErpDomainError('FILE_UNAVAILABLE','Não foi possível abrir o certificado armazenado.',503)}
}
/** Texto cifrado como `v1:iv:tag:conteudo` (base64url), o formato aceito pela coluna senha_cifrada. */
export function encryptText(value:string,key:Buffer=encryptionKey()){
 const data=encryptBytes(Buffer.from(value,'utf8'),key)
 return [`v${KEY_VERSION}`,data.subarray(1,13),data.subarray(13,29),data.subarray(29)].map(part=>typeof part==='string'?part:part.toString('base64url')).join(':')
}
export function decryptText(value:string,key:Buffer=encryptionKey()){
 const [version,iv,tag,body]=value.split(':')
 if(version!==`v${KEY_VERSION}`||!iv||!tag||!body)throw new ErpDomainError('FILE_UNAVAILABLE','Senha do certificado em formato desconhecido.',503)
 return decryptBytes(Buffer.concat([Buffer.from([KEY_VERSION]),Buffer.from(iv,'base64url'),Buffer.from(tag,'base64url'),Buffer.from(body,'base64url')]),key).toString('utf8')
}

export type CertificateInfo={cnpj:string|null;titular:string;emissor:string|null;numeroSerie:string;impressaoDigital:string;validoDe:Date;validoAte:Date}
// O CNPJ pode ter letras nas 12 primeiras posições. No e-CNPJ da ICP-Brasil ele vem no nome comum ("RAZAO SOCIAL:12345678000190") e no campo OID 2.16.76.1.3.3.
const CNPJ_OID='2.16.76.1.3.3'
function cnpjOf(cert:forge.pki.Certificate){
 const common=String(cert.subject.getField('CN')?.value||'')
 const fromName=common.match(/:([0-9A-Z]{12}\d{2})$/)?.[1]
 if(fromName)return fromName
 const der=forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()
 const oid=forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL,forge.asn1.Type.OID,false,forge.asn1.oidToDer(CNPJ_OID).getBytes())).getBytes()
 const at=der.indexOf(oid)
 return at<0?null:der.slice(at+oid.length,at+oid.length+40).match(/[0-9A-Z]{12}\d{2}/)?.[0]??null
}
/** Abre o .pfx com a senha e devolve o certificado da chave privada. Erros saem como mensagens para o usuário. */
export function readPfx(bytes:Buffer,senha:string):CertificateInfo{
 let p12:forge.pkcs12.Pkcs12Pfx
 try{p12=forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bytes.toString('binary')),false,senha)}
 catch(error){
  const message=error instanceof Error?error.message:''
  if(/mac could not be verified|invalid password/i.test(message))throw new ErpDomainError('VALIDATION_ERROR','A senha do certificado está incorreta.',422,{campos:[{campo:'senha',mensagem:'Senha incorreta.'}]})
  throw new ErpDomainError('VALIDATION_ERROR','O arquivo não é um certificado A1 (.pfx) válido.',422,{campos:[{campo:'arquivo',mensagem:'Arquivo inválido.'}]})
 }
 const keys=[...(p12.getBags({bagType:forge.pki.oids.pkcs8ShroudedKeyBag})[forge.pki.oids.pkcs8ShroudedKeyBag]||[]),...(p12.getBags({bagType:forge.pki.oids.keyBag})[forge.pki.oids.keyBag]||[])]
 const certs=(p12.getBags({bagType:forge.pki.oids.certBag})[forge.pki.oids.certBag]||[]).map(bag=>bag.cert).filter((cert):cert is forge.pki.Certificate=>!!cert)
 const key=keys.find(bag=>bag.key)?.key as forge.pki.rsa.PrivateKey|undefined
 if(!key)throw new ErpDomainError('VALIDATION_ERROR','O certificado não traz a chave privada. Exporte o .pfx com a chave.',422,{campos:[{campo:'arquivo',mensagem:'Sem chave privada.'}]})
 const cert=certs.find(item=>(item.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n))
 if(!cert)throw new ErpDomainError('VALIDATION_ERROR','O certificado da chave privada não está no arquivo.',422,{campos:[{campo:'arquivo',mensagem:'Certificado ausente.'}]})
 const der=Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),'binary')
 return {cnpj:cnpjOf(cert),titular:String(cert.subject.getField('CN')?.value||'').slice(0,300)||'Sem nome',
  emissor:String(cert.issuer.getField('CN')?.value||'').slice(0,300)||null,numeroSerie:cert.serialNumber.slice(0,100),
  impressaoDigital:createHash('sha256').update(der).digest('hex'),validoDe:cert.validity.notBefore,validoAte:cert.validity.notAfter}
}

export type CertificateSituation='ausente'|'valido'|'vencendo'|'vencido'
export function certificateSituation(validoAte:Date|null,now=new Date()):{situacao:CertificateSituation;dias_para_vencer:number|null}{
 if(!validoAte)return {situacao:'ausente',dias_para_vencer:null}
 const days=Math.floor((validoAte.getTime()-now.getTime())/DAY)
 return {situacao:validoAte.getTime()<=now.getTime()?'vencido':days<=CERTIFICATE_WARNING_DAYS?'vencendo':'valido',dias_para_vencer:days}
}

function storagePath(company:number,hash:string){return `${company}/certificados/${hash}.pfx.enc`}
function storageUrl(config:{origin:string},path:string,authenticated=false){
 return `${config.origin}/storage/v1/object/${authenticated?'authenticated/':''}${[FISCAL_PDF_BUCKET,...path.split('/')].map(encodeURIComponent).join('/')}`
}
async function readStored(path:string,size:number,hash:string,configuration:StorageConfiguration={}){
 const config=fiscalStorageConfiguration(configuration)
 try{
  const response=await config.send(storageUrl(config,path,true),{headers:{apikey:config.key,Authorization:`Bearer ${config.key}`},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
  if(!response.ok)throw new Error()
  const bytes=Buffer.from(await response.arrayBuffer())
  if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==hash)throw new Error()
  return bytes
 }catch{throw new ErpDomainError('FILE_UNAVAILABLE','Não foi possível conferir ou baixar o certificado armazenado. Tente novamente.',503)}
}
/** Nunca sobrescreve: o caminho é o hash do conteúdo cifrado e o envio é conferido lendo de volta. */
async function storeEncrypted(path:string,bytes:Buffer,hash:string,configuration:StorageConfiguration={}){
 if(isDryRun())return
 const config=fiscalStorageConfiguration(configuration)
 try{
  await config.send(storageUrl(config,path),{method:'POST',headers:{apikey:config.key,Authorization:`Bearer ${config.key}`,'Content-Type':'application/octet-stream','x-upsert':'false','Cache-Control':'private, no-store'},
   body:new Uint8Array(bytes),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
 }catch{/* Um timeout pode vir depois de um envio bem-sucedido: a leitura abaixo decide. */}
 await readStored(path,bytes.length,hash,configuration)
}

const COLUMNS='id,configuracao_fiscal_id,cnpj,titular,emissor,numero_serie,impressao_digital,valido_de,valido_ate,criado_em'
const cnpjMask=formatarDocumento
const asDate=(value:unknown)=>value instanceof Date?value:new Date(String(value))
function publicCertificate(row:Row|undefined){
 if(!row)return {record:null,...certificateSituation(null)}
 const validoAte=asDate(row.valido_ate)
 return {record:{id:String(row.id),configuracao_fiscal_id:String(row.configuracao_fiscal_id),cnpj:String(row.cnpj),titular:String(row.titular),emissor:row.emissor?String(row.emissor):null,
  numero_serie:String(row.numero_serie),impressao_digital:String(row.impressao_digital),valido_de:asDate(row.valido_de).toISOString(),valido_ate:validoAte.toISOString(),
  enviado_em:asDate(row.criado_em).toISOString()},...certificateSituation(validoAte)}
}
async function activeConfig(company:number,lock:boolean,client?:{query:(sql:string,params:unknown[])=>Promise<{rows:Row[]}>}){
 const sql=`SELECT id,cnpj FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1${lock?' FOR UPDATE':''}`
 return client?(await client.query(sql,[company])).rows[0]:(await readFiscalConfig(null,sql,[company]))[0]
}

/** Certificado ativo da configuração fiscal padrão, com a situação do vencimento. Não devolve nada secreto. */
export async function getFiscalCertificate(company:number){
 const config=await activeConfig(company,false)
 if(!config)return publicCertificate(undefined)
 const [row]=await runQuery<Row>(`SELECT ${COLUMNS} FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo`,[company,config.id])
 return publicCertificate(row)
}

export async function saveFiscalCertificate(company:number,actor:number,input:unknown,configuration:StorageConfiguration={}){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
 const data=certificateUploadSchema.parse(input)
 const pfx=Buffer.from(data.arquivo_base64,'base64')
 if(pfx.length<100||pfx.length>CERTIFICATE_MAX_BYTES)throw new ErpDomainError('VALIDATION_ERROR','O certificado deve ter entre 100 bytes e 64 KB.',422,{campos:[{campo:'arquivo',mensagem:'Tamanho inválido.'}]})
 const info=readPfx(pfx,data.senha)
 const now=new Date()
 if(info.validoAte.getTime()<=now.getTime())throw new ErpDomainError('VALIDATION_ERROR',`Este certificado venceu em ${info.validoAte.toLocaleDateString('pt-BR')}. Envie um certificado válido.`,422,{campos:[{campo:'arquivo',mensagem:'Certificado vencido.'}]})
 if(info.validoDe.getTime()>now.getTime())throw new ErpDomainError('VALIDATION_ERROR','Este certificado ainda não está válido.',422,{campos:[{campo:'arquivo',mensagem:'Ainda não válido.'}]})
 const key=encryptionKey(),encrypted=encryptBytes(pfx,key),hash=createHash('sha256').update(encrypted).digest('hex'),path=storagePath(company,hash),senha=encryptText(data.senha,key)
 return withTransaction(async client=>{
  const config=await activeConfig(company,true,client)
  if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa antes de enviar o certificado.',422)
  if(!info.cnpj)throw new ErpDomainError('VALIDATION_ERROR','Não encontramos o CNPJ no certificado. Use um certificado e-CNPJ A1.',422,{campos:[{campo:'arquivo',mensagem:'Sem CNPJ.'}]})
  if(info.cnpj!==String(config.cnpj))throw new ErpDomainError('VALIDATION_ERROR',`Este certificado é do CNPJ ${cnpjMask(info.cnpj)}, mas os dados da empresa (passo 1) estão com o CNPJ ${cnpjMask(String(config.cnpj))}. Corrija o CNPJ no passo 1, salve e envie o certificado de novo.`,422,{campos:[{campo:'arquivo',mensagem:'CNPJ do certificado diferente do passo 1.'}]})
  const current=(await client.query(`SELECT ${COLUMNS} FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo FOR UPDATE`,[company,config.id])).rows[0] as Row|undefined
  if(current?.impressao_digital===info.impressaoDigital)return {...publicCertificate(current),reused:true}
  await storeEncrypted(path,encrypted,hash,configuration)
  if(current)await client.query('UPDATE erp.certificados_fiscais SET ativo=false,substituido_em=now(),atualizado_em=now(),atualizado_por=$3 WHERE empresa_id=$1 AND id=$2',[company,current.id,actor])
  const row=(await client.query(`INSERT INTO erp.certificados_fiscais(empresa_id,configuracao_fiscal_id,cnpj,titular,emissor,numero_serie,impressao_digital,valido_de,valido_ate,caminho,tamanho_bytes,hash_sha256,senha_cifrada,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING ${COLUMNS}`,
   [company,config.id,info.cnpj,info.titular,info.emissor,info.numeroSerie,info.impressaoDigital,info.validoDe,info.validoAte,path,encrypted.length,hash,senha,actor])).rows[0] as Row
  return {...publicCertificate(row),reused:false}
 })
}

/** Só para adapters de provedor no servidor: devolve o .pfx e a senha abertos. Nunca grave nem registre o retorno. */
export async function openFiscalCertificate(company:number,configuration:StorageConfiguration={}){
 const config=await activeConfig(company,false)
 const [row]=config?await runQuery<Row>(`SELECT caminho,tamanho_bytes,hash_sha256,senha_cifrada,valido_ate FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo`,[company,config.id]):[]
 if(!row)throw new ErpDomainError('VALIDATION_ERROR','Envie o certificado digital da empresa antes de emitir notas reais.',422)
 if(certificateSituation(asDate(row.valido_ate)).situacao==='vencido')throw new ErpDomainError('VALIDATION_ERROR','O certificado digital da empresa venceu. Envie um certificado válido.',422)
 const key=encryptionKey()
 const encrypted=await readStored(String(row.caminho),Number(row.tamanho_bytes),String(row.hash_sha256),configuration)
 return {pfx:decryptBytes(encrypted,key),senha:decryptText(String(row.senha_cifrada),key)}
}
