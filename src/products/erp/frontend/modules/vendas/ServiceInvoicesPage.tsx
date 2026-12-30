'use client'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpMonthField, ErpRowActions, ErpSearchField, monthBounds } from '@/products/erp/frontend/components/ErpListControls'
import { ErpListPagination } from '@/products/erp/frontend/components/ErpListPagination'
import { erpClientMonthStart } from '@/products/erp/frontend/services/erpTimeZone'
import { noteStatusLabel, noteStatusTone } from '@/products/erp/shared/saleNotes'
import { saleRoute, saleSummaryRoute } from './salesRoutes'
import { useRouter } from 'next/navigation'
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormTotals, ErpFullForm, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm';
import { listKpiCards, type KpiValues } from '@/products/erp/shared/listKpis'
import {useCallback,useEffect,useRef,useState} from 'react'
import Link from 'next/link'
import {FileText,FileCode,Plus,Trash2,Loader2} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/products/erp/frontend/components/FormDialog'
import {Table,TableHeader,TableBody,TableHead,TableRow,TableCell} from '@/components/ui/table'
import {ErpWorkspaceHeader,ErpKpiCards,ErpStatusBadge} from '../../components/ErpWorkspaceChrome'
import {parseErpResponse,ErpRequestError} from '../../services/erpProfessionalClient'
import {ErpChoice} from '../../components/ErpChoice'
import {serviceInvoiceInputSchema,serviceInvoiceTotals,SIMULATION_NOTICE,type ServiceInvoiceInput} from '../../../shared/serviceInvoiceContracts'

type Note={id:string;venda_id?:string|number|null;venda_numero?:string|null;numero:string;cliente:string;status:string;versao:number;valor_total:number;data_competencia:string;erro_mensagem?:string;pdf_url:string|null
 modo_operacao?:'simulacao'|'real';ambiente?:string;envio_incerto?:boolean;pelo_governo?:boolean;rota_emissao?:{destino?:string;motivo?:string}|null;cancelamento_pendente?:boolean;cancelamento_mensagem?:string|null
 numero_dps?:string;serie_dps?:string;chave_acesso?:string|null;codigo_verificacao?:string|null;protocolo?:string|null;xml_url?:string|null
 retencoes?:{iss:number;federais:number;total:number}|null;resposta_provedor?:{erros?:FieldIssue[]}}
type FieldIssue={campo:string;mensagem:string}
// O número só identifica a nota depois de autorizada; antes disso é um código interno de rascunho.
const noteLabel=(note:{numero:string;status:string})=>['emitida','cancelada'].includes(note.status)||/^\d+$/.test(String(note.numero))?note.numero:note.status==='aguardando_retorno'?'Aguardando retorno':'Rascunho'
// Dados fiscais da empresa: aqui só o que a nota usa; o cadastro completo fica em Configurações › Fiscal e certificado.
type Fiscal={endereco_codigo_municipio:string;aliquota_iss_padrao:number|null;regime_tributario?:string|null}
const FISCAL_SETTINGS='/erp/vendas/dados-fiscais'
const FEDERAL=[['irrf','IRRF'],['inss','INSS'],['pis','PIS'],['cofins','COFINS'],['csll','CSLL']] as const
const REASONS=[['1','1 - Erro na emissão'],['2','2 - Serviço não prestado'],['9','9 - Outros']] as const
// Erros por campo do leiaute (vêm do servidor como details.campos).
const issuesOf=(error:unknown)=>error instanceof ErpRequestError&&Array.isArray((error.details as {campos?:unknown})?.campos)?(error.details as {campos:FieldIssue[]}).campos:[]
type Details={record:Note;input:ServiceInvoiceInput;items:Record<string,unknown>[];totals:Record<string,unknown>;events:Record<string,unknown>[]}
type Option={id:string;nome:string;preco?:number}
const money=(x:unknown)=>Number(x||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/Fortaleza'})
const empty=(fiscal?:Fiscal|null):ServiceInvoiceInput=>({cliente_id:0,data_competencia:today(),codigo_municipio_prestacao:fiscal?.endereco_codigo_municipio||'',modelo_emissao:'nfse_nacional',itens:[],
 aliquota_iss:fiscal?.regime_tributario==='mei'?0:Number(fiscal?.aliquota_iss_padrao||0),iss_retido:false,retencoes_federais:{},observacoes:''})
async function json<T>(url:string,init?:RequestInit){return parseErpResponse<T>(await fetch(url,{cache:'no-store',...init}))}
export function ServiceInvoicesPage(){
 const [records,setRecords]=useState<Note[]>([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState(''),[month,setMonth]=useState(()=>erpClientMonthStart())
 const router=useRouter()
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [form,setForm]=useState<ServiceInvoiceInput>(empty),[editor,setEditor]=useState(false),[editing,setEditing]=useState<Note|null>(null),[review,setReview]=useState(false)
 const [detail,setDetail]=useState<Details|null>(null),[customers,setCustomers]=useState<Option[]>([]),[services,setServices]=useState<Option[]>([])
 const [mode,setMode]=useState<{modo:'simulacao'|'real';ambiente:string}>({modo:'simulacao',ambiente:'homologacao'})
 const [validation,setValidation]=useState<{valida:boolean;pronta_para_emitir:boolean;certificado_configurado:boolean|null;municipio?:{nome:string}|null;sistema?:string|null;iss_estimado?:number|null;avisos:string[];erros:FieldIssue[];mensagem?:string}|null>(null)
 const [selectedService,setSelectedService]=useState(''),[action,setAction]=useState<{note:Note;name:'simular'|'emitir'|'consultar'|'cancelar'|'excluir'}|null>(null),[scenario,setScenario]=useState('sucesso'),[reason,setReason]=useState('')
 const [codeReason,setCodeReason]=useState('1'),[issues,setIssues]=useState<FieldIssue[]>([]),[fiscal,setFiscal]=useState<Fiscal|null>(null)
 const pending=useRef<{payload:string;key:string}|null>(null)
 // Local da prestação sugerido pelo cadastro do cliente (ou da empresa); o código IBGE só aparece se a pessoa quiser trocar.
 const [place,setPlace]=useState<{codigo:string;nome:string;uf:string;origem:'cliente'|'empresa'}|null>(null),[placeEdit,setPlaceEdit]=useState(false),[hints,setHints]=useState<string[]>([])
 async function chooseCustomer(id:number){
  setForm(current=>({...current,cliente_id:id}));setHints([]);setPlaceEdit(false)
  if(!id){setPlace(null);return}
  try{const data=await json<{municipio:{codigo:string;nome:string;uf:string;origem:'cliente'|'empresa'}|null;aliquota_iss:number|null;avisos:string[]}>('/api/erp/notas-servico/sugestao?cliente_id='+id)
   setPlace(data.municipio);setHints(data.avisos)
   setForm(current=>current.cliente_id!==id?current:{...current,...(data.municipio?{codigo_municipio_prestacao:data.municipio.codigo}:{}),...(!current.aliquota_iss&&data.aliquota_iss?{aliquota_iss:data.aliquota_iss}:{})})
  }catch{setPlace(null);setPlaceEdit(true)}
 }
 const fail=(e:unknown,fallback:string)=>{setError(e instanceof Error?e.message:fallback);setIssues(issuesOf(e))}
 const loadFiscal=useCallback(async()=>{const data=await json<{record:Fiscal|null}>('/api/erp/notas-servico/configuracao');setFiscal(data.record);return data.record},[])
 useEffect(()=>{void loadFiscal().catch(()=>undefined)},[loadFiscal])
 const [kpi,setKpi]=useState('todos'),[kpis,setKpis]=useState<KpiValues|null>(null)
 const load=useCallback(async()=>{
  setLoading(true)
  try{const p=new URLSearchParams({pagina:String(page),por_pagina:'20'});const range=monthBounds(month);p.set('inicio',range.start);p.set('fim',range.end);if(query)p.set('busca',query);if(kpi!=='todos')p.set('kpi',kpi)
   const data=await json<{records:Note[];total:number;kpis?:KpiValues;modo_operacao?:'simulacao'|'real';ambiente?:string}>('/api/erp/notas-servico?'+p);setRecords(data.records);setTotal(data.total);setKpis(data.kpis??null);setError('')
   setMode({modo:data.modo_operacao==='real'?'real':'simulacao',ambiente:data.ambiente??'homologacao'})
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível carregar as notas.')}finally{setLoading(false)}
 },[page,query,month,kpi])
 useEffect(()=>{const timer=setTimeout(()=>void load(),200);return()=>clearTimeout(timer)},[load])
 // O QR do PDF abre a nota específica; a API mantém o isolamento da empresa selecionada.
 useEffect(()=>{
  const id=new URLSearchParams(window.location.search).get('nota_id');if(!id||!/^[1-9]\d*$/.test(id))return
  let active=true
  void json<Details>('/api/erp/notas-servico/'+id).then(data=>{if(active)setDetail(data)}).catch(()=>{if(active)setError('Não foi possível abrir a nota. Confira se a empresa correta está selecionada e se você tem acesso.')})
  return()=>{active=false}
 },[])
 async function catalogs(){
  const [clients,items]=await Promise.all([json<{records:Option[]}>('/api/erp/clientes?pageSize=100'),json<{records:Option[]}>('/api/erp/servicos?pageSize=100')]);setCustomers(clients.records);setServices(items.records)
 }
 async function openEditor(note?:Note){
  setError('');setBusy(true);pending.current=null
  try{await catalogs();const config=fiscal||await loadFiscal().catch(()=>null);setEditing(note||null);setPlace(null);setHints([]);setPlaceEdit(false);if(note){const data=await json<Details>('/api/erp/notas-servico/'+note.id);setForm({...data.input,retencoes_federais:data.input.retencoes_federais||{}});setEditing(data.record)}else setForm(empty(config));setReview(false);setIssues([]);setEditor(true)}catch(e){fail(e,'Não foi possível abrir o formulário.')}finally{setBusy(false)}
 }
 function addService(){const item=services.find(s=>s.id===selectedService);if(!item)return;setForm(current=>({...current,itens:[...current.itens,{tipo:'servico',item_id:Number(item.id),descricao:item.nome,quantidade:1,valor_unitario:Number(item.preco||0),desconto:0}]}));setSelectedService('')}
 async function mutate(url:string,method:string,data:Record<string,unknown>){
  const signature=JSON.stringify({url,method,data})
  if(pending.current?.payload!==signature)pending.current={payload:signature,key:crypto.randomUUID()}
  return json<{record:Note}>(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,chave_operacao:pending.current.key})})
 }
 async function save(){
  setBusy(true);setError('')
  try{const data=serviceInvoiceInputSchema.parse(form),result=await mutate('/api/erp/notas-servico'+(editing?'/'+editing.id:''),editing?'PATCH':'POST',{dados:data,...(editing?{versao:editing.versao}:{})});pending.current=null;setEditor(false);setMessage(mode.modo==='real'?'Rascunho salvo. A nota só vai à prefeitura quando você emitir.':'Rascunho simulado salvo. Nenhuma nota real foi emitida.');await load();setDetail(await json<Details>('/api/erp/notas-servico/'+result.record.id))}catch(e){fail(e,'Não foi possível salvar.')}finally{setBusy(false)}
 }
 async function confirmAction(){
  if(!action)return;setBusy(true);setError('');setIssues([])
  try{const result=await mutate(`/api/erp/notas-servico/${action.note.id}/${action.name}`,'POST',{versao:action.note.versao,...(action.name==='simular'?{cenario:scenario}:{}),...(['cancelar','excluir'].includes(action.name)?{motivo:reason}:{}),...(action.name==='cancelar'?{codigo_motivo:codeReason}:{})})
   pending.current=null;setAction(null);setValidation(null);await load()
   const status=(result.record as Note).status
   const real=(result.record as Note).modo_operacao==='real',record=result.record as Note
   setMessage(action.name==='excluir'?'Rascunho excluído.'
    :real?(action.name==='cancelar'&&record.cancelamento_pendente?'Cancelamento enviado ao governo. A nota continua emitida até a confirmação.'
     :status==='emitida'?'NFS-e autorizada. O XML e o PDF já estão na nota.':status==='cancelada'?'Cancelamento confirmado.'
     :status==='falha'?'O governo recusou a nota. Veja os erros nos detalhes, corrija e emita de novo.'
     :record.envio_incerto?'Sem resposta do governo. A nota será consultada automaticamente; não emita de novo.':'Nota enviada ao governo. O resultado chega em instantes (ou use "Consultar").')
    :status==='emitida'?'NFS-e autorizada na simulação (homologação). Nenhuma nota real foi emitida.':status==='falha'?'O provedor simulado rejeitou o DPS. Veja os erros por campo nos detalhes.':status==='aguardando_retorno'?'DPS recebido pelo provedor simulado; consulte o resultado em seguida.':'Operação simulada concluída.')
   if(action.name!=='excluir')setDetail(await json<Details>('/api/erp/notas-servico/'+result.record.id));else setDetail(null)}catch(e){fail(e,'Não foi possível concluir.')}finally{setBusy(false)}
 }
 async function show(note:Note){setValidation(null);try{setDetail(await json<Details>('/api/erp/notas-servico/'+note.id))}catch(e){setError(e instanceof Error?e.message:'Não foi possível consultar.')}}
 async function validateAtProvider(note:Note){
  setBusy(true);setError('');setValidation(null)
  try{setValidation(await json(`/api/erp/notas-servico/${note.id}/validar-provedor`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}))}
  catch(e){fail(e,'Não foi possível conferir a nota.')}finally{setBusy(false)}
 }
 function prepare(note:Note,name:NonNullable<typeof action>['name']){pending.current=null;setAction({note,name});setScenario('sucesso');setReason('');setCodeReason('1');setError('');setIssues([])}
 const federal=(key:typeof FEDERAL[number][0],value:string)=>setForm(current=>({...current,retencoes_federais:{...(current.retencoes_federais||{}),[key]:value?Number(value):undefined}}))
 const issueList=issues.length?<ul role="alert" className="list-disc rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-800">{issues.map((issue,i)=><li key={i}><code className="text-xs">{issue.campo}</code> — {issue.mensagem}</li>)}</ul>:null
 // MEI recolhe o ISS no DAS: a nota não destaca ISS (o servidor também zera ao salvar).
 const mei=fiscal?.regime_tributario==='mei'
 let totals:ReturnType<typeof serviceInvoiceTotals>|null=null;try{totals=serviceInvoiceTotals(mei?{...form,aliquota_iss:0,iss_retido:false}:form)}catch{}
 const change=<K extends keyof ServiceInvoiceInput>(key:K,value:ServiceInvoiceInput[K])=>setForm(current=>({...current,[key]:value}))
 const realNote=(editing?.modo_operacao??mode.modo)==='real'
 function reviewNote(){
  try{serviceInvoiceInputSchema.parse(form);setReview(true);setError('')}
  catch{const falta=[!form.cliente_id&&'o cliente',!form.data_competencia&&'a competência',!/^\d{7}$/.test(String(form.codigo_municipio_prestacao||''))&&'o local da prestação (cadastre o endereço do cliente ou o município da empresa)',!form.itens?.length&&'ao menos um serviço'].filter(Boolean);setError(falta.length?'Informe '+falta.join(', ')+'.':'Confira os serviços (descrição, quantidade e valor) antes de revisar.')}
 }
 return <div className="flex min-h-full min-w-0 flex-col bg-white">
  <ErpWorkspaceHeader section="Notas fiscais" title="Notas fiscais de serviço" menuItems={[{label:'Atualizar dados',onSelect:()=>void load()},{label:'Configurar notas fiscais',onSelect:()=>router.push('/configuracoes?secao=notas')}]}/>
  <ErpActionBar actions={[{label:'Nova venda',primary:true,icon:<Plus className="size-4"/>,onClick:()=>router.push(`${saleRoute('venda')}?novo=venda`)},{label:mode.modo==='real'?'Nova nota':'Nova nota simulada',icon:<Plus className="size-4"/>,disabled:busy,onClick:()=>void openEditor()}]}/>
  {mode.modo==='real'?<div className={`border-y px-5 py-3 text-sm md:px-8 lg:px-10 ${mode.ambiente==='producao'?'border-emerald-200 bg-emerald-50 text-emerald-900':'border-sky-200 bg-sky-50 text-sky-900'}`}>{mode.ambiente==='producao'?'Emissão real em produção: as notas novas têm validade fiscal e vão à prefeitura.':'Emissão real em homologação: as notas novas vão ao ambiente de teste da prefeitura, sem validade fiscal.'} Notas criadas antes continuam no modo em que nasceram.</div>
  :<div className="border-y border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900 md:px-8 lg:px-10">{SIMULATION_NOTICE}. O DPS é montado e validado como no padrão NFS-e Nacional (ambiente de homologação), sem transmissão externa. <Link href={FISCAL_SETTINGS} className="font-medium underline">Ligar emissão real →</Link></div>}
  {!fiscal&&!loading&&<p className="mx-5 mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Cadastre os dados fiscais da empresa (CNPJ, inscrição municipal, regime e município) para emitir: eles entram como prestador no DPS. <Link href={FISCAL_SETTINGS} className="font-medium underline">Abrir Fiscal e certificado →</Link></p>}
  {!editor&&!action&&issueList}
  {error&&!editor&&<p role="alert" className="m-5 rounded-lg border border-red-200 p-3 text-red-700">{error}</p>}
  {message&&<p role="status" className="px-5 py-3 text-sm">{message}</p>}
  <ErpFilterBar><ErpMonthField month={month} label="Competência" onChange={value=>{setMonth(value);setPage(1)}}/><ErpSearchField value={query} onChange={value=>{setQuery(value);setPage(1)}} placeholder="Número, venda ou cliente"/></ErpFilterBar>
  <ErpKpiCards loading={!kpis} activeId={kpi} onSelect={id=>{setKpi(id);setPage(1)}} cards={listKpiCards('notas',kpis).map(card=>({...card,value:money(card.amount)}))}/>
  <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table mt-3 min-w-[960px] border-b border-[#e7e7e4]"><TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Competência</TableHead><TableHead>Número</TableHead><TableHead>Venda</TableHead><TableHead className="erp-table-identity-heading">Cliente</TableHead><TableHead className="text-right">Valor (R$)</TableHead><TableHead>Situação</TableHead><TableHead className="erp-col-actions w-32"/></TableRow></TableHeader><TableBody>
   {loading?<TableRow><TableCell colSpan={7}><Loader2 className="mx-auto my-10 size-5 animate-spin"/></TableCell></TableRow>:records.length?records.map(note=><TableRow key={note.id} className={note.status==='falha'?'erp-row-failed':undefined}><TableCell className="whitespace-nowrap">{String(note.data_competencia).slice(0,10).split('-').reverse().join('/')}</TableCell>
    <TableCell><div className="whitespace-nowrap font-medium">NFS-e {['emitida','cancelada'].includes(note.status)?note.numero:''}</div>{note.modo_operacao!=='real'?<div className="text-xs text-gray-500">Simulada, sem validade fiscal</div>:note.ambiente==='homologacao'?<div className="text-xs text-gray-500">Homologação</div>:null}</TableCell>
    <TableCell>{note.venda_id?<button type="button" className="erp-linkbtn whitespace-nowrap" onClick={()=>router.push(saleSummaryRoute(String(note.venda_id)))}>{note.venda_numero??note.venda_id}</button>:<span className="text-[#aaa]">—</span>}</TableCell><TableCell>{note.cliente}</TableCell><TableCell className="text-right font-medium tabular-nums">{money(note.valor_total)}</TableCell>
    <TableCell><ErpStatusBadge status={note.status} label={noteStatusLabel(note.status)} tone={noteStatusTone(note.status)}/>{note.status==='falha'&&note.erro_mensagem?<p className="mt-1 max-w-[320px] text-[12px] leading-4 text-[#b3382f]">{note.erro_mensagem}</p>:null}</TableCell>
    <TableCell className="erp-col-actions text-right"><ErpRowActions items={[{label:'Abrir nota',onClick:()=>void show(note)},Boolean(note.venda_id)&&{label:'Abrir venda',onClick:()=>router.push(saleSummaryRoute(String(note.venda_id)))},Boolean(note.pdf_url&&['emitida','cancelada'].includes(note.status))&&{label:'Baixar PDF',onClick:()=>{window.open(note.pdf_url!,'_blank','noopener')}},Boolean(note.xml_url)&&{label:'Baixar XML',onClick:()=>{window.open(note.xml_url!,'_blank','noopener')}}]}/></TableCell></TableRow>):<TableRow><TableCell colSpan={7}><ErpEmptyState title="Nenhuma nota neste mês" description="Mude o mês ou os filtros."/></TableCell></TableRow>}
  </TableBody></Table></div>
  <ErpListPagination page={page} count={records.length} total={total} hasMore={page*20<total} loading={loading} onPage={setPage}/>
  <ErpFullForm open={editor} onOpenChange={setEditor} saving={busy} error={error} enterSaves={false}
   title={realNote?(review?'Revisar nota':editing?'Editar rascunho':'Nova nota de serviço'):(review?'Revisar nota simulada':editing?'Editar rascunho':'Nova nota de serviço simulada')}
   cancelLabel={review?'Ajustar':'Cancelar'} onCancel={review?()=>setReview(false):undefined}
   saveLabel={review?(realNote?'Salvar rascunho':'Confirmar rascunho simulado'):'Revisar nota'} onSubmit={review?save:reviewNote}>
   {realNote?<p className="rounded border border-sky-200 bg-sky-50 p-3 text-sm">{(editing?.ambiente??mode.ambiente)==='producao'?'Produção: depois de emitida, a nota tem validade fiscal.':'Homologação: nota de teste, sem validade fiscal.'} Salvar só guarda o rascunho; a nota vai à prefeitura quando você emitir.</p>
    :<p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">{SIMULATION_NOTICE}</p>}
   <fieldset disabled={review||busy} className="grid min-w-0 gap-4">
    <ErpFormSection title="Dados da nota">
     <ErpFormGrid cols={4}>
      <ErpFormField label="Cliente" required span={2}><ErpChoice label="Cliente" value={form.cliente_id?String(form.cliente_id):''} onChange={value=>void chooseCustomer(Number(value))} options={customers.map(c=>[String(c.id),c.nome] as [string,string])}/></ErpFormField>
      <ErpFormField label="Competência" required><input type="date" className="erp-field" value={form.data_competencia} onChange={e=>change('data_competencia',e.target.value)}/></ErpFormField>
      <ErpFormField label="Venda vinculada (opcional)"><input type="number" min={1} className="erp-field" value={form.venda_id||''} onChange={e=>change('venda_id',e.target.value?Number(e.target.value):undefined)}/></ErpFormField>
      {placeEdit||(!place&&!/^\d{7}$/.test(String(form.codigo_municipio_prestacao||'')))?<ErpFormField label="Código IBGE do município de prestação" span={2}><input className="erp-field" value={form.codigo_municipio_prestacao} maxLength={7} inputMode="numeric" placeholder="7 dígitos" onChange={e=>change('codigo_municipio_prestacao',e.target.value.replace(/\D/g,''))}/></ErpFormField>
       :<ErpFormField label="Local da prestação" span={2}><div className="flex h-10 items-center justify-between gap-2 rounded-md border border-[#c9ced4] bg-[#f1f4f8] px-3 text-[14px]"><span className="truncate">{place&&place.codigo===form.codigo_municipio_prestacao?`${place.nome||'Município'}${place.uf?'/'+place.uf:''}`:`Município ${form.codigo_municipio_prestacao}`}{place?.origem==='empresa'&&place.codigo===form.codigo_municipio_prestacao?' (da empresa)':''}</span><button type="button" className="erp-linkbtn shrink-0 text-[13px]" onClick={()=>setPlaceEdit(true)}>Alterar</button></div></ErpFormField>}
      <ErpFormField label="Modelo" span={2}><ErpChoice label="Modelo" value={form.modelo_emissao??'nfse_nacional'} onChange={value=>change('modelo_emissao',value as 'nfse_nacional')} options={[['nfse_nacional','NFS-e Nacional'],['nfse_municipal','NFS-e Municipal']]}/></ErpFormField>
     </ErpFormGrid>
     {hints.length>0&&<ul className="mt-4 grid gap-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{hints.map((hint,i)=><li key={i}>{hint}</li>)}</ul>}
    </ErpFormSection>
    <ErpFormSection title="Serviços">
     <div className="flex gap-2"><div className="min-w-0 max-w-xl flex-1"><ErpChoice label="Adicionar serviço" value={selectedService} onChange={setSelectedService} emptyLabel="Selecione um serviço" options={services.map(s=>[String(s.id),s.nome] as [string,string])}/></div><button type="button" className="erp-fullform-cancel" onClick={addService}>Adicionar</button></div>
     {form.itens.length?<div className="mt-4 overflow-x-auto"><table className="erp-items-table min-w-[760px]"><thead><tr><th>Descrição</th><th className="w-[120px]">Quantidade</th><th className="w-[150px]">Valor unitário</th><th className="w-[130px]">Desconto (R$)</th><th className="w-10"/></tr></thead>
      <tbody>{form.itens.map((item,index)=>{const set=(patch:Partial<typeof item>)=>change('itens',form.itens.map((i,j)=>j===index?{...i,...patch}:i));return <tr key={index}>
       <td><input aria-label="Descrição" className="erp-field" value={item.descricao} onChange={e=>set({descricao:e.target.value})}/></td>
       <td><ErpMoneyInput aria-label="Quantidade" className="erp-field text-right" value={item.quantidade||0} onValue={v=>set({quantidade:Number(v)})}/></td>
       <td><ErpMoneyInput aria-label="Valor unitário" className="erp-field text-right" value={item.valor_unitario||0} onValue={v=>set({valor_unitario:Number(v)})}/></td>
       <td><ErpMoneyInput aria-label="Desconto" className="erp-field text-right" value={item.desconto||0} onValue={v=>set({desconto:Number(v)})}/></td>
       <td><button type="button" className="mt-2.5 text-[#5f6670]" aria-label={'Remover serviço '+(index+1)} onClick={()=>change('itens',form.itens.filter((_,j)=>j!==index))}><Trash2 className="size-4"/></button></td></tr>})}</tbody></table></div>:null}
    </ErpFormSection>
    <ErpFormSection title="Impostos">
     {mei?<p className="text-[14px] text-[#5f6670]">MEI: a nota não destaca ISS. O imposto já está no DAS mensal.</p>:<ErpFormGrid cols={4}>
      <ErpFormField label="Alíquota de ISS (%)"><ErpMoneyInput aria-label="Alíquota de ISS (%)" className="erp-field text-right" value={form.aliquota_iss} onValue={v=>change('aliquota_iss',Number(v))}/></ErpFormField>
      <label className="flex items-center gap-2 self-end pb-2.5 text-[14px] md:col-span-3"><input type="checkbox" checked={form.iss_retido} onChange={e=>change('iss_retido',e.target.checked)}/>ISS retido pelo tomador (só pessoa jurídica)</label></ErpFormGrid>}
     <p className="mb-2 mt-4 text-[14px] font-medium">Retenções federais (% sobre os serviços, tomador PJ)</p>
     <div className="grid gap-3 sm:grid-cols-5">{FEDERAL.map(([key,label])=><ErpFormField key={key} label={label}><ErpMoneyInput aria-label={label} className="erp-field text-right" value={form.retencoes_federais?.[key]??''} onValue={v=>federal(key,v)}/></ErpFormField>)}</div>
    </ErpFormSection>
    <ErpFormSection title="Observações"><ErpFormField label="Texto que sai na nota"><input className="erp-field" value={form.observacoes} onChange={e=>change('observacoes',e.target.value)}/></ErpFormField></ErpFormSection>
   </fieldset>
   {totals&&<ErpFormTotals title="Total da nota" items={[{label:'Total',value:money(totals.total)},{label:'ISS',value:mei?'No DAS':money(totals.valor_iss)},{label:'Retido (ISS + federais)',value:money(totals.retencao_iss+totals.retencao_federal)},{label:'Líquido a receber',value:money(totals.valor_liquido),tone:'strong'}]}/>}
   {issueList}
  </ErpFullForm>
  <Dialog open={!!detail} onOpenChange={v=>{if(!v)setDetail(null)}}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>{detail?noteLabel(detail.record):''} · Nota de serviço</DialogTitle></DialogHeader>{detail&&<>{detail.record.modo_operacao==='real'?(detail.record.ambiente==='homologacao'?<p className="rounded border border-sky-200 bg-sky-50 p-3 text-sm">Homologação: nota de teste, sem validade fiscal.</p>:null)
   :<p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">{SIMULATION_NOTICE}</p>}
   {detail.record.modo_operacao==='real'&&detail.record.rota_emissao?.motivo?<p className="rounded border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">{detail.record.rota_emissao.motivo}</p>:null}
   {detail.record.envio_incerto&&<p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">O governo não respondeu ao envio. A nota é consultada automaticamente; não emita de novo.</p>}
   {detail.record.cancelamento_pendente&&<p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">Cancelamento em andamento no governo. A nota continua válida até a confirmação.</p>}
   {!detail.record.cancelamento_pendente&&detail.record.cancelamento_mensagem&&<p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{detail.record.cancelamento_mensagem}</p>}<p>{detail.record.cliente} · <ErpStatusBadge status={detail.record.status} label={noteStatusLabel(detail.record.status)} tone={noteStatusTone(detail.record.status)}/></p><p>Total: <strong>{money(detail.record.valor_total)}</strong> · Líquido: {money(detail.totals.valor_liquido)}{detail.record.retencoes?.total?<> · Retido: {money(detail.record.retencoes.total)}</>:null}</p>
   {detail.record.numero_dps&&/^\d+$/.test(detail.record.numero_dps)&&<dl className="grid gap-x-4 gap-y-1 rounded-lg border p-3 text-sm sm:grid-cols-2"><dt className="text-gray-500">DPS</dt><dd>{detail.record.numero_dps} · série {detail.record.serie_dps}</dd>
    {detail.record.protocolo&&<><dt className="text-gray-500">Protocolo</dt><dd className="break-all">{detail.record.protocolo}</dd></>}
    {detail.record.chave_acesso&&<><dt className="text-gray-500">Chave de acesso</dt><dd className="break-all font-mono text-xs">{detail.record.chave_acesso}</dd>{detail.record.codigo_verificacao&&<><dt className="text-gray-500">Código de verificação</dt><dd>{detail.record.codigo_verificacao}</dd></>}</>}</dl>}
   {detail.record.erro_mensagem&&<p className="text-red-700">{detail.record.erro_mensagem}</p>}
   {detail.record.resposta_provedor?.erros?.length?<ul className="list-disc rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-800">{detail.record.resposta_provedor.erros.map((issue,i)=><li key={i}><code className="text-xs">{issue.campo}</code> — {issue.mensagem}</li>)}</ul>:null}<div className="grid gap-2">{detail.items.map((item,i)=><div key={i} className="border-b py-2"><p>{String(item.descricao)}</p><p className="text-sm text-gray-500">{Number(item.quantidade).toLocaleString('pt-BR')} × {money(item.valor_unitario)} · {money(item.valor_total)}</p></div>)}</div>{validation&&['rascunho','falha'].includes(detail.record.status)&&<div role="status" className={`grid gap-1 rounded-lg border p-3 text-sm ${validation.pronta_para_emitir?'border-emerald-200 bg-emerald-50 text-emerald-900':validation.valida?'border-amber-200 bg-amber-50 text-amber-900':'border-red-200 bg-red-50 text-red-800'}`}>
    <p><strong>{validation.pronta_para_emitir?'Pronta para emitir.':validation.valida?'Dados válidos, mas ainda não dá para emitir.':'A nota tem problemas a corrigir.'}</strong>{validation.municipio?.nome?` ${validation.municipio.nome}${validation.sistema?` (${validation.sistema})`:''}.`:''}{validation.iss_estimado!=null?` ISS estimado: ${money(validation.iss_estimado)}.`:''}</p>
    {validation.certificado_configurado===false&&<p>Falta o certificado digital A1 em Configurações › Fiscal e certificado.</p>}
    {validation.mensagem&&!validation.valida&&<p>{validation.mensagem}</p>}
    {[...validation.avisos.map(a=>({campo:'',mensagem:a})),...validation.erros].map((issue,i)=><p key={i}>{issue.campo?<code className="text-xs">{issue.campo}</code>:null} {issue.mensagem}</p>)}</div>}
   <div className="flex flex-wrap gap-2">{detail.record.pdf_url&&<Button variant="outline" asChild><a href={detail.record.pdf_url} target="_blank" rel="noopener noreferrer"><FileText className="size-4"/>{detail.record.modo_operacao==='real'?'DANFSe':'DANFSe (simulação)'}</a></Button>}{detail.record.xml_url&&<Button variant="outline" asChild><a href={detail.record.xml_url} download><FileCode className="size-4"/>XML</a></Button>}
   {(detail.record.status==='rascunho'||(detail.record.modo_operacao==='real'&&detail.record.status==='falha'&&!detail.record.envio_incerto))&&<Button variant="outline" onClick={()=>{const note=detail.record;setDetail(null);void openEditor(note)}}>Editar</Button>}
   {detail.record.modo_operacao==='real'?<>
    {['rascunho','falha'].includes(detail.record.status)&&!detail.record.envio_incerto&&<Button variant="outline" disabled={busy} onClick={()=>void validateAtProvider(detail.record)}>Conferir antes de emitir</Button>}
    {['rascunho','falha'].includes(detail.record.status)&&!detail.record.envio_incerto&&<Button onClick={()=>prepare(detail.record,'emitir')}>Emitir nota</Button>}
    {(detail.record.status==='aguardando_retorno'||detail.record.cancelamento_pendente)&&<Button onClick={()=>prepare(detail.record,'consultar')}>Consultar no governo</Button>}
    {detail.record.status==='emitida'&&!detail.record.cancelamento_pendente&&<Button variant="outline" onClick={()=>prepare(detail.record,'cancelar')}>Cancelar nota</Button>}
   </>:<>
    {['rascunho','falha'].includes(detail.record.status)&&<Button onClick={()=>prepare(detail.record,'simular')}>Emitir simulação</Button>}{detail.record.status==='aguardando_retorno'&&<Button onClick={()=>prepare(detail.record,'consultar')}>Consultar resultado simulado</Button>}{detail.record.status==='emitida'&&<Button variant="outline" onClick={()=>prepare(detail.record,'cancelar')}>Cancelar simulação</Button>}
   </>}
   {detail.record.status==='rascunho'&&<Button variant="outline" onClick={()=>prepare(detail.record,'excluir')}>Excluir rascunho</Button>}</div><h3 className="font-medium">Histórico</h3>{detail.events.map((event,i)=><p key={i} className="text-sm text-gray-600">{eventLabel(event.evento)} · {eventLabel(event.status_novo)}</p>)}</>}</DialogContent></Dialog>
  <Dialog open={!!action} onOpenChange={v=>{if(!v&&!busy)setAction(null)}}><DialogContent><DialogHeader><DialogTitle>{action?.note.modo_operacao==='real'?'Confirmar operação no governo':'Confirmar operação simulada'}</DialogTitle></DialogHeader>
   {action?.note.modo_operacao==='real'?<p className="text-sm">{action.note.ambiente==='producao'?'Produção: a nota tem validade fiscal.':'Homologação: nota de teste, sem validade fiscal.'} {action.name==='emitir'?'A nota será enviada ao governo (Emissor Nacional).':action.name==='cancelar'?'O pedido de cancelamento vai ao governo; a nota continua válida até a confirmação.':''}</p>:<p>{SIMULATION_NOTICE}</p>}
   <p>{action?noteLabel(action.note):''} · {action?.name==='simular'?'emitir simulação':action?.name}</p>{action?.name==='simular'&&<Label className="grid gap-2">Cenário<ErpChoice label="Cenário" value={scenario} onChange={setScenario} options={[['sucesso','Sucesso'],['rejeicao','Rejeição'],['demora','Demora no processamento'],['timeout','Resposta perdida']]}/></Label>}{action?.name==='cancelar'&&<Label className="grid gap-2">Código do motivo<ErpChoice label="Código do motivo" value={codeReason} onChange={setCodeReason} options={REASONS.map(([value,label])=>[value,label] as [string,string])}/></Label>}
   {action&&['cancelar','excluir'].includes(action.name)&&<Label>{action.name==='cancelar'?'Justificativa (mínimo 15 caracteres)':'Motivo'}<Input value={reason} onChange={e=>setReason(e.target.value)}/></Label>}
   {action?.name==='cancelar'&&<p className="text-sm text-gray-600">{action.note.modo_operacao==='real'?'Quando o governo confirmar, a retenção abatida no contas a receber da venda é estornada.':'Se houve retenção abatida no contas a receber da venda, o abatimento é estornado.'}</p>}
   {error&&<p role="alert" className="text-red-700">{error}</p>}{issueList}<Button disabled={busy} onClick={()=>void confirmAction()}>{action?.note.modo_operacao==='real'?'Confirmar':'Confirmar simulação'}</Button></DialogContent></Dialog>
 </div>
}

const ACCENTS:Record<string,string>={simulacao:'simulação',emissao:'emissão',edicao:'edição',exclusao:'exclusão',criacao:'criação',alteracao:'alteração'}
// Eventos da nota real: nomes que a pessoa entende.
const EVENTS:Record<string,string>={enviada:'Enviada ao governo',retorno_emitida:'Autorizada',retorno_falha:'Recusada',retorno_cancelada:'Cancelamento confirmado',
 cancelamento_solicitado:'Cancelamento pedido',cancelamento_recusado:'Cancelamento recusado',cancelamento_em_analise:'Cancelamento em análise',aguardando_retorno:'Aguardando retorno',rota_alterada:'Rota de emissão alterada'}
function eventLabel(value:unknown){if(EVENTS[String(value)])return EVENTS[String(value)];const text=String(value||'').split('_').map(word=>ACCENTS[word]??word).join(' ');return text.charAt(0).toUpperCase()+text.slice(1)}
