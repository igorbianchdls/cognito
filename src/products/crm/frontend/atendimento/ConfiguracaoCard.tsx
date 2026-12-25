'use client'
// O que falta configurar no servidor (Vercel) para receber da Meta, mandar e-mail e rodar o relógio. Some quando está tudo pronto.
import { useEffect, useState } from 'react'
import { Card } from '@/products/plataforma/frontend/ui'
import type { Configuracao } from '../../server/atendimento/saude'

const NOMES = { meta: 'WhatsApp, Instagram e Messenger (app da Meta)', email: 'E-mail (Amazon SES)', relogio: 'Relógio de um minuto' } as const

export function ConfiguracaoCard() {
  const [c, setC] = useState<Configuracao | null>(null)
  useEffect(() => {
    let live = true
    void fetch('/api/crm/configuracao').then(r => (r.ok ? r.json() : null)).then(d => { if (live && d) setC(d as Configuracao) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  if (!c || (c.meta.pronto && c.email.pronto && c.relogio.pronto)) return null
  return (
    <Card title="Configuração do servidor" className="mb-6">
      <p className="mb-3 text-[13px] text-[#555]">Falta colocar estas variáveis na Vercel (Settings → Environment Variables) e publicar de novo. Sem elas, a parte correspondente não funciona.</p>
      {(Object.keys(NOMES) as (keyof typeof NOMES)[]).filter(k => !c[k].pronto).map(k => (
        <div key={k} className="mb-3">
          <p className="text-[13px] font-semibold text-[#111]">{NOMES[k]}</p>
          <ul className="mt-1 grid gap-1">
            {c[k].itens.filter(i => !i.ok).map(i => (
              <li key={i.variavel} className="text-[12.5px] text-[#555]"><code className="rounded bg-[#f2f2f4] px-1 py-0.5 text-[#111]">{i.variavel}</code> — {i.para}</li>
            ))}
          </ul>
          {k === 'meta' ? <p className="mt-1.5 text-[12.5px] text-[#555]">No app da Meta, em Webhooks, use o endereço <code className="rounded bg-[#f2f2f4] px-1 py-0.5 text-[#111]">{c.meta.webhook}</code> e o mesmo texto de <code>INBOX_META_VERIFY_TOKEN</code>.</p> : null}
        </div>
      ))}
    </Card>
  )
}
