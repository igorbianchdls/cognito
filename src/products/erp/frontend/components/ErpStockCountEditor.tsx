'use client'

// Contagem de estoque em página inteira: local e motivo, produtos contados e a revisão das diferenças antes de confirmar.
import { useRef, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { ErpAsyncCatalogSelect } from './ErpAsyncCatalogSelect'
import { ErpFormSection, ErpFullForm } from './ErpFullForm'
import { parseErpResponse } from '../services/erpProfessionalClient'

type CountRow = { key: string; produto_id: string; nome: string; quantidade_contada: string }
type Snapshot = { produto_id: string; produto: string; unidade: string | null; quantidade_sistema: string; quantidade_reservada: string }
const display = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })

export function ErpStockCountEditor({ onClose, fields, saveError, localId, reason, saving, onSave, initialRows, inventoryId }: {
  onClose: () => void
  /** Local e motivo da contagem. */
  fields: ReactNode
  /** Recusa do servidor ao salvar. */
  saveError?: string
  localId: string; reason: string; saving: boolean
  onSave: (values: Record<string, unknown>) => Promise<void>
  /** Contagem em andamento (salva para depois). */
  initialRows?: Array<{ produto_id: string; nome: string; quantidade_contada: string }>
  inventoryId?: string
}) {
  const [rows, setRows] = useState<CountRow[]>(() => initialRows?.length ? initialRows.map(row => ({ ...row, key: crypto.randomUUID() })) : [{ key: 'initial', produto_id: '', nome: '', quantidade_contada: '' }])
  const [snapshot, setSnapshot] = useState<{ signature: string; records: Snapshot[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const signature = JSON.stringify([localId, reason, rows])
  const currentSnapshot = snapshot?.signature === signature ? snapshot.records : null

  function update(key: string, change: Partial<CountRow>) {
    ++revision.current
    setRows(current => current.map(row => row.key === key ? { ...row, ...change } : row))
  }
  async function review() {
    setError('')
    if (!localId || !reason.trim() || rows.some(row => !row.produto_id || !row.quantidade_contada.trim() || !Number.isFinite(Number(row.quantidade_contada)) || Number(row.quantidade_contada) < 0)) {
      setError('Selecione o local e os produtos, informe o motivo e preencha todas as quantidades.'); return
    }
    if (new Set(rows.map(row => row.produto_id)).size !== rows.length) { setError('Cada produto deve aparecer uma vez.'); return }
    const attempt = ++revision.current
    setLoading(true)
    try {
      const params = new URLSearchParams({ local: localId, produtos: rows.map(row => row.produto_id).join(',') })
      const result = await parseErpResponse<{ records: Snapshot[] }>(await fetch(`/api/erp/estoque/contagem?${params}`, { cache: 'no-store' }))
      if (!Array.isArray(result.records) || result.records.length !== rows.length || new Set(result.records.map(item => item.produto_id)).size !== rows.length || rows.some(row => !result.records.some(item => String(item.produto_id) === row.produto_id && Number.isFinite(Number(item.quantidade_sistema)) && Number.isFinite(Number(item.quantidade_reservada))))) {
        throw new Error('O saldo recebido está incompleto. Revise novamente antes de confirmar.')
      }
      if (attempt === revision.current) setSnapshot({ signature, records: result.records.map(item => ({ ...item, produto_id: String(item.produto_id) })) })
    } catch (failure) { if (attempt === revision.current) setError(failure instanceof Error ? failure.message : 'Não foi possível conferir o saldo.') }
    finally { if (attempt === revision.current) setLoading(false) }
  }
  // Guarda o que já foi contado sem ajustar o estoque; quantidades em branco ficam para depois.
  function saveForLater() {
    setError('')
    if (!localId) { setError('Selecione o local da contagem.'); return }
    const filled = rows.filter(row => row.produto_id)
    if (!filled.length) { setError('Adicione ao menos um produto.'); return }
    if (new Set(filled.map(row => row.produto_id)).size !== filled.length) { setError('Cada produto deve aparecer uma vez.'); return }
    if (filled.some(row => row.quantidade_contada.trim() && (!Number.isFinite(Number(row.quantidade_contada)) || Number(row.quantidade_contada) < 0))) { setError('Há uma quantidade inválida.'); return }
    void onSave({ salvar_para_depois: true, ...(inventoryId ? { inventario_id: inventoryId } : {}),
      itens: filled.map(row => ({ produto_id: Number(row.produto_id), quantidade_contada: row.quantidade_contada.trim() ? Number(row.quantidade_contada) : null })) })
  }
  const busy = saving || loading
  const confirm = () => { if (currentSnapshot) void onSave({ ...(inventoryId ? { inventario_id: inventoryId } : {}), itens: rows.map(row => ({ produto_id: Number(row.produto_id), quantidade_contada: Number(row.quantidade_contada), quantidade_sistema: Number(currentSnapshot.find(item => item.produto_id === row.produto_id)!.quantidade_sistema) })) }) }
  return <ErpFullForm open onOpenChange={open => { if (!open) onClose() }} title={inventoryId ? 'Continuar contagem' : 'Nova contagem'} saving={saving} error={error || saveError} enterSaves={false}
    saveDisabled={loading} saveLabel={loading ? 'Conferindo…' : saving ? 'Salvando…' : currentSnapshot ? 'Confirmar contagem' : 'Revisar diferenças'} onSubmit={currentSnapshot ? confirm : review}
    footerExtra={<><button type="button" className="erp-fullform-cancel" disabled={busy} onClick={saveForLater}>Salvar para depois</button>
      {currentSnapshot ? <button type="button" className="erp-fullform-cancel" disabled={busy} onClick={() => void review()}>Revisar novamente</button> : null}</>}>
    <ErpFormSection title="Informações da contagem">{fields}</ErpFormSection>
    <ErpFormSection title="Produtos da contagem">
      <fieldset disabled={busy} className="min-w-0"><table className="erp-items-table">
        <thead><tr><th>Produto <span className="text-rose-600">*</span></th><th className="w-[120px] sm:w-[180px]">Quantidade contada <span className="text-rose-600">*</span></th><th className="w-10" /></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.key}>
          <td><ErpAsyncCatalogSelect type="produto" value={row.produto_id} selectedLabel={row.nome} onChange={(value, record) => update(row.key, { produto_id: value, nome: record.nome })} /></td>
          <td><input aria-label={`Quantidade contada de ${row.nome || `produto ${index + 1}`}`} className="erp-field text-right" type="number" min="0" step="0.0001" value={row.quantidade_contada} onChange={event => update(row.key, { quantidade_contada: event.target.value })} /></td>
          <td><button type="button" className="mt-2.5 text-[#5f6670] disabled:opacity-30" disabled={rows.length === 1} aria-label={`Remover ${row.nome || `produto ${index + 1}`}`} onClick={() => { ++revision.current; setRows(current => current.filter(item => item.key !== row.key)) }}><Trash2 className="size-4" /></button></td>
        </tr>)}</tbody>
      </table>
      <button type="button" className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-[#1f6feb] disabled:opacity-40" disabled={rows.length >= 200} onClick={() => { ++revision.current; setRows(current => [...current, { key: crypto.randomUUID(), produto_id: '', nome: '', quantidade_contada: '' }]) }}><Plus className="size-4" />Adicionar produto</button></fieldset>
    </ErpFormSection>
    {currentSnapshot ? <ErpFormSection title="Revise as diferenças"><div className="overflow-x-auto">
      <table className="erp-items-table"><caption className="sr-only">Saldo registrado e quantidade contada</caption><thead><tr>{['Produto', 'No sistema', 'Contado', 'Diferença', 'Reservado'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(row => {
        const balance = currentSnapshot.find(item => item.produto_id === row.produto_id)!
        const count = Number(Number(row.quantidade_contada).toFixed(4))
        return <tr key={row.key}><th scope="row">{balance.produto} {balance.unidade && `(${balance.unidade})`}</th><td>{display(Number(balance.quantidade_sistema))}</td><td>{display(count)}</td><td>{display(count - Number(balance.quantidade_sistema))}</td><td>{display(Number(balance.quantidade_reservada))}</td></tr>
      })}</tbody></table>
      <p className="mt-3 text-[13px] text-[#5f6670]">Ao confirmar, as diferenças serão registradas como ajustes. Se o saldo mudar, será necessário revisar novamente.</p>
    </div></ErpFormSection> : null}
  </ErpFullForm>
}
