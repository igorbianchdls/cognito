'use client'
import {useEffect,useState} from 'react'
import Link from 'next/link'
import {parseErpResponse} from '../../services/erpProfessionalClient'

type Certificate={record:{valido_ate:string}|null;situacao:'ausente'|'valido'|'vencendo'|'vencido';dias_para_vencer:number|null}

/** Em Meu Negócio: aviso quando o certificado digital da empresa vence em até 30 dias ou já venceu (sem certificado, nada aparece). */
export function CertificateAlert(){
 const [data,setData]=useState<Certificate|null>(null)
 useEffect(()=>{
  let active=true
  void fetch('/api/erp/notas-servico/configuracao/certificado',{cache:'no-store'}).then(response=>parseErpResponse<Certificate>(response))
   .then(result=>{if(active)setData(result)}).catch(()=>undefined)
  return()=>{active=false}
 },[])
 if(!data?.record||!['vencendo','vencido'].includes(data.situacao))return null
 const expired=data.situacao==='vencido'
 return <div role="status" className={`mx-5 mt-4 rounded-lg border p-3 text-sm md:mx-8 lg:mx-10 ${expired?'border-red-200 bg-red-50 text-red-800':'border-amber-200 bg-amber-50 text-amber-900'}`}>
  {expired?'O certificado digital da empresa venceu: as notas reais não podem ser emitidas até você enviar um novo.'
   :`O certificado digital da empresa vence em ${data.dias_para_vencer} dia(s), em ${new Date(data.record.valido_ate).toLocaleDateString('pt-BR')}. Providencie a renovação.`}{' '}
  <Link href="/erp/vendas/dados-fiscais#passo-2" className="font-medium underline">Enviar certificado →</Link>
 </div>
}
