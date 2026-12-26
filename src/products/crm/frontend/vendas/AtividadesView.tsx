'use client'
// Atividades: a lista (hoje, atrasadas, pendentes, concluídas) e a agenda da semana, com ligações, reuniões, e-mails,
// visitas e tarefas da equipe.
import { useMemo, useState } from 'react'
import { Notice, Page } from '@/products/plataforma/frontend/ui'
import { ICONE_ATIVIDADE, TIPO_ATIVIDADE, useCrm, useMembros } from '../api'
import { ListaAtividades, NovaAtividade, type Atividade } from '../contatos/Campos'

const SITUACOES = [['hoje', 'Hoje'], ['atrasadas', 'Atrasadas'], ['pendentes', 'Todas pendentes'], ['concluidas', 'Concluídas']] as const
const inicioDaSemana = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }

export function AtividadesView() {
  const membros = useMembros()
  const [modo, setModo] = useState<'lista' | 'agenda'>('lista')
  const [situacao, setSituacao] = useState<(typeof SITUACOES)[number][0]>('hoje')
  const [responsavel, setResponsavel] = useState('eu')
  const [tipo, setTipo] = useState('')
  const [semana, setSemana] = useState(() => inicioDaSemana(new Date()))
  const fim = useMemo(() => new Date(semana.getTime() + 7 * 86400_000), [semana])
  const filtro = { responsavel: responsavel || undefined, tipo: tipo || undefined, limite: 500 }
  const lista = useCrm<{ atividades: Atividade[] }>(modo === 'lista' ? '/atividades' : null, { ...filtro, situacao })
  const agenda = useCrm<{ atividades: Atividade[] }>(modo === 'agenda' ? '/atividades' : null, { ...filtro, situacao: 'todas', de: semana.toISOString(), ate: fim.toISOString() })
  const recarregar = () => { lista.recarregar(); agenda.recarregar() }
  const dias = Array.from({ length: 7 }, (_, i) => new Date(semana.getTime() + i * 86400_000))

  return <Page title="Atividades" subtitle="Ligações, reuniões, e-mails, visitas e tarefas da equipe, ligadas a contatos, negócios e empresas.">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
      <div role="tablist" className="flex rounded-lg bg-[#efeff1] p-0.5">{(['lista', 'agenda'] as const).map(m => <button key={m} type="button" role="tab" aria-selected={modo === m} onClick={() => setModo(m)}
        className={`rounded-md px-3 py-1 ${modo === m ? 'bg-white font-medium shadow-sm' : 'text-[#636366]'}`}>{m === 'lista' ? 'Lista' : 'Agenda'}</button>)}</div>
      {modo === 'lista' ? SITUACOES.map(([s, r]) => <button key={s} type="button" aria-pressed={situacao === s} onClick={() => setSituacao(s)}
        className={`h-8 rounded-lg border px-3 ${situacao === s ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2] bg-white'}`}>{r}</button>) : <>
        <button type="button" onClick={() => setSemana(new Date(semana.getTime() - 7 * 86400_000))} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2" aria-label="Semana anterior">←</button>
        <span className="font-medium">{semana.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })} – {new Date(fim.getTime() - 86400_000).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span>
        <button type="button" onClick={() => setSemana(new Date(semana.getTime() + 7 * 86400_000))} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2" aria-label="Próxima semana">→</button>
        <button type="button" onClick={() => setSemana(inicioDaSemana(new Date()))} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3">Hoje</button></>}
      <span className="flex-1" />
      <select value={tipo} onChange={e => setTipo(e.target.value)} aria-label="Tipo" className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2"><option value="">Todos os tipos</option>{Object.entries(TIPO_ATIVIDADE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select value={responsavel} onChange={e => setResponsavel(e.target.value)} aria-label="Filtrar por responsável" className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2"><option value="eu">As minhas</option><option value="">De todos</option><option value="ninguem">Sem responsável</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
    </div>
    <div className="mb-4"><NovaAtividade ligacoes={{}} membros={membros} onCriada={recarregar} /></div>
    {modo === 'lista' ? (lista.dados ? <ListaAtividades atividades={lista.dados.atividades} membros={membros} onMudou={recarregar} /> : <Notice>{lista.erro ?? 'Carregando…'}</Notice>) :
      !agenda.dados ? <Notice>{agenda.erro ?? 'Carregando…'}</Notice> :
      <div className="grid gap-2 md:grid-cols-7">{dias.map(d => {
        const doDia = agenda.dados!.atividades.filter(a => a.inicio && new Date(a.inicio).toDateString() === d.toDateString()).sort((a, b) => a.inicio!.localeCompare(b.inicio!))
        const hoje = d.toDateString() === new Date().toDateString()
        return <section key={d.toISOString()} aria-label={d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric' })} className={`min-h-[120px] rounded-xl border bg-white p-2 ${hoje ? 'border-[#111]' : 'border-[#ececef]'}`}>
          <h2 className="mb-1.5 text-[12px] font-semibold capitalize text-[#636366]">{d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' })}</h2>
          <ul className="grid gap-1">{doDia.map(a => <li key={a.id} className={`rounded-md px-1.5 py-1 text-[12px] ${a.concluida_em ? 'bg-[#f5f5f7] text-[#8e8e93] line-through' : a.atrasada ? 'bg-[#fdf2f2] text-[#8a2b2b]' : 'bg-[#eef4ff] text-[#1d3f75]'}`}>
            <span aria-hidden>{ICONE_ATIVIDADE[a.tipo]} </span>{new Date(a.inicio!).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} {a.titulo}
            {a.contato ? <span className="block truncate text-[11px] opacity-80">{a.contato}</span> : null}</li>)}</ul>
        </section>
      })}</div>}
  </Page>
}
