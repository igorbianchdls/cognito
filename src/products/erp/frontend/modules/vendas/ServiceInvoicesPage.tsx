'use client'
import { ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm';
import { listKpiCards, type KpiValues } from '@/products/erp/shared/listKpis'
import {useCallback,useEffect,useRef,useState} from 'react'
import {FileText,FileCode,Plus,Trash2,Loader2,Building2} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/components/ui/dialog'
import {Table,TableHeader,TableBody,TableHead,TableRow,TableCell} from '@/components/ui/table'
import {ErpWorkspaceHeader,ErpSearchToolbar,ErpKpiCards,ErpStatusBadge} from '../../components/ErpWorkspaceChrome'
import {ErpRecordIdentity} from '../../components/ErpRecordIdentity'
import {parseErpResponse,ErpRequestError} from '../../services/erpProfessionalClient'
import {FiscalCertificateSection} from './FiscalCertificateSection'
import {FiscalProviderSection} from './FiscalProviderSection'
import {GovernmentRouteSection} from './GovernmentRouteSection'
import {NfeNumberDisableSection} from './NfeNumberDisableSection'
import {ErpChoice} from '../../components/ErpChoice'
import {ErpTaxClassificationSelect} from '../../components/ErpTaxClassificationSelect'
import {SIMPLES_ACTIVITY_CODES} from '../../../shared/ibsCbs'
import {serviceInvoiceInputSchema,serviceInvoiceTotals,SIMULATION_NOTICE,type ServiceInvoiceInput} from '../../../shared/serviceInvoiceContracts'

type Note={id:string;numero:string;cliente:string;status:string;versao:number;valor_total:number;data_competencia:string;erro_mensagem?:string;pdf_url:string|null
 modo_operacao?:'simulacao'|'real';ambiente?:string;envio_incerto?:boolean;pelo_governo?:boolean;rota_emissao?:{destino?:string;motivo?:string}|null;cancelamento_pendente?:boolean;cancelamento_mensagem?:string|null
 numero_dps?:string;serie_dps?:string;chave_acesso?:string|null;codigo_verificacao?:string|null;protocolo?:string|null;xml_url?:string|null
 retencoes?:{iss:number;federais:number;total:number}|null;resposta_provedor?:{erros?:FieldIssue[]}}
type FieldIssue={campo:string;mensagem:string}
// O número só identifica a nota depois de autorizada; antes disso é um código interno de rascunho.
const noteLabel=(note:{numero:string;status:string})=>['emitida','cancelada'].includes(note.status)||/^\d+$/.test(String(note.numero))?note.numero:note.status==='aguardando_retorno'?'Aguardando retorno':'Rascunho'
type Fiscal={cnpj:string;razao_social:string;nome_fantasia:string;inscricao_municipal:string;regime_tributario:string;endereco_logradouro:string;endereco_numero:string
 endereco_bairro:string;endereco_codigo_municipio:string;endereco_municipio:string;endereco_uf:string;endereco_cep:string;serie_dps:string;aliquota_iss_padrao:number|null
 inscricao_estadual:string;serie_nfe:number|string|null;natureza_operacao_padrao:string;emitir_nota_ao_confirmar?:boolean
 ibscbs_classificacao_padrao:string;codigo_atividade_simples_padrao:string;ibscbs_regime_regular:boolean
 aliquota_cbs:Rate;aliquota_ibs_estadual:Rate;aliquota_ibs_municipal:Rate;aliquota_ibs_simples:Rate;aliquota_cbs_simples:Rate}
type Rate=number|string|null
const RATES=['aliquota_cbs','aliquota_ibs_estadual','aliquota_ibs_municipal','aliquota_ibs_simples','aliquota_cbs_simples'] as const
const FEDERAL=[['irrf','IRRF'],['inss','INSS'],['pis','PIS'],['cofins','COFINS'],['csll','CSLL']] as const
const REASONS=[['1','1 - Erro na emissão'],['2','2 - Serviço não prestado'],['9','9 - Outros']] as const
const REGIMES=[['simples_nacional','Simples Nacional'],['simples_nacional_excesso','Simples Nacional (excesso de sublimite)'],['mei','MEI'],['lucro_presumido','Lucro presumido'],['lucro_real','Lucro real']] as const
const blankFiscal=():Fiscal=>({cnpj:'',razao_social:'',nome_fantasia:'',inscricao_municipal:'',regime_tributario:'simples_nacional',endereco_logradouro:'',endereco_numero:'',endereco_bairro:'',
 endereco_codigo_municipio:'',endereco_municipio:'',endereco_uf:'',endereco_cep:'',serie_dps:'1',aliquota_iss_padrao:null,inscricao_estadual:'',serie_nfe:'',natureza_operacao_padrao:'',
 ibscbs_classificacao_padrao:'',codigo_atividade_simples_padrao:'',ibscbs_regime_regular:false,aliquota_cbs:'',aliquota_ibs_estadual:'',aliquota_ibs_municipal:'',aliquota_ibs_simples:'',aliquota_cbs_simples:''})
// Erros por campo do leiaute (vêm do servidor como details.campos).
const issuesOf=(error:unknown)=>error instanceof ErpRequestError&&Array.isArray((error.details as {campos?:unknown})?.campos)?(error.details as {campos:FieldIssue[]}).campos:[]
type Details={record:Note;input:ServiceInvoiceInput;items:Record<string,unknown>[];totals:Record<string,unknown>;events:Record<string,unknown>[]}
type Option={id:string;nome:string;preco?:number}
const money=(x:unknown)=>Number(x||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/Fortaleza'})
const empty=(fiscal?:Fiscal|null):ServiceInvoiceInput=>({cliente_id:0,data_competencia:today(),codigo_municipio_prestacao:fiscal?.endereco_codigo_municipio||'',modelo_emissao:'nfse_nacional',itens:[],
 aliquota_iss:Number(fiscal?.aliquota_iss_padrao||0),iss_retido:false,retencoes_federais:{},observacoes:''})
async function json<T>(url:string,init?:RequestInit){return parseErpResponse<T>(await fetch(url,{cache:'no-store',...init}))}
export function ServiceInvoicesPage(){
 const [records,setRecords]=useState<Note[]>([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('')
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [form,setForm]=useState<ServiceInvoiceInput>(empty),[editor,setEditor]=useState(false),[editing,setEditing]=useState<Note|null>(null),[review,setReview]=useState(false)
 const [detail,setDetail]=useState<Details|null>(null),[customers,setCustomers]=useState<Option[]>([]),[services,setServices]=useState<Option[]>([])
 const [mode,setMode]=useState<{modo:'simulacao'|'real';ambiente:string}>({modo:'simulacao',ambiente:'homologacao'})
 const [validation,setValidation]=useState<{valida:boolean;pronta_para_emitir:boolean;certificado_configurado:boolean|null;municipio?:{nome:string}|null;sistema?:string|null;iss_estimado?:number|null;avisos:string[];erros:FieldIssue[];mensagem?:string}|null>(null)
 const [selectedService,setSelectedService]=useState(''),[action,setAction]=useState<{note:Note;name:'simular'|'emitir'|'consultar'|'cancelar'|'excluir'}|null>(null),[scenario,setScenario]=useState('sucesso'),[reason,setReason]=useState('')
 const [codeReason,setCodeReason]=useState('1'),[issues,setIssues]=useState<FieldIssue[]>([]),[fiscal,setFiscal]=useState<Fiscal|null>(null),[fiscalForm,setFiscalForm]=useState<Fiscal|null>(null)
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
 async function saveFiscal(){
  if(!fiscalForm)return;setBusy(true);setError('');setIssues([])
  try{const data=await json<{record:Fiscal}>('/api/erp/notas-servico/configuracao',{method:'PUT',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({...fiscalForm,aliquota_iss_padrao:fiscalForm.aliquota_iss_padrao?Number(fiscalForm.aliquota_iss_padrao):null,
    serie_nfe:fiscalForm.serie_nfe===''||fiscalForm.serie_nfe==null?null:Number(fiscalForm.serie_nfe),
    ...Object.fromEntries(RATES.map(key=>[key,fiscalForm[key]===''||fiscalForm[key]==null?null:Number(String(fiscalForm[key]).replace(',','.'))]))})})
   setFiscal(data.record);setFiscalForm(null);setMessage('Dados fiscais salvos. Eles entram como prestador no DPS das próximas notas.')}catch(e){fail(e,'Não foi possível salvar os dados fiscais.')}finally{setBusy(false)}
 }
 const [kpi,setKpi]=useState('todos'),[kpis,setKpis]=useState<KpiValues|null>(null)
 const load=useCallback(async()=>{
  setLoading(true)
  try{const p=new URLSearchParams({pagina:String(page),por_pagina:'20'});if(query)p.set('busca',query);if(status)p.set('status',status);if(from)p.set('inicio',from);if(to)p.set('fim',to);if(kpi!=='todos')p.set('kpi',kpi)
   const data=await json<{records:Note[];total:number;kpis?:KpiValues;modo_operacao?:'simulacao'|'real';ambiente?:string}>('/api/erp/notas-servico?'+p);setRecords(data.records);setTotal(data.total);setKpis(data.kpis??null);setError('')
   setMode({modo:data.modo_operacao==='real'?'real':'simulacao',ambiente:data.ambiente??'homologacao'})
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível carregar as notas.')}finally{setLoading(false)}
 },[page,query,status,from,to,kpi])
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
    :real?(action.name==='cancelar'&&record.cancelamento_pendente?'Cancelamento enviado à prefeitura. A nota continua emitida até a confirmação.'
     :status==='emitida'?'NFS-e autorizada. O XML e o PDF oficiais chegam do provedor em instantes.':status==='cancelada'?'Cancelamento confirmado.'
     :status==='falha'?'A prefeitura (ou o provedor) recusou a nota. Veja os erros nos detalhes, corrija e emita de novo.'
     :record.envio_incerto?'Sem resposta do provedor. A nota será consultada automaticamente; não emita de novo.':'Nota enviada ao provedor. O resultado chega em instantes (ou use "Consultar").')
    :status==='emitida'?'NFS-e autorizada na simulação (homologação). Nenhuma nota real foi emitida.':status==='falha'?'O provedor simulado rejeitou o DPS. Veja os erros por campo nos detalhes.':status==='aguardando_retorno'?'DPS recebido pelo provedor simulado; consulte o resultado em seguida.':'Operação simulada concluída.')
   if(action.name!=='excluir')setDetail(await json<Details>('/api/erp/notas-servico/'+result.record.id));else setDetail(null)}catch(e){fail(e,'Não foi possível concluir.')}finally{setBusy(false)}
 }
 async function show(note:Note){setValidation(null);try{setDetail(await json<Details>('/api/erp/notas-servico/'+note.id))}catch(e){setError(e instanceof Error?e.message:'Não foi possível consultar.')}}
 async function validateAtProvider(note:Note){
  setBusy(true);setError('');setValidation(null)
  try{setValidation(await json(`/api/erp/notas-servico/${note.id}/validar-provedor`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}))}
  catch(e){fail(e,'Não foi possível validar no provedor.')}finally{setBusy(false)}
 }
 function prepare(note:Note,name:NonNullable<typeof action>['name']){pending.current=null;setAction({note,name});setScenario('sucesso');setReason('');setCodeReason('1');setError('');setIssues([])}
 const federal=(key:typeof FEDERAL[number][0],value:string)=>setForm(current=>({...current,retencoes_federais:{...(current.retencoes_federais||{}),[key]:value?Number(value):undefined}}))
 const fiscalField=(key:keyof Fiscal,label:string,props:Record<string,unknown>={})=><Label key={key}>{label}<Input value={String(fiscalForm?.[key]??'')} onChange={e=>setFiscalForm(current=>current&&{...current,[key]:e.target.value})} {...props}/></Label>
 const issueList=issues.length?<ul role="alert" className="list-disc rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-800">{issues.map((issue,i)=><li key={i}><code className="text-xs">{issue.campo}</code> — {issue.mensagem}</li>)}</ul>:null
 let totals:ReturnType<typeof serviceInvoiceTotals>|null=null;try{totals=serviceInvoiceTotals(form)}catch{}
 const change=<K extends keyof ServiceInvoiceInput>(key:K,value:ServiceInvoiceInput[K])=>setForm(current=>({...current,[key]:value}))
 return <div className="flex min-h-full min-w-0 flex-col bg-white">
  <ErpWorkspaceHeader section="Vendas" title="Notas de serviço" primaryAction={<div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={()=>{setIssues([]);setError('');setFiscalForm(fiscal?{...blankFiscal(),...Object.fromEntries(Object.entries(fiscal).map(([k,v])=>[k,v??'']))} as Fiscal:blankFiscal())}}><Building2 className="size-4"/>Dados fiscais</Button><Button disabled={busy} onClick={()=>void openEditor()}><Plus className="size-4"/>{mode.modo==='real'?'Nova nota':'Nova nota simulada'}</Button></div>}/>
  {mode.modo==='real'?<div className={`border-y px-5 py-3 text-sm md:px-8 lg:px-10 ${mode.ambiente==='producao'?'border-emerald-200 bg-emerald-50 text-emerald-900':'border-sky-200 bg-sky-50 text-sky-900'}`}>{mode.ambiente==='producao'?'Emissão real em produção: as notas novas têm validade fiscal e vão à prefeitura.':'Emissão real em homologação: as notas novas vão ao ambiente de teste da prefeitura, sem validade fiscal.'} Notas criadas antes continuam no modo em que nasceram.</div>
  :<div className="border-y border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900 md:px-8 lg:px-10">{SIMULATION_NOTICE}. O DPS é montado e validado como no padrão NFS-e Nacional (ambiente de homologação), sem transmissão externa.</div>}
  {!fiscal&&!loading&&<p className="mx-5 mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Cadastre os dados fiscais da empresa (CNPJ, inscrição municipal, regime e município) para emitir: eles entram como prestador no DPS.</p>}
  {!editor&&!action&&!fiscalForm&&issueList}
  {error&&<p role="alert" className="m-5 rounded-lg border border-red-200 p-3 text-red-700">{error}</p>}
  {message&&<p role="status" className="px-5 py-3 text-sm">{message}</p>}
  <ErpSearchToolbar query={query} onQueryChange={v=>{setQuery(v);setPage(1)}} placeholder="Buscar por número ou cliente" resultLabel={`${total} ${mode.modo==='real'?'notas':'notas simuladas'}`}>
   <ErpChoice label="Situação" className="w-52" value={status} onChange={value=>{setStatus(value);setPage(1)}} emptyLabel="Todas as situações" options={['rascunho','aguardando_retorno','emitida','falha','cancelada'].map(s=>[s,s.replaceAll('_',' ')] as [string,string])}/>
   <Input aria-label="Competência inicial" type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(1)}} className="w-40"/><Input aria-label="Competência final" type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(1)}} className="w-40"/>
  </ErpSearchToolbar>
  <ErpKpiCards loading={!kpis} activeId={kpi} onSelect={id=>{setKpi(id);setPage(1)}} cards={listKpiCards('notas',kpis).map(card=>({...card,value:new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(card.amount)}))}/>
  <div className="min-w-0 flex-1 overflow-x-auto"><Table className="erp-workspace-table min-w-[980px]"><TableHeader><TableRow><TableHead className="erp-table-identity-heading">Cliente</TableHead><TableHead>Nota</TableHead><TableHead>Competência</TableHead><TableHead>Valor</TableHead><TableHead>Situação</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader><TableBody>
   {loading?<TableRow><TableCell colSpan={6}><Loader2 className="mx-auto my-10 size-5 animate-spin"/></TableCell></TableRow>:records.length?records.map(note=><TableRow key={note.id}><TableCell><ErpRecordIdentity name={note.cliente} category={note.modo_operacao==='real'?`Nota de serviço${note.ambiente==='homologacao'?' (homologação)':''}`:'Nota de serviço simulada'} identityKey={note.id}/></TableCell><TableCell>{noteLabel(note)}</TableCell><TableCell>{String(note.data_competencia).slice(0,10).split('-').reverse().join('/')}</TableCell><TableCell>{money(note.valor_total)}</TableCell><TableCell><ErpStatusBadge status={note.status}/></TableCell><TableCell className="text-right"><ErpRowActions items={[{label:'Ver detalhes',onClick:()=>void show(note)}]}/></TableCell></TableRow>):<TableRow><TableCell colSpan={6} className="py-16 text-center text-gray-500">Nenhuma nota encontrada.</TableCell></TableRow>}
  </TableBody></Table><div className="flex items-center justify-end gap-3 px-5 py-4 md:px-8 lg:px-10"><Button variant="outline" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Anterior</Button><span>Página {page}</span><Button variant="outline" disabled={page*20>=total} onClick={()=>setPage(p=>p+1)}>Próxima</Button></div></div>
  <Dialog open={editor} onOpenChange={v=>{if(!busy)setEditor(v)}}><DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>{(editing?.modo_operacao??mode.modo)==='real'?(review?'Revisar nota':editing?'Editar rascunho':'Nova nota de serviço'):(review?'Revisar nota simulada':editing?'Editar rascunho':'Nova nota de serviço simulada')}</DialogTitle></DialogHeader>
   {(editing?.modo_operacao??mode.modo)==='real'?<p className="rounded border border-sky-200 bg-sky-50 p-3 text-sm">{(editing?.ambiente??mode.ambiente)==='producao'?'Produção: depois de emitida, a nota tem validade fiscal.':'Homologação: nota de teste na prefeitura, sem validade fiscal.'} Salvar só guarda o rascunho; a nota vai à prefeitura quando você emitir.</p>
    :<p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">{SIMULATION_NOTICE}</p>}
   <fieldset disabled={review||busy} className="grid gap-4 sm:grid-cols-2">
    <Label className="grid gap-2">Cliente<ErpChoice label="Cliente" value={form.cliente_id?String(form.cliente_id):''} onChange={value=>void chooseCustomer(Number(value))} options={customers.map(c=>[String(c.id),c.nome] as [string,string])}/></Label>
    <Label>Competência<Input type="date" value={form.data_competencia} onChange={e=>change('data_competencia',e.target.value)}/></Label>
    <Label>Venda vinculada (opcional)<Input type="number" min={1} value={form.venda_id||''} onChange={e=>change('venda_id',e.target.value?Number(e.target.value):undefined)}/></Label>
    {placeEdit||(!place&&!/^\d{7}$/.test(String(form.codigo_municipio_prestacao||'')))?<Label>Código IBGE do município de prestação<Input value={form.codigo_municipio_prestacao} maxLength={7} inputMode="numeric" placeholder="7 dígitos" onChange={e=>change('codigo_municipio_prestacao',e.target.value.replace(/\D/g,''))}/></Label>
     :<div className="grid gap-1 text-sm"><span className="font-medium">Local da prestação</span><div className="flex h-9 items-center justify-between gap-2 rounded-md border bg-gray-50 px-3"><span className="truncate">{place&&place.codigo===form.codigo_municipio_prestacao?`${place.nome||'Município'}${place.uf?'/'+place.uf:''}`:`Município ${form.codigo_municipio_prestacao}`}{place?.origem==='empresa'&&place.codigo===form.codigo_municipio_prestacao?' (da empresa)':''}</span><button type="button" className="shrink-0 text-xs text-blue-700 hover:underline" onClick={()=>setPlaceEdit(true)}>Alterar</button></div></div>}
    {hints.length>0&&<ul className="grid gap-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2">{hints.map((hint,i)=><li key={i}>{hint}</li>)}</ul>}
    <Label className="grid gap-2">Modelo<ErpChoice label="Modelo" value={form.modelo_emissao??'nfse_nacional'} onChange={value=>change('modelo_emissao',value as 'nfse_nacional')} options={[['nfse_nacional','NFS-e Nacional'],['nfse_municipal','NFS-e Municipal']]}/></Label>
    <Label>Alíquota de ISS (%)<ErpMoneyInput className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-right text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" value={form.aliquota_iss} onValue={v=>change('aliquota_iss',Number(v))}/></Label>
    <Label className="flex items-center gap-2"><input type="checkbox" checked={form.iss_retido} onChange={e=>change('iss_retido',e.target.checked)}/>ISS retido pelo tomador (só pessoa jurídica)</Label>
    <fieldset className="grid gap-3 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-5"><legend className="px-1 text-sm font-medium">Retenções federais (% sobre os serviços, tomador PJ)</legend>
     {FEDERAL.map(([key,label])=><Label key={key}>{label}<ErpMoneyInput className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-right text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" value={form.retencoes_federais?.[key]??''} onValue={v=>federal(key,v)}/></Label>)}</fieldset>
    <Label>Observações<Input value={form.observacoes} onChange={e=>change('observacoes',e.target.value)}/></Label>
    <div className="flex gap-2 sm:col-span-2"><div className="min-w-0 flex-1"><ErpChoice label="Adicionar serviço" value={selectedService} onChange={setSelectedService} emptyLabel="Selecione um serviço" options={services.map(s=>[String(s.id),s.nome] as [string,string])}/></div><Button type="button" onClick={addService}>Adicionar</Button></div>
    {form.itens.map((item,index)=><div key={index} className="grid gap-3 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-4"><Label className="sm:col-span-4">Descrição<Input value={item.descricao} onChange={e=>change('itens',form.itens.map((i,j)=>j===index?{...i,descricao:e.target.value}:i))}/></Label>{(['quantidade','valor_unitario','desconto'] as const).map(field=><Label key={field}>{field==='valor_unitario'?'Valor unitário':field==='quantidade'?'Quantidade':'Desconto'}<ErpMoneyInput className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-right text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" value={item[field]||0} onValue={v=>change('itens',form.itens.map((i,j)=>j===index?{...i,[field]:Number(v)}:i))}/></Label>)}<Button type="button" variant="ghost" aria-label={'Remover serviço '+(index+1)} onClick={()=>change('itens',form.itens.filter((_,j)=>j!==index))}><Trash2 className="size-4"/></Button></div>)}
   </fieldset>
   {totals&&<div className="grid grid-cols-2 gap-4 rounded-lg bg-gray-50 p-4 text-sm sm:grid-cols-4"><p>Total<br/><strong>{money(totals.total)}</strong></p><p>ISS<br/><strong>{money(totals.valor_iss)}</strong></p><p>Retido (ISS + federais)<br/><strong>{money(totals.retencao_iss+totals.retencao_federal)}</strong></p><p>Líquido a receber<br/><strong>{money(totals.valor_liquido)}</strong></p></div>}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{issueList}
   <div className="flex justify-end gap-2">{review?<><Button variant="outline" disabled={busy} onClick={()=>setReview(false)}>Ajustar</Button><Button disabled={busy} onClick={()=>void save()}>{(editing?.modo_operacao??mode.modo)==='real'?'Salvar rascunho':'Confirmar rascunho simulado'}</Button></>:<Button disabled={busy} onClick={()=>{try{serviceInvoiceInputSchema.parse(form);setReview(true);setError('')}catch{const falta=[!form.cliente_id&&'o cliente',!form.data_competencia&&'a competência',!/^\d{7}$/.test(String(form.codigo_municipio_prestacao||''))&&'o local da prestação (cadastre o endereço do cliente ou o município da empresa)',!form.itens?.length&&'ao menos um serviço'].filter(Boolean);setError(falta.length?'Informe '+falta.join(', ')+'.':'Confira os serviços (descrição, quantidade e valor) antes de revisar.')}}}>Revisar nota</Button>}</div>
  </DialogContent></Dialog>
  <Dialog open={!!detail} onOpenChange={v=>{if(!v)setDetail(null)}}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>{detail?noteLabel(detail.record):''} · Nota de serviço</DialogTitle></DialogHeader>{detail&&<>{detail.record.modo_operacao==='real'?(detail.record.ambiente==='homologacao'?<p className="rounded border border-sky-200 bg-sky-50 p-3 text-sm">Homologação: nota de teste na prefeitura, sem validade fiscal.</p>:null)
   :<p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">{SIMULATION_NOTICE}</p>}
   {detail.record.modo_operacao==='real'&&detail.record.rota_emissao?.motivo?<p className="rounded border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">{detail.record.pelo_governo?'Emitida pela API do governo (sem custo). ':'Emitida pelo provedor. '}{detail.record.rota_emissao.motivo}</p>:null}
   {detail.record.envio_incerto&&<p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">O provedor não respondeu ao envio. A nota é consultada automaticamente; não emita de novo.</p>}
   {detail.record.cancelamento_pendente&&<p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">Cancelamento em andamento na prefeitura. A nota continua válida até a confirmação.</p>}
   {!detail.record.cancelamento_pendente&&detail.record.cancelamento_mensagem&&<p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{detail.record.cancelamento_mensagem}</p>}<p>{detail.record.cliente} · <ErpStatusBadge status={detail.record.status}/></p><p>Total: <strong>{money(detail.record.valor_total)}</strong> · Líquido: {money(detail.totals.valor_liquido)}{detail.record.retencoes?.total?<> · Retido: {money(detail.record.retencoes.total)}</>:null}</p>
   {detail.record.numero_dps&&/^\d+$/.test(detail.record.numero_dps)&&<dl className="grid gap-x-4 gap-y-1 rounded-lg border p-3 text-sm sm:grid-cols-2"><dt className="text-gray-500">DPS</dt><dd>{detail.record.numero_dps} · série {detail.record.serie_dps}</dd>
    {detail.record.protocolo&&<><dt className="text-gray-500">Protocolo</dt><dd>{detail.record.protocolo}</dd></>}
    {detail.record.chave_acesso&&<><dt className="text-gray-500">Chave de acesso</dt><dd className="break-all font-mono text-xs">{detail.record.chave_acesso}</dd><dt className="text-gray-500">Código de verificação</dt><dd>{detail.record.codigo_verificacao}</dd></>}</dl>}
   {detail.record.erro_mensagem&&<p className="text-red-700">{detail.record.erro_mensagem}</p>}
   {detail.record.resposta_provedor?.erros?.length?<ul className="list-disc rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-800">{detail.record.resposta_provedor.erros.map((issue,i)=><li key={i}><code className="text-xs">{issue.campo}</code> — {issue.mensagem}</li>)}</ul>:null}<div className="grid gap-2">{detail.items.map((item,i)=><div key={i} className="border-b py-2"><p>{String(item.descricao)}</p><p className="text-sm text-gray-500">{Number(item.quantidade).toLocaleString('pt-BR')} × {money(item.valor_unitario)} · {money(item.valor_total)}</p></div>)}</div>{validation&&['rascunho','falha'].includes(detail.record.status)&&<div role="status" className={`grid gap-1 rounded-lg border p-3 text-sm ${validation.pronta_para_emitir?'border-emerald-200 bg-emerald-50 text-emerald-900':validation.valida?'border-amber-200 bg-amber-50 text-amber-900':'border-red-200 bg-red-50 text-red-800'}`}>
    <p><strong>{validation.pronta_para_emitir?'Pronta para emitir.':validation.valida?'Dados válidos, mas ainda não dá para emitir.':'O provedor apontou problemas.'}</strong>{validation.municipio?.nome?` ${validation.municipio.nome}${validation.sistema?` (${validation.sistema})`:''}.`:''}{validation.iss_estimado!=null?` ISS estimado: ${money(validation.iss_estimado)}.`:''}</p>
    {validation.certificado_configurado===false&&<p>Falta o certificado A1 da empresa no painel do provedor.</p>}
    {validation.mensagem&&!validation.valida&&<p>{validation.mensagem}</p>}
    {[...validation.avisos.map(a=>({campo:'',mensagem:a})),...validation.erros].map((issue,i)=><p key={i}>{issue.campo?<code className="text-xs">{issue.campo}</code>:null} {issue.mensagem}</p>)}</div>}
   <div className="flex flex-wrap gap-2">{detail.record.pdf_url&&<Button variant="outline" asChild><a href={detail.record.pdf_url} target="_blank" rel="noopener noreferrer"><FileText className="size-4"/>{detail.record.modo_operacao==='real'?'DANFSe':'DANFSe (simulação)'}</a></Button>}{detail.record.xml_url&&<Button variant="outline" asChild><a href={detail.record.xml_url} download><FileCode className="size-4"/>XML</a></Button>}
   {(detail.record.status==='rascunho'||(detail.record.modo_operacao==='real'&&detail.record.status==='falha'&&!detail.record.envio_incerto))&&<Button variant="outline" onClick={()=>{const note=detail.record;setDetail(null);void openEditor(note)}}>Editar</Button>}
   {detail.record.modo_operacao==='real'?<>
    {['rascunho','falha'].includes(detail.record.status)&&!detail.record.envio_incerto&&<Button variant="outline" disabled={busy} onClick={()=>void validateAtProvider(detail.record)}>Validar no provedor</Button>}
    {['rascunho','falha'].includes(detail.record.status)&&!detail.record.envio_incerto&&<Button onClick={()=>prepare(detail.record,'emitir')}>Emitir nota</Button>}
    {(detail.record.status==='aguardando_retorno'||detail.record.cancelamento_pendente)&&<Button onClick={()=>prepare(detail.record,'consultar')}>Consultar no provedor</Button>}
    {detail.record.status==='emitida'&&!detail.record.cancelamento_pendente&&<Button variant="outline" onClick={()=>prepare(detail.record,'cancelar')}>Cancelar nota</Button>}
   </>:<>
    {['rascunho','falha'].includes(detail.record.status)&&<Button onClick={()=>prepare(detail.record,'simular')}>Emitir simulação</Button>}{detail.record.status==='aguardando_retorno'&&<Button onClick={()=>prepare(detail.record,'consultar')}>Consultar resultado simulado</Button>}{detail.record.status==='emitida'&&<Button variant="outline" onClick={()=>prepare(detail.record,'cancelar')}>Cancelar simulação</Button>}
   </>}
   {detail.record.status==='rascunho'&&<Button variant="outline" onClick={()=>prepare(detail.record,'excluir')}>Excluir rascunho</Button>}</div><h3 className="font-medium">Histórico</h3>{detail.events.map((event,i)=><p key={i} className="text-sm text-gray-600">{eventLabel(event.evento)} · {eventLabel(event.status_novo)}</p>)}</>}</DialogContent></Dialog>
  <Dialog open={!!action} onOpenChange={v=>{if(!v&&!busy)setAction(null)}}><DialogContent><DialogHeader><DialogTitle>{action?.note.modo_operacao==='real'?'Confirmar operação na prefeitura':'Confirmar operação simulada'}</DialogTitle></DialogHeader>
   {action?.note.modo_operacao==='real'?<p className="text-sm">{action.note.ambiente==='producao'?'Produção: a nota tem validade fiscal.':'Homologação: nota de teste, sem validade fiscal.'} {action.name==='emitir'?'A nota será enviada ao provedor e transmitida à prefeitura.':action.name==='cancelar'?'O pedido de cancelamento vai à prefeitura; a nota continua válida até a confirmação.':''}</p>:<p>{SIMULATION_NOTICE}</p>}
   <p>{action?noteLabel(action.note):''} · {action?.name==='simular'?'emitir simulação':action?.name}</p>{action?.name==='simular'&&<Label className="grid gap-2">Cenário<ErpChoice label="Cenário" value={scenario} onChange={setScenario} options={[['sucesso','Sucesso'],['rejeicao','Rejeição'],['demora','Demora no processamento'],['timeout','Resposta perdida']]}/></Label>}{action?.name==='cancelar'&&<Label className="grid gap-2">Código do motivo<ErpChoice label="Código do motivo" value={codeReason} onChange={setCodeReason} options={REASONS.map(([value,label])=>[value,label] as [string,string])}/></Label>}
   {action&&['cancelar','excluir'].includes(action.name)&&<Label>{action.name==='cancelar'?'Justificativa (mínimo 15 caracteres)':'Motivo'}<Input value={reason} onChange={e=>setReason(e.target.value)}/></Label>}
   {action?.name==='cancelar'&&<p className="text-sm text-gray-600">{action.note.modo_operacao==='real'?'Quando a prefeitura confirmar, a retenção abatida no contas a receber da venda é estornada.':'Se houve retenção abatida no contas a receber da venda, o abatimento é estornado.'}</p>}
   {error&&<p role="alert" className="text-red-700">{error}</p>}{issueList}<Button disabled={busy} onClick={()=>void confirmAction()}>{action?.note.modo_operacao==='real'?'Confirmar':'Confirmar simulação'}</Button></DialogContent></Dialog>
  <Dialog open={!!fiscalForm} onOpenChange={v=>{if(!v&&!busy)setFiscalForm(null)}}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>Dados fiscais da empresa</DialogTitle></DialogHeader>
   <p className="text-sm text-gray-600">Prestador do DPS (NFS-e Nacional). No simulador as notas ficam sempre em homologação; com um provedor real, o ambiente é o escolhido abaixo.</p>
   {fiscalForm&&<fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
    {fiscalField('cnpj','CNPJ')}{fiscalField('razao_social','Razão social')}{fiscalField('nome_fantasia','Nome fantasia')}{fiscalField('inscricao_municipal','Inscrição municipal')}
    <Label className="grid gap-2">Regime tributário<ErpChoice label="Regime tributário" value={fiscalForm.regime_tributario} onChange={regime_tributario=>setFiscalForm({...fiscalForm,regime_tributario})} options={REGIMES.map(([value,label])=>[value,label] as [string,string])}/></Label>
    {fiscalField('endereco_codigo_municipio','Código IBGE do município',{maxLength:7})}{fiscalField('endereco_municipio','Município')}{fiscalField('endereco_uf','UF',{maxLength:2})}
    {fiscalField('endereco_logradouro','Logradouro')}{fiscalField('endereco_numero','Número')}{fiscalField('endereco_bairro','Bairro')}{fiscalField('endereco_cep','CEP')}
    {fiscalField('serie_dps','Série do DPS',{maxLength:5})}{fiscalField('aliquota_iss_padrao','Alíquota de ISS padrão (%)',{type:'number',min:2,max:5,step:'0.01'})}
    <p className="text-sm font-medium text-gray-700 sm:col-span-2">NF-e e NFC-e de produtos</p>
    {fiscalField('inscricao_estadual','Inscrição estadual',{maxLength:14})}{fiscalField('serie_nfe','Série da NF-e',{type:'number',min:0,max:889})}
    {fiscalField('natureza_operacao_padrao','Natureza de operação padrão',{maxLength:60,placeholder:'Venda de mercadoria'})}
    <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4" checked={!!fiscalForm.emitir_nota_ao_confirmar} onChange={e=>setFiscalForm({...fiscalForm,emitir_nota_ao_confirmar:e.target.checked})}/>Emitir a NF-e automaticamente ao confirmar uma venda com produtos</label>
    <p className="text-sm font-medium text-gray-700 sm:col-span-2">Reforma tributária (IBS/CBS)</p>
    <p className="-mt-2 text-xs text-gray-600 sm:col-span-2">A classificação padrão vale para produtos e serviços sem a sua. No Simples, o IBS e a CBS vão na NF-e a partir de 01/01/2027. Em 2026 as alíquotas de teste (CBS 0,9% e IBS 0,1%) já vêm sozinhas; a partir de 2027 informe a CBS do ano. Confira com o contador.</p>
    <div className="grid gap-2 text-sm font-medium sm:col-span-2"><span id="ibscbs-padrao-label">Classificação padrão do IBS/CBS</span>
     <ErpTaxClassificationSelect value={fiscalForm.ibscbs_classificacao_padrao||''} documento="ambos" emptyLabel="Sem classificação padrão" onChange={value=>setFiscalForm(current=>current&&{...current,ibscbs_classificacao_padrao:value})}/></div>
    {fiscalForm.regime_tributario.startsWith('simples')&&<>
     <Label className="grid gap-2">Atividade no Simples (padrão)<ErpChoice label="Atividade no Simples (padrão)" value={fiscalForm.codigo_atividade_simples_padrao||''} onChange={value=>setFiscalForm({...fiscalForm,codigo_atividade_simples_padrao:value})} emptyLabel="Sem padrão" options={SIMPLES_ACTIVITY_CODES.map(item=>[item.value,item.label] as [string,string])}/></Label>
     <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4" checked={!!fiscalForm.ibscbs_regime_regular} onChange={e=>setFiscalForm({...fiscalForm,ibscbs_regime_regular:e.target.checked})}/>Recolho IBS e CBS pelo regime regular</label>
     {!fiscalForm.ibscbs_regime_regular&&<>{fiscalForm.regime_tributario==='simples_nacional'&&fiscalField('aliquota_ibs_simples','IBS dentro do Simples (%)',{inputMode:'decimal',placeholder:'Conforme a faixa do anexo'})}
      {fiscalField('aliquota_cbs_simples','CBS dentro do Simples (%)',{inputMode:'decimal',placeholder:'Conforme a faixa do anexo'})}</>}
    </>}
    {fiscalField('aliquota_cbs','Alíquota da CBS (%)',{inputMode:'decimal',placeholder:'2026: 0,9'})}{fiscalField('aliquota_ibs_estadual','IBS estadual (%)',{inputMode:'decimal',placeholder:'2026: 0,1'})}
    {fiscalField('aliquota_ibs_municipal','IBS municipal (%)',{inputMode:'decimal',placeholder:'2026: 0'})}
   </fieldset>}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setFiscalForm(null)}>Fechar</Button><Button disabled={busy} onClick={()=>void saveFiscal()}>Salvar dados fiscais</Button></div>
   <FiscalCertificateSection enabled={!!fiscal}/>
   <FiscalProviderSection enabled={!!fiscal} onChanged={()=>void load()}/>
   <GovernmentRouteSection enabled={!!fiscal}/>
   <NfeNumberDisableSection enabled={!!fiscal}/>
  </DialogContent></Dialog>
 </div>
}

const ACCENTS:Record<string,string>={simulacao:'simulação',emissao:'emissão',edicao:'edição',exclusao:'exclusão',criacao:'criação',alteracao:'alteração'}
// Eventos da nota real (provedor): nomes que a pessoa entende.
const EVENTS:Record<string,string>={enviada:'Enviada ao provedor',retorno_emitida:'Autorizada pela prefeitura',retorno_falha:'Recusada',retorno_cancelada:'Cancelamento confirmado',
 cancelamento_solicitado:'Cancelamento pedido',cancelamento_recusado:'Cancelamento recusado pela prefeitura',cancelamento_em_analise:'Cancelamento em análise na prefeitura',aguardando_retorno:'Aguardando retorno',rota_alterada:'Rota de emissão alterada'}
function eventLabel(value:unknown){if(EVENTS[String(value)])return EVENTS[String(value)];const text=String(value||'').split('_').map(word=>ACCENTS[word]??word).join(' ');return text.charAt(0).toUpperCase()+text.slice(1)}
