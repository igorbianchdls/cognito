'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { DialogActions, DialogError, ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass, percent, toNumber } from '../vendas/commercialUi'

type Approval = { id: string; tipo: 'pagamento' | 'compra' | 'desconto'; documento_id: string; valor: number; descricao: string; motivo: string | null; status: string
  solicitado_em: string; decidido_em: string | null; observacao: string | null; pedido_por_voce: boolean; link: string | null }
type Config = { pagamento_limite: number | null; compra_limite: number | null }
type Result = { records: Approval[]; config: Config; totais: Record<string, number>; pode_decidir: boolean }

const TYPES: Record<string, string> = { pagamento: 'Pagamento', compra: 'Pedido de compra', desconto: 'Desconto na venda' }
const STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'danger' | 'default' }> = {
  pendente: { label: 'Pendente', tone: 'warning' }, aprovada: { label: 'Aprovada', tone: 'success' }, recusada: { label: 'Recusada', tone: 'danger' }, cancelada: { label: 'Cancelada', tone: 'default' },
}
const amount = (row: Approval) => row.tipo === 'desconto' ? percent(row.valor) : currency(row.valor)

// Aprovações: pagamentos e compras a partir do limite da empresa e descontos acima do limite do vendedor.
// Quem pediu não decide o próprio pedido; a baixa, a confirmação da compra e a da venda esperam a decisão.
export function ApprovalsPage() {
  const [status, setStatus] = useState('pendente')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<{ row: Approval; decisao: 'aprovar' | 'recusar' } | null>(null)
  const [configuring, setConfiguring] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await erpJson<Result>(`/api/erp/aprovacoes?status=${status}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as aprovações.')) }
    finally { setLoading(false) }
  }, [status])
  useEffect(() => { void load() }, [load])

  const totals = data?.totais ?? {}
  const config = data?.config
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Financeiro" title="Aprovações" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={data?.pode_decidir ? [{ label: 'Limites de aprovação', primary: true, onClick: () => setConfiguring(true) }] : []} />
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">
      {config?.pagamento_limite || config?.compra_limite
        ? `Pagamentos a partir de ${config.pagamento_limite ? currency(config.pagamento_limite) : '—'} e pedidos de compra a partir de ${config.compra_limite ? currency(config.compra_limite) : '—'} precisam de aprovação. Descontos acima do limite do vendedor também aparecem aqui.`
        : 'Sem limites definidos: só os descontos acima do limite do vendedor pedem aprovação. Defina os limites para pagamentos e compras.'}
      {' '}Quem lançou não aprova o próprio pedido.
    </p>
    <ErpKpiCards countOnly activeId={status} onSelect={setStatus} loading={loading && !data} cards={[
      { id: 'pendente', label: 'Pendentes', value: '', count: totals.pendente ?? 0, tone: 'warning' },
      { id: 'aprovada', label: 'Aprovadas', value: '', count: totals.aprovada ?? 0, tone: 'success' },
      { id: 'recusada', label: 'Recusadas', value: '', count: totals.recusada ?? 0, tone: 'danger' },
      { id: 'todas', label: 'Todas', value: '', count: Object.values(totals).reduce((sum, value) => sum + value, 0) },
    ]} />
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[880px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Pedido</TableHead><TableHead>Tipo</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Pedido em</TableHead><TableHead>Situação</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={6} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !data?.records.length ? <TableRow><TableCell colSpan={6}><ErpEmptyState title={status === 'pendente' ? 'Nada esperando aprovação' : 'Nenhum pedido'} description={status === 'pendente' ? 'Quando um pagamento, compra ou desconto precisar de aprovação, ele aparece aqui.' : undefined} /></TableCell></TableRow>
          : data.records.map(row => <TableRow key={row.id}>
            <TableCell><div className="font-medium">{row.descricao}</div>
              {row.motivo ? <div className="text-xs text-gray-500">Motivo: {row.motivo}</div> : null}
              {row.observacao ? <div className="text-xs text-gray-500">Decisão: {row.observacao}</div> : null}</TableCell>
            <TableCell>{TYPES[row.tipo]}</TableCell>
            <TableCell className="text-right tabular-nums">{amount(row)}</TableCell>
            <TableCell>{dateLabel(row.solicitado_em)}{row.pedido_por_voce ? <span className="ml-1 text-xs text-gray-500">(por você)</span> : null}</TableCell>
            <TableCell><ErpStatusBadge status={row.status} label={STATUS[row.status]?.label} tone={STATUS[row.status]?.tone} /></TableCell>
            <TableCell className="text-right"><ErpRowActions items={[
              row.status === 'pendente' && data.pode_decidir && !row.pedido_por_voce && { label: 'Aprovar', onClick: () => setDeciding({ row, decisao: 'aprovar' }) },
              row.status === 'pendente' && data.pode_decidir && !row.pedido_por_voce && { label: 'Recusar', destructive: true, onClick: () => setDeciding({ row, decisao: 'recusar' }) },
              Boolean(row.link) && { label: 'Abrir a lista do documento', onClick: () => { window.location.href = row.link! } },
            ]} /></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    {deciding ? <DecisionDialog {...deciding} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); void load() }} /> : null}
    {configuring && config ? <ConfigDialog config={config} onClose={() => setConfiguring(false)} onDone={() => { setConfiguring(false); void load() }} /> : null}
  </div>
}

function DecisionDialog({ row, decisao, onClose, onDone }: { row: Approval; decisao: 'aprovar' | 'recusar'; onClose: () => void; onDone: () => void }) {
  const [observacao, setObservacao] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson(`/api/erp/aprovacoes/${row.id}`, { method: 'POST', body: { decisao, ...(observacao.trim() ? { observacao: observacao.trim() } : {}) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível registrar a decisão.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{decisao === 'aprovar' ? 'Aprovar' : 'Recusar'} pedido</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 text-sm">
      <div><span className="font-medium">{row.descricao}</span> · {amount(row)}</div>
      <Field label={decisao === 'recusar' ? 'Motivo da recusa' : 'Observação (opcional)'}><textarea className={`${inputClass} h-20 py-2`} maxLength={500} value={observacao} onChange={event => setObservacao(event.target.value)} /></Field>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label={decisao === 'aprovar' ? 'Aprovar' : 'Recusar'} disabled={decisao === 'recusar' && observacao.trim().length < 3} />
  </DialogContent></Dialog>
}

function ConfigDialog({ config, onClose, onDone }: { config: Config; onClose: () => void; onDone: () => void }) {
  const [payment, setPayment] = useState(config.pagamento_limite == null ? '' : String(config.pagamento_limite).replace('.', ','))
  const [purchase, setPurchase] = useState(config.compra_limite == null ? '' : String(config.compra_limite).replace('.', ','))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/aprovacoes', { method: 'PUT', body: { pagamento_limite: toNumber(payment), compra_limite: toNumber(purchase) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar os limites.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Limites de aprovação</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <Field label="Pagamentos a partir de (R$)"><input className={inputClass} inputMode="decimal" placeholder="Sem aprovação" value={payment} onChange={event => setPayment(event.target.value)} /></Field>
      <Field label="Pedidos de compra a partir de (R$)"><input className={inputClass} inputMode="decimal" placeholder="Sem aprovação" value={purchase} onChange={event => setPurchase(event.target.value)} /></Field>
      <p className="text-xs text-gray-500">Ao salvar, as contas em aberto e os rascunhos de compra a partir do limite entram na fila. Compras importadas de XML não pedem aprovação. Deixe vazio para não exigir.</p>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar limites" />
  </DialogContent></Dialog>
}
