'use client'
import {useCallback,useEffect,useState,type ReactNode} from 'react'
import Link from 'next/link'
import {CheckCircle2,Circle,AlertTriangle,Loader2} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {ErpWorkspaceHeader} from '../../components/ErpWorkspaceChrome'
import {ErpChoice} from '../../components/ErpChoice'
import {ErpTaxClassificationSelect} from '../../components/ErpTaxClassificationSelect'
import {parseErpResponse,ErpRequestError} from '../../services/erpProfessionalClient'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {SIMPLES_ACTIVITY_CODES} from '../../../shared/ibsCbs'
import {FiscalCertificateSection} from './FiscalCertificateSection'
import {FiscalProviderSection} from './FiscalProviderSection'
import {GovernmentRouteSection} from './GovernmentRouteSection'
import {NfeNumberDisableSection} from './NfeNumberDisableSection'

type Rate=number|string|null
export type FiscalData={cnpj:string;razao_social:string;nome_fantasia:string;inscricao_municipal:string;regime_tributario:string;endereco_logradouro:string;endereco_numero:string
 endereco_bairro:string;endereco_codigo_municipio:string;endereco_municipio:string;endereco_uf:string;endereco_cep:string;serie_dps:string;aliquota_iss_padrao:number|string|null
 inscricao_estadual:string;serie_nfe:number|string|null;proximo_numero_nfe:number|string|null;serie_nfce:number|string|null;proximo_numero_nfce:number|string|null;natureza_operacao_padrao:string;documento_contador:string;emitir_nota_ao_confirmar?:boolean
 ibscbs_classificacao_padrao:string;codigo_atividade_simples_padrao:string;ibscbs_regime_regular:boolean
 aliquota_cbs:Rate;aliquota_ibs_estadual:Rate;aliquota_ibs_municipal:Rate;aliquota_ibs_simples:Rate;aliquota_cbs_simples:Rate}
type FieldIssue={campo:string;mensagem:string}
type Certificate={situacao:'ausente'|'valido'|'vencendo'|'vencido';dias_para_vencer:number|null}
type Provider={provedor:string;ambiente:'homologacao'|'producao'}

const URL_CONFIGURACAO='/api/erp/notas-servico/configuracao'
const NUMEROS=['serie_nfe','proximo_numero_nfe','serie_nfce','proximo_numero_nfce'] as const
const RATES=['aliquota_cbs','aliquota_ibs_estadual','aliquota_ibs_municipal','aliquota_ibs_simples','aliquota_cbs_simples'] as const
// Nomes dos campos como aparecem na tela, para a lista de erros.
const LABELS:Record<string,string>={cnpj:'CNPJ',razao_social:'Razão social',nome_fantasia:'Nome fantasia',inscricao_municipal:'Inscrição municipal',inscricao_estadual:'Inscrição estadual',
 regime_tributario:'Regime tributário',endereco_logradouro:'Logradouro',endereco_numero:'Número',endereco_bairro:'Bairro',endereco_cep:'CEP',endereco_municipio:'Município',endereco_uf:'UF',
 endereco_codigo_municipio:'Código IBGE do município',serie_dps:'Série do DPS',aliquota_iss_padrao:'Alíquota de ISS padrão',serie_nfe:'Série da NF-e',proximo_numero_nfe:'Próximo número da NF-e',serie_nfce:'Série da NFC-e',proximo_numero_nfce:'Próximo número da NFC-e',natureza_operacao_padrao:'Natureza de operação padrão',documento_contador:'CNPJ ou CPF do contador',
 ibscbs_classificacao_padrao:'Classificação do IBS/CBS',codigo_atividade_simples_padrao:'Atividade no Simples'}
type CnpjLookup={nome:string;nome_fantasia:string;situacao:string;optante_simples:string;mei:string;cep:string;logradouro:string;numero:string;bairro:string;cidade:string;uf:string;codigo_municipio_ibge:string}
const REGIMES=[['simples_nacional','Simples Nacional'],['simples_nacional_excesso','Simples Nacional (excesso de sublimite)'],['mei','MEI'],['lucro_presumido','Lucro presumido'],['lucro_real','Lucro real']] as const
const blank=():FiscalData=>({cnpj:'',razao_social:'',nome_fantasia:'',inscricao_municipal:'',regime_tributario:'simples_nacional',endereco_logradouro:'',endereco_numero:'',endereco_bairro:'',
 endereco_codigo_municipio:'',endereco_municipio:'',endereco_uf:'',endereco_cep:'',serie_dps:'1',aliquota_iss_padrao:null,inscricao_estadual:'',serie_nfe:'',proximo_numero_nfe:'',serie_nfce:'',proximo_numero_nfce:'',natureza_operacao_padrao:'',documento_contador:'',
 ibscbs_classificacao_padrao:'',codigo_atividade_simples_padrao:'',ibscbs_regime_regular:false,aliquota_cbs:'',aliquota_ibs_estadual:'',aliquota_ibs_municipal:'',aliquota_ibs_simples:'',aliquota_cbs_simples:''})
const toForm=(record:FiscalData|null)=>record?{...blank(),...Object.fromEntries(Object.entries(record).map(([k,v])=>[k,v??'']))} as FiscalData:blank()
const issuesOf=(error:unknown)=>error instanceof ErpRequestError&&Array.isArray((error.details as {campos?:unknown})?.campos)?(error.details as {campos:FieldIssue[]}).campos:[]
async function json<T>(url:string,init?:RequestInit){return parseErpResponse<T>(await fetch(url,{cache:'no-store',...init}))}

type StepState='feito'|'atencao'|'pendente'
function StepIcon({state}:{state:StepState}){
 return state==='feito'?<CheckCircle2 className="size-5 text-emerald-600" aria-hidden/>:state==='atencao'?<AlertTriangle className="size-5 text-amber-600" aria-hidden/>:<Circle className="size-5 text-gray-400" aria-hidden/>
}
function Step({id,number,title,state,status,children}:{id:string;number:number;title:string;state:StepState;status:string;children:ReactNode}){
 return <section id={id} aria-labelledby={id+'-titulo'} className="grid gap-4 rounded-xl border border-[#e7e7e4] bg-white p-5">
  <header className="flex flex-wrap items-start justify-between gap-2">
   <h2 id={id+'-titulo'} className="flex items-center gap-3 text-lg font-semibold text-gray-950"><span className="flex size-7 items-center justify-center rounded-full bg-gray-950 text-sm text-white">{number}</span>{title}</h2>
   <span className="flex items-center gap-1.5 text-sm text-gray-600"><StepIcon state={state}/>{status}</span>
  </header>
  {children}
 </section>
}

/** Configurações › Fiscal e certificado: tudo o que a empresa precisa para emitir notas reais, em passos, numa página
 * (antes ficava numa janela dentro de Notas de serviço). Vale para NFS-e, NF-e, NFC-e e notas recebidas. */
export function FiscalSettingsPage(){
 const [fiscal,setFiscal]=useState<FiscalData|null>(null),[form,setForm]=useState<FiscalData>(blank),[loading,setLoading]=useState(true)
 const [certificate,setCertificate]=useState<Certificate|null>(null),[provider,setProvider]=useState<Provider|null>(null)
 const [lookingUp,setLookingUp]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[issues,setIssues]=useState<FieldIssue[]>([]),[message,setMessage]=useState(''),[origin,setOrigin]=useState(1)
 // Dados, certificado ou emissão mudaram: o quadro da NFS-e confere de novo se a empresa pode emitir.
 const [mudancas,setMudancas]=useState(0)
 const loadStatus=useCallback(async()=>{
  const [cert,prov]=await Promise.all([json<Certificate>(URL_CONFIGURACAO+'/certificado').catch(()=>null),json<Provider>(URL_CONFIGURACAO+'/provedor').catch(()=>null)])
  setCertificate(cert);setProvider(prov)
 },[])
 useEffect(()=>{
  let active=true
  void json<{record:FiscalData|null}>(URL_CONFIGURACAO).then(data=>{if(!active)return;setFiscal(data.record);setForm(toForm(data.record));if(data.record)void loadStatus()})
   .catch(e=>{if(active)setError(e instanceof Error?e.message:'Não foi possível carregar os dados fiscais.')}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[loadStatus])
 // Preenche o passo 1 com os dados públicos da Receita (razão social, endereço, código IBGE e se é MEI).
 async function fillFromCnpj(){
  setOrigin(1);setLookingUp(true);setError('');setIssues([]);setMessage('')
  try{
   const data=await json<CnpjLookup>(`/api/erp/consultas?tipo=cnpj&numero=${encodeURIComponent(form.cnpj)}`)
   setForm(current=>({...current,razao_social:data.nome||current.razao_social,nome_fantasia:data.nome_fantasia||current.nome_fantasia,
    endereco_logradouro:data.logradouro||current.endereco_logradouro,endereco_numero:data.numero||current.endereco_numero,endereco_bairro:data.bairro||current.endereco_bairro,
    endereco_cep:data.cep||current.endereco_cep,endereco_municipio:data.cidade||current.endereco_municipio,endereco_uf:data.uf||current.endereco_uf,
    endereco_codigo_municipio:data.codigo_municipio_ibge||current.endereco_codigo_municipio,
    regime_tributario:data.mei==='sim'?'mei':data.optante_simples==='sim'&&current.regime_tributario!=='simples_nacional_excesso'?'simples_nacional':current.regime_tributario}))
   const inactive=data.situacao&&data.situacao.toUpperCase()!=='ATIVA'?` Atenção: situação na Receita "${data.situacao}".`:''
   setMessage(`Dados da Receita preenchidos${data.mei==='sim'?' (MEI)':''}. Confira e clique em Salvar dados fiscais.${inactive}`)
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível consultar o CNPJ.')}finally{setLookingUp(false)}
 }
 async function save(from:number){
  setOrigin(from);setBusy(true);setError('');setIssues([]);setMessage('')
  try{const data=await json<{record:FiscalData}>(URL_CONFIGURACAO,{method:'PUT',headers:{'Content-Type':'application/json'},
   // Só os campos do formulário: o registro carregado traz id, ambiente, provedor e CST, que o servidor não aceita aqui.
   body:JSON.stringify({...Object.fromEntries(Object.keys(blank()).map(key=>[key,form[key as keyof FiscalData]])),aliquota_iss_padrao:form.aliquota_iss_padrao?Number(form.aliquota_iss_padrao):null,
    ...Object.fromEntries(NUMEROS.map(key=>[key,form[key]===''||form[key]==null?null:Number(form[key])])),
    // Vazios do banco viram '' no formulário; aqui voltam a ser booleanos.
    ibscbs_regime_regular:form.ibscbs_regime_regular===true,emitir_nota_ao_confirmar:form.emitir_nota_ao_confirmar===true,
    ...Object.fromEntries(RATES.map(key=>[key,form[key]===''||form[key]==null?null:Number(String(form[key]).replace(',','.'))]))})})
   const first=!fiscal;setFiscal(data.record);setForm(toForm(data.record))
   setMessage(first?'Dados fiscais salvos. Agora envie o certificado digital (passo 2).':'Dados fiscais salvos. Eles valem para as próximas notas.')
   if(first)void loadStatus()
   setMudancas(n=>n+1)
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar os dados fiscais.');setIssues(issuesOf(e))}finally{setBusy(false)}
 }
 const issueOf=(key:string)=>issues.find(issue=>issue.campo===key)
 const field=(key:keyof FiscalData,label:string,props:Record<string,unknown>={})=>{
  const issue=issueOf(key)
  return <Label key={key} className="grid content-start gap-1.5">{label}<Input value={String(form[key]??'')} aria-invalid={issue?true:undefined}
   className={issue?'border-red-500':undefined} onChange={e=>setForm(current=>({...current,[key]:e.target.value}))} {...props}/>
   {issue&&<span className="text-xs font-normal text-red-700">{issue.mensagem}</span>}</Label>
 }
 const feedback=(n:number)=>origin!==n?null:<>{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {issues.length>0&&<ul className="list-disc pl-5 text-sm text-red-700">{issues.map((issue,i)=><li key={i}>{LABELS[issue.campo]??issue.campo}: {issue.mensagem}</li>)}</ul>}
  {message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}</>
 const saveButton=(n:number)=><div className="flex justify-end"><Button disabled={busy} onClick={()=>void save(n)}>{busy?<Loader2 className="size-4 animate-spin"/>:null}Salvar dados fiscais</Button></div>

 const real=!!provider&&provider.provedor!=='simulador_local'
 const steps:{state:StepState;status:string}[]=[
  fiscal?{state:'feito',status:'Preenchidos'}:{state:'pendente',status:'A preencher'},
  !certificate||certificate.situacao==='ausente'?{state:'pendente',status:'Nenhum certificado'}:certificate.situacao==='vencido'?{state:'atencao',status:'Vencido'}
   :certificate.situacao==='vencendo'?{state:'atencao',status:`Vence em ${certificate.dias_para_vencer} dia(s)`}:{state:'feito',status:'Válido'},
  real?{state:'feito',status:`Governo em ${provider!.ambiente==='producao'?'produção':'homologação (teste)'}`}:{state:'pendente',status:'Simulador (sem validade fiscal)'},
 ]
 const missing=steps.filter(step=>step.state!=='feito').length

 return <div className="pb-10">
  <ErpWorkspaceHeader section="Configurações" title="Fiscal e certificado"/>
  <div className="grid max-w-[1064px] gap-5 px-[var(--erp-gutter)]">
   <p className="text-sm text-gray-600">Valem para a NFS-e, a NF-e, a NFC-e e as notas recebidas. Faça os passos na ordem; os padrões do passo 4 você pode ajustar quando quiser.</p>
   {loading?<p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Carregando…</p>:
    <nav aria-label="Situação da emissão" className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border p-4 text-sm ${missing?'border-amber-200 bg-amber-50 text-amber-950':'border-emerald-200 bg-emerald-50 text-emerald-950'}`}>
     <strong className="font-semibold">{missing?`Faltam ${missing} passo(s) para emitir notas reais`:'Pronto para emitir notas reais'}</strong>
     {['Dados da empresa','Certificado digital','Emissão'].map((label,i)=><a key={label} href={'#passo-'+(i+1)} className="flex items-center gap-1.5 underline-offset-2 hover:underline"><StepIcon state={steps[i].state}/>{label}</a>)}
    </nav>}

   <Step id="passo-1" number={1} title="Dados da empresa" state={steps[0].state} status={steps[0].status}>
    <p className="-mt-2 text-sm text-gray-600">Entram como emitente em todas as notas. Digite o CNPJ e use “Buscar na Receita” para preencher o resto; depois confira com o contador.</p>
    <fieldset disabled={busy||loading} className="grid gap-4 sm:grid-cols-2">
     <div className="grid content-start gap-1.5">
      {field('cnpj','CNPJ',{placeholder:'00.000.000/0000-00'})}
      <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={lookingUp||limparDocumento(form.cnpj).length!==14} onClick={()=>void fillFromCnpj()}>
       {lookingUp?<Loader2 className="size-4 animate-spin"/>:null}Buscar na Receita</Button>
     </div>
     {field('razao_social','Razão social')}{field('nome_fantasia','Nome fantasia')}
     {field('inscricao_municipal','Inscrição municipal',{placeholder:form.regime_tributario==='mei'?'MEI não precisa':'Se a prefeitura cadastrou'})}
     {field('inscricao_estadual','Inscrição estadual',{maxLength:14,placeholder:'Se vender produtos'})}
     <Label className="grid gap-1.5">Regime tributário<ErpChoice label="Regime tributário" value={form.regime_tributario} onChange={regime_tributario=>setForm(current=>({...current,regime_tributario}))} options={REGIMES.map(([value,label])=>[value,label] as [string,string])}/></Label>
     {field('endereco_logradouro','Logradouro')}{field('endereco_numero','Número')}{field('endereco_bairro','Bairro')}{field('endereco_cep','CEP')}
     {field('endereco_municipio','Município')}{field('endereco_uf','UF',{maxLength:2})}
     {field('endereco_codigo_municipio','Código IBGE do município',{maxLength:7,placeholder:'Em branco: achamos pelo município'})}
    </fieldset>
    {feedback(1)}{saveButton(1)}
   </Step>

   <Step id="passo-2" number={2} title="Certificado digital" state={steps[1].state} status={steps[1].status}>
    <p className="-mt-2 text-sm text-gray-600">O certificado A1 (arquivo .pfx) assina as notas. Ele e a senha ficam guardados cifrados; a senha nunca é mostrada de volta.</p>
    <FiscalCertificateSection enabled={!!fiscal} onChanged={()=>{void loadStatus();setMudancas(n=>n+1)}}/>
   </Step>

   <Step id="passo-3" number={3} title="Emissão" state={steps[2].state} status={steps[2].status}>
    <p className="-mt-2 text-sm text-gray-600">No simulador as notas não têm validade fiscal. Pelo governo elas são reais, sem conta nem custo por nota. Comece em homologação (teste) e só passe para produção depois de uma nota de teste autorizada.</p>
    <FiscalProviderSection enabled={!!fiscal} onChanged={()=>{void loadStatus();setMudancas(n=>n+1)}}/>
    <GovernmentRouteSection key={mudancas} enabled={!!fiscal}/>
   </Step>

   <Step id="passo-4" number={4} title="Numeração e padrões" state={fiscal?'feito':'pendente'} status={fiscal?'Opcional':'Depois do passo 1'}>
    <fieldset disabled={busy||loading} className="grid gap-4 sm:grid-cols-2">
     <p className="text-sm font-medium text-gray-700 sm:col-span-2">Notas de serviço (NFS-e)</p>
     {field('serie_dps','Série do DPS',{maxLength:5})}{field('aliquota_iss_padrao','Alíquota de ISS padrão (%)',{type:'number',min:2,max:5,step:'0.01'})}
     <p className="text-sm font-medium text-gray-700 sm:col-span-2">NF-e e NFC-e de produtos</p>
     <p className="-mt-2 text-xs text-gray-600 sm:col-span-2">O ERP dá o número das notas. Se a empresa já emitia em outro sistema, informe de que número continuar, ou use uma série nova. Em branco: série 1, começando do número 1.</p>
     {field('serie_nfe','Série da NF-e',{type:'number',min:0,max:889,placeholder:'1'})}{field('proximo_numero_nfe','Próximo número da NF-e',{type:'number',min:1,placeholder:'1'})}
     {field('serie_nfce','Série da NFC-e',{type:'number',min:0,max:889,placeholder:'1'})}{field('proximo_numero_nfce','Próximo número da NFC-e',{type:'number',min:1,placeholder:'1'})}
     {field('natureza_operacao_padrao','Natureza de operação padrão',{maxLength:60,placeholder:'Venda de mercadoria'})}
     {field('documento_contador','CNPJ ou CPF do contador',{maxLength:18,placeholder:'Opcional'})}
     <p className="-mt-2 text-xs text-gray-600 sm:col-span-2">O contador fica autorizado a baixar o XML da NF-e. Na Bahia a SEFAZ exige: se a empresa não tem contador, deixe em branco e a nota sai com o CNPJ da própria SEFAZ.</p>
     <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4" checked={!!form.emitir_nota_ao_confirmar} onChange={e=>setForm(current=>({...current,emitir_nota_ao_confirmar:e.target.checked}))}/>Emitir a NF-e automaticamente ao confirmar uma venda com produtos</label>
     <p className="text-sm font-medium text-gray-700 sm:col-span-2">Reforma tributária (IBS/CBS)</p>
     <p className="-mt-2 text-xs text-gray-600 sm:col-span-2">A classificação padrão vale para produtos e serviços sem a sua. No Simples, o IBS e a CBS são obrigatórios a partir de 01/03/2027. Até lá valem as alíquotas de teste (CBS 0,9% e IBS 0,1%); depois, CBS 10,4% e IBS 0,1%. As duas já vêm sozinhas: só preencha as alíquotas abaixo se forem diferentes. Confira com o contador.</p>
     <div className="grid gap-1.5 text-sm font-medium sm:col-span-2"><span id="ibscbs-padrao-label">Classificação padrão do IBS/CBS</span>
      <ErpTaxClassificationSelect value={form.ibscbs_classificacao_padrao||''} documento="ambos" emptyLabel="Sem classificação padrão" onChange={value=>setForm(current=>({...current,ibscbs_classificacao_padrao:value}))}/></div>
     {form.regime_tributario.startsWith('simples')&&<>
      <Label className="grid gap-1.5">Atividade no Simples (padrão)<ErpChoice label="Atividade no Simples (padrão)" value={form.codigo_atividade_simples_padrao||''} onChange={value=>setForm(current=>({...current,codigo_atividade_simples_padrao:value}))} emptyLabel="Sem padrão" options={SIMPLES_ACTIVITY_CODES.map(item=>[item.value,item.label] as [string,string])}/></Label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4" checked={!!form.ibscbs_regime_regular} onChange={e=>setForm(current=>({...current,ibscbs_regime_regular:e.target.checked}))}/>Recolho IBS e CBS pelo regime regular</label>
      {!form.ibscbs_regime_regular&&<>{form.regime_tributario==='simples_nacional'&&field('aliquota_ibs_simples','IBS dentro do Simples (%)',{inputMode:'decimal',placeholder:'Conforme a faixa do anexo'})}
       {field('aliquota_cbs_simples','CBS dentro do Simples (%)',{inputMode:'decimal',placeholder:'Conforme a faixa do anexo'})}</>}
     </>}
     {field('aliquota_cbs','Alíquota da CBS (%)',{inputMode:'decimal',placeholder:'Automática'})}{field('aliquota_ibs_estadual','IBS estadual (%)',{inputMode:'decimal',placeholder:'Automática'})}
     {field('aliquota_ibs_municipal','IBS municipal (%)',{inputMode:'decimal',placeholder:'Automática'})}
    </fieldset>
    {feedback(4)}{saveButton(4)}
    <NfeNumberDisableSection enabled={!!fiscal}/>
    <p className="text-sm text-gray-600">Os cenários de CFOP, ICMS, ST e IBS/CBS por operação ficam em <Link href="/erp/vendas/regras-fiscais" className="underline">Regras fiscais</Link>.</p>
   </Step>
  </div>
 </div>
}
