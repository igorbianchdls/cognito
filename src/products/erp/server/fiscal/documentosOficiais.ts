import {createHash} from 'node:crypto'
import {isDryRun} from '@/lib/dryRun'
import {runQuery,withTransaction} from '@/lib/postgres'
import {ErpDomainError} from '../../shared/erpErrors'
import type {FiscalProviderAdapter} from '../../shared/fiscalContracts'
import {FISCAL_PDF_BUCKET,fiscalStorageConfiguration} from './pdf/fiscalPdfStorage'

// Arquivos oficiais da nota real (XML autorizado e PDF/DANFSe), baixados do provedor e guardados no bucket privado
// erp-fiscal com caminho determinístico pelo hash. Servidos sempre a partir do nosso armazenamento: o ERP não depende
// do provedor para mostrar uma nota já emitida.

type Row=Record<string,unknown>
type Finalidade='xml_autorizado'|'documento_auxiliar'
type Configuration={base?:string;key?:string;databaseUrl?:string;send?:typeof fetch}
const MAX=10*1024*1024
const mime=(finalidade:Finalidade)=>finalidade==='documento_auxiliar'?'application/pdf':'application/xml'
export const officialPath=(company:number,note:number,finalidade:Finalidade,hash:string)=>`${company}/notas/${note}/oficial/${finalidade}-${hash}.${finalidade==='documento_auxiliar'?'pdf':'xml'}`
const objectPath=(path:string)=>[FISCAL_PDF_BUCKET,...path.split('/')].map(encodeURIComponent).join('/')

async function readObject(path:string,size:number,hash:string,configuration:Configuration){
 const config=fiscalStorageConfiguration(configuration)
 const response=await config.send(`${config.origin}/storage/v1/object/authenticated/${objectPath(path)}`,{headers:{apikey:config.key,Authorization:`Bearer ${config.key}`},
  cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)}).catch(()=>null)
 if(!response?.ok)throw new ErpDomainError('FILE_UNAVAILABLE','Não foi possível baixar o documento fiscal. Tente novamente.',503)
 const bytes=Buffer.from(await response.arrayBuffer())
 if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==hash)throw new ErpDomainError('FILE_UNAVAILABLE','Documento fiscal armazenado inconsistente.',503)
 return bytes
}

/** Baixa do provedor e guarda os arquivos que ainda faltam. Idempotente; falha de um arquivo não impede o outro. */
export async function storeOfficialDocuments(input:{company:number;note:Row;provider:FiscalProviderAdapter;credencial:string},configuration:Configuration={}){
 const {company,note,provider}=input
 if(!provider.download||!note.provedor_documento_id||isDryRun())return {guardados:[] as string[],falhas:[] as string[]}
 const existing=new Set((await runQuery<Row>(`SELECT finalidade FROM erp.notas_fiscais_arquivos WHERE empresa_id=$1 AND nota_fiscal_id=$2`,[company,note.id])).map(row=>String(row.finalidade)))
 const guardados:string[]=[],falhas:string[]=[]
 for(const [finalidade,tipo] of [['xml_autorizado','xml'],['documento_auxiliar','pdf']] as const){
  if(existing.has(finalidade))continue
  try{
   const file=await provider.download({ambiente:note.ambiente==='producao'?'producao':'homologacao',referencia_externa:String(note.referencia_externa),token_secret_ref:'',
    credencial:input.credencial,documento_provedor:String(note.provedor_documento_id)},tipo)
   if(file.bytes.length>MAX)throw new Error('Arquivo grande demais.')
   const hash=createHash('sha256').update(file.bytes).digest('hex'),path=officialPath(company,Number(note.id),finalidade,hash)
   const config=fiscalStorageConfiguration(configuration)
   // Caminho determinístico: um reenvio incerto só é aceito depois de conferir os mesmos bytes.
   await config.send(`${config.origin}/storage/v1/object/${objectPath(path)}`,{method:'POST',headers:{apikey:config.key,Authorization:`Bearer ${config.key}`,'Content-Type':mime(finalidade),
    'x-upsert':'false','Cache-Control':'private, no-store'},body:new Uint8Array(file.bytes),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)}).catch(()=>undefined)
   await readObject(path,file.bytes.length,hash,configuration)
   const name=`NFSe-${String(note.numero||note.id).replace(/[^A-Za-z0-9-]/g,'')}.${tipo}`
   await withTransaction(async client=>{
    await client.query('SELECT erp.registrar_documento_oficial(empresa_id,$2,$3,$4,$5,$6,$7,$8) FROM (SELECT $1::bigint AS empresa_id) contexto',[company,note.id,finalidade,path,name,mime(finalidade),file.bytes.length,hash])
    if(tipo==='xml')await client.query(`UPDATE erp.notas_fiscais SET xml_url=$3 WHERE empresa_id=$1 AND id=$2`,[company,note.id,`/api/erp/notas-servico/${note.id}/xml`])
    else await client.query(`UPDATE erp.notas_fiscais SET pdf_url=$3 WHERE empresa_id=$1 AND id=$2`,[company,note.id,`/api/erp/notas-servico/${note.id}/pdf`])
   })
   guardados.push(finalidade)
  }catch(error){
   falhas.push(finalidade)
   console.error(JSON.stringify({scope:'erp.fiscal.documentos',empresa:company,nota:String(note.id),finalidade,error:error instanceof Error?error.message.slice(0,200):'erro'}))
  }
 }
 return {guardados,falhas}
}

/** Lê o arquivo oficial guardado (XML ou PDF) de uma nota real. */
export async function readOfficialDocument(company:number,noteId:number,tipo:'xml'|'pdf',configuration:Configuration={}){
 const finalidade=tipo==='pdf'?'documento_auxiliar':'xml_autorizado'
 const [row]=await runQuery<Row>(`SELECT a.caminho,a.nome,a.tamanho_bytes,a.hash_sha256 FROM erp.notas_fiscais_arquivos f JOIN erp.arquivos a ON a.empresa_id=f.empresa_id AND a.id=f.arquivo_id
  WHERE f.empresa_id=$1 AND f.nota_fiscal_id=$2 AND f.finalidade=$3 AND a.bucket=$4 AND a.excluido_em IS NULL ORDER BY f.id DESC LIMIT 1`,[company,noteId,finalidade,FISCAL_PDF_BUCKET])
 if(!row)return null
 const bytes=await readObject(String(row.caminho),Number(row.tamanho_bytes),String(row.hash_sha256),configuration)
 return {name:String(row.nome),bytes,hash:String(row.hash_sha256),contentType:mime(finalidade)}
}
