'use client'
import {useCallback,useEffect,useState} from 'react'
import {FileCode,Loader2} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'
import {parseErpResponse} from '../../services/erpProfessionalClient'

// Inutilização de numeração da NF-e/NFC-e: números pulados (falha antes da autorização) são inutilizados na SEFAZ pelo
// provedor. Pedido sem resposta fica "incerto" e pode ser repetido com a mesma chave (não duplica).
type Item={id:string;chave_operacao:string;modelo:number;serie:number|null;ano:number;numero_inicial:number;numero_final:number;justificativa:string;status:string;protocolo:string|null;mensagem:string|null;tem_xml:boolean;criado_em:string}
const STATUS:Record<string,string>={concluida:'Inutilizada',falha:'Recusada',incerta:'Sem resposta',enviando:'Enviando'}
const newKey=()=>globalThis.crypto?.randomUUID?.()??'00000000-0000-4000-8000-'+Date.now().toString(16).padStart(12,'0').slice(-12)

export function NfeNumberDisableSection({enabled}:{enabled:boolean}){
 const [items,setItems]=useState<Item[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [form,setForm]=useState({modelo:'55',serie:'',inicio:'',fim:'',justificativa:''}),[key,setKey]=useState(newKey)
 const load=useCallback(async()=>{try{setItems((await parseErpResponse<{items:Item[]}>(await fetch('/api/erp/inutilizacoes-nfe',{cache:'no-store'}))).items)}catch{setItems([])}},[])
 useEffect(()=>{if(enabled)void load()},[enabled,load])
 async function submit(retry?:Item){
  setBusy(true);setError('');setMessage('')
  try{
   const dados=retry?{modelo:retry.modelo,serie:retry.serie,ano:retry.ano,numero_inicial:retry.numero_inicial,numero_final:retry.numero_final,justificativa:retry.justificativa}
    :{modelo:Number(form.modelo),...(form.serie.trim()?{serie:Number(form.serie)}:{}),numero_inicial:Number(form.inicio),...(form.fim.trim()?{numero_final:Number(form.fim)}:{}),justificativa:form.justificativa.trim()}
   const out=await parseErpResponse<{record:Item}>(await fetch('/api/erp/inutilizacoes-nfe',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chave_operacao:retry?retry.chave_operacao:key,dados})}))
   const r=out.record
   setMessage(r.status==='concluida'?`Numeração ${r.numero_inicial}${r.numero_final!==r.numero_inicial?` a ${r.numero_final}`:''} inutilizada (protocolo ${r.protocolo}).`
    :r.status==='incerta'?'O provedor não respondeu. Use "Tentar de novo": pedir a mesma faixa outra vez não duplica.':`A SEFAZ recusou: ${r.mensagem??'veja os detalhes'}.`)
   if(!retry){setForm({modelo:form.modelo,serie:form.serie,inicio:'',fim:'',justificativa:''});setKey(newKey())}
   await load()
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível inutilizar.')}finally{setBusy(false)}
 }
 if(!enabled)return null
 return <section className="space-y-3 border-t pt-4">
  <h3 className="font-medium">Inutilizar numeração da NF-e</h3>
  <p className="text-sm text-gray-600">Para números que ficaram pulados (a nota falhou antes de ser autorizada). Não vale para nota autorizada: essa se cancela.</p>
  <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-4">
   <Label>Modelo<select aria-label="Modelo da numeração" className="mt-2 h-10 w-full rounded border bg-white px-3" value={form.modelo} onChange={e=>setForm({...form,modelo:e.target.value})}><option value="55">NF-e (55)</option><option value="65">NFC-e (65)</option></select></Label>
   <Label>Série<Input className="mt-2" inputMode="numeric" placeholder="Padrão" value={form.serie} onChange={e=>setForm({...form,serie:e.target.value.replace(/\D/g,'')})}/></Label>
   <Label>Do número<Input className="mt-2" inputMode="numeric" value={form.inicio} onChange={e=>setForm({...form,inicio:e.target.value.replace(/\D/g,'')})}/></Label>
   <Label>Até o número<Input className="mt-2" inputMode="numeric" placeholder="O mesmo" value={form.fim} onChange={e=>setForm({...form,fim:e.target.value.replace(/\D/g,'')})}/></Label>
   <Label className="sm:col-span-4">Justificativa (15 a 255 caracteres)<Input className="mt-2" maxLength={255} value={form.justificativa} onChange={e=>setForm({...form,justificativa:e.target.value})}/></Label>
  </fieldset>
  <div className="flex justify-end"><Button variant="outline" disabled={busy||!form.inicio||form.justificativa.trim().length<15} onClick={()=>void submit()}>{busy?<Loader2 className="size-4 animate-spin"/>:null}Inutilizar na SEFAZ</Button></div>
  {message&&<p role="status" className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{message}</p>}
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {items.length>0&&<ul className="divide-y rounded border text-sm">{items.map(item=><li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
   <span className="font-medium">{item.modelo===65?'NFC-e':'NF-e'} {item.serie!=null?`série ${item.serie} · `:''}{item.numero_inicial}{item.numero_final!==item.numero_inicial?` a ${item.numero_final}`:''}</span>
   <span className="text-gray-600">{STATUS[item.status]??item.status}{item.protocolo?` · protocolo ${item.protocolo}`:''}</span>
   {item.status==='falha'&&item.mensagem?<span className="text-red-700">{item.mensagem}</span>:null}
   <span className="ml-auto flex gap-2">{item.tem_xml&&<a className="inline-flex items-center gap-1 text-sky-700" href={`/api/erp/inutilizacoes-nfe/${item.id}`}><FileCode className="size-4"/>XML</a>}
    {item.status==='incerta'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void submit(item)}>Tentar de novo</Button>}</span>
  </li>)}</ul>}
 </section>
}
