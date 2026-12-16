import {createHash} from 'node:crypto'
import {isDryRun} from '@/lib/dryRun'
import {runQuery,withTransaction} from '@/lib/postgres'
import {ErpDomainError} from '../../shared/erpErrors'
import type {FiscalProviderAdapter} from '../../shared/fiscalContracts'
import {lerNfseXml} from './governo/nfseXml'
import {renderDanfsePdf} from './pdf/danfse'
import {FISCAL_PDF_BUCKET,fiscalStorageConfiguration} from './pdf/fiscalPdfStorage'

// Arquivos oficiais da nota real (XML autorizado e PDF/DANFSe), baixados do provedor e guardados no bucket privado
// erp-fiscal com caminho determinístico pelo hash. Servidos sempre a partir do nosso armazenamento: o ERP não depende
// do provedor para mostrar uma nota já emitida. Quando o provedor só entrega o XML (API do governo, NT 008), o DANFSe é
// gerado aqui a partir do XML autorizado e guardado do mesmo jeito; a nota cancelada ganha outro, com a marca CANCELADA.

type Row=Record<string,unknown>
export type Finalidade='xml_autorizado'|'documento_auxiliar'|'xml_evento'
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

/** Nome do DANFSe gerado pelo ERP: o da nota cancelada é outro arquivo (com a marca), guardado ao lado do primeiro. */
export const danfseName=(note:Row)=>`NFSe-${String(note.numero||note.id).replace(/[^A-Za-z0-9-]/g,'')}${note.status==='cancelada'?'-cancelada':''}.pdf`

/** DANFSe montado na hora a partir do XML autorizado já guardado, para quando não dá para gravar (leitura só de
 * consulta, como o link público). O mesmo XML gera o mesmo DANFSe, então é igual ao que seria guardado. */
export async function renderStoredDanfse(company:number,note:Row,configuration:Configuration={}){
 const xml=await readOfficialFile(company,Number(note.id),'xml_autorizado',undefined,configuration)
 if(!xml)return null
 const bytes=renderDanfsePdf(lerNfseXml(xml.bytes.toString('utf8')),{situacao:note.status==='cancelada'?'cancelada':'valida'})
 return {name:danfseName(note),bytes,hash:createHash('sha256').update(bytes).digest('hex'),contentType:'application/pdf'}
}

/** Baixa do provedor e guarda os arquivos que ainda faltam. Idempotente; falha de um arquivo não impede o outro. */
export async function storeOfficialDocuments(input:{company:number;note:Row;provider:FiscalProviderAdapter;credencial:string;certificado?:{pfx:Buffer;senha:string}},configuration:Configuration={}){
 const {company,note,provider}=input
 if(!provider.download||!note.provedor_documento_id||isDryRun())return {guardados:[] as string[],falhas:[] as string[]}
 const stored=await listOfficialFiles(company,Number(note.id))
 const has=(finalidade:Finalidade)=>stored.some(file=>file.finalidade===finalidade&&(finalidade!=='documento_auxiliar'||!provider.rendersDanfseFromXml||file.nome===danfseName(note)))
 const guardados:string[]=[],falhas:string[]=[]
 let xml:Buffer|null=null
 for(const [finalidade,tipo] of [['xml_autorizado','xml'],['documento_auxiliar','pdf']] as const){
  if(has(finalidade))continue
  try{
   const local=tipo==='pdf'&&provider.rendersDanfseFromXml
   if(local)xml??=(await readOfficialFile(company,Number(note.id),'xml_autorizado',undefined,configuration))?.bytes??null
   if(local&&!xml)throw new Error('XML autorizado ainda não guardado.')
   const file:{bytes:Buffer}=local?{bytes:renderDanfsePdf(lerNfseXml(xml!.toString('utf8')),{situacao:note.status==='cancelada'?'cancelada':'valida'})}
    :await provider.download({ambiente:note.ambiente==='producao'?'producao':'homologacao',referencia_externa:String(note.referencia_externa),token_secret_ref:'',
     credencial:input.credencial,...(input.certificado?{certificado:input.certificado}:{}),documento_provedor:String(note.provedor_documento_id)},tipo)
   if(tipo==='xml')xml=file.bytes
   const name=local?danfseName(note):`NFSe-${String(note.numero||note.id).replace(/[^A-Za-z0-9-]/g,'')}.${tipo}`
   await storeOfficialFile({company,noteId:Number(note.id),finalidade,nome:name,bytes:file.bytes,
    link:tipo==='xml'?{coluna:'xml_url',url:`/api/erp/notas-servico/${note.id}/xml`}:{coluna:'pdf_url',url:`/api/erp/notas-servico/${note.id}/pdf`}},configuration)
   guardados.push(finalidade)
  }catch(error){
   falhas.push(finalidade)
   console.error(JSON.stringify({scope:'erp.fiscal.documentos',empresa:company,nota:String(note.id),finalidade,error:error instanceof Error?error.message.slice(0,200):'erro'}))
  }
 }
 return {guardados,falhas}
}

/** Guarda um arquivo oficial já baixado do provedor: bucket privado, caminho pelo hash, registro no banco e, se
 * pedido, o link na nota. Idempotente pelo hash (o mesmo arquivo de novo não duplica). */
export async function storeOfficialFile(input:{company:number;noteId:number;finalidade:Finalidade;nome:string;bytes:Buffer;link?:{coluna:'xml_url'|'pdf_url'|'danfe_url';url:string}},configuration:Configuration={}){
 if(input.bytes.length>MAX)throw new Error('Arquivo grande demais.')
 const hash=createHash('sha256').update(input.bytes).digest('hex'),path=officialPath(input.company,input.noteId,input.finalidade,hash)
 const config=fiscalStorageConfiguration(configuration)
 // Caminho determinístico: um reenvio incerto só é aceito depois de conferir os mesmos bytes.
 await config.send(`${config.origin}/storage/v1/object/${objectPath(path)}`,{method:'POST',headers:{apikey:config.key,Authorization:`Bearer ${config.key}`,'Content-Type':mime(input.finalidade),
  'x-upsert':'false','Cache-Control':'private, no-store'},body:new Uint8Array(input.bytes),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)}).catch(()=>undefined)
 await readObject(path,input.bytes.length,hash,configuration)
 await withTransaction(async client=>{
  await client.query('SELECT erp.registrar_documento_oficial(empresa_id,$2,$3,$4,$5,$6,$7,$8) FROM (SELECT $1::bigint AS empresa_id) contexto',[input.company,input.noteId,input.finalidade,path,input.nome,mime(input.finalidade),input.bytes.length,hash])
  if(input.link)await client.query(`UPDATE erp.notas_fiscais SET ${input.link.coluna}=$3 WHERE empresa_id=$1 AND id=$2`,[input.company,input.noteId,input.link.url])
 })
 return {hash,path}
}

/** Arquivos oficiais já guardados de uma nota (finalidade e nome), do mais novo para o mais antigo. */
export async function listOfficialFiles(company:number,noteId:number){
 return (await runQuery<Row>(`SELECT f.finalidade,a.nome FROM erp.notas_fiscais_arquivos f JOIN erp.arquivos a ON a.empresa_id=f.empresa_id AND a.id=f.arquivo_id
  WHERE f.empresa_id=$1 AND f.nota_fiscal_id=$2 AND a.bucket=$3 AND a.excluido_em IS NULL ORDER BY f.id DESC`,[company,noteId,FISCAL_PDF_BUCKET])).map(row=>({finalidade:String(row.finalidade),nome:String(row.nome)}))
}

/** Lê um arquivo oficial guardado pela finalidade (e, para eventos, pelo nome exato). */
export async function readOfficialFile(company:number,noteId:number,finalidade:Finalidade,nome?:string,configuration:Configuration={}){
 const [row]=await runQuery<Row>(`SELECT a.caminho,a.nome,a.tamanho_bytes,a.hash_sha256 FROM erp.notas_fiscais_arquivos f JOIN erp.arquivos a ON a.empresa_id=f.empresa_id AND a.id=f.arquivo_id
  WHERE f.empresa_id=$1 AND f.nota_fiscal_id=$2 AND f.finalidade=$3 AND a.bucket=$4 AND a.excluido_em IS NULL AND ($5::text IS NULL OR a.nome=$5) ORDER BY f.id DESC LIMIT 1`,[company,noteId,finalidade,FISCAL_PDF_BUCKET,nome??null])
 if(!row)return null
 const bytes=await readObject(String(row.caminho),Number(row.tamanho_bytes),String(row.hash_sha256),configuration)
 return {name:String(row.nome),bytes,hash:String(row.hash_sha256),contentType:mime(finalidade)}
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
