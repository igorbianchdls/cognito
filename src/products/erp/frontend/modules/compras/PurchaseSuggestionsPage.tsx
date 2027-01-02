'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import Link from 'next/link'

import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState } from '@/products/erp/frontend/components/ErpListControls'
import { ErrorBanner, currency, erpJson, errorMessage, toNumber } from '../vendas/commercialUi'
import { useOperationKey } from './useOperationKey'

type Item = { produto_id: string; nome: string; codigo: string | null; unidade: string | null; disponivel: number; em_compra: number; estoque_minimo: number; ponto_reposicao: number
  estoque_maximo: number | null; consumo_90d: number; cobertura_dias: number | null; quantidade_sugerida: number; custo_unitario: number; fornecedor_id: string | null; ultima_compra_em: string | null }
type Group = { fornecedor_id: string | null; fornecedor_nome: string; itens: Item[]; total: number }
type Line = { quantidade: string; custo: string; marcado: boolean }
const qty = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

// Sugestão de compra: o que está no ponto de reposição (disponível + já pedido), com a quantidade para voltar ao
// máximo, agrupado pelo fornecedor da última compra. "Gerar pedidos" cria um rascunho por fornecedor para revisar.
export function PurchaseSuggestionsPage() {
  const [groups, setGroups] = useState<Group[]>([])
  const [lines, setLines] = useState<Record<string, Line>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ compra_id: string; numero: string | null }[] | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const result = await erpJson<{ grupos: Group[] }>('/api/erp/compras/sugestao')
      setGroups(result.grupos)
      setLines(Object.fromEntries(result.grupos.flatMap(group => group.itens.map(item => [item.produto_id, { quantidade: String(item.quantidade_sugerida), custo: String(item.custo_unitario).replace('.', ','), marcado: Boolean(item.fornecedor_id) }]))))
    } catch (loadError) { setError(errorMessage(loadError, 'Não foi possível calcular a sugestão de compra.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const selected = useMemo(() => groups.filter(group => group.fornecedor_id).map(group => ({
    fornecedor_id: group.fornecedor_id!, nome: group.fornecedor_nome,
    itens: group.itens.filter(item => lines[item.produto_id]?.marcado).map(item => ({ produto_id: item.produto_id, quantidade: toNumber(lines[item.produto_id].quantidade) ?? 0, valor_unitario: toNumber(lines[item.produto_id].custo) ?? 0 })),
  })).filter(group => group.itens.length), [groups, lines])
  const invalid = selected.some(group => group.itens.some(item => !(item.quantidade > 0) || item.valor_unitario < 0))
  const total = selected.reduce((sum, group) => sum + group.itens.reduce((acc, item) => acc + item.quantidade * item.valor_unitario, 0), 0)

  const operation = useOperationKey()
  async function generate() {
    setSaving(true); setError(null)
    try {
      const grupos = selected.map(group => ({ fornecedor_id: Number(group.fornecedor_id), itens: group.itens.map(item => ({ ...item, produto_id: Number(item.produto_id) })) }))
      const result = await erpJson<{ compras: { compra_id: string; numero: string | null }[] }>('/api/erp/compras/sugestao', { method: 'POST',
        body: { chave_operacao: operation.keyFor(JSON.stringify(grupos)), grupos } })
      operation.reset(); setCreated(result.compras); void load()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível gerar os pedidos.')) }
    finally { setSaving(false) }
  }
  const set = (id: string, patch: Partial<Line>) => setLines(current => ({ ...current, [id]: { ...current[id], ...patch } }))

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Compras" title="Sugestão de compra" menuItems={[{ label: 'Recalcular', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: saving ? 'Gerando…' : `Gerar ${selected.length || ''} pedido${selected.length === 1 ? '' : 's'} em rascunho`, primary: true, disabled: saving || !selected.length || invalid, onClick: () => void generate() }]}>
      {selected.length ? <span className="text-sm text-gray-600">Total estimado: {currency(total)}</span> : null}
    </ErpActionBar>
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">Entram os produtos com estoque controlado cujo disponível + o que já está pedido chegou ao ponto de reposição (ou ao mínimo). A quantidade leva ao estoque máximo (ou ao dobro do ponto). Consumo e cobertura usam as saídas dos últimos 90 dias.</p>
    <ErrorBanner error={error} />
    {created ? <div className="mx-5 mt-3 rounded-md border border-[#cfe8b8] bg-[#f4fbec] p-3 text-sm md:mx-8 lg:mx-10">
      {created.length} pedido{created.length === 1 ? '' : 's'} em rascunho: {created.map(item => item.numero ?? item.compra_id).join(', ')}. Revise e confirme em <Link className="underline" href="/erp/compras/pedidos-compra">Compras</Link>.
    </div> : null}
    {loading ? <div className="grid h-40 place-items-center"><Loader2 className="size-5 animate-spin" /></div>
      : !groups.length ? <ErpEmptyState title="Nada para repor" description="Nenhum produto chegou ao ponto de reposição. Defina o estoque mínimo, o ponto de reposição e o máximo no cadastro dos produtos." />
      : groups.map(group => <section key={group.fornecedor_id ?? 'sem'} className="mt-4">
        <h2 className="mx-5 mb-1 text-sm font-semibold md:mx-8 lg:mx-10">{group.fornecedor_nome}{group.fornecedor_id ? null : <span className="ml-2 font-normal text-gray-500">— compre uma vez pelo ERP (ou importe a nota) para o produto ganhar fornecedor</span>}</h2>
        <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[960px] border-b border-[#e7e7e4]">
          <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="w-10" /><TableHead className="erp-table-identity-heading">Produto</TableHead><TableHead className="text-right">Disponível</TableHead><TableHead className="text-right">Já pedido</TableHead><TableHead className="text-right">Mínimo / ponto</TableHead><TableHead className="text-right">Saídas 90 dias</TableHead><TableHead className="text-right">Cobertura</TableHead><TableHead className="w-28 text-right">Comprar</TableHead><TableHead className="w-32 text-right">Custo unitário</TableHead></TableRow></TableHeader>
          <TableBody>{group.itens.map(item => { const line = lines[item.produto_id]; return <TableRow key={item.produto_id}>
            <TableCell><Checkbox aria-label={`Incluir ${item.nome}`} disabled={!group.fornecedor_id} checked={Boolean(line?.marcado)} onCheckedChange={value => set(item.produto_id, { marcado: value === true })} /></TableCell>
            <TableCell className="font-medium">{item.nome}{item.codigo ? <span className="ml-1 text-xs text-gray-500">{item.codigo}</span> : null}</TableCell>
            <TableCell className={`text-right tabular-nums ${item.disponivel <= 0 ? 'text-red-600' : ''}`}>{qty(item.disponivel)} {item.unidade ?? ''}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(item.em_compra)}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(item.estoque_minimo)} / {qty(item.ponto_reposicao)}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(item.consumo_90d)}</TableCell>
            <TableCell className="text-right">{item.cobertura_dias == null ? '—' : `${item.cobertura_dias} dias`}</TableCell>
            <TableCell><input aria-label={`Quantidade de ${item.nome}`} className="h-9 w-full rounded-md border border-[#dfdfdc] px-2 text-right text-sm" inputMode="decimal" value={line?.quantidade ?? ''} onChange={event => set(item.produto_id, { quantidade: event.target.value })} /></TableCell>
            <TableCell><input aria-label={`Custo de ${item.nome}`} className="h-9 w-full rounded-md border border-[#dfdfdc] px-2 text-right text-sm" inputMode="decimal" value={line?.custo ?? ''} onChange={event => set(item.produto_id, { custo: event.target.value })} /></TableCell>
          </TableRow> })}</TableBody>
        </Table></div>
      </section>)}
  </div>
}
