'use client'
import { useId, useState, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

const base = 'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-colors disabled:opacity-50'
export const primario = `${base} bg-[#111] text-white hover:bg-[#333]`
export const secundario = `${base} border border-[#e2e2e2] bg-white text-[#333] hover:bg-[#f5f5f5]`
export const perigo = `${base} border border-[#f0d4d4] bg-white text-[#a33] hover:bg-[#fdf3f3]`
export const entrada = 'w-full rounded-lg border border-[#e2e2e2] bg-white px-2.5 text-[14px] text-[#111] outline-none focus:border-[#2a78d6] focus:ring-2 focus:ring-[#2a78d6]/15'
export const elo = 'text-[13px] font-medium text-[#2a5db0] hover:underline'

export function Pagina({ titulo, sub, acoes, children, larga }: { titulo: string; sub?: ReactNode; acoes?: ReactNode; children: ReactNode; larga?: boolean }) {
  return <div className={`mx-auto w-full px-4 py-6 md:px-8 ${larga ? '' : 'max-w-6xl'}`}>
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0"><h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#111]">{titulo}</h1>{sub ? <div className="mt-1 text-[14px] text-[#666]">{sub}</div> : null}</div>
      {acoes ? <div className="flex flex-wrap items-center gap-2">{acoes}</div> : null}
    </header>
    {children}
  </div>
}
export function Cartao({ titulo, acoes, children, className = '' }: { titulo?: string; acoes?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-2xl border border-[#ececec] bg-white p-5 ${className}`}>
    {titulo || acoes ? <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-[15px] font-semibold text-[#111]">{titulo}</h2>{acoes ? <div className="flex flex-wrap gap-2">{acoes}</div> : null}</div> : null}
    {children}
  </section>
}
export function Aviso({ children, tom = 'normal' }: { children: ReactNode; tom?: 'normal' | 'erro' | 'ok' | 'atencao' }) {
  const cor = { normal: 'border-[#ececec] bg-white text-[#555]', erro: 'border-[#f3d2d2] bg-[#fdf6f6] text-[#8a2b2b]', ok: 'border-[#cfe8d5] bg-[#f2faf4] text-[#22643a]', atencao: 'border-[#f0e0b8] bg-[#fffaf0] text-[#7a5a14]' }[tom]
  return <div role={tom === 'erro' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-[14px] ${cor}`}>{children}</div>
}
export const Vazio = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-[14px] text-[#777]">{children}</p>
export const Carregando = () => <div className="grid gap-3" aria-busy="true" aria-label="Carregando">{[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-2xl bg-[#f0f0f0]" />)}</div>
const TONS: Record<string, string> = { cinza: 'bg-[#f0f0f0] text-[#555]', azul: 'bg-[#e8f0fd] text-[#24539c]', verde: 'bg-[#e6f5ea] text-[#22643a]', amarelo: 'bg-[#fdf3d8] text-[#7a5a14]', vermelho: 'bg-[#fdeaea] text-[#9b2c2c]', roxo: 'bg-[#f0eafc] text-[#5b3a9c]' }
export const Selo = ({ tom = 'cinza', children }: { tom?: string; children: ReactNode }) => <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[12px] font-medium ${TONS[tom]}`}>{children}</span>

export function Tabela({ colunas, children }: { colunas: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto rounded-2xl border border-[#ececec] bg-white"><table className="w-full min-w-[640px] text-left text-[14px] [&_td]:border-t [&_td]:border-[#f1f1f1] [&_td]:px-4 [&_td]:py-2.5">
    <thead><tr>{colunas.map((c, i) => <th key={i} scope="col" className="px-4 py-2.5 text-[12px] font-medium text-[#777]">{c || <span className="sr-only">Ações</span>}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}
export function Abas<T extends string>({ abas, atual, aoTrocar, rotulo }: { abas: [T, string][]; atual: T; aoTrocar: (a: T) => void; rotulo: string }) {
  return <div role="tablist" aria-label={rotulo} className="mb-5 flex gap-1 overflow-x-auto border-b border-[#e8e8e8]">
    {abas.map(([id, nome]) => <button key={id} type="button" role="tab" aria-selected={atual === id} onClick={() => aoTrocar(id)} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[14px] ${atual === id ? 'border-[#111] font-medium text-[#111]' : 'border-transparent text-[#666] hover:text-[#111]'}`}>{nome}</button>)}
  </div>
}
export function Janela({ titulo, descricao, aoFechar, children, larga }: { titulo: string; descricao?: string; aoFechar: () => void; children: ReactNode; larga?: boolean }) {
  return <Dialog open onOpenChange={a => { if (!a) aoFechar() }}>
    <DialogContent className={`max-h-[92dvh] gap-3 overflow-y-auto ${larga ? 'max-w-3xl' : 'max-w-xl'}`} {...(descricao ? {} : { 'aria-describedby': undefined })}>
      <DialogTitle className="pr-6 text-[18px] font-semibold">{titulo}</DialogTitle>
      {descricao ? <DialogDescription className="text-[14px] text-[#666]">{descricao}</DialogDescription> : null}
      {children}
    </DialogContent>
  </Dialog>
}

export type CampoForm = { k: string; r: string; t?: 'texto' | 'longo' | 'numero' | 'data' | 'hora' | 'datahora' | 'sim_nao' | 'opcao' | 'cor' | 'tel' | 'email'; opcoes?: [string, string][]; ob?: boolean; meia?: boolean; dica?: string; linhas?: number; passo?: string }
type Valores = Record<string, unknown>
export function Entrada({ c, valor, aoMudar, id }: { c: CampoForm; valor: unknown; aoMudar: (v: unknown) => void; id: string }) {
  const v = valor === null || valor === undefined ? '' : String(valor), p = { id, required: c.ob, value: v, 'aria-describedby': c.dica ? id + '-d' : undefined }
  if (c.t === 'longo') return <textarea {...p} rows={c.linhas ?? 3} onChange={e => aoMudar(e.target.value)} className={entrada + ' py-2'} />
  if (c.t === 'opcao') return <select {...p} onChange={e => aoMudar(e.target.value || null)} className={entrada + ' h-9'}>{c.ob && v ? null : <option value="">{c.ob ? 'Escolha…' : '—'}</option>}{c.opcoes?.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
  if (c.t === 'cor') return <input {...p} type="color" onChange={e => aoMudar(e.target.value)} className="h-9 w-16 rounded-lg border border-[#e2e2e2] bg-white p-1" />
  const tipo = { numero: 'number', data: 'date', hora: 'time', datahora: 'datetime-local', tel: 'tel', email: 'email' }[c.t as string] ?? 'text'
  return <input {...p} value={c.t === 'hora' ? v.slice(0, 5) : v} type={tipo} step={c.t === 'numero' ? c.passo ?? 'any' : undefined} min={c.t === 'numero' ? 0 : undefined} autoComplete="off" onChange={e => aoMudar(e.target.value)} className={entrada + ' h-9'} />
}
/** Formulário a partir da lista de campos. Texto vazio vai como nulo; o servidor confere tudo de novo. */
export function Formulario({ campos, inicial = {}, aoSalvar, aoCancelar, botao = 'Salvar', extra }: { campos: CampoForm[]; inicial?: Valores; aoSalvar: (v: Valores) => Promise<unknown>; aoCancelar?: () => void; botao?: string; extra?: (v: Valores) => ReactNode }) {
  const [v, setV] = useState<Valores>(() => Object.fromEntries(campos.map(c => [c.k, inicial[c.k] ?? (c.t === 'sim_nao' ? false : null)])))
  const [erro, setErro] = useState<string | null>(null), [indo, setIndo] = useState(false), id = useId()
  const muda = (k: string, x: unknown) => setV(a => ({ ...a, [k]: x }))
  return <form className="grid gap-3" onSubmit={async e => {
    e.preventDefault(); setErro(null); setIndo(true)
    try { await aoSalvar(Object.fromEntries(campos.map(c => [c.k, v[c.k] === '' || v[c.k] === null ? null : c.t === 'numero' ? Number(v[c.k]) : v[c.k]]))) } catch (x) { setErro((x as Error).message) } finally { setIndo(false) }
  }}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{campos.map(c => {
      const cid = `${id}-${c.k}`
      if (c.t === 'sim_nao') return <label key={c.k} className={`flex items-start gap-2 py-1 text-[14px] text-[#333] ${c.meia ? '' : 'sm:col-span-2'}`}><input id={cid} type="checkbox" checked={v[c.k] === true} onChange={e => muda(c.k, e.target.checked)} className="mt-0.5 size-4" /><span>{c.r}{c.dica ? <small className="block text-[12px] text-[#777]">{c.dica}</small> : null}</span></label>
      return <div key={c.k} className={c.meia ? '' : 'sm:col-span-2'}><label htmlFor={cid} className="mb-1 block text-[13px] text-[#555]">{c.r}{c.ob ? ' *' : ''}</label><Entrada c={c} valor={v[c.k]} aoMudar={x => muda(c.k, x)} id={cid} />{c.dica ? <p id={cid + '-d'} className="mt-1 text-[12px] text-[#777]">{c.dica}</p> : null}</div>
    })}</div>
    {extra?.(v)}
    {erro ? <Aviso tom="erro">{erro}</Aviso> : null}
    <div className="flex justify-end gap-2">{aoCancelar ? <button type="button" className={secundario} onClick={aoCancelar}>Cancelar</button> : null}<button type="submit" className={primario} disabled={indo}>{indo ? 'Salvando…' : botao}</button></div>
  </form>
}
/** Botão que chama o servidor: mostra o erro ao lado e não deixa clicar duas vezes. */
export function Acao({ children, fazer, classe = secundario, confirmar }: { children: ReactNode; fazer: () => Promise<unknown>; classe?: string; confirmar?: string }) {
  const [indo, setIndo] = useState(false), [erro, setErro] = useState<string | null>(null)
  return <span className="inline-flex flex-col items-start gap-1"><button type="button" className={classe} disabled={indo} onClick={async () => {
    if (confirmar && !window.confirm(confirmar)) return
    setIndo(true); setErro(null)
    try { await fazer() } catch (e) { setErro((e as Error).message) } finally { setIndo(false) }
  }}>{children}</button>{erro ? <span role="alert" className="max-w-xs text-[12px] text-[#a33]">{erro}</span> : null}</span>
}
export const opcoes = (l: { id: string | number; nome: string }[]): [string, string][] => l.map(x => [String(x.id), x.nome])
export const quando = (d: string, fuso?: string) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fuso })
export const dia = (d: string, fuso?: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.split('-').reverse().join('/') : new Date(d).toLocaleDateString('pt-BR', { timeZone: fuso }))
