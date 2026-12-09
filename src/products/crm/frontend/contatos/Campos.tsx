'use client'
// Peças comuns das fichas do CRM: campos personalizados por tipo, formulário de atividade, lista de atividades.
import { useState } from 'react'
import { mostrarValor, type DefCampo } from '../../shared/campos'
import { crm, ICONE_ATIVIDADE, TIPO_ATIVIDADE, dataHora, type Membro } from '../api'

export const campoCls = 'mt-1 h-9 w-full rounded-lg border border-[#e2e2e2] bg-white px-2.5 text-[13px] text-[#111] outline-none focus:border-[#2a78d6]'
type CampoApi = { chave: string; nome: string; tipo: DefCampo['type']; opcoes?: string[]; obrigatorio?: boolean }

/** Edita os campos personalizados (valores pela chave). */
export function EditorCampos({ campos, valores, onChange }: { campos: CampoApi[]; valores: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  if (!campos.length) return null
  const set = (k: string, v: unknown) => onChange({ ...valores, [k]: v })
  return <div className="grid gap-2 sm:grid-cols-2">
    {campos.map(c => {
      const v = valores[c.chave]
      const rotulo = <>{c.nome}{c.obrigatorio ? <span className="text-[#a33]"> *</span> : null}</>
      if (c.tipo === 'sim_nao') return <label key={c.chave} className="flex items-center gap-2 pt-5 text-[13px] text-[#555]"><input type="checkbox" checked={v === true} onChange={e => set(c.chave, e.target.checked)} />{rotulo}</label>
      if (c.tipo === 'opcao') return <label key={c.chave} className="text-[13px] text-[#555]">{rotulo}<select value={(v as string) ?? ''} onChange={e => set(c.chave, e.target.value || null)} className={campoCls}><option value="">—</option>{c.opcoes?.map(o => <option key={o}>{o}</option>)}</select></label>
      if (c.tipo === 'multipla') return <fieldset key={c.chave} className="text-[13px] text-[#555] sm:col-span-2"><legend>{rotulo}</legend><div className="mt-1 flex flex-wrap gap-1.5">
        {c.opcoes?.map(o => { const lista = Array.isArray(v) ? v as string[] : []; const on = lista.includes(o); return <button key={o} type="button" aria-pressed={on} onClick={() => set(c.chave, on ? lista.filter(x => x !== o) : [...lista, o])}
          className={`rounded-full border px-2.5 py-0.5 text-[12px] ${on ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2]'}`}>{o}</button> })}</div></fieldset>
      const tipo = { numero: 'number', moeda: 'number', data: 'date', url: 'url', email: 'email', telefone: 'tel', texto: 'text' }[c.tipo as string] ?? 'text'
      return <label key={c.chave} className="text-[13px] text-[#555]">{rotulo}<input type={tipo} step={c.tipo === 'moeda' ? '0.01' : undefined} value={v === undefined || v === null ? '' : String(v)}
        onChange={e => set(c.chave, e.target.value === '' ? null : c.tipo === 'numero' || c.tipo === 'moeda' ? Number(e.target.value) : e.target.value)} className={campoCls} /></label>
    })}
  </div>
}

export function MostrarCampos({ campos, valores }: { campos: CampoApi[]; valores: Record<string, unknown> }) {
  const definidos = campos.filter(c => valores[c.chave] !== undefined)
  const livres = Object.entries(valores).filter(([k]) => !campos.some(c => c.chave === k))
  if (!definidos.length && !livres.length) return <p className="text-[13px] text-[#8e8e93]">Nenhum campo preenchido.</p>
  return <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-3 gap-y-1 text-[13px]">
    {definidos.map(c => <div key={c.chave} className="contents"><dt className="text-[#8e8e93]">{c.nome}</dt><dd className="break-words">{mostrarValor({ type: c.tipo }, valores[c.chave])}</dd></div>)}
    {livres.map(([k, v]) => <div key={k} className="contents"><dt className="text-[#8e8e93]">{k}</dt><dd className="break-words">{mostrarValor(undefined, v)}</dd></div>)}
  </dl>
}

export type Atividade = { id: string; tipo: string; titulo: string; inicio?: string; fim?: string; concluida_em?: string; atrasada?: boolean; responsavel_id?: string; resultado?: string; local?: string
  contato?: string; contato_id?: string; negocio?: string; negocio_id?: string; empresa?: string; empresa_id?: string; anotacoes?: string }

/** Agenda uma atividade ligada a contato, negócio e/ou empresa. */
export function NovaAtividade({ ligacoes, membros, onCriada, compacta }: { ligacoes: { contato_id?: string; negocio_id?: string; empresa_id?: string }; membros: Membro[]; onCriada: () => void; compacta?: boolean }) {
  const [f, setF] = useState({ tipo: 'ligacao', titulo: '', inicio: '', duracao: '30', responsavel: 'eu' })
  const [erro, setErro] = useState<string | null>(null)
  async function criar() {
    if (!f.titulo.trim()) return setErro('Diga o que fazer.')
    const inicio = f.inicio ? new Date(f.inicio) : null
    try {
      await crm('POST', '/atividades', { ...ligacoes, tipo: f.tipo, titulo: f.titulo.trim(), responsavel: f.responsavel || 'ninguem', inicio: inicio?.toISOString(),
        fim: inicio && ['reuniao', 'visita'].includes(f.tipo) ? new Date(inicio.getTime() + Number(f.duracao) * 60000).toISOString() : undefined })
      setF({ ...f, titulo: '', inicio: '' }); setErro(null); onCriada()
    } catch (e) { setErro((e as Error).message) }
  }
  return <form className={`grid gap-1.5 text-[13px] ${compacta ? '' : 'rounded-xl border border-[#ececef] bg-white p-3'}`} onSubmit={e => { e.preventDefault(); void criar() }}>
    <div className="flex flex-wrap gap-1.5">
      <select value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })} aria-label="Tipo" className="h-8 rounded-md border border-[#e2e2e2] px-1">{Object.entries(TIPO_ATIVIDADE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <input value={f.titulo} onChange={e => setF({ ...f, titulo: e.target.value })} placeholder="Ex.: ligar para apresentar a proposta" aria-label="O que fazer" className="h-8 min-w-[160px] flex-1 rounded-md border border-[#e2e2e2] px-2" />
    </div>
    <div className="flex flex-wrap gap-1.5">
      <input type="datetime-local" value={f.inicio} onChange={e => setF({ ...f, inicio: e.target.value })} aria-label="Quando" className="h-8 min-w-[180px] flex-1 rounded-md border border-[#e2e2e2] px-2" />
      {['reuniao', 'visita'].includes(f.tipo) ? <select value={f.duracao} onChange={e => setF({ ...f, duracao: e.target.value })} aria-label="Duração" className="h-8 rounded-md border border-[#e2e2e2] px-1">{['15', '30', '45', '60', '90', '120'].map(m => <option key={m} value={m}>{m} min</option>)}</select> : null}
      <select value={f.responsavel} onChange={e => setF({ ...f, responsavel: e.target.value })} aria-label="Responsável" className="h-8 min-w-0 max-w-[150px] rounded-md border border-[#e2e2e2] px-1"><option value="eu">Eu</option><option value="">Ninguém</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      <button type="submit" className="h-8 rounded-md bg-[#111] px-3 text-white">Agendar</button>
    </div>
    {erro ? <p role="alert" className="text-[#a12b2b]">{erro}</p> : null}
  </form>
}

export function ListaAtividades({ atividades, membros, onMudou, mostrarLigacoes = true }: { atividades: Atividade[]; membros: Membro[]; onMudou: () => void; mostrarLigacoes?: boolean }) {
  const [erro, setErro] = useState<string | null>(null)
  async function concluir(a: Atividade, feita: boolean) {
    const resultado = feita ? window.prompt(`Como foi "${a.titulo}"? (opcional)`) : null
    if (feita && resultado === null) return
    try { await crm('PATCH', `/atividades/${a.id}`, { concluida: feita, ...(resultado ? { resultado } : {}) }); onMudou() } catch (e) { setErro((e as Error).message) }
  }
  if (!atividades.length) return <p className="text-[13px] text-[#8e8e93]">Nenhuma atividade.</p>
  return <div className="text-[13px]">
    <ul className="grid gap-1.5">{atividades.map(a => <li key={a.id} className="flex items-start gap-2 rounded-lg border border-[#ececef] bg-white px-3 py-2">
      <input type="checkbox" checked={!!a.concluida_em} onChange={e => void concluir(a, e.target.checked)} aria-label={`Concluir ${a.titulo}`} className="mt-1" />
      <span aria-hidden className="mt-0.5 w-4 text-center text-[#636366]">{ICONE_ATIVIDADE[a.tipo] ?? '•'}</span>
      <span className="min-w-0 flex-1">
        <span className={a.concluida_em ? 'text-[#8e8e93] line-through' : 'font-medium'}>{a.titulo}</span>
        <span className="block text-[12px] text-[#8e8e93]">{TIPO_ATIVIDADE[a.tipo] ?? a.tipo}
          {a.inicio ? <> · <span className={a.atrasada ? 'text-[#c0392b]' : ''}>{dataHora(a.inicio)}{a.fim ? `–${new Date(a.fim).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</span></> : ' · sem data'}
          {a.responsavel_id ? ` · ${membros.find(m => m.id === a.responsavel_id)?.name ?? 'equipe'}` : ''}
          {mostrarLigacoes && a.contato ? <> · <a className="underline" href={`/crm/contatos/${a.contato_id}`}>{a.contato}</a></> : null}
          {mostrarLigacoes && a.negocio ? <> · <a className="underline" href={`/crm/negocios?negocio=${a.negocio_id}`}>{a.negocio}</a></> : null}
          {a.local ? ` · ${a.local}` : ''}</span>
        {a.resultado ? <span className="mt-0.5 block text-[12.5px] text-[#444]">Resultado: {a.resultado}</span> : null}
      </span>
      <button type="button" aria-label={`Excluir ${a.titulo}`} onClick={async () => { if (!window.confirm('Excluir esta atividade?')) return; try { await crm('DELETE', `/atividades/${a.id}`); onMudou() } catch (e) { setErro((e as Error).message) } }} className="text-[#c7c7cc] hover:text-[#a33]">✕</button>
    </li>)}</ul>
    {erro ? <p role="alert" className="mt-1 text-[#a12b2b]">{erro}</p> : null}
  </div>
}
