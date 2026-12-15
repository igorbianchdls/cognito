'use client'
import {useCallback,useEffect,useState} from 'react'
import {Landmark,Loader2,RefreshCw} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {parseErpResponse} from '../../services/erpProfessionalClient'
import {ErpChoice} from '../../components/ErpChoice'

type Decisao={destino:'governo'|'provedor'|'bloqueada';motivo:string}
type Config={configurado:false;ativo:boolean}|{configurado:true;ativo:boolean;provedor_empresa:string;ambiente:string;nfse_rota:'automatico'|'governo'|'provedor'
 serie_dps_governo:string;serie_dps_governo_teste:string;governo_informar_im:boolean;percentual_tributos_aproximado:number|null
 municipio:{codigo:string;nome:string;uf:string;aderente_emissor_nacional:boolean|null;verificado_em:string|null}
 certificado:{situacao:string;cnpj:string|null};homologado_em:string|null;decisao:Decisao;decisao_automatica:Decisao
 mes:{pelo_governo:number;pelo_provedor:number;custo_nota_provedor:number|null;economia:number|null}}
const URL_GOVERNO='/api/erp/notas-servico/configuracao/governo'
const money=(value:number)=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})

/** NFS-e pela API do governo (gratuita), em Configurações › Fiscal e certificado. Cada nota real escolhe a rota sozinha: governo
 * quando o município aceita, o certificado está ok e o teste em homologação passou; senão, o provedor. */
export function GovernmentRouteSection({enabled,canManage=true}:{enabled:boolean;canManage?:boolean}){
 const [data,setData]=useState<Config|null>(null),[unavailable,setUnavailable]=useState(false)
 const [rota,setRota]=useState<'automatico'|'governo'|'provedor'>('provedor'),[percentual,setPercentual]=useState(''),[informarIm,setInformarIm]=useState(false)
 const [serie,setSerie]=useState('900'),[serieTeste,setSerieTeste]=useState('901')
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const fill=(result:Config)=>{setData(result);if(result.configurado){setRota(result.nfse_rota);setPercentual(result.percentual_tributos_aproximado==null?'':String(result.percentual_tributos_aproximado).replace('.',','))
  setInformarIm(result.governo_informar_im);setSerie(result.serie_dps_governo);setSerieTeste(result.serie_dps_governo_teste)}}
 const load=useCallback(async()=>{
  try{fill(await parseErpResponse<Config>(await fetch(URL_GOVERNO,{cache:'no-store'})));setUnavailable(false)}catch{setUnavailable(true)}
 },[])
 useEffect(()=>{if(enabled)void load()},[enabled,load])
 async function save(extra:{nfse_rota?:'automatico'|'governo'|'provedor';verificar_municipio?:boolean}={}){
  setBusy(true);setError('');setMessage('')
  const value=percentual.trim()?Number(percentual.replace(',','.')):null
  try{
   const result=await parseErpResponse<Config>(await fetch(URL_GOVERNO,{method:'PUT',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    nfse_rota:extra.nfse_rota??rota,serie_dps_governo:serie,serie_dps_governo_teste:serieTeste,governo_informar_im:informarIm,percentual_tributos_aproximado:value,
    ...(extra.verificar_municipio?{verificar_municipio:true}:{})})}))
   fill(result);setMessage(extra.verificar_municipio?'Município consultado no Sistema Nacional NFS-e.':'Rota da NFS-e salva. Vale para as notas novas e para as que ainda não foram enviadas.')
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.')}finally{setBusy(false)}
 }
 if(!enabled)return null
 if(unavailable)return <section className="rounded-lg border p-4 text-sm text-gray-600">Não foi possível consultar a emissão pelo governo agora.</section>
 if(!data)return <section className="flex items-center gap-2 rounded-lg border p-4 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Carregando…</section>
 if(!data.configurado)return null
 const simulador=data.provedor_empresa==='simulador_local'
 // Empresa que escolheu a API do governo como provedor: emite sempre por ela, então a escolha de rota não se aplica.
 const soGoverno=data.provedor_empresa==='governo_nacional'
 const auto=data.decisao_automatica
 const destino=data.decisao.destino==='governo'?'pela API do governo (sem custo)':data.decisao.destino==='bloqueada'?'bloqueadas':'pelo provedor (Notaas)'
 return <section className="grid gap-3 rounded-lg border p-4" aria-label="NFS-e pela API do governo">
  <h3 className="flex items-center gap-2 font-medium"><Landmark className="size-4"/>NFS-e pela API do governo</h3>
  {!data.ativo?<p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">A emissão pela API do governo está desligada no momento. As notas saem pelo provedor.</p>:null}
  {simulador?<p className="text-sm text-gray-600">Escolha “API do governo” acima para emitir NFS-e real sem custo. MEI e empresas do Simples emitem por ela em qualquer município.</p>:<>
   {/* Aviso de um clique para quem ainda está só no provedor e já poderia usar o governo. */}
   {!soGoverno&&data.nfse_rota==='provedor'&&canManage?<div className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 sm:flex-row sm:items-center sm:justify-between">
    <span>Sua empresa pode emitir a NFS-e de graça pela API do governo quando o município aceita. {auto.destino==='governo'?'Tudo pronto para começar.':`Ainda falta: ${auto.motivo}`}</span>
    <Button size="sm" disabled={busy} onClick={()=>{setRota('automatico');void save({nfse_rota:'automatico'})}}>Usar a rota automática</Button>
   </div>:null}
   <p className={`rounded-lg border p-3 text-sm ${data.decisao.destino==='governo'?'border-emerald-200 bg-emerald-50 text-emerald-900':data.decisao.destino==='bloqueada'?'border-red-200 bg-red-50 text-red-900':'border-sky-200 bg-sky-50 text-sky-900'}`}>
    Notas novas saem {destino}. {data.decisao.motivo}
   </p>
   <ul className="grid gap-1 text-sm text-gray-700">
    <li>Certificado A1: {data.certificado.situacao==='ausente'?'não enviado':data.certificado.situacao==='vencido'?'vencido':data.certificado.situacao==='vencendo'?'vencendo (envie o novo no passo 2)':'válido'}.</li>
    <li className="flex flex-wrap items-center gap-2">Município {data.municipio.nome}{data.municipio.uf?`/${data.municipio.uf}`:''}: {data.municipio.aderente_emissor_nacional===null?'ainda não verificado (não é preciso para MEI e Simples)'
     :data.municipio.aderente_emissor_nacional?'emite pelo Emissor Nacional':'tem sistema próprio (vale só para lucro presumido e real; MEI e Simples emitem pelo governo)'}
     {data.municipio.verificado_em?` (conferido em ${new Date(data.municipio.verificado_em).toLocaleDateString('pt-BR')})`:''}.
     {canManage?<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void save({verificar_municipio:true})}><RefreshCw className="size-3"/>Verificar agora</Button>:null}</li>
    <li>Teste em homologação: {data.homologado_em?`aprovado em ${new Date(data.homologado_em).toLocaleDateString('pt-BR')}`:'ainda não houve nota autorizada pelo governo em homologação (exigido antes da produção na rota automática).'}</li>
    <li>Este mês (produção): {data.mes.pelo_governo} nota(s) pelo governo e {data.mes.pelo_provedor} pelo provedor{data.mes.economia!==null&&data.mes.pelo_governo?` — economia estimada de ${money(data.mes.economia)}`:''}.</li>
   </ul>
   <fieldset disabled={busy||!canManage} className="grid gap-3 sm:grid-cols-2">
    {soGoverno?null:<Label className="grid gap-1">Rota da NFS-e<ErpChoice label="Rota da NFS-e" value={rota} onChange={value=>setRota(value as typeof rota)} disabled={busy||!canManage}
     options={[['automatico','Automática: governo quando der, senão provedor'],['governo','Sempre pelo governo'],['provedor','Sempre pelo provedor']]}/></Label>}
    <Label className="grid gap-1">Percentual aproximado de tributos (%)<Input inputMode="decimal" placeholder="Ex.: 6,00" value={percentual} onChange={e=>setPercentual(e.target.value)}/>
     <span className="text-xs font-normal text-gray-600">Lei 12.741. MEI não precisa. No Simples, o percentual do Simples da sua faixa. Peça ao contador.</span></Label>
    <Label className="grid gap-1">Série da DPS no governo (produção)<Input inputMode="numeric" value={serie} onChange={e=>setSerie(e.target.value.replace(/\D/g,'').slice(0,5))}/></Label>
    <Label className="grid gap-1">Série da DPS no governo (homologação)<Input inputMode="numeric" value={serieTeste} onChange={e=>setSerieTeste(e.target.value.replace(/\D/g,'').slice(0,5))}/></Label>
    <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={informarIm} onChange={e=>setInformarIm(e.target.checked)}/>
     <span>Informar a inscrição municipal na nota do governo. Marque só se a prefeitura cadastrou a empresa no cadastro nacional (CNC); sem esse cadastro o governo recusa a nota.</span></label>
   </fieldset>
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   {message&&<p className="text-sm text-emerald-800">{message}</p>}
   {canManage?<div className="flex justify-end"><Button disabled={busy} onClick={()=>void save()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}{soGoverno?'Salvar ajustes da API do governo':'Salvar rota da NFS-e'}</Button></div>:null}
  </>}
 </section>
}
