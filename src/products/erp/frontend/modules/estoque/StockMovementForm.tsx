'use client'

// Movimentação de estoque em duas etapas: primeiro o tipo, o local, a data e o motivo; depois os produtos.
// Vários produtos vão numa operação só (tudo ou nada). "Ajuste de custo médio" troca o custo sem mexer na quantidade.
import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'

import { ErpAsyncCatalogSelect } from '@/products/erp/frontend/components/ErpAsyncCatalogSelect'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpDateField } from '@/products/erp/frontend/components/ErpDateField'
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormSegmented, ErpFullForm, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'

type Kind = 'entrada' | 'saida' | 'ajuste_entrada' | 'ajuste_saida' | 'ajuste_custo'
type Line = { key: string; produto_id: string; nome: string; quantidade: string; custo: string; lote: string; validade: string; series: string }
const KINDS: Array<{ value: Kind; label: string; adjust: boolean }> = [
  { value: 'entrada', label: 'Entrada', adjust: false }, { value: 'saida', label: 'Saída', adjust: false },
  { value: 'ajuste_entrada', label: 'Ajuste de entrada', adjust: true }, { value: 'ajuste_saida', label: 'Ajuste de saída', adjust: true },
  { value: 'ajuste_custo', label: 'Ajuste de custo médio', adjust: true },
]
const newLine = (): Line => ({ key: crypto.randomUUID(), produto_id: '', nome: '', quantidade: '', custo: '', lote: '', validade: '', series: '' })
// O campo já entrega o número com ponto decimal: "10.50" e "10,50" valem o mesmo, como nas outras telas do ERP (GE-10).
const number = (value: string) => Number(value)
const decimal = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })
/** O que a linha vai gravar, por extenso, para a pessoa conferir antes de salvar. */
function understood(line: Line, kind: Kind) {
  const cost = line.custo.trim() ? number(line.custo) : null
  if (cost !== null && !Number.isFinite(cost)) return null
  if (kind === 'ajuste_custo') return cost === null ? null : `Novo custo médio: ${money(cost)}`
  const amount = number(line.quantidade)
  if (!(amount > 0)) return null
  if (kind === 'saida' || kind === 'ajuste_saida') return `Vai sair: ${decimal(amount)}`
  return cost === null ? `Vai entrar: ${decimal(amount)}` : `Vai entrar: ${decimal(amount)} a ${money(cost)}, total ${money(amount * cost)}`
}

export function StockMovementForm({ open, onOpenChange, canMove, canAdjust, onSaved }: {
  open: boolean; onOpenChange: (open: boolean) => void; canMove: boolean; canAdjust: boolean; onSaved: () => void
}) {
  const kinds = KINDS.filter(kind => kind.adjust ? canAdjust : canMove)
  const [step, setStep] = useState<1 | 2>(1)
  const [kind, setKind] = useState<Kind>(kinds[0]?.value ?? 'entrada')
  const [locations, setLocations] = useState<Array<{ value: string; label: string }>>([])
  const [local, setLocal] = useState('')
  const today = new Date().toLocaleDateString('pt-BR')
  const [reason, setReason] = useState('')
  const [lines, setLines] = useState<Line[]>([newLine()])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutation] = useState(() => new ErpMutation(undefined, true))

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/erp/operacoes/catalogos?${new URLSearchParams({ resource: 'movimentacoes', source: 'locations', q: '', limit: '50' })}`, { cache: 'no-store', signal: controller.signal })
      .then(response => parseErpResponse<{ records: Array<{ value: string; label: string }> }>(response))
      .then(body => { setLocations(body.records); if (body.records.length === 1) setLocal(body.records[0].value) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  const costOnly = kind === 'ajuste_custo'
  const asksCost = kind === 'entrada' || kind === 'ajuste_entrada' || costOnly
  const adjust = kind.startsWith('ajuste')
  const update = (key: string, change: Partial<Line>) => setLines(current => current.map(line => line.key === key ? { ...line, ...change } : line))

  function next() {
    setError(null)
    if (!local) { setError('Selecione o local de estoque.'); return }
    if (adjust && !reason.trim()) { setError('Informe o motivo do ajuste.'); return }
    setStep(2)
  }

  async function save(again: boolean) {
    if (saving) return
    setError(null)
    const filled = lines.filter(line => line.produto_id)
    if (!filled.length) { setError('Adicione ao menos um produto.'); return }
    if (new Set(filled.map(line => line.produto_id)).size !== filled.length) { setError('Cada produto deve aparecer uma vez.'); return }
    for (const line of filled) {
      if (!costOnly && !(number(line.quantidade) > 0)) { setError(`Informe a quantidade de ${line.nome || 'cada produto'}.`); return }
      if (!costOnly && asksCost && line.custo.trim() && !(number(line.custo) >= 0)) { setError(`Confira o custo de ${line.nome || 'cada produto'}.`); return }
      if (costOnly && !(number(line.custo) >= 0 && line.custo.trim())) { setError(`Informe o novo custo médio de ${line.nome || 'cada produto'}.`); return }
    }
    setSaving(true)
    try {
      await mutation.submit('/api/erp/operacoes/movimentacoes', { values: {
        tipo: kind, local_estoque_id: local, motivo: reason.trim() || undefined,
        itens: filled.map(line => ({
          produto_id: line.produto_id,
          ...(costOnly ? { custo_unitario: number(line.custo) } : { quantidade: number(line.quantidade), ...(asksCost && line.custo.trim() ? { custo_unitario: number(line.custo) } : {}),
            ...(line.lote.trim() ? { lote: line.lote.trim() } : {}), ...(line.validade ? { validade: line.validade } : {}), ...(line.series.trim() ? { series: line.series } : {}) }),
        })),
      } })
      onSaved()
      if (again) { setLines([newLine()]); setReason(''); setStep(1); return }
      onOpenChange(false)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar.') }
    finally { setSaving(false) }
  }

  return <ErpFullForm open={open} onOpenChange={onOpenChange} title="Nova movimentação de estoque" subtitle={`Etapa ${step} de 2`} saving={saving} error={error}
    onSubmit={() => step === 1 ? next() : void save(false)} saveLabel={step === 1 ? 'Próximo' : 'Salvar'}
    saveMenu={step === 2 ? [{ label: 'Salvar e criar outra', onSelect: () => void save(true) }] : []}
    cancelLabel={step === 2 ? 'Voltar' : 'Cancelar'} onCancel={step === 2 ? () => setStep(1) : undefined}>
    {step === 1 ? <ErpFormSection title="Informações da movimentação">
      <ErpFormGrid cols={4}>
        <ErpFormField label="Tipo" required span={4} help="Ajustes corrigem o estoque (perda, quebra, sobra, erro de lançamento). O ajuste de custo médio muda só o custo, não a quantidade.">
          <ErpFormSegmented ariaLabel="Tipo de movimentação" value={kind} onChange={setKind} options={kinds.map(item => [item.value, item.label] as [Kind, string])} />
        </ErpFormField>
        <ErpFormField label="Local de estoque" required htmlFor="mov-local" span={2}>
          <ErpChoice label="Local de estoque" value={local} onChange={setLocal} options={locations.map(option => [option.value, option.label] as [string, string])} />
        </ErpFormField>
        <ErpFormField label="Data" help="Movimentos de estoque ficam sempre na data de hoje. A data de uma compra ou venda antiga continua no próprio documento.">
          <div className="flex h-10 items-center text-[14px] text-[#1f2328]">Hoje, {today}</div>
        </ErpFormField>
        <ErpFormField label="Motivo" required={adjust} htmlFor="mov-motivo" span={4} hint={adjust ? 'Obrigatório nos ajustes; fica no histórico.' : undefined}>
          <input id="mov-motivo" className="erp-field" value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder={adjust ? 'Ex.: Perda por avaria, contagem física' : 'Opcional'} />
        </ErpFormField>
      </ErpFormGrid>
    </ErpFormSection> : <ErpFormSection title="Produtos" description={`${KINDS.find(item => item.value === kind)?.label} em ${locations.find(option => option.value === local)?.label ?? 'local selecionado'}, hoje.`}>
      <div className="overflow-x-auto">
        <table className="erp-items-table w-full min-w-[1080px]">
          <thead><tr><th>Produto *</th>{costOnly ? null : <th className="w-40">Quantidade *</th>}{asksCost ? <th className="w-48">{costOnly ? 'Novo custo médio (R$) *' : 'Custo unitário (R$)'}</th> : null}{costOnly ? null : <><th className="w-32">Lote</th><th className="w-40">Validade</th><th className="w-44">Nº de série</th></>}<th className="w-12" /></tr></thead>
          <tbody>{lines.map((line, index) => <tr key={line.key}>
            <td><ErpAsyncCatalogSelect label={`Produto ${index + 1}`} type="produto" value={line.produto_id} selectedLabel={line.nome} onChange={(value, record) => update(line.key, { produto_id: value, nome: String(record?.nome ?? '') })} />
              {line.produto_id && understood(line, kind) ? <p aria-live="polite" className="mt-1 text-[13px] text-[#5b6470]">{understood(line, kind)}</p> : null}</td>
            {costOnly ? null : <td><ErpMoneyInput aria-label={`Quantidade ${index + 1}`} className="erp-field text-right" value={line.quantidade} onValue={quantidade => update(line.key, { quantidade })} /></td>}
            {asksCost ? <td><ErpMoneyInput aria-label={`Custo ${index + 1}`} className="erp-field text-right" value={line.custo} placeholder={costOnly ? '' : 'Custo médio atual'} onValue={custo => update(line.key, { custo })} /></td> : null}
            {costOnly ? null : <>
              <td><input aria-label={`Lote ${index + 1}`} className="erp-field" maxLength={60} placeholder="Se tiver" value={line.lote} onChange={event => update(line.key, { lote: event.target.value })} /></td>
              <td><ErpDateField label={`Validade ${index + 1}`} placeholder="Se tiver" clearable value={line.validade} onChange={value => update(line.key, { validade: value })} /></td>
              <td><input aria-label={`Números de série ${index + 1}`} className="erp-field" placeholder="Separe por vírgula" value={line.series} onChange={event => update(line.key, { series: event.target.value })} /></td>
            </>}
            <td><button type="button" aria-label={`Remover produto ${index + 1}`} disabled={lines.length === 1} className="p-2 text-[#5b6470] disabled:opacity-40" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}><Trash2 className="size-4" /></button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <button type="button" className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-[#245ea6] disabled:opacity-40" disabled={lines.length >= 100} onClick={() => setLines(current => [...current, newLine()])}><Plus className="size-4" />Adicionar produto</button>
      {kind === 'entrada' || kind === 'ajuste_entrada' ? <p className="mt-2 text-[13px] text-[#5b6470]">Sem custo informado, a entrada usa o custo médio atual do produto.</p> : null}
      {costOnly ? null : <p className="mt-1 text-[13px] text-[#5b6470]">Lote, validade e número de série valem para produtos com esse controle no cadastro. Na saída, sem lote informado, sai o de vencimento mais próximo.</p>}
    </ErpFormSection>}
  </ErpFullForm>
}
