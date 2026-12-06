'use client'
// Instagram: contas conectadas, jornadas de comentário e story (Direct), e os números dos últimos 30 dias.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Card, Notice, Page } from '@/products/analytics/frontend/ui'
import { chamar, num, useApi } from './api'

type Dados = { contas: { id: string; name: string; status: string }[]; jornadas: { id: string; nome: string; status: string; gatilhos: string[]; pessoas: number }[]
  ultimos_30_dias: { enviadas: number; recebidas: number; comentarios: number } }
const GATILHO: Record<string, string> = { comentario: 'Comentário', story: 'Story', palavra_chave: 'Palavra-chave', primeira_mensagem: 'Primeira mensagem', link: 'Link' }
const SITUACAO: Record<string, string> = { rascunho: 'Rascunho', ativo: 'Ativa', pausado: 'Pausada' }

export function Instagram() {
  const { dados, erro } = useApi<Dados>('/api/marketing/automacoes/instagram')
  const router = useRouter()
  const [msg, setMsg] = useState<string | null>(null)
  async function criar(modelo: string) {
    const r = await chamar<{ id: string }>('POST', '/api/marketing/automacoes/jornadas/modelo', { modelo })
    if (r.ok) router.push(`/marketing/automacoes/jornadas/${r.dados.id}`); else setMsg(r.erro)
  }
  return (
    <Page title="Instagram" subtitle="Responda comentários e stories no Direct, automaticamente. As conversas caem no atendimento do CRM.">
      {erro ? <Notice tone="error">{erro}</Notice> : !dados ? <Notice>Carregando…</Notice> : (
        <div className="grid gap-4">
          {msg ? <p role="alert" className="rounded-xl border border-[#ececec] bg-white px-4 py-3 text-[14px]">{msg}</p> : null}
          {!dados.contas.length ? <Notice>Nenhuma conta do Instagram conectada. Conecte em <Link href="/crm/canais" className="underline">CRM → Canais</Link> (o mesmo app da Meta usado no atendimento).</Notice> : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[['Mensagens enviadas', dados.ultimos_30_dias.enviadas], ['Mensagens recebidas', dados.ultimos_30_dias.recebidas], ['Comentários que viraram conversa', dados.ultimos_30_dias.comentarios]].map(([l, v]) => (
              <div key={String(l)} className="rounded-xl border border-[#ececef] bg-white p-3"><p className="text-[12px] text-[#777]">{l} (30 dias)</p><p className="mt-0.5 text-[22px] font-semibold tabular-nums">{num(Number(v))}</p></div>))}
          </div>
          <Card title="Comece por um modelo">
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => void criar('instagram_comentario')} className="rounded-xl border border-[#ececef] bg-white p-3 text-left text-[13px] hover:border-[#c7c7cc]"><b className="block">Comentou, recebe no Direct</b><span className="text-[#777]">Quem comentar “quero” no post recebe o link no Direct e uma resposta pública.</span></button>
              <button type="button" onClick={() => void criar('instagram_story')} className="rounded-xl border border-[#ececef] bg-white p-3 text-left text-[13px] hover:border-[#c7c7cc]"><b className="block">Respondeu o story</b><span className="text-[#777]">Mensagem com botões e captura do e-mail para as jornadas de e-mail.</span></button>
            </div>
          </Card>
          <Card title="Jornadas do Instagram" className="overflow-x-auto">
            {!dados.jornadas.length ? <p className="text-[13px] text-[#777]">Nenhuma jornada com gatilho do Instagram ainda.</p> : (
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-[#888]"><tr><th className="py-1.5 pr-3 font-medium">Jornada</th><th className="py-1.5 pr-3 font-medium">Gatilhos</th><th className="py-1.5 pr-3 font-medium">Situação</th><th className="py-1.5 text-right font-medium">Pessoas (30 dias)</th></tr></thead>
                <tbody>{dados.jornadas.map(j => (
                  <tr key={j.id} className="border-t border-[#f2f2f4]">
                    <td className="py-1.5 pr-3"><Link href={`/marketing/automacoes/jornadas/${j.id}`} className="font-medium hover:underline">{j.nome}</Link></td>
                    <td className="py-1.5 pr-3">{j.gatilhos.map(g => GATILHO[g] ?? g).join(', ')}</td><td className="py-1.5 pr-3">{SITUACAO[j.status] ?? j.status}</td>
                    <td className="py-1.5 text-right tabular-nums">{num(j.pessoas)}</td>
                  </tr>))}</tbody>
              </table>)}
          </Card>
        </div>
      )}
    </Page>
  )
}
