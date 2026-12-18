'use client'

// Encerra a sessão depois de 2 horas sem uso (com aviso 1 minuto antes) e 7 dias depois da entrada, em todas as
// abas: a última atividade fica no localStorage, ligada à sessão, e uma aba avisa as outras. Fica no layout raiz e
// só age com alguém logado.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useClerk, useSession } from '@clerk/nextjs'

import { loginAfterExit, sessionState } from '@/products/auth/shared/sessionPolicy'

const ACTIVITY_KEY = 'otto:ultima-atividade'
const EVENTS = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'wheel'] as const

type Stored = { sessao: string; em: number }
const read = (): Stored | null => { try { const value = JSON.parse(window.localStorage.getItem(ACTIVITY_KEY) || 'null'); return value && typeof value.em === 'number' ? value : null } catch { return null } }
const write = (value: Stored) => { try { window.localStorage.setItem(ACTIVITY_KEY, JSON.stringify(value)) } catch { /* private mode */ } }

export function SessionGuard() {
  const { session, isSignedIn } = useSession()
  const { signOut } = useClerk()
  const [aviso, setAviso] = useState<number | null>(null)
  const saindo = useRef(false)
  const sessionId = session?.id ?? null
  const criadaEm = session?.createdAt ? new Date(session.createdAt).getTime() : null

  const registrar = useCallback((forcar = false) => {
    if (!sessionId) return
    const atual = read()
    // Grava no máximo a cada 15 s (o mousemove dispara muito); a troca de sessão sempre grava.
    if (forcar || !atual || atual.sessao !== sessionId || Date.now() - atual.em > 15000) write({ sessao: sessionId, em: Date.now() })
  }, [sessionId])

  const encerrar = useCallback((motivo: 'inatividade' | 'expirada') => {
    if (saindo.current) return
    saindo.current = true
    const pagina = window.location.pathname + window.location.search
    void signOut({ redirectUrl: loginAfterExit(motivo, pagina) })
  }, [signOut])

  const conferir = useCallback(() => {
    if (!sessionId || saindo.current) return
    const atual = read()
    // Sessão nova neste navegador (acabou de entrar): começa a contar agora.
    if (!atual || atual.sessao !== sessionId) { registrar(true); setAviso(null); return }
    const estado = sessionState({ agora: Date.now(), ultimaAtividade: atual.em, criadaEm })
    if (estado.estado === 'inatividade' || estado.estado === 'expirada') encerrar(estado.estado)
    else setAviso(estado.estado === 'aviso' ? Math.ceil(estado.restanteMs / 1000) : null)
  }, [criadaEm, encerrar, registrar, sessionId])

  useEffect(() => {
    if (!isSignedIn || !sessionId) return
    saindo.current = false
    // Ao abrir (inclusive depois de o computador ficar desligado), confere antes de contar a atividade.
    const primeira = window.setTimeout(conferir, 0)
    const ativo = () => { if (read()?.sessao === sessionId) registrar() }
    const visivel = () => { if (document.visibilityState === 'visible') conferir() }
    const outraAba = (event: StorageEvent) => { if (event.key === ACTIVITY_KEY) conferir() }
    for (const evento of EVENTS) window.addEventListener(evento, ativo, { passive: true })
    document.addEventListener('visibilitychange', visivel)
    window.addEventListener('storage', outraAba)
    const relogio = window.setInterval(conferir, 1000)
    return () => {
      for (const evento of EVENTS) window.removeEventListener(evento, ativo)
      document.removeEventListener('visibilitychange', visivel)
      window.removeEventListener('storage', outraAba)
      window.clearInterval(relogio)
      window.clearTimeout(primeira)
    }
  }, [conferir, isSignedIn, registrar, sessionId])

  if (aviso === null) return null
  return (
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/40 px-4" role="alertdialog" aria-modal="true" aria-labelledby="sessao-aviso-titulo">
      <div className="w-full max-w-[420px] rounded-lg bg-white p-6 shadow-xl">
        <h2 id="sessao-aviso-titulo" className="text-lg font-semibold text-[#1c1915]">Sua sessão vai expirar</h2>
        <p className="mt-2 text-sm leading-6 text-[#5c554b]">
          Por segurança, a Otto encerra a sessão depois de 2 horas sem uso. Saindo em <b>{aviso}s</b>.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => encerrar('inatividade')} className="h-10 rounded-md border border-[#e4e4e7] px-4 text-sm font-medium text-[#1c1915] hover:bg-[#f4f4f5]">Sair agora</button>
          <button type="button" onClick={() => { registrar(true); setAviso(null) }} className="h-10 rounded-md bg-[#1c1915] px-4 text-sm font-semibold text-white hover:bg-[#3a332c]">Continuar conectado</button>
        </div>
      </div>
    </div>
  )
}

