'use client'
import {useCallback,useEffect,useState} from 'react'
import {FileText,FileCode,Loader2,RefreshCw} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/components/ui/dialog'
import {ErpStatusBadge} from '../../components/ErpWorkspaceChrome'
import {parseErpResponse,ErpRequestError} from '../../services/erpProfessionalClient'
import {ErpChoice} from '../../components/ErpChoice'

// NF-e (modelo 55) ou NFC-e (65) da venda, pelo provedor fiscal real: prévia com o que falta nos cadastros, emissão,
// consulta, cancelamento e carta de correção. O provedor numera, assina e transmite à SEFAZ. Com "devolucao", o mesmo
// diálogo faz a NF-e de devolução (de uma devolução de venda ou de uma compra devolvida ao fornecedor).
export type ReturnInvoiceSource={tipo:'devolucao_venda'|'devolucao_compra';id:string;numero:string}
type Issue={campo:string;mensagem:string;gravidade?:'erro'|'aviso'}
type Note={id:string;tipo:string;modelo:number;numero:string|null;serie:string|null;status:string;versao:number;valor_total:number;chave_acesso:string|null;protocolo:string|null
 ambiente:string;erro_mensagem:string|null;erros:Issue[];envio_incerto:boolean;cancelamento_pendente:boolean;correcao_pendente:boolean
 correcoes:Array<{sequencial:number;correcao:string;protocolo:string|null}>;danfe_url:string|null;xml_url:string|null;xml_cancelamento_url:string|null;natureza_operacao:string|null}
type Preview={pronta:boolean;issues:Issue[];totais:{produtos:number;frete:number;impostos?:number;total:number};interestadual:boolean;provedor:string;ambiente:string;natureza_operacao:string
 itens:Array<{descricao:string;quantidade:number;valor_total:number;ncm?:string;cfop?:string;cst?:string|null;csosn?:string|null;ibscbs?:{cClassTrib?:string}|null;regra?:string|null;st?:number|null;ipi?:number|null;difal?:boolean}>;notas:Note[]
 referencias?:string[];destinatario?:string}
type Action='emitir'|'consultar'|'cancelar'|'corrigir'|'excluir'
const money=(value:number)=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const STATUS:Record<string,string>={rascunho:'Rascunho',aguardando_retorno:'Aguardando SEFAZ',emitida:'Autorizada',falha:'Rejeitada',cancelada:'Cancelada'}
const key=()=>globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`
async function json<T>(url:string,init?:RequestInit){return parseErpResponse<T>(await fetch(url,{cache:'no-store',...init}))}
const issuesOf=(error:unknown)=>error instanceof ErpRequestError&&Array.isArray((error.details as {campos?:unknown})?.campos)?(error.details as {campos:Issue[]}).campos:[]

export function SaleProductInvoiceDialog({sale,devolucao=null,canManage,onClose,onChanged}:{sale:{id:string;numero:string}|null;devolucao?:ReturnInvoiceSource|null;canManage:boolean;onClose:()=>void;onChanged:()=>void}){
 const open=Boolean(sale||devolucao)
 const origem=devolucao?(devolucao.tipo==='devolucao_venda'?{tipo:devolucao.tipo,devolucao_id:Number(devolucao.id)}:{tipo:devolucao.tipo,compra_id:Number(devolucao.id)}):null
 const previewUrl=devolucao?`/api/erp/notas-devolucao?${devolucao.tipo==='devolucao_venda'?'devolucao_id':'compra_id'}=${devolucao.id}`:sale?`/api/erp/notas-produto/previa?venda_id=${sale.id}`:''
 const [modelo,setModelo]=useState<55|65>(55),[preview,setPreview]=useState<Preview|null>(null),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false)
 const [error,setError]=useState(''),[issues,setIssues]=useState<Issue[]>([]),[message,setMessage]=useState(''),[natureza,setNatureza]=useState(''),[obs,setObs]=useState('')
 const [action,setAction]=useState<{name:Action;note:Note}|null>(null),[text,setText]=useState('')
 const load=useCallback(async()=>{
  if(!previewUrl)return
  setLoading(true);setError('')
  try{setPreview(await json<Preview>(devolucao?previewUrl:`${previewUrl}&modelo=${modelo}`))}
  catch(e){setError(e instanceof Error?e.message:'Não foi possível montar a prévia da nota.')}finally{setLoading(false)}
 },[previewUrl,devolucao,modelo])
 useEffect(()=>{if(open){setMessage('');setIssues([]);void load()}else{setPreview(null);setAction(null)}},[open,load])
 const fail=(e:unknown,fallback:string)=>{setError(e instanceof Error?e.message:fallback);setIssues(issuesOf(e))}
 const tipo=devolucao?'nfe':modelo===65?'nfce':'nfe'
 const current=preview?.notas.find(note=>note.tipo===tipo&&!['cancelada'].includes(note.status))??null
 const history=preview?.notas.filter(note=>note!==current)??[]

 async function run(name:Action,note:Note,extra:Record<string,string>={}){
  setBusy(true);setError('');setIssues([]);setMessage('')
  try{
   const out=await json<{record:Note}>(`/api/erp/notas-produto/${note.id}/${name}`,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chave_operacao:key(),versao:note.versao,...extra})})
   const r=out.record
   setMessage(name==='excluir'?'Rascunho excluído.':r.status==='emitida'&&name==='corrigir'?(r.correcao_pendente?'Carta de correção enviada; aguardando a SEFAZ.':'Carta de correção registrada.')
    :r.status==='emitida'&&r.cancelamento_pendente?'Cancelamento pedido; aguardando a SEFAZ.':r.status==='emitida'?`Nota autorizada${r.numero?` nº ${r.numero}`:''}.`
    :r.status==='cancelada'?'Cancelamento confirmado pela SEFAZ.':r.status==='aguardando_retorno'?'Nota enviada. A SEFAZ costuma responder em segundos; use "Consultar" se demorar.'
    :r.status==='falha'?`Nota rejeitada: ${r.erro_mensagem??'veja os detalhes'}.`:'Pronto.')
   setAction(null);setText('');onChanged();await load()
  }catch(e){fail(e,'Não foi possível concluir a operação.')}finally{setBusy(false)}
 }
 async function create(){
  if(!sale&&!origem)return
  setBusy(true);setError('');setIssues([]);setMessage('')
  try{
   const out=origem?await json<{record:Note}>('/api/erp/notas-devolucao',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({chave_operacao:key(),dados:{origem,...(obs.trim()?{observacoes:obs.trim()}:{})}})})
    :await json<{record:Note}>('/api/erp/notas-produto',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chave_operacao:key(),dados:{venda_id:Number(sale!.id),modelo,...(natureza.trim()?{natureza_operacao:natureza.trim()}:{}),...(obs.trim()?{observacoes:obs.trim()}:{})}})})
   await run('emitir',out.record)
  }catch(e){fail(e,'Não foi possível criar a nota.');setBusy(false);await load()}
 }
 async function validate(){
  if(!sale)return
  setBusy(true);setError('');setIssues([]);setMessage('')
  try{
   const out=await json<{valida:boolean;pronta_para_emitir:boolean;certificado_configurado:boolean|null;avisos:string[];erros:Issue[];mensagem?:string}>('/api/erp/notas-produto/previa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({venda_id:Number(sale.id),modelo})})
   if(out.valida)setMessage(`O provedor conferiu a nota e não encontrou problemas.${out.certificado_configurado===false?' Falta enviar o certificado A1 no painel da Notaas para emitir.':''}${out.avisos.length?` Avisos: ${out.avisos.join(' ')}`:''}`)
   else{setError(out.mensagem??'O provedor encontrou problemas na nota.');setIssues(out.erros??[])}
  }catch(e){fail(e,'Não foi possível validar no provedor.')}finally{setBusy(false)}
 }

 const list=(items:Issue[],tone:'red'|'amber')=>items.length?<ul role={tone==='red'?'alert':undefined} className={`list-disc rounded-lg border py-2 pl-8 pr-3 text-sm ${tone==='red'?'border-red-200 bg-red-50 text-red-800':'border-amber-200 bg-amber-50 text-amber-900'}`}>
  {items.map((issue,i)=><li key={i}>{issue.mensagem}{issue.campo?<span className="text-xs text-gray-500"> ({issue.campo})</span>:null}</li>)}</ul>:null
 const errorsList=(preview?.issues??[]).filter(issue=>issue.gravidade!=='aviso'),warnings=(preview?.issues??[]).filter(issue=>issue.gravidade==='aviso')
 const noteCard=(note:Note,main:boolean)=><div key={note.id} className="space-y-2 rounded-lg border p-3 text-sm">
  <div className="flex flex-wrap items-center gap-2"><strong>{note.tipo==='nfce'?'NFC-e':'NF-e'}{note.numero?` nº ${note.numero}`:''}{note.serie?` · série ${note.serie}`:''}</strong>
   <ErpStatusBadge status={note.status} label={STATUS[note.status]??note.status}/><span className="text-gray-500">{money(note.valor_total)} · {note.ambiente==='producao'?'Produção':'Homologação'}</span></div>
  {note.chave_acesso&&<p className="break-all font-mono text-xs text-gray-600">Chave {note.chave_acesso}{note.protocolo?` · protocolo ${note.protocolo}`:''}</p>}
  {note.status==='falha'&&<p className="text-red-700">{note.erro_mensagem}</p>}{note.status==='falha'&&list(note.erros,'red')}
  {note.envio_incerto&&<p className="text-amber-800">O envio ficou sem resposta. Use &quot;Consultar&quot;: a consulta repete o mesmo pedido e nunca gera outra nota.</p>}
  {note.cancelamento_pendente&&<p className="text-amber-800">Cancelamento em processamento na SEFAZ.</p>}
  {note.correcoes.length>0&&<div><p className="font-medium">Cartas de correção</p><ul className="list-disc pl-5">{note.correcoes.map(item=><li key={item.sequencial}>
   #{item.sequencial}: {item.correcao} <a className="text-sky-700 underline" href={`/api/erp/notas-produto/${note.id}/xml-correcao?seq=${item.sequencial}`}>XML</a></li>)}</ul></div>}
  <div className="flex flex-wrap gap-2">
   {note.danfe_url&&<a className="inline-flex items-center gap-1 rounded border px-2 py-1 text-sky-700" href={note.danfe_url} target="_blank" rel="noreferrer"><FileText className="size-4"/>DANFE</a>}
   {note.xml_url&&<a className="inline-flex items-center gap-1 rounded border px-2 py-1 text-sky-700" href={note.xml_url}><FileCode className="size-4"/>XML</a>}
   {note.xml_cancelamento_url&&<a className="inline-flex items-center gap-1 rounded border px-2 py-1 text-sky-700" href={note.xml_cancelamento_url}><FileCode className="size-4"/>XML do cancelamento</a>}
   {main&&canManage&&<>
    {['rascunho','falha'].includes(note.status)&&!note.envio_incerto&&<Button size="sm" disabled={busy||!preview?.pronta} onClick={()=>void run('emitir',note)}>{note.status==='falha'?'Corrigi os dados, emitir de novo':'Emitir'}</Button>}
    {(note.status==='aguardando_retorno'||note.cancelamento_pendente||note.correcao_pendente)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void run('consultar',note)}><RefreshCw className="size-4"/>Consultar</Button>}
    {note.status==='emitida'&&!note.cancelamento_pendente&&note.tipo==='nfe'&&!note.correcao_pendente&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>{setText('');setAction({name:'corrigir',note})}}>Carta de correção</Button>}
    {note.status==='emitida'&&!note.cancelamento_pendente&&<Button size="sm" variant="outline" className="text-red-700" disabled={busy} onClick={()=>{setText('');setAction({name:'cancelar',note})}}>Cancelar nota</Button>}
    {note.status==='rascunho'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void run('excluir',note)}>Excluir rascunho</Button>}
   </>}
  </div></div>

 return <Dialog open={open} onOpenChange={next=>{if(!next&&!busy)onClose()}}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
  <DialogHeader><DialogTitle>{devolucao?`NF-e de devolução · ${devolucao.numero}`:`Nota fiscal de produto · venda ${sale?.numero}`}</DialogTitle></DialogHeader>
  {devolucao?<p className="text-sm text-gray-600">{devolucao.tipo==='devolucao_venda'?'NF-e de entrada (finalidade devolução) emitida pela empresa, citando a nota da venda.':'NF-e de saída para o fornecedor (finalidade devolução), citando a nota dele importada na compra.'}
   {preview?.destinatario?` Destinatário: ${preview.destinatario}.`:''}{preview?.referencias?.length?` Nota citada: ${preview.referencias.join(', ')}.`:''}</p>
  :<div className="flex flex-wrap items-end gap-3">
   <Label className="grid gap-2">Modelo<ErpChoice label="Modelo da nota" className="min-w-64" value={String(modelo)} disabled={busy} onChange={value=>setModelo(Number(value) as 55|65)} options={[['55','NF-e (modelo 55)'],['65','NFC-e (modelo 65, consumidor)']]}/></Label>
   {preview&&<p className="pb-2 text-sm text-gray-600">{preview.provedor==='simulador_local'?'Sem provedor real':preview.ambiente==='producao'?'Produção: a nota tem validade fiscal.':'Homologação: nota de teste, sem validade fiscal.'}{preview.interestadual?' · Operação interestadual (CFOP 6xxx).':''}</p>}
  </div>}
  {loading&&<p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Montando a nota…</p>}
  {message&&<p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{message}</p>}
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{list(issues,'red')}
  {preview&&!loading&&<>
   {current?noteCard(current,true):<>
    {list(errorsList,'red')}{list(warnings,'amber')}
    <table className="w-full text-sm"><thead><tr className="text-left text-gray-500"><th>Item</th><th>NCM</th><th>CFOP</th><th>{preview.itens.some(item=>item.csosn)?'CSOSN':'CST'}</th><th>IBS/CBS</th><th>Regra</th><th className="text-right">Qtd.</th><th className="text-right">Total</th></tr></thead>
     <tbody>{preview.itens.map((item,i)=><tr key={i} className="border-t"><td className="py-1">{item.descricao}</td><td>{item.ncm||'—'}</td><td>{item.cfop||'—'}</td><td>{item.csosn??item.cst??'—'}</td><td>{item.ibscbs?.cClassTrib||'—'}</td>
      <td className="text-xs text-gray-600">{[item.regra,item.st?`ST ${money(item.st)}`:'',item.ipi?`IPI ${money(item.ipi)}`:'',item.difal?'DIFAL':''].filter(Boolean).join(' · ')||'Cadastro'}</td>
      <td className="text-right">{item.quantidade}</td><td className="text-right">{money(item.valor_total)}</td></tr>)}</tbody></table>
    <p className="text-right text-sm">Produtos {money(preview.totais.produtos)} · Frete {money(preview.totais.frete)}{preview.totais.impostos?` · ST e IPI ${money(preview.totais.impostos)}`:''} · <strong>Total {money(preview.totais.total)}</strong></p>
    {canManage&&<div className="grid gap-3 sm:grid-cols-2">
     {!devolucao&&<Label>Natureza da operação<Input className="mt-2" maxLength={60} placeholder={preview.natureza_operacao} value={natureza} onChange={e=>setNatureza(e.target.value)}/></Label>}
     <Label>Informações complementares<Input className="mt-2" maxLength={2000} value={obs} onChange={e=>setObs(e.target.value)}/></Label>
    </div>}
    {canManage&&<div className="flex flex-wrap justify-end gap-2">
     {!devolucao&&<Button variant="outline" disabled={busy||preview.provedor==='simulador_local'} onClick={()=>void validate()}>Validar no provedor</Button>}
     <Button disabled={busy||!preview.pronta} onClick={()=>void create()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}{devolucao?'Emitir NF-e de devolução':`Emitir ${modelo===65?'NFC-e':'NF-e'}`}</Button>
    </div>}
   </>}
   {history.length>0&&<div className="space-y-2"><p className="text-sm font-medium text-gray-700">{devolucao?'Outras notas desta devolução':'Outras notas desta venda'}</p>{history.map(note=>noteCard(note,false))}</div>}
  </>}
  <Dialog open={!!action} onOpenChange={open=>{if(!open&&!busy)setAction(null)}}><DialogContent>
   <DialogHeader><DialogTitle>{action?.name==='cancelar'?'Cancelar nota':'Carta de correção'}</DialogTitle></DialogHeader>
   <p className="text-sm text-gray-600">{action?.name==='cancelar'?'O cancelamento vai à SEFAZ (em geral até 24 horas depois da autorização). A nota continua válida até a confirmação.'
    :'A carta corrige dados que não mudam valores, impostos, quantidades, datas nem as partes. Vale a última carta enviada.'}</p>
   <Label>{action?.name==='cancelar'?'Justificativa (mínimo 15 caracteres)':'Texto da correção (15 a 1.000 caracteres)'}
    <textarea className="mt-2 min-h-24 w-full rounded border px-3 py-2" maxLength={action?.name==='cancelar'?255:1000} value={text} onChange={e=>setText(e.target.value)}/></Label>
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   <Button disabled={busy||text.trim().length<15} onClick={()=>action&&void run(action.name,action.note,action.name==='cancelar'?{motivo:text.trim()}:{correcao:text.trim()})}>Confirmar</Button>
  </DialogContent></Dialog>
 </DialogContent></Dialog>
}
