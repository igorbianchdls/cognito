// Todas as notas da empresa num lugar: lista única (NFS-e, NF-e, NFC-e, devoluções e notas de compra), pacote mensal
// para o contador (zip com os XML oficiais + planilha CSV) e envio do DANFE/PDF e do XML por e-mail ao destinatário.
import {csvText} from '../../shared/csv'
import {zipSync,strToU8} from 'fflate'
import {z} from 'zod'
import {runQuery} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../shared/erpErrors'
import {listKpiAggregates,listKpiClause} from '../core/listKpis'
import {takeKpis} from '../financeiro/financeKpis'
import {noteScope} from './acesso'
import {sesConfig,signAws,type SesConfig} from '@/products/crm/server/automacoes/email'
import {danfseName,listOfficialFiles,readOfficialDocument,readOfficialFile,renderStoredDanfse} from './documentosOficiais'
import {getProductInvoiceFile,listProductInvoiceXml} from './nfe/arquivosNota'
import {downloadServiceInvoiceXml} from './nfse/serviceInvoiceRepository'

type Row=Record<string,unknown>
const TYPES=['nfse','nfe','nfce'] as const
// 'produto' junta NF-e e NFC-e (filtro da API).
const typeFilter=(param:string)=>`(${param}::text IS NULL OR n.tipo=${param} OR (${param}='produto' AND n.tipo IN ('nfe','nfce')))`
export const fiscalDocumentFiltersSchema=z.object({
 tipo:z.enum([...TYPES,'produto']).optional(),direcao:z.enum(['saida','entrada']).optional(),status:z.string().trim().max(40).optional(),
 inicio:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),fim:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
 /** Cartão da tela: rascunhos, transmissao, emitidas, falhas, canceladas ou todos. */
 kpi:z.enum(['rascunhos','transmissao','emitidas','falhas','canceladas','todos']).optional(),
 busca:z.string().trim().max(200).optional(),modo:z.enum(['real','simulacao']).optional(),
 pagina:z.coerce.number().int().min(1).max(10000).optional(),por_pagina:z.coerce.number().int().min(1).max(100).optional(),
}).strict()
export type FiscalDocumentFilters=z.input<typeof fiscalDocumentFiltersSchema>
export const fiscalEmailSchema=z.object({para:z.string().trim().email('E-mail inválido.').max(254).optional(),mensagem:z.string().trim().max(2000).optional()}).strict()

function context(company:number,actor?:number){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.tenantId!==company||(actor!==undefined&&(ctx.userId!==actor||ctx.readOnly)))throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
}
const date=`COALESCE(n.emitida_em,n.autorizada_em,n.criado_em)`
const label=(row:Row)=>`${String(row.tipo).toUpperCase()}${row.numero?` ${row.numero}`:''}${row.serie?`-${row.serie}`:''}`

export async function listFiscalDocuments(company:number,input:FiscalDocumentFilters={}){
 context(company)
 const filters=fiscalDocumentFiltersSchema.parse(input),page=filters.pagina??1,size=filters.por_pagina??50
 const rows=await runQuery<Row>(`SELECT n.id::text,n.tipo,n.direcao,n.finalidade,n.modo_operacao,n.numero,n.serie,n.status,n.chave_acesso,n.valor_total,n.venda_id::text,n.compra_id::text,
   ${date} AS data,n.erro_mensagem,(SELECT v.numero FROM erp.vendas v WHERE v.empresa_id=n.empresa_id AND v.id=n.venda_id) AS venda_numero,COALESCE(e.nome,n.destinatario_snapshot->>'nome',n.emitente_snapshot->>'razao_social') AS contraparte,
   COALESCE(n.destinatario_snapshot->>'email',e.email) AS email,count(*) OVER()::int AS __total
  FROM erp.notas_fiscais n LEFT JOIN erp.entidades e ON e.empresa_id=n.empresa_id AND e.id=n.entidade_id
  WHERE n.empresa_id=$1 AND n.excluido_em IS NULL${await noteScope(null,'n')} AND ${typeFilter('$2')} AND ($3::text IS NULL OR n.direcao=$3) AND ($4::text IS NULL OR n.status=$4)
   AND ($5::date IS NULL OR ${date}>=$5::date) AND ($6::date IS NULL OR ${date}<$6::date+1) AND ($7::text IS NULL OR n.modo_operacao=$7)
   AND ($8::text IS NULL OR n.numero ILIKE '%'||$8||'%' OR n.chave_acesso LIKE '%'||$8||'%' OR COALESCE(e.nome,n.destinatario_snapshot->>'nome','') ILIKE '%'||$8||'%'
    OR EXISTS(SELECT 1 FROM erp.vendas v WHERE v.empresa_id=n.empresa_id AND v.id=n.venda_id AND v.numero ILIKE '%'||$8||'%'))${listKpiClause('notas',filters.kpi).replace(/\bstatus\b/g,'n.status')}
  ORDER BY ${date} DESC,n.id DESC LIMIT $9 OFFSET $10`,
  [company,filters.tipo??null,filters.direcao??null,filters.status??null,filters.inicio??null,filters.fim??null,filters.modo??null,filters.busca||null,size,(page-1)*size])
 const total=Number(rows[0]?.__total??0)
 // Os cartões seguem o período, o tipo e a busca; a situação escolhida só muda a tabela.
 const [totals]=await runQuery<Row>(`SELECT count(*) FILTER(WHERE status='emitida')::int AS emitidas,count(*) FILTER(WHERE status IN ('falha','rejeitada'))::int AS com_erro,
   count(*) FILTER(WHERE status IN ('aguardando_retorno','processando','enviando'))::int AS em_andamento,count(*) FILTER(WHERE status='rascunho')::int AS rascunhos,
   COALESCE(sum(valor_total) FILTER(WHERE status='emitida' AND direcao='saida'),0)::numeric AS total_emitido,${listKpiAggregates('notas')}
  FROM (SELECT n.status,n.direcao,n.valor_total FROM erp.notas_fiscais n LEFT JOIN erp.entidades e ON e.empresa_id=n.empresa_id AND e.id=n.entidade_id
   WHERE n.empresa_id=$1 AND n.excluido_em IS NULL${await noteScope(null,'n')} AND ($2::date IS NULL OR ${date}>=$2::date) AND ($3::date IS NULL OR ${date}<$3::date+1)
    AND ${typeFilter('$4')} AND ($5::text IS NULL OR n.direcao=$5) AND ($6::text IS NULL OR n.numero ILIKE '%'||$6||'%' OR n.chave_acesso LIKE '%'||$6||'%'
    OR COALESCE(e.nome,n.destinatario_snapshot->>'nome','') ILIKE '%'||$6||'%' OR EXISTS(SELECT 1 FROM erp.vendas v WHERE v.empresa_id=n.empresa_id AND v.id=n.venda_id AND v.numero ILIKE '%'||$6||'%'))) notas`,[company,filters.inicio??null,filters.fim??null,filters.tipo??null,filters.direcao??null,filters.busca||null])
 const summary={...totals},kpis=takeKpis(summary)
 return {records:rows.map(({__total,...row})=>({...row,valor_total:row.valor_total==null?null:Number(row.valor_total)})),total,page,pageSize:size,hasMore:page*size<total,
  summary:{...summary,total_emitido:Number(summary.total_emitido??0)},kpis}
}

const csvCell=(value:unknown)=>{const text=csvText(value);return /[;"\n\r]/.test(text)?`"${text.replaceAll('"','""')}"`:text}
const money=(value:unknown)=>value==null?'':Number(value).toFixed(2).replace('.',',')

// Limites do pacote: XML de até 3.000 notas (a planilha traz todas) e 20 s para buscar de novo o que falta no governo.
const MAX_XML=3000,BUSCA_MS=20_000
/** Os XML de uma nota para o pacote, com o que não foi possível obter. */
async function xmlDaNota(company:number,note:Row,consultar:boolean):Promise<{arquivos:Array<{name:string;bytes:Buffer}>;faltam:string[]}>{
 const id=Number(note.id)
 if(note.direcao==='saida'&&note.tipo!=='nfse')return listProductInvoiceXml(company,id,{consultar})
 const arquivos:Array<{name:string;bytes:Buffer}>=[],faltam:string[]=[]
 const guardado=await readOfficialFile(company,id,'xml_autorizado').catch(()=>null)
 const bytes=guardado?.bytes??(note.direcao==='saida'?consultar?await downloadServiceInvoiceXml(company,id).catch(()=>null):null
  // Nota recebida: o XML também fica no registro dela.
  :note.chave_acesso?await runQuery<Row>('SELECT xml FROM erp.notas_recebidas WHERE empresa_id=$1 AND chave_acesso=$2 AND xml IS NOT NULL LIMIT 1',[company,note.chave_acesso]).then(rows=>rows[0]?Buffer.from(String(rows[0].xml),'utf8'):null).catch(()=>null):null)
 if(bytes)arquivos.push({name:guardado?.name??`${note.tipo==='nfse'?'NFSe':note.tipo==='nfce'?'NFCe':'NFe'}-${String(note.numero||note.id).replace(/[^A-Za-z0-9-]/g,'')}.xml`,bytes})
 else faltam.push('xml')
 for(const file of await listOfficialFiles(company,id)){
  if(file.finalidade!=='xml_evento')continue
  const read=await readOfficialFile(company,id,'xml_evento',file.nome).catch(()=>null)
  if(read)arquivos.push({name:read.name,bytes:read.bytes});else faltam.push('xml-evento')
 }
 return {arquivos,faltam}
}
const FALTA:Record<string,string>={'xml-cancelamento':' (cancelamento)','xml-correcao':' (carta de correção)','xml-evento':' (evento)'}

/** Zip do mês para o contador: XML oficiais (autorização, cancelamento, cartas, inutilizações) e notas.csv com todas.
 * Notas e inutilizações de homologação são testes e ficam de fora. */
export async function buildAccountantPackage(company:number,month:string){
 context(company)
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new ErpDomainError('VALIDATION_ERROR','Mês inválido (use AAAA-MM).',422)
 const start=`${month}-01`
 // O mês é o do Brasil: nota emitida às 21h do último dia já é o dia seguinte em UTC, mas continua neste mês.
 const found=await runQuery<Row>(`SELECT n.id,n.tipo,n.direcao,n.finalidade,n.modo_operacao,n.numero,n.serie,n.status,n.chave_acesso,n.protocolo,n.valor_total,n.natureza_operacao,(n.modo_operacao='real' AND n.ambiente='homologacao') IS TRUE AS teste,${date} AS data,to_char(${date} AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS data_local,
   COALESCE(e.nome,n.destinatario_snapshot->>'nome') AS contraparte,COALESCE(e.documento,n.destinatario_documento) AS documento
  FROM erp.notas_fiscais n LEFT JOIN erp.entidades e ON e.empresa_id=n.empresa_id AND e.id=n.entidade_id
  WHERE n.empresa_id=$1 AND n.excluido_em IS NULL${await noteScope(null,'n')} AND n.status IN ('emitida','cancelada') AND ${date}>=(($2::date)::timestamp AT TIME ZONE 'America/Sao_Paulo') AND ${date}<(($2::date+interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo')
  ORDER BY n.tipo,${date},n.id`,[company,start])
 const notes=found.filter(note=>!note.teste),testes=found.length-notes.length
 const files:Record<string,Uint8Array>={},missing:string[]=[]
 let semXml=0
 const reais=notes.filter(note=>note.modo_operacao==='real'),limite=Date.now()+BUSCA_MS
 for(let i=0;i<Math.min(reais.length,MAX_XML);i+=8){
  const lote=reais.slice(i,Math.min(i+8,MAX_XML)),lidos=await Promise.all(lote.map(note=>xmlDaNota(company,note,Date.now()<limite)))
  for(const [index,{arquivos,faltam}] of lidos.entries()){
   const note=lote[index]
   for(const file of arquivos){
    // Números iguais em séries (ou fornecedores) diferentes: a chave de acesso separa os arquivos, e nenhum some.
    const base=`${note.tipo}-${note.direcao}/${file.name}`,unico=base.replace(/(\.[a-z]+)?$/i,`-${String(note.chave_acesso||`id${note.id}`)}$1`)
    files[base in files?unico:base]=new Uint8Array(file.bytes)
   }
   if(faltam.length)semXml++
   missing.push(...faltam.map(item=>label(note)+(FALTA[item]??'')))
  }
 }
 const cortadas=Math.max(0,reais.length-MAX_XML)
 const disables=await runQuery<Row>(`SELECT modelo,serie,numero_inicial,numero_final,protocolo,xml,concluida_em FROM erp.inutilizacoes_nfe
  WHERE empresa_id=$1 AND status='concluida' AND ambiente='producao' AND concluida_em>=(($2::date)::timestamp AT TIME ZONE 'America/Sao_Paulo') AND concluida_em<(($2::date+interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ORDER BY concluida_em`,[company,start])
 for(const item of disables)if(item.xml)files[`inutilizacoes/inutilizacao-${item.modelo}-${item.serie??'padrao'}-${item.numero_inicial}-${item.numero_final}.xml`]=strToU8(String(item.xml))
 const header=['tipo','direcao','finalidade','modo','numero','serie','situacao','data','chave_acesso','protocolo','natureza_operacao','contraparte','documento','valor_total']
 const lines=notes.map(note=>[note.tipo,note.direcao,note.finalidade,note.modo_operacao,note.numero,note.serie,note.status,note.data_local,note.chave_acesso,note.protocolo,
  note.natureza_operacao,note.contraparte,note.documento,money(note.valor_total)].map(csvCell).join(';'))
 files['notas.csv']=strToU8('﻿'+[header.join(';'),...lines].join('\r\n')+'\r\n')
 files['LEIA-ME.txt']=strToU8([`Notas fiscais de ${month.slice(5)}/${month.slice(0,4)}: ${notes.length} nota(s) emitida(s) ou cancelada(s).`,
  `Inutilizações: ${disables.length}.`,`Notas simuladas (sem validade fiscal) aparecem só na planilha.`,
  ...(testes?[`${testes} nota(s) de teste (homologação, sem validade fiscal) ficaram de fora.`]:[]),
  ...(missing.length?[`Sem XML oficial (baixe na tela da nota): ${missing.join(', ')}.`]:[]),
  ...(cortadas?[`O pacote leva o XML de até ${MAX_XML} notas: faltou o de ${cortadas}, que estão na planilha.`]:[])].join('\r\n'))
 return {nome:`notas-fiscais-${month}.zip`,bytes:Buffer.from(zipSync(files,{level:6})),quantidade:notes.length,sem_xml:semXml+cortadas}
}

const b64=(value:string|Buffer)=>Buffer.from(value).toString('base64').replace(/.{76}/g,'$&\r\n')
const header=(value:string)=>/^[\x20-\x7e]*$/.test(value)?value:`=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`
const safeName=(value:string)=>value.replace(/["\r\n\\]/g,'_')
/** E-mail MIME com anexos (exportado para o teste). */
export function mimeMessage(m:{from:string;to:string;subject:string;text:string;attachments:Array<{name:string;contentType:string;bytes:Buffer}>},boundary=`erp-${Date.now().toString(36)}`){
 const parts=[`--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(m.text)}`,
  ...m.attachments.map(file=>`--${boundary}\r\nContent-Type: ${file.contentType}; name="${safeName(file.name)}"\r\nContent-Disposition: attachment; filename="${safeName(file.name)}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(file.bytes)}`)]
 return [`From: ${m.from}`,`To: ${m.to}`,`Subject: ${header(m.subject)}`,'MIME-Version: 1.0',`Content-Type: multipart/mixed; boundary="${boundary}"`,'',...parts,`--${boundary}--`,''].join('\r\n')
}

export async function sendRawEmail(send:typeof fetch,cfg:SesConfig,raw:string){
 const url=new URL('/v2/email/outbound-emails',cfg.endpoint??`https://email.${cfg.region}.amazonaws.com`)
 const body=JSON.stringify({Content:{Raw:{Data:Buffer.from(raw).toString('base64')}}})
 const response=await send(url,{method:'POST',headers:signAws(cfg,'POST',url,body),body,signal:AbortSignal.timeout(20000)}).catch(()=>null)
 if(!response)throw new ErpDomainError('ERP_UNAVAILABLE','O serviço de e-mail não respondeu. Tente de novo.',503)
 const data=await response.json().catch(()=>({})) as {MessageId?:string;message?:string;Message?:string}
 if(!response.ok)throw new ErpDomainError('VALIDATION_ERROR',`O serviço de e-mail recusou: ${(data.message??data.Message??`HTTP ${response.status}`).slice(0,200)}`,422)
 return data.MessageId??''
}

/** Envia o DANFE (ou o PDF da NFS-e) e o XML da nota autorizada para o e-mail do destinatário (ou o informado). */
export async function emailFiscalDocument(company:number,actor:number,id:number,input:z.input<typeof fiscalEmailSchema>,deps:{send?:typeof fetch;ses?:SesConfig|null;from?:string}={}){
 context(company,actor)
 const data=fiscalEmailSchema.parse(input)
 const [note]=await runQuery<Row>(`SELECT n.*,COALESCE(n.destinatario_snapshot->>'email',e.email) AS email_destino,n.emitente_snapshot->>'razao_social' AS emitente
  FROM erp.notas_fiscais n LEFT JOIN erp.entidades e ON e.empresa_id=n.empresa_id AND e.id=n.entidade_id WHERE n.empresa_id=$1 AND n.id=$2 AND n.excluido_em IS NULL${await noteScope(null,'n')}`,[company,id])
 if(!note)throw new ErpDomainError('NOT_FOUND','Nota fiscal não encontrada.',404)
 if(note.modo_operacao!=='real')throw new ErpDomainError('INVALID_STATE','Nota simulada não tem validade fiscal e não é enviada por e-mail.',409)
 if(note.direcao!=='saida'||!['emitida','cancelada'].includes(String(note.status)))throw new ErpDomainError('INVALID_STATE','Só notas emitidas pela empresa podem ser enviadas por e-mail.',409)
 const to=data.para??(typeof note.email_destino==='string'?note.email_destino.trim():'')
 if(!to||!z.string().email().safeParse(to).success)throw new ErpDomainError('VALIDATION_ERROR','O destinatário não tem e-mail no cadastro. Informe um e-mail.',422)
 const ses=deps.ses===undefined?sesConfig():deps.ses,from=deps.from??process.env.ERP_FISCAL_EMAIL_FROM
 if(!ses||!from)throw new ErpDomainError('INVALID_STATE','O envio de e-mail das notas ainda não foi ligado no servidor (Amazon SES e o remetente em ERP_FISCAL_EMAIL_FROM).',409)
 const attachments:Array<{name:string;contentType:string;bytes:Buffer}>=[]
 if(note.tipo==='nfse'){
  let pdf:{name:string;contentType:string;bytes:Buffer}|null=await readOfficialDocument(company,id,'pdf')
  // NFS-e do governo: o DANFSe é do ERP. Se a versão atual (ex.: a cancelada) ainda não foi guardada, monta do XML autorizado.
  if(note.provedor==='governo_nacional'&&(!pdf||pdf.name!==danfseName(note)))pdf=await renderStoredDanfse(company,note)??pdf
  const xml=await readOfficialDocument(company,id,'xml')
  for(const file of [pdf,xml])if(file)attachments.push({name:file.name,contentType:file.contentType,bytes:file.bytes})
 }else{
  for(const kind of ['danfe','xml'] as const){const file=await getProductInvoiceFile(company,id,kind);attachments.push({name:file.name,contentType:file.contentType,bytes:file.bytes})}
 }
 if(!attachments.some(file=>file.contentType.includes('xml')))throw new ErpDomainError('FILE_UNAVAILABLE','O XML oficial da nota ainda não chegou do provedor. Tente de novo em instantes.',503)
 const name=String(note.emitente||'Empresa'),kind=note.tipo==='nfse'?'NFS-e':note.tipo==='nfce'?'NFC-e':'NF-e'
 const subject=`${kind} ${note.numero??''}${note.status==='cancelada'?' (cancelada)':''} - ${name}`.replace(/\s+/g,' ').trim()
 const text=[data.mensagem??`Olá,\n\nSegue a ${kind} ${note.numero??''} emitida por ${name}${note.status==='cancelada'?', que foi cancelada':''}.`,
  note.chave_acesso?`Chave de acesso: ${note.chave_acesso}`:'','Os arquivos estão anexados (PDF e XML).'].filter(Boolean).join('\n\n')
 const messageId=await sendRawEmail(deps.send??fetch,ses,mimeMessage({from,to,subject,text,attachments}))
 return {enviado:true,para:to,anexos:attachments.map(file=>file.name),id_mensagem:messageId}
}
