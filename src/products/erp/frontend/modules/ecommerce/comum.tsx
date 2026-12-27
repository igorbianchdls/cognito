'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpEmptyState, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { PLATAFORMA_INFO, type CanalConfiguracao, type Plataforma } from '@/products/erp/shared/ecommerce'
import { erpJson, errorMessage, type Option } from '../vendas/commercialUi'

export type Loja = { id: string; plataforma: Plataforma; nome: string; conta: string; situacao: 'conectado' | 'pausado' | 'reconectar'; configuracao: CanalConfiguracao; erro: string | null
  ultima_rotina_em: string | null; anuncios_lidos_em: string | null; anuncios: number; sem_produto: number; pedidos_com_erro: number }
export type LojasResposta = { records: Loja[]; plataformas: { id: Plataforma; nome: string; descricao: string; pronta: boolean; publica: boolean }[]; opcoes: { locais: Option[]; contas: Option[]; formas: Option[] } }

/** Busca uma lista (de novo quando o endereço muda) e guarda o último resultado enquanto carrega. */
export function useLista<T>(url: string) {
  const [data, setData] = useState<T | null>(null)
  const [vez, setVez] = useState(0)
  const chave = `${vez} ${url}`
  const [fim, setFim] = useState<{ chave: string; error: string | null }>({ chave: '', error: null })
  useEffect(() => {
    let vivo = true
    const terminar = (error: string | null) => { if (vivo) setFim({ chave, error }) }
    erpJson<T>(url).then(r => { if (vivo) setData(r); terminar(null) }).catch(e => terminar(errorMessage(e, 'Não foi possível carregar os dados.')))
    return () => { vivo = false }
  }, [url, chave])
  const loading = fim.chave !== chave, error = loading ? null : fim.error, setError = (error: string | null) => setFim({ chave, error })
  return { data, loading, error, setError, reload: useCallback(() => setVez(v => v + 1), []) }
}
export const useLojas = () => useLista<LojasResposta>('/api/erp/ecommerce/canais')
export const endereco = (base: string, filtros: Record<string, string | number | undefined>) =>
  `${base}?${new URLSearchParams(Object.entries(filtros).filter(([, v]) => v !== undefined && v !== '' && v !== 0).map(([k, v]) => [k, String(v)]))}`

export function LojaField({ lojas, value, onChange }: { lojas?: Loja[]; value: string; onChange: (id: string) => void }) {
  return (lojas?.length ?? 0) > 1 ? <ErpSelectField label="Loja" value={value} onChange={onChange} options={lojas!.map(l => [l.id, l.nome])} /> : null
}
export const NomeLoja = ({ nome, plataforma }: { nome: string; plataforma: Plataforma }) => {
  const canal = PLATAFORMA_INFO[plataforma]?.nome
  return <span>{nome}{canal && canal !== nome ? <span className="block text-xs text-gray-500">{canal}</span> : null}</span>
}
export const dataHora = (v: string | null) => v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

export function Tabela({ colunas, loading, vazio, vazioTexto, children, tem }: { colunas: ReactNode[]; loading: boolean; vazio: string; vazioTexto: string; children: ReactNode; tem: boolean }) {
  return <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[980px] border-b border-[#e7e7e4]">
    <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">{colunas.map((c, i) => <TableHead key={i}>{c}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{tem ? children : <TableRow><TableCell colSpan={colunas.length}>{loading ? <Loader2 className="mx-auto my-8 size-5 animate-spin" aria-label="Carregando" /> : <ErpEmptyState title={vazio} description={vazioTexto} />}</TableCell></TableRow>}</TableBody>
  </Table></div>
}
export function Paginas({ pagina, hasMore, onChange }: { pagina: number; hasMore?: boolean; onChange: (p: number) => void }) {
  if (pagina === 1 && !hasMore) return null
  return <div className="flex items-center justify-end gap-2 px-5 py-3 text-sm text-gray-500 md:px-8 lg:px-10"><Button variant="outline" size="sm" disabled={pagina === 1} onClick={() => onChange(pagina - 1)}>Anterior</Button><span>Página {pagina}</span>
    <Button variant="outline" size="sm" disabled={!hasMore} onClick={() => onChange(pagina + 1)}>Próxima</Button></div>
}
export const Aviso = ({ children }: { children: ReactNode }) => <div role="status" className="mx-5 mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 md:mx-8 lg:mx-10">{children}</div>
