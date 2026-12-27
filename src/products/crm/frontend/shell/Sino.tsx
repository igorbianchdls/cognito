'use client'

// O sino do menu do Otto: lembretes das atividades, resumo do dia e problemas dos canais. Confere a cada minuto e quando
// a aba volta a ficar visível.
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

type Aviso = { id: string; texto: string; link: string; lido_em: string | null; criado_em: string }
type Caixa = { avisos: Aviso[]; nao_lidos: number }

const quando = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  return s < 60 ? 'agora' : s < 3600 ? `há ${Math.floor(s / 60)} min` : s < 86400 ? `há ${Math.floor(s / 3600)} h`
    : new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '')
}

export function Sino({ classe, classeContador, aoNavegar }: { classe: string; classeContador: string; aoNavegar?: () => void }) {
  const router = useRouter()
  const [caixa, setCaixa] = useState<Caixa | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [aberto, setAberto] = useState(false)

  const carregar = useCallback(() => fetch('/api/crm/avisos', { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<Caixa> })
    .then(c => { setCaixa(c); setFalhou(false) }).catch(() => setFalhou(true)), [])

  useEffect(() => {
    const visivel = () => { if (document.visibilityState === 'visible') void carregar() }
    void carregar()
    const relogio = window.setInterval(visivel, 60_000)
    document.addEventListener('visibilitychange', visivel)
    return () => { window.clearInterval(relogio); document.removeEventListener('visibilitychange', visivel) }
  }, [carregar])

  const ler = async (pedido: { ids: string[] } | { todos: true }) => {
    await fetch('/api/crm/avisos', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pedido), keepalive: true }).catch(() => undefined)
    await carregar()
  }
  const abrir = (a: Aviso) => {
    setAberto(false)
    if (!a.lido_em) void ler({ ids: [a.id] })
    router.push(a.link)
    aoNavegar?.()
  }

  const n = caixa?.nao_lidos ?? 0
  const titulo = n ? `Avisos (${n} não lido${n > 1 ? 's' : ''})` : 'Avisos'
  return <Popover open={aberto} onOpenChange={v => { setAberto(v); if (v) void carregar() }}>
    <PopoverTrigger asChild>
      <button type="button" className={classe} title={titulo} aria-label={titulo}>
        <Bell size={18} strokeWidth={1.8} />{n ? <em className={classeContador} aria-hidden>{n > 99 ? '99+' : n}</em> : null}
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-[min(340px,calc(100vw-24px))] p-0" aria-label="Avisos">
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2.5">
        <b className="text-[14px] font-semibold">Avisos</b>
        {n ? <button type="button" className="text-[12px] text-muted-foreground hover:underline" onClick={() => void ler({ todos: true })}>Marcar tudo como lido</button> : null}
      </div>
      <div className="max-h-[360px] overflow-y-auto p-1">
        {caixa?.avisos.map(a => <button key={a.id} type="button" onClick={() => abrir(a)}
          className="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
          <span className={`mt-1.5 size-2 shrink-0 rounded-full ${a.lido_em ? '' : 'bg-[#2383e2]'}`}>{a.lido_em ? null : <span className="sr-only">Não lido</span>}</span>
          <span className="min-w-0 flex-1"><span className="block break-words text-[13px]">{a.texto}</span>
            <span className="text-[12px] text-muted-foreground">{quando(a.criado_em)}</span></span>
        </button>)}
        {caixa?.avisos.length ? null : <p className="px-3 py-8 text-center text-[13px] text-muted-foreground" role="status">
          {caixa ? 'Nada por aqui. Lembretes das suas atividades e problemas nos canais aparecem aqui.' : falhou ? 'Não foi possível carregar os avisos.' : 'Carregando…'}</p>}
      </div>
    </PopoverContent>
  </Popover>
}
