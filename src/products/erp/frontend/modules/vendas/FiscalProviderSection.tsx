'use client'
import {useCallback,useEffect,useState} from 'react'
import {Loader2,PlugZap} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {parseErpResponse} from '../../services/erpProfessionalClient'
import {ErpChoice} from '../../components/ErpChoice'
import {useErpConfirmation} from '../../components/ErpConfirmation'

type Credential={configurada:boolean;final:string|null;aviso_cadastrado:boolean;validada_em:string|null;ultimo_teste:Record<string,unknown>}
type Provider={configurado:boolean;provedor:string;ambiente:'homologacao'|'producao';provedores:{id:string;nome:string}[];credenciais:Record<string,Credential>;conta_plataforma?:boolean}
const URL_PROVEDOR='/api/erp/notas-servico/configuracao/provedor'
const send=async<T,>(method:string,body:unknown)=>parseErpResponse<T>(await fetch(URL_PROVEDOR,{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))

/** Provedor de emissão da empresa, em Configurações › Fiscal e certificado: simulador ou Notaas, homologação ou produção.
 * Com a conta do Otto na Notaas (conta_plataforma), a empresa não cola chave: ao ligar, o Otto cadastra a empresa e o
 * certificado lá. Sem ela, a tela pede a chave da Notaas (guardada cifrada; só os 4 últimos caracteres aparecem).
 * Notas já criadas ficam no provedor em que nasceram. */
export function FiscalProviderSection({enabled,onChanged}:{enabled:boolean;onChanged?:()=>void}){
 const confirmAction=useErpConfirmation()
 const [data,setData]=useState<Provider|null>(null),[unavailable,setUnavailable]=useState(false)
 const [provedor,setProvedor]=useState('simulador_local'),[ambiente,setAmbiente]=useState<'homologacao'|'producao'>('homologacao')
 const [chave,setChave]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 // keepChoice: depois de salvar a chave, a escolha de provedor/ambiente que a pessoa está fazendo continua na tela.
 const load=useCallback(async(keepChoice=false)=>{
  try{const result=await parseErpResponse<Provider>(await fetch(URL_PROVEDOR,{cache:'no-store'}));setData(result)
   // No simulador, a escolha já começa na API do governo: é o caminho padrão para a NFS-e real.
   if(!keepChoice){setProvedor(result.provedor==='simulador_local'?'governo_nacional':result.provedor);setAmbiente(result.ambiente)};setUnavailable(false)}
  catch{setUnavailable(true)}
 },[])
 useEffect(()=>{if(enabled)void load()},[enabled,load])
 const credential=data?.credenciais[provedor]
 const plataforma=Boolean(data?.conta_plataforma)
 const governo=provedor==='governo_nacional'
 async function saveKey(){
  if(!chave.trim())return;setBusy(true);setError('');setMessage('')
  try{const result=await send<{final:string}>('POST',{provedor,chave:chave.trim()});setChave('');setMessage(`Chave salva (final ${result.final}) e aviso de retorno cadastrado no provedor. Agora clique em “Usar este provedor”.`);await load(true)}
  catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar a chave.')}finally{setBusy(false)}
 }
 async function apply(){
  const toProduction=ambiente==='producao'&&data?.ambiente!=='producao'
  if(toProduction&&!await confirmAction('Em produção as notas têm validade fiscal e são enviadas à prefeitura e à SEFAZ. Ligar a emissão real em produção?'))return
  setBusy(true);setError('');setMessage('')
  try{await send('PUT',{provedor,ambiente:provedor==='simulador_local'?'homologacao':ambiente,...(toProduction?{confirmar_producao:true}:{})})
   setMessage(provedor==='simulador_local'?'Notas novas voltam a ser simuladas.':governo?`Notas de serviço novas saem pela API do governo em ${ambiente==='producao'?'produção':'homologação (teste, sem validade fiscal)'}.`:`Notas novas saem pela ${data?.provedores.find(p=>p.id===provedor)?.nome??provedor} em ${ambiente==='producao'?'produção':'homologação'}.`)
   await load();onChanged?.()}
  catch(e){setError(e instanceof Error?e.message:'Não foi possível trocar o provedor.')}finally{setBusy(false)}
 }
 if(!enabled)return <section className="rounded-lg border p-4 text-sm text-gray-600">Salve os dados fiscais para escolher o provedor de emissão.</section>
 const teste=credential?.ultimo_teste as {pronta_para_emitir?:boolean;certificado_configurado?:boolean|null;municipio?:{nome:string}|null;sistema?:string|null}|undefined
 const changed=data&&(provedor!==data.provedor||(provedor!=='simulador_local'&&ambiente!==data.ambiente))
 return <section className="grid gap-3 rounded-lg border p-4">
  <h3 className="flex items-center gap-2 font-medium"><PlugZap className="size-4"/>Provedor de emissão</h3>
  {unavailable?<p className="text-sm text-gray-600">Não foi possível consultar o provedor agora.</p>:!data?<p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Carregando…</p>:<>
   <p className={`rounded-lg border p-3 text-sm ${data.provedor==='simulador_local'?'border-amber-200 bg-amber-50 text-amber-900':data.ambiente==='producao'?'border-emerald-200 bg-emerald-50 text-emerald-900':'border-sky-200 bg-sky-50 text-sky-900'}`}>
    {data.provedor==='simulador_local'?'Agora: simulador. As notas não têm validade fiscal.'
     :`Agora: ${data.provedores.find(p=>p.id===data.provedor)?.nome??data.provedor} em ${data.ambiente==='producao'?'produção (notas com validade fiscal)':'homologação (teste, sem validade fiscal)'}.`}
   </p>
   <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
    <Label className="grid gap-1">Provedor<ErpChoice label="Provedor" value={provedor} onChange={setProvedor} disabled={busy} options={data.provedores.map(p=>[p.id,p.nome] as [string,string])}/></Label>
    {provedor!=='simulador_local'?<Label className="grid gap-1">Ambiente<ErpChoice label="Ambiente" value={ambiente} onChange={value=>setAmbiente(value as 'homologacao'|'producao')} disabled={busy} options={[['homologacao','Homologação (teste)'],['producao','Produção (validade fiscal)']]}/></Label>:null}
   </fieldset>
   {governo?<div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm">
    <p>A NFS-e sai direto pelo Emissor Nacional do governo, assinada com o certificado do passo 2. Sem conta, chave nem custo por nota. MEI e empresas do Simples emitem por ela em qualquer município.</p>
    <p className="text-gray-600">Comece em homologação: o governo autoriza a nota de teste na produção restrita, sem validade fiscal. A produção só libera depois de uma nota de teste autorizada. NF-e e NFC-e de produto continuam precisando da Notaas.</p>
   </div>:null}
   {provedor!=='simulador_local'&&!governo&&plataforma?<div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm">
    <p>A emissão usa a conta do Otto na Notaas: não precisa criar conta nem chave. Ao clicar em “Usar este provedor”, o Otto cadastra a empresa com os dados do passo 1 e o certificado do passo 2.</p>
    {teste&&teste.pronta_para_emitir!==undefined?<p className="text-gray-700">Última validação: {teste.municipio?.nome?`${teste.municipio.nome}${teste.sistema?` (${teste.sistema})`:''} · `:''}
     {teste.certificado_configurado===false?'falta o certificado A1 no provedor':teste.pronta_para_emitir?'pronta para emitir':'ainda não está pronta para emitir'}.</p>:null}
   </div>:null}
   {provedor!=='simulador_local'&&!governo&&!plataforma?<div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm">
    <p>{credential?.configurada?<>Chave configurada (final <b>{credential.final}</b>). {credential.aviso_cadastrado?'Aviso de retorno cadastrado no provedor.':'Aviso de retorno ainda não cadastrado.'}</>
     :'Nenhuma chave cadastrada. Gere a chave no painel do provedor e cole abaixo.'}</p>
    {teste&&teste.pronta_para_emitir!==undefined?<p className="text-gray-700">Última validação: {teste.municipio?.nome?`${teste.municipio.nome}${teste.sistema?` (${teste.sistema})`:''} · `:''}
     {teste.certificado_configurado===false?'falta o certificado A1 no provedor':teste.pronta_para_emitir?'pronta para emitir':'ainda não está pronta para emitir'}.</p>:null}
    <div className="flex flex-col gap-2 sm:flex-row"><Input type="password" autoComplete="off" placeholder={credential?.configurada?'Nova chave (para trocar)':'Chave da API'} value={chave} onChange={e=>setChave(e.target.value)} aria-label="Chave da API do provedor"/>
     <Button variant="outline" disabled={busy||chave.trim().length<10} onClick={()=>void saveKey()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}{credential?.configurada?'Trocar chave':'Salvar chave'}</Button></div>
    <p className="text-xs text-gray-600">O certificado A1 da empresa precisa estar cadastrado no painel do provedor para emitir. Use “Validar no provedor” numa nota para conferir tudo sem emitir.</p>
   </div>:null}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   {message&&<p className="text-sm text-emerald-800">{message}</p>}
   <div className="flex justify-end"><Button disabled={busy||!changed||(provedor==='notaas'&&!plataforma&&!credential?.configurada)} onClick={()=>void apply()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}Usar este provedor</Button></div>
  </>}
 </section>
}
