'use client'

// Novo contrato (venda recorrente) no padrão de mercado: tipo da venda no topo, recorrência e vigência, classificação
// (categoria, vendedor, centro de custo), vários itens, pagamento (forma, conta e dia de vencimento) e observações.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2 } from 'lucide-react'

import { lineTotal, sumMoney } from '@/products/erp/shared/erpMoney'
import { ErpAsyncCatalogSelect } from '@/products/erp/frontend/components/ErpAsyncCatalogSelect'
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormSegmented, ErpFormTotals, ErpFullForm, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'
import { saleRoute } from './salesRoutes'

type Option = { id: string; nome: string; padrao?: boolean }
type Catalogs = { categories: Option[]; costCenters: Option[]; financialAccounts: Option[]; paymentMethods: Option[]; responsibles: Option[] }
type Line = { rowId: string; tipo: 'produto' | 'servico'; itemId: string; nome: string; detalhes: string; quantidade: string; valor: string; desconto: string }

const PERIODS: Array<[string, string, number]> = [['mensal', 'Mês', 1], ['bimestral', '2 meses', 2], ['trimestral', '3 meses', 3], ['semestral', '6 meses', 6], ['anual', 'Ano', 12], ['quinzenal', 'Quinzena', 0.5], ['semanal', 'Semana', 0.25]]
const newLine = (tipo: 'produto' | 'servico' = 'servico'): Line => ({ rowId: crypto.randomUUID(), tipo, itemId: '', nome: '', detalhes: '', quantidade: '1', valor: '0', desconto: '0' })
const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (value: string) => Number(String(value || '').replace(',', '.')) || 0

function monthsBetween(start: string, end: string) {
  if (!start || !end || end < start) return 0
  const [ys, ms, ds] = start.split('-').map(Number), [ye, me, de] = end.split('-').map(Number)
  return (ye - ys) * 12 + (me - ms) + (de >= ds - 1 ? 1 : 0)
}

export function ContractForm({ tipo = 'servico', allSales = false, open, onOpenChange, onSaved }: { tipo?: 'produto' | 'servico'; /** Aberto pelo menu Vendas: trocar o tipo de negociação continua nele. */ allSales?: boolean; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => Promise<void> | void }) {
  const router = useRouter()
  const [catalogs, setCatalogs] = useState<Catalogs>({ categories: [], costCenters: [], financialAccounts: [], paymentMethods: [], responsibles: [] })
  const today = erpClientToday()
  const [form, setForm] = useState({
    numero: '', clienteId: '', clienteNome: '', descricao: '', inicio: today, primeiraVenda: today, periodicidade: 'mensal', termino: 'data' as 'data' | 'indeterminado',
    fim: '', categoriaId: '', vendedorId: '', centroCustoId: '', metodoId: '', contaId: '', diaVencimento: '5', observacoes: '',
  })
  const [lines, setLines] = useState<Line[]>([newLine(tipo)])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutation] = useState(() => new ErpMutation(undefined, true))
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(current => ({ ...current, [key]: value }))

  useEffect(() => {
    void fetch('/api/erp/vendas/catalogos', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then((body: Catalogs | null) => {
      if (!body) return
      setCatalogs(body)
      setForm(current => ({ ...current, contaId: current.contaId || body.financialAccounts.find(item => item.padrao)?.id || '' }))
    }).catch(() => {})
  }, [])

  // Término padrão: 12 meses após o início.
  useEffect(() => { if (!form.fim && form.inicio) { const [y, m, d] = form.inicio.split('-').map(Number); const t = new Date(Date.UTC(y + 1, m - 1, d - 1, 12)); set('fim', t.toISOString().slice(0, 10)) } }, [form.inicio]) // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => {
    const values = lines.map(line => { try { return num(line.quantidade) > 0 ? lineTotal(line.quantidade, line.valor, line.desconto || 0) : 0 } catch { return 0 } })
    return { items: sumMoney(values), discounts: sumMoney(lines.map(line => num(line.desconto))) }
  }, [lines])
  const vigencia = form.termino === 'data' ? monthsBetween(form.inicio, form.fim) : 0
  const updateLine = (rowId: string, patch: Partial<Line>) => setLines(current => current.map(line => line.rowId === rowId ? { ...line, ...patch } : line))

  async function save() {
    if (!form.clienteId) { setError('Escolha o cliente.'); return }
    const filled = lines.filter(line => line.itemId)
    if (!filled.length) { setError('Adicione ao menos um item.'); return }
    if (filled.some(line => !(num(line.quantidade) > 0) || !(num(line.valor) > 0))) { setError('Cada item precisa de quantidade e valor maiores que zero.'); return }
    if (form.termino === 'data' && (!form.fim || form.fim < form.inicio)) { setError('Informe a data de término (depois do início).'); return }
    setSaving(true); setError(null)
    try {
      await mutation.submit('/api/erp/operacoes/contratos', { values: {
        cliente_id: Number(form.clienteId), numero: form.numero.trim(), descricao: (form.descricao.trim() || `Contrato ${form.clienteNome}`).slice(0, 500),
        data_inicio: form.inicio, data_fim: form.termino === 'data' ? form.fim : null, data_primeira_venda: form.primeiraVenda || null,
        periodicidade: form.periodicidade, dia_vencimento: Number(form.diaVencimento) || 1,
        categoria_id: form.categoriaId || null, centro_custo_id: form.centroCustoId || null, vendedor_id: form.vendedorId || null,
        conta_financeira_id: form.contaId || null, metodo_pagamento_id: form.metodoId || null, observacoes: form.observacoes.trim() || undefined,
        itens: filled.map(line => ({ [line.tipo === 'servico' ? 'servico_id' : 'produto_id']: Number(line.itemId), descricao: line.detalhes.trim() ? `${line.nome} - ${line.detalhes.trim()}`.slice(0, 500) : line.nome,
          quantidade: num(line.quantidade), valor_unitario: num(line.valor), desconto: num(line.desconto) })),
      } })
      await onSaved()
      onOpenChange(false)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o contrato.') }
    finally { setSaving(false) }
  }

  const options = (list: Option[]) => list.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)
  return <ErpFullForm open={open} onOpenChange={onOpenChange} title="Novo contrato" number={form.numero || null} saving={saving} error={error} onSubmit={save}
    subtitle="As vendas são geradas automaticamente a cada período">
    <ErpFormSection title="Informações">
      <div className="mb-4"><ErpFormField label="Tipo da venda"><ErpFormSegmented ariaLabel="Tipo da venda" value="recorrente" options={[['orcamento', 'Orçamento'], ['venda', 'Venda avulsa'], ['recorrente', 'Venda recorrente (contrato)']]}
        onChange={value => { if (value !== 'recorrente') { onOpenChange(false); router.push(saleRoute(tipo, value === 'orcamento' ? 'orcamento' : 'venda', `novo=${value}`, allSales)) } }} /></ErpFormField></div>
      <ErpFormGrid cols={4}>
        <ErpFormField label="Número do contrato" help="Deixe em branco para numerar automaticamente."><input className="erp-field" placeholder="Automático" value={form.numero} onChange={event => set('numero', event.target.value)} /></ErpFormField>
        <ErpFormField label="Cliente" required span={2}><ErpAsyncCatalogSelect type="cliente" creatable value={form.clienteId} selectedLabel={form.clienteNome} onChange={(id, record) => setForm(current => ({ ...current, clienteId: id, clienteNome: record.nome }))} /></ErpFormField>
        <ErpFormField label="Data de início" required><input type="date" className="erp-field" value={form.inicio} onChange={event => setForm(current => ({ ...current, inicio: event.target.value, primeiraVenda: current.primeiraVenda < event.target.value ? event.target.value : current.primeiraVenda }))} /></ErpFormField>
        <ErpFormField label="Descrição" span={2} hint="Aparece na lista de contratos. Em branco: &quot;Contrato do cliente&quot;."><input className="erp-field" maxLength={500} value={form.descricao} onChange={event => set('descricao', event.target.value)} /></ErpFormField>
        <ErpFormField label="Data da primeira venda" help="Quando a primeira venda será gerada; as seguintes seguem a recorrência."><input type="date" className="erp-field" min={form.inicio} value={form.primeiraVenda} onChange={event => set('primeiraVenda', event.target.value)} /></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection>

    <ErpFormSection title="Configurações de recorrência">
      <ErpFormGrid cols={4}>
        <ErpFormField label="Repetir venda a cada" required><select className="erp-field" value={form.periodicidade} onChange={event => set('periodicidade', event.target.value)}>{PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></ErpFormField>
        <ErpFormField label="Término da recorrência"><select className="erp-field" value={form.termino} onChange={event => set('termino', event.target.value as typeof form.termino)}><option value="data">Em uma data específica</option><option value="indeterminado">Sem término</option></select></ErpFormField>
        {form.termino === 'data' ? <ErpFormField label="Data de término" required><input type="date" className="erp-field" min={form.inicio} value={form.fim} onChange={event => set('fim', event.target.value)} /></ErpFormField> : null}
        {form.termino === 'data' ? <ErpFormField label="Vigência total"><input className="erp-field" readOnly value={vigencia ? `${vigencia} ${vigencia === 1 ? 'mês' : 'meses'}` : '—'} /></ErpFormField> : null}
      </ErpFormGrid>
    </ErpFormSection>

    <ErpFormSection title="Classificação">
      <ErpFormGrid cols={3}>
        <ErpFormField label="Categoria financeira"><select className="erp-field" value={form.categoriaId} onChange={event => set('categoriaId', event.target.value)}><option value="">Selecione</option>{options(catalogs.categories)}</select></ErpFormField>
        <ErpFormField label="Vendedor responsável"><select className="erp-field" value={form.vendedorId} onChange={event => set('vendedorId', event.target.value)}><option value="">Nenhum</option>{options(catalogs.responsibles)}</select></ErpFormField>
        <ErpFormField label="Centro de custo"><select className="erp-field" value={form.centroCustoId} onChange={event => set('centroCustoId', event.target.value)}><option value="">Nenhum</option>{options(catalogs.costCenters)}</select></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection>

    <ErpFormSection title="Itens">
      <div className="overflow-x-auto"><table className="erp-items-table min-w-[900px]">
        <thead><tr><th className="w-[110px]">Tipo</th><th>Produtos/Serviços <span className="text-rose-600">*</span></th><th>Detalhes do item</th><th className="w-[110px]">Quantidade</th><th className="w-[140px]">Valor unitário</th><th className="w-[120px]">Desconto</th><th className="w-[120px] text-right">Total</th><th className="w-10" /></tr></thead>
        <tbody>{lines.map(line => {
          let total = 0; try { total = num(line.quantidade) > 0 ? lineTotal(line.quantidade, line.valor, line.desconto || 0) : 0 } catch { /* validado ao salvar */ }
          return <tr key={line.rowId}>
            <td><select className="erp-field" value={line.tipo} onChange={event => updateLine(line.rowId, { ...newLine(event.target.value as Line['tipo']), rowId: line.rowId })}><option value="servico">Serviço</option><option value="produto">Produto</option></select></td>
            <td><ErpAsyncCatalogSelect type={line.tipo} creatable value={line.itemId} selectedLabel={line.nome} placeholder="Selecione ou crie um novo item" onChange={(id, record) => updateLine(line.rowId, { itemId: id, nome: record.nome, valor: String(record.valor_padrao || 0) })} /></td>
            <td><input className="erp-field" maxLength={300} placeholder="Opcional" value={line.detalhes} onChange={event => updateLine(line.rowId, { detalhes: event.target.value })} /></td>
            <td><ErpMoneyInput aria-label="Quantidade" className="erp-field text-right" value={line.quantidade} onValue={value => updateLine(line.rowId, { quantidade: value })} /></td>
            <td><div className="erp-field-money"><span>R$</span><ErpMoneyInput aria-label="Valor unitário" className="erp-field text-right" value={line.valor} onValue={value => updateLine(line.rowId, { valor: value })} /></div></td>
            <td><ErpMoneyInput aria-label="Desconto do item" className="erp-field text-right" value={line.desconto} onValue={value => updateLine(line.rowId, { desconto: value })} /></td>
            <td className="pt-4 text-right font-medium tabular-nums">{brl(total)}</td>
            <td><button type="button" aria-label="Remover item" disabled={lines.length === 1} className="mt-2.5 text-[#5f6670] disabled:opacity-30" onClick={() => setLines(current => current.filter(item => item.rowId !== line.rowId))}><Trash2 className="size-4" /></button></td>
          </tr>
        })}</tbody>
      </table></div>
      <button type="button" className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-[#1f6feb]" onClick={() => setLines(current => [...current, newLine(current[current.length - 1]?.tipo ?? tipo)])}><Plus className="size-4" />Adicionar item</button>
      <div className="mt-4"><ErpFormTotals title="Total de cada venda" items={[{ label: 'Descontos (R$)', value: brl(totals.discounts), tone: 'danger' }, { label: 'Total líquido (R$)', value: brl(totals.items), tone: 'strong' }]} /></div>
    </ErpFormSection>

    <ErpFormSection title="Informações de pagamento">
      <ErpFormGrid cols={3}>
        <ErpFormField label="Forma de pagamento"><select className="erp-field" value={form.metodoId} onChange={event => set('metodoId', event.target.value)}><option value="">Selecione</option>{options(catalogs.paymentMethods)}</select></ErpFormField>
        <ErpFormField label="Conta de recebimento"><select className="erp-field" value={form.contaId} onChange={event => set('contaId', event.target.value)}><option value="">Selecione</option>{options(catalogs.financialAccounts)}</select></ErpFormField>
        <ErpFormField label="Vencer sempre no" help="Dia do mês em que vence a cobrança de cada venda gerada."><select className="erp-field" value={form.diaVencimento} onChange={event => set('diaVencimento', event.target.value)}>{Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}º dia do mês</option>)}</select></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection>

    <ErpFormSection title="Observações" collapsible defaultOpen={false}>
      <ErpFormField label="Observações" hint="Informações internas sobre o contrato."><textarea className="erp-field" maxLength={2000} value={form.observacoes} onChange={event => set('observacoes', event.target.value)} /></ErpFormField>
    </ErpFormSection>
  </ErpFullForm>
}
