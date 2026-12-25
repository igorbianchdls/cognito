'use client'
// Lista com cadastro numa janela, para os cadastros simples (/api/clinica/<caminho>).
import { useState, type ReactNode } from 'react'
import { clinica, useClinica, type Linha } from './api'
import { Aviso, Carregando, Formulario, Janela, primario, secundario, Selo, Tabela, Vazio, type CampoForm } from './ui'

export function Lista({ titulo, sub, novo, caminho, campos, colunas, inicial, mudou, editor, preparar, acoes }: {
  titulo: string; sub?: ReactNode; novo: string; caminho: string; campos: CampoForm[]; colunas: [string, (l: Linha) => ReactNode][]; inicial?: Linha; mudou?: () => void
  /** Formulário próprio, no lugar do padrão. */
  editor?: (p: { registro: Linha; salvar: (v: Linha) => Promise<void>; fechar: () => void }) => ReactNode
  preparar?: (v: Linha) => Linha; acoes?: (l: Linha, recarregar: () => void) => ReactNode
}) {
  const [inativos, setInativos] = useState(false), { dados, erro, recarregar } = useClinica(caminho + (inativos ? `${caminho.includes('?') ? '&' : '?'}inativos=1` : '')), [ed, setEd] = useState<Linha | null>(null), base = caminho.split('?')[0]
  const salvar = async (v: Linha) => { const d = preparar ? preparar(v) : v; await (ed?.id ? clinica('PATCH', `${base}/${ed.id}`, d) : clinica('POST', base, d)); setEd(null); recarregar(); mudou?.() }
  return <section><div className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-[16px] font-semibold">{titulo}</h2>{sub ? <p className="max-w-2xl text-[13px] text-[#666]">{sub}</p> : null}</div><div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-[13px] text-[#555]"><input type="checkbox" checked={inativos} onChange={e => setInativos(e.target.checked)} />Mostrar inativos</label><button type="button" className={primario} onClick={() => setEd(inicial ?? {})}>{novo}</button></div></div>
    {erro ? <Aviso tom="erro">{erro}</Aviso> : !dados ? <Carregando /> : dados.itens.length ? <Tabela colunas={[...colunas.map(c => c[0]), '']}>{dados.itens.map((l: Linha) => <tr key={l.id}>{colunas.map(([n, f], i) => <td key={n}>{f(l)} {i === 0 && l.ativo === false ? <Selo>Inativo</Selo> : null}</td>)}<td><div className="flex justify-end gap-2">{acoes?.(l, recarregar)}<button type="button" className={secundario} onClick={() => setEd(l)}>Editar</button></div></td></tr>)}</Tabela> : <Vazio>Nada cadastrado.</Vazio>}
    {ed ? <Janela larga={Boolean(editor)} titulo={ed.id ? 'Editar' : novo} aoFechar={() => setEd(null)}>{editor ? editor({ registro: ed, salvar, fechar: () => setEd(null) }) : <Formulario campos={ed.id ? [...campos, { k: 'ativo', r: 'Ativo', t: 'sim_nao' }] : campos} inicial={ed} aoCancelar={() => setEd(null)} aoSalvar={salvar} />}</Janela> : null}</section>
}
