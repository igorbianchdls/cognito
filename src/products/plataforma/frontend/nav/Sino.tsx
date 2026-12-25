'use client'

// O sino do menu: avisos da pessoa (lembretes e alertas do CRM). Confere a cada minuto e quando a aba do navegador volta
// a ficar visível; clicar num aviso marca como lido e abre o endereço dele.
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from '../api'
import x from './sidebar.module.css'

type Aviso = { id: string; texto: string; link: string | null; lida_em: string | null; created_at: string }
type Caixa = { avisos: Aviso[]; nao_lidos: number }

const quando = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  return s < 60 ? 'agora' : s < 3600 ? `há ${Math.floor(s / 60)} min` : s < 86400 ? `há ${Math.floor(s / 3600)} h`
    : new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '')
}

export function Sino({ aoNavegar }: { aoNavegar?: () => void }) {
  const router = useRouter()
  const [caixa, setCaixa] = useState<Caixa>({ avisos: [], nao_lidos: 0 })
  const carregar = useCallback(() => api<Caixa>('avisos').then(setCaixa).catch(() => undefined), [])

  useEffect(() => {
    const primeira = setTimeout(() => void carregar(), 0)
    const relogio = setInterval(() => void carregar(), 60_000)
    const aoVoltar = () => { if (document.visibilityState === 'visible') void carregar() }
    document.addEventListener('visibilitychange', aoVoltar)
    return () => { clearTimeout(primeira); clearInterval(relogio); document.removeEventListener('visibilitychange', aoVoltar) }
  }, [carregar])

  // Na hora na tela; o servidor confirma em seguida.
  const ler = (ids: string[] | null) => {
    const agora = new Date().toISOString()
    setCaixa(c => {
      const avisos = c.avisos.map(a => !a.lida_em && (!ids || ids.includes(a.id)) ? { ...a, lida_em: agora } : a)
      return { avisos, nao_lidos: ids ? Math.max(0, c.nao_lidos - ids.length) : 0 }
    })
    void api('avisos', { method: 'PATCH', json: ids ? { ids } : { todos: true } }).catch(() => undefined).then(carregar)
  }
  const abrir = (a: Aviso) => {
    if (!a.lida_em) ler([a.id])
    if (a.link) { router.push(a.link); aoNavegar?.() }
  }
  const rotulo = caixa.nao_lidos ? `Avisos (${caixa.nao_lidos} não lidos)` : 'Avisos'

  return <DropdownMenu onOpenChange={aberto => { if (aberto) void carregar() }}>
    <DropdownMenuTrigger asChild>
      <button type="button" className={x.icone} title={rotulo} aria-label={rotulo}>
        <Bell size={18} strokeWidth={1.8} />
        {caixa.nao_lidos ? <span className={x.sinoNumero} aria-hidden>{caixa.nao_lidos > 99 ? '99+' : caixa.nao_lidos}</span> : null}
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="max-h-[70vh] w-80 overflow-y-auto">
      <div className="flex items-center justify-between gap-2 px-2 py-1.5">
        <b className="text-[13px]">Avisos</b>
        {caixa.nao_lidos ? <button type="button" className="text-[12px] text-[#666] hover:underline" onClick={() => ler(null)}>Marcar tudo como lido</button> : null}
      </div>
      {caixa.avisos.length ? caixa.avisos.map(a => <DropdownMenuItem key={a.id} onSelect={() => abrir(a)} className="items-start gap-2 py-2">
        <span aria-hidden className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.lida_em ? 'bg-transparent' : 'bg-[#2383e2]'}`} />
        <span className="min-w-0 flex-1 text-[13px] leading-snug">{a.texto}<small className="block text-[11.5px] text-[#8a8a8a]">{quando(a.created_at)}</small></span>
      </DropdownMenuItem>) : <p className="px-2 py-6 text-center text-[13px] text-[#777]">Nenhum aviso por aqui.</p>}
    </DropdownMenuContent>
  </DropdownMenu>
}
