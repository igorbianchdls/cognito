'use client'

import { useEffect, useMemo, useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { DialogActions, DialogError, Field, currency, dateLabel, errorMessage, erpJson, inputClass } from '@/products/erp/frontend/modules/vendas/commercialUi'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'

export type StatementLine = { id: string; data: string; descricao: string; valor: number; tipo: string }
type Item = { value: string; label: string; valor: number }

/** Uma linha do extrato que é a soma de vários lançamentos: repasses do cartão do dia, ou recebimentos depositados juntos. */
export function ReconcileManyDialog({ line, onClose, onDone }: { line: StatementLine; onClose: () => void; onDone: (notice: string | null) => void }) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Item[] | null>(null)
  const [chosen, setChosen] = useState<Map<string, Item>>(new Map())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutation] = useState(() => new ErpMutation(undefined, true))

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      erpJson<{ records: Item[] }>(`/api/erp/operacoes/catalogos?${new URLSearchParams({ resource: 'conciliacao-bancaria', source: 'payments', q: query, limit: '50', transactionId: line.id, repasses: '1' })}`)
        .then(body => { if (active) setItems(body.records) }).catch(loadError => { if (active) { setItems([]); setError(errorMessage(loadError, 'Não foi possível carregar os lançamentos.')) } })
    }, 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query, line.id])

  const total = useMemo(() => Math.round([...chosen.values()].reduce((sum, item) => sum + item.valor, 0) * 100) / 100, [chosen])
  const difference = Math.round((Number(line.valor) - total) * 100) / 100
  const shown = [...chosen.values(), ...(items ?? []).filter(item => !chosen.has(item.value))]
  const toggle = (item: Item) => setChosen(current => { const next = new Map(current); if (!next.delete(item.value)) next.set(item.value, item); return next })

  async function save() {
    setSaving(true); setError(null)
    try {
      const { record } = await mutation.submit<{ record: { aviso?: string } }>('/api/erp/operacoes/conciliar-transacao', { values: { transacao_bancaria_id: Number(line.id), movimentos: [...chosen.keys()] } })
      onDone(record?.aviso || null)
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível conciliar.')) }
    finally { setSaving(false) }
  }

  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Conciliar com vários lançamentos</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <p className="text-sm text-gray-600">Extrato: {dateLabel(line.data)} · {line.descricao} · {line.tipo === 'debito' ? '−' : ''}{currency(line.valor)}. Marque os lançamentos que formam este valor.</p>
      <Field label="Buscar"><input className={inputClass} value={query} onChange={event => setQuery(event.target.value)} placeholder="Cliente, título ou valor" /></Field>
      <div className="max-h-72 overflow-y-auto rounded-md border">
        {items === null ? <p className="p-3 text-sm text-gray-500">Buscando…</p> : !shown.length ? <p className="p-3 text-sm text-gray-500">Nenhum lançamento disponível nesta conta.</p>
          : shown.map(item => <label key={item.value} className="flex items-start gap-2 border-b px-3 py-2 text-sm last:border-b-0">
            <input type="checkbox" className="mt-1" checked={chosen.has(item.value)} onChange={() => toggle(item)} /><span>{item.label}</span></label>)}
      </div>
      <p className="text-sm" role="status">{chosen.size} escolhido(s), somando <strong>{currency(total)}</strong>. {difference === 0 ? 'Fecha com o extrato.' : `Diferença para o extrato: ${currency(difference)}.`}</p>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Conciliar" disabled={!chosen.size} />
  </DialogContent></Dialog>
}
