'use client'
import {useCallback,useEffect,useState} from 'react'
import {KeyRound,Loader2} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {parseErpResponse} from '../../services/erpProfessionalClient'

type Certificate={record:{titular:string;cnpj:string;emissor:string|null;valido_ate:string;enviado_em:string}|null;situacao:'ausente'|'valido'|'vencendo'|'vencido';dias_para_vencer:number|null}
const URL_CERTIFICADO='/api/erp/notas-servico/configuracao/certificado'
const date=(value:string)=>new Date(value).toLocaleDateString('pt-BR')
const TONES:Record<Certificate['situacao'],string>={ausente:'border-gray-200 bg-gray-50 text-gray-700',valido:'border-emerald-200 bg-emerald-50 text-emerald-900',
 vencendo:'border-amber-200 bg-amber-50 text-amber-900',vencido:'border-red-200 bg-red-50 text-red-800'}

function summary(data:Certificate){
 if(!data.record)return 'Nenhum certificado enviado. Ele é necessário para emitir notas reais.'
 const base=`${data.record.titular} · válido até ${date(data.record.valido_ate)}`
 if(data.situacao==='vencido')return `${base}. Vencido: envie um certificado novo.`
 if(data.situacao==='vencendo')return `${base}. Vence em ${data.dias_para_vencer} dia(s): providencie a renovação.`
 return base
}
async function toBase64(file:File){
 const bytes=new Uint8Array(await file.arrayBuffer());let binary=''
 for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
 return btoa(binary)
}

/** Certificado digital A1 da empresa, em Configurações › Fiscal e certificado. A senha só é enviada, nunca exibida de volta. */
export function FiscalCertificateSection({enabled,onChanged}:{enabled:boolean;onChanged?:()=>void}){
 const [data,setData]=useState<Certificate|null>(null),[unavailable,setUnavailable]=useState(false)
 const [file,setFile]=useState<File|null>(null),[senha,setSenha]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const load=useCallback(async()=>{
  try{setData(await parseErpResponse<Certificate>(await fetch(URL_CERTIFICADO,{cache:'no-store'})));setUnavailable(false)}catch{setUnavailable(true)}
 },[])
 useEffect(()=>{if(enabled)void load()},[enabled,load])
 async function send(){
  if(!file||!senha)return;setBusy(true);setError('');setMessage('')
  try{
   const result=await parseErpResponse<Certificate&{reused:boolean;aviso_notaas?:string}>(await fetch(URL_CERTIFICADO,{method:'PUT',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({arquivo_base64:await toBase64(file),senha})}))
   setData(result);setFile(null);setSenha('');onChanged?.()
   setMessage(result.reused?'Este certificado já estava cadastrado.':'Certificado salvo. O arquivo e a senha ficam guardados de forma cifrada.')
   if(result.aviso_notaas)setError(`O certificado foi salvo no Otto, mas não chegou à Notaas: ${result.aviso_notaas} Ele será enviado de novo ao ligar a emissão no passo 3.`)
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível enviar o certificado.')}finally{setBusy(false)}
 }
 if(!enabled)return <section className="rounded-lg border p-4 text-sm text-gray-600">Salve os dados fiscais para enviar o certificado digital.</section>
 return <section className="grid gap-3 rounded-lg border p-4">
  <h3 className="flex items-center gap-2 font-medium"><KeyRound className="size-4"/>Certificado digital A1</h3>
  {unavailable?<p className="text-sm text-gray-600">Não foi possível consultar o certificado agora.</p>
   :!data?<p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="size-4 animate-spin"/>Carregando…</p>
   :<p className={`rounded-lg border p-3 text-sm ${TONES[data.situacao]}`}>{summary(data)}</p>}
  <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
   <Label>Arquivo .pfx<Input type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={e=>setFile(e.target.files?.[0]??null)}/></Label>
   <Label>Senha do certificado<Input type="password" autoComplete="off" value={senha} onChange={e=>setSenha(e.target.value)}/></Label>
  </fieldset>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {message&&<p className="text-sm text-emerald-800">{message}</p>}
  <div className="flex justify-end"><Button variant="outline" disabled={busy||!file||!senha} onClick={()=>void send()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}{data?.record?'Substituir certificado':'Enviar certificado'}</Button></div>
 </section>
}
