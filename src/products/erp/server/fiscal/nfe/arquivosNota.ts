import {runQuery,withTransaction} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {noteScope} from '../acesso'
import {listOfficialFiles,readOfficialFile,storeOfficialFile,type Finalidade} from '../documentosOficiais'
import {renderDanfe} from '../pdf/danfe'
import {contextoSefaz,emissorDeProdutos} from './emissorSefaz'
import {guardarArquivos,lerXmlGuardado} from './xmlNotas'

// Arquivos da NF-e/NFC-e: o XML oficial sai de erp.notas_fiscais_xml (gravado na autorização) e o DANFE é desenhado aqui a
// partir dele. Os dois ficam guardados no armazenamento privado, junto com o XML do cancelamento e das cartas de correção.

type Row=Record<string,unknown>
export type ArquivoNota='danfe'|'xml'|'xml-cancelamento'|'xml-correcao'
const FINAL=['emitida','cancelada']
const rotulo=(row:Row)=>row.tipo==='nfce'?'NFCe':'NFe'
const nomeArquivo=(row:Row,sufixo:string,ext:string)=>`${rotulo(row)}-${String(row.numero||row.id).replace(/[^A-Za-z0-9-]/g,'')}${sufixo}.${ext}`
const resposta=(row:Row)=>(row.resposta_provedor||{}) as Row
const envio=(row:Row)=>(((row.integracao_snapshot||{}) as Row).envio??null) as {chave:string;offline?:boolean}|null
/** NFC-e emitida sem a SEFAZ: o cliente já recebeu o cupom, mas a autorização ainda não chegou. */
export const emContingencia=(row:Row)=>row.status==='aguardando_retorno'&&envio(row)?.offline===true

async function linha(company:number,id:number,escopo=''){
 return (await runQuery<Row>(`SELECT * FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2 AND tipo IN ('nfe','nfce') AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL${escopo}`,[company,id]))[0]
}
/** XML autorizado (nota e protocolo). Se faltar, por queda entre a resposta e a gravação, a consulta à SEFAZ o recompõe. */
async function xmlAutorizado(company:number,row:Row){
 const chave=String(row.chave_acesso),guardado=await lerXmlGuardado(null,company,row.id,'nfe_autorizada',chave),ctx=getErpDatabaseContext()
 if(guardado||!ctx||ctx.readOnly)return guardado
 const assinada=await lerXmlGuardado(null,company,row.id,'nfe_assinada',chave)
 if(!assinada)return null
 const {contexto}=await contextoSefaz(company,'erp.vendas.visualizar')
 const result=await emissorDeProdutos(row.provedor).consult({contexto:{...contexto,ambiente:row.ambiente==='producao'?'producao':'homologacao'},chave,xml:assinada})
 await withTransaction(client=>guardarArquivos(client,company,Number(ctx.userId),row.id,chave,result.arquivos))
 return lerXmlGuardado(null,company,row.id,'nfe_autorizada',chave)
}
async function gerar(company:number,row:Row,tipo:ArquivoNota,sequencial?:number):Promise<Buffer|null>{
 const chave=String(row.chave_acesso??envio(row)?.chave??'')
 if(tipo==='danfe'){
  const xml=emContingencia(row)?await lerXmlGuardado(null,company,row.id,'nfe_assinada',chave):await xmlAutorizado(company,row)
  return xml?renderDanfe(xml,{situacao:row.status==='cancelada'?'cancelada':emContingencia(row)?'contingencia':'valida'}):null
 }
 const xml=tipo==='xml'?await xmlAutorizado(company,row):await lerXmlGuardado(null,company,row.id,tipo==='xml-cancelamento'?'cancelamento':'carta_correcao',chave,tipo==='xml-correcao'?sequencial:undefined)
 return xml?Buffer.from(xml,'utf8'):null
}
type Alvo={tipo:ArquivoNota;finalidade:Finalidade;nome:string;sequencial?:number;link?:{coluna:'xml_url'|'danfe_url';url:string}}
/** Nome e lugar de cada arquivo. O DANFE da nota cancelada é outro arquivo (com a marca), ao lado do primeiro. */
function alvos(row:Row):Alvo[]{
 const url=`/api/erp/notas-produto/${row.id}`,cartas=(Array.isArray(resposta(row).correcoes)?resposta(row).correcoes:[]) as Row[]
 return [{tipo:'xml',finalidade:'xml_autorizado',nome:nomeArquivo(row,'','xml'),link:{coluna:'xml_url',url:`${url}/xml`}},
  {tipo:'danfe',finalidade:'documento_auxiliar',nome:nomeArquivo(row,row.status==='cancelada'?'-danfe-cancelada':'-danfe','pdf'),link:{coluna:'danfe_url',url:`${url}/danfe`}},
  ...(row.status==='cancelada'?[{tipo:'xml-cancelamento' as const,finalidade:'xml_evento' as const,nome:nomeArquivo(row,'-cancelamento','xml')}]:[]),
  ...cartas.map(carta=>({tipo:'xml-correcao' as const,finalidade:'xml_evento' as const,nome:nomeArquivo(row,`-cce-${Number(carta.sequencial)}`,'xml'),sequencial:Number(carta.sequencial)}))]
}

/** Guarda no armazenamento os arquivos que ainda faltam. A falha de um não impede os outros. */
export async function fetchProductInvoiceDocuments(company:number,id:number){
 const row=await linha(company,id),guardados:string[]=[],falhas:string[]=[]
 if(!row||!FINAL.includes(String(row.status))||!row.chave_acesso)return {guardados,falhas}
 const existentes=await listOfficialFiles(company,id)
 for(const alvo of alvos(row)){
  if(existentes.some(file=>file.finalidade===alvo.finalidade&&(alvo.tipo==='xml'||file.nome===alvo.nome)))continue
  try{
   const bytes=await gerar(company,row,alvo.tipo,alvo.sequencial)
   if(!bytes)throw new Error('XML oficial ainda não guardado.')
   await storeOfficialFile({company,noteId:id,finalidade:alvo.finalidade,nome:alvo.nome,bytes,...(alvo.link?{link:alvo.link}:{})})
   guardados.push(alvo.nome)
  }catch(error){
   falhas.push(alvo.nome)
   console.error(JSON.stringify({scope:'erp.fiscal.nfe.documentos',empresa:company,nota:String(id),arquivo:alvo.nome,error:error instanceof Error?error.message.slice(0,200):'erro'}))
  }
 }
 return {guardados,falhas}
}

/** DANFE ou XML da nota: o guardado ou, se o armazenamento falhar, gerado na hora do XML que está no banco. */
export async function getProductInvoiceFile(company:number,id:number,tipo:ArquivoNota,sequencial?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
 const row=await linha(company,id,await noteScope(null,'notas_fiscais'))
 if(!row)throw new ErpDomainError('NOT_FOUND','Nota fiscal de produto não encontrada.',404)
 const contentType=tipo==='danfe'?'application/pdf':'application/xml'
 if(tipo==='danfe'&&emContingencia(row)){
  const bytes=await gerar(company,row,'danfe')
  if(bytes)return {name:nomeArquivo(row,'-contingencia','pdf'),bytes,contentType}
 }
 if(!FINAL.includes(String(row.status)))throw new ErpDomainError('NOT_FOUND','Os arquivos da nota ficam disponíveis depois da autorização.',404)
 const alvo=alvos(row).find(item=>item.tipo===tipo&&(tipo!=='xml-correcao'||item.sequencial===Number(sequencial||0)))
 if(!alvo)throw new ErpDomainError('NOT_FOUND','Esta nota não tem o arquivo pedido.',404)
 const file=await readOfficialFile(company,id,alvo.finalidade,tipo==='xml'?undefined:alvo.nome).catch(()=>null)
 if(file)return {name:file.name,bytes:file.bytes,contentType:file.contentType}
 const bytes=await gerar(company,row,tipo,alvo.sequencial).catch(()=>null)
 if(!bytes)throw new ErpDomainError('FILE_UNAVAILABLE','O arquivo da nota ainda não está disponível. Tente de novo em instantes.',503)
 return {name:alvo.nome,bytes,contentType}
}

/** Todos os XML da nota (autorização, cancelamento e cartas) para o pacote do contador: o guardado no armazenamento ou, se ele
 * faltar ou falhar, o que está no banco (e, com `consultar`, o recomposto pela SEFAZ). Não muda o armazenamento. */
export async function listProductInvoiceXml(company:number,id:number,{consultar=false}:{consultar?:boolean}={}){
 const row=await linha(company,id,await noteScope(null,'notas_fiscais')),arquivos:Array<{name:string;bytes:Buffer}>=[],faltam:string[]=[]
 if(!row)return {arquivos,faltam:['xml']}
 for(const alvo of alvos(row)){
  if(alvo.tipo==='danfe')continue
  const guardado=await readOfficialFile(company,id,alvo.finalidade,alvo.tipo==='xml'?undefined:alvo.nome).catch(()=>null)
  const chave=String(row.chave_acesso)
  const bytes=guardado?.bytes??await (alvo.tipo==='xml'&&!consultar?lerXmlGuardado(null,company,row.id,'nfe_autorizada',chave).then(xml=>xml?Buffer.from(xml,'utf8'):null):gerar(company,row,alvo.tipo,alvo.sequencial)).catch(()=>null)
  if(bytes)arquivos.push({name:alvo.nome,bytes})
  else faltam.push(alvo.tipo)
 }
 return {arquivos,faltam}
}
