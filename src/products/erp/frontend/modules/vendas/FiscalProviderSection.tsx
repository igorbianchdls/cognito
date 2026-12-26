'use client'
import {useCallback,useEffect,useState} from 'react'
import {Loader2,PlugZap} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Label} from '@/components/ui/label'
import {parseErpResponse} from '../../services/erpProfessionalClient'
import {ErpChoice} from '../../components/ErpChoice'
import {useErpConfirmation} from '../../components/ErpConfirmation'

type Provider={configurado:boolean;provedor:string;ambiente:'homologacao'|'producao';provedores:{id:string;nome:string}[]}
const URL_PROVEDOR='/api/erp/notas-servico/configuracao/provedor'
const send=async<T,>(method:string,body:unknown)=>parseErpResponse<T>(await fetch(URL_PROVEDOR,{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))

/** Como a empresa emite, em Configurações › Fiscal e certificado: simulador ou governo (sem custo), homologação ou produção.
 * Notas já criadas ficam no provedor em que nasceram. */
export function FiscalProviderSection({enabled,onChanged}:{enabled:boolean;onChanged?:()=>void}){
 const confirmAction=useErpConfirmation()
 const [data,setData]=useState<Provider|null>(null),[unavailable,setUnavailable]=useState(false)
 const [provedor,setProvedor]=useState('simulador_local'),[ambiente,setAmbiente]=useState<'homologacao'|'producao'>('homologacao')
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const load=useCallback(async()=>{
  try{const result=await parseErpResponse<Provider>(await fetch(URL_PROVEDOR,{cache:'no-store'}));setData(result)
   // No simulador, a escolha já começa no governo: é o caminho para as notas reais.
   setProvedor(result.provedor==='simulador_local'?'governo_nacional':result.provedor);setAmbiente(result.ambiente);setUnavailable(false)}
  catch{setUnavailable(true)}
 },[])
 useEffect(()=>{if(enabled)void load()},[enabled,load])
 async function apply(){
  const toProduction=ambiente==='producao'&&data?.ambiente!=='producao'
  if(toProduction&&!await confirmAction('Em produção as notas têm validade fiscal e são enviadas à prefeitura e à SEFAZ. Ligar a emissão real em produção?'))return
  setBusy(true);setError('');setMessage('')
  try{await send('PUT',{provedor,ambiente:provedor==='simulador_local'?'homologacao':ambiente,...(toProduction?{confirmar_producao:true}:{})})
   setMessage(provedor==='simulador_local'?'Notas novas voltam a ser simuladas.':`Notas novas saem pelo governo em ${ambiente==='producao'?'produção':'homologação (teste, sem validade fiscal)'}.`)
   await load();onChanged?.()}
  catch(e){setError(e instanceof Error?e.message:'Não foi possível trocar a emissão.')}finally{setBusy(false)}
 }
 if(!enabled)return <section className="rounded-lg border p-4 text-sm text-gray-600">Salve os dados fiscais para escolher como as notas saem.</section>
 const changed=data&&(provedor!==data.provedor||(provedor!=='simulador_local'&&ambiente!==data.ambiente))
 return <section className="grid gap-3 rounded-lg border p-4">
  <h3 className="flex items-center gap-2 font-medium"><PlugZap className="size-4"/>Como as notas saem</h3>
  {unavailable?<p className="text-sm text-gray-600">Não foi possível consultar a emissão agora.</p>:!data?<p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Carregando…</p>:<>
   <p className={`rounded-lg border p-3 text-sm ${data.provedor==='simulador_local'?'border-amber-200 bg-amber-50 text-amber-900':data.ambiente==='producao'?'border-emerald-200 bg-emerald-50 text-emerald-900':'border-sky-200 bg-sky-50 text-sky-900'}`}>
    {data.provedor==='simulador_local'?'Agora: simulador. As notas não têm validade fiscal.'
     :`Agora: ${data.provedores.find(p=>p.id===data.provedor)?.nome??data.provedor} em ${data.ambiente==='producao'?'produção (notas com validade fiscal)':'homologação (teste, sem validade fiscal)'}.`}
   </p>
   <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
    <Label className="grid gap-1">Emissão<ErpChoice label="Emissão" value={provedor} onChange={setProvedor} disabled={busy} options={data.provedores.map(p=>[p.id,p.nome] as [string,string])}/></Label>
    {provedor!=='simulador_local'?<Label className="grid gap-1">Ambiente<ErpChoice label="Ambiente" value={ambiente} onChange={value=>setAmbiente(value as 'homologacao'|'producao')} disabled={busy} options={[['homologacao','Homologação (teste)'],['producao','Produção (validade fiscal)']]}/></Label>:null}
   </fieldset>
   {provedor!=='simulador_local'?<div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm">
    <p>As notas vão direto ao governo, assinadas com o certificado do passo 2, sem conta em outro sistema nem custo por nota: a NFS-e pelo Emissor Nacional e a NF-e e a NFC-e pela SEFAZ.</p>
    <p className="text-gray-600">Para vender produtos com nota, a empresa precisa da inscrição estadual e do credenciamento na SEFAZ do estado (o contador faz). Comece em homologação: as notas de teste não têm validade fiscal. Na NFS-e, a produção só libera depois de uma nota de teste autorizada.</p>
   </div>:null}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   {message&&<p className="text-sm text-emerald-800">{message}</p>}
   <div className="flex justify-end"><Button disabled={busy||!changed} onClick={()=>void apply()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}Usar esta emissão</Button></div>
  </>}
 </section>
}
