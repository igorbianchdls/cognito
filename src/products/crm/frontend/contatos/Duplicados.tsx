'use client'
// Contatos que parecem a mesma pessoa (mesmo telefone, e-mail ou nome): escolha quem fica e junte os outros nele.
import Link from 'next/link'
import { useState } from 'react'
import { Card, Notice } from '@/products/plataforma/frontend/ui'
import { crm, data, useCrm } from '../api'

type Contato = { id: string; nome: string; telefone?: string; email?: string; canais?: string[]; criado_em: string; empresa?: string }
type Grupo = { motivo: string; valor: string; contatos: Contato[] }
const MOTIVO: Record<string, string> = { telefone: 'Mesmo telefone', email: 'Mesmo e-mail', nome: 'Mesmo nome' }

export function Duplicados({ onFechar, onMesclou }: { onFechar: () => void; onMesclou: () => void }) {
  const r = useCrm<{ grupos: Grupo[] }>('/contatos/duplicados', { limite: 50 })
  const [fica, setFica] = useState<Record<number, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  async function juntar(i: number, g: Grupo) {
    const alvo = fica[i] ?? g.contatos[0].id
    const outros = g.contatos.filter(c => c.id !== alvo)
    if (!window.confirm(`Juntar ${outros.map(c => c.nome).join(', ')} em ${g.contatos.find(c => c.id === alvo)?.nome}? Conversas, etiquetas, negócios e atividades passam para quem fica. Não dá para desfazer.`)) return
    try { for (const c of outros) await crm('POST', `/contatos/${alvo}/mesclar`, { com: c.id }); setMsg('Contatos mesclados.'); r.recarregar(); onMesclou() } catch (e) { setMsg((e as Error).message) }
  }
  return <Card title="Possíveis duplicados" className="mb-4">
    <div className="mb-2 flex items-center gap-2 text-[13px] text-[#636366]"><span className="flex-1">A mesma pessoa pode ter chegado por canais diferentes. Escolha quem fica e junte.</span><button type="button" onClick={onFechar} className="underline">Fechar</button></div>
    {msg ? <p role="status" className="mb-2 text-[13px]">{msg}</p> : null}
    {!r.dados ? <Notice>{r.erro ?? 'Procurando…'}</Notice> : !r.dados.grupos.length ? <p className="text-[13px] text-[#8e8e93]">Nenhum duplicado encontrado.</p> :
      <ul className="grid gap-2">{r.dados.grupos.map((g, i) => <li key={`${g.motivo}-${g.valor}`} className="rounded-xl border border-[#ececef] p-3 text-[13px]">
        <p className="mb-1.5 font-medium">{MOTIVO[g.motivo] ?? g.motivo}: <span className="font-normal text-[#636366]">{g.valor}</span></p>
        <ul className="grid gap-1">{g.contatos.map(c => <li key={c.id} className="flex items-center gap-2">
          <input type="radio" name={`fica-${i}`} checked={(fica[i] ?? g.contatos[0].id) === c.id} onChange={() => setFica({ ...fica, [i]: c.id })} aria-label={`Manter ${c.nome}`} />
          <Link href={`/crm/contatos/${c.id}`} className="font-medium hover:underline">{c.nome}</Link>
          <span className="truncate text-[12px] text-[#8e8e93]">{[c.telefone, c.email, c.empresa, c.canais?.join(' · '), `desde ${data(c.criado_em)}`].filter(Boolean).join(' · ')}</span>
        </li>)}</ul>
        <button type="button" onClick={() => void juntar(i, g)} className="mt-2 h-8 rounded-lg bg-[#111] px-3 text-white">Juntar no marcado</button>
      </li>)}</ul>}
  </Card>
}
