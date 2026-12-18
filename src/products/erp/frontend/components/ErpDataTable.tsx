import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import type { ErpEntityAction, ErpEntityConfig, ErpEntityRecord, ErpTableColumn } from '@/products/erp/shared/types'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpRecordIdentity } from './ErpRecordIdentity'
import { ErpRowActions } from './ErpListControls'
import { cardAccountHref } from '../modules/financeiro/cardRoutes'

function formatCellValue(record: ErpEntityRecord, column: ErpTableColumn, config: ErpEntityConfig) {
  const value = record[column.key]

  if (column.key === 'nome') {
    if (config.id === 'contas-contabeis') return <div style={{paddingLeft:Math.min(Number(record.nivel || 0),10)*16}}>
      <ErpRecordIdentity name={String(value ?? '')} category={`${record.codigo} · ${record.classificacao_label}`} identityKey={`${config.id}:${record.id}`} />
    </div>
    const typeLabel = config.fields.find(field => field.key === 'tipo')?.options?.find(option => option.value === record.tipo)?.label
    const category = record.categoria || (['categorias', 'contas-financeiras'].includes(config.id) ? typeLabel || record.tipo : '')
    return <ErpRecordIdentity name={String(value ?? '')} category={String(category || '')} identityKey={`${config.id}:${record.id}`} />
  }

  if (column.kind === 'currency') {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value ?? 0))
  }

  if (column.kind === 'number') {
    return new Intl.NumberFormat('pt-BR').format(Number(value ?? 0))
  }

  if (column.kind === 'status') {
    const statusValue = String(value ?? '')
    const status = config.statusMap?.[statusValue]
    return <ErpStatusBadge status={statusValue} label={status?.label} tone={status?.tone} />
  }

  return String(value ?? '-')
}

export function ErpDataTable({
  config,
  records,
  onAction,
  onEdit,
  onDeactivate,
  columnVisibility,
}: {
  config: ErpEntityConfig
  records: ErpEntityRecord[]
  onAction?: (action: ErpEntityAction, record: ErpEntityRecord) => void
  onEdit?: (record: ErpEntityRecord) => void
  onDeactivate?: (record: ErpEntityRecord) => void
  columnVisibility?: Record<string, boolean>
}) {
  const actions = config.actions || []
  const columns = config.columns.filter(column => column.key !== 'categoria' && columnVisibility?.[column.key] !== false)
  const identityColumn = config.columns.find(column => ['nome', 'descricao'].includes(column.key))?.key ?? config.columns[0]?.key

  return (
    <div className="min-w-0 overflow-x-auto bg-white">
      <Table className="erp-workspace-table min-w-[1000px] border-b border-[#e7e7e4]">
        <TableHeader>
          <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
            {columns.map((column) => (
              <TableHead key={column.key} className={cn(column.width, column.key === identityColumn && 'erp-table-identity-heading', ['currency', 'number'].includes(column.kind ?? '') && 'text-right')}>
                {column.label}
              </TableHead>
            ))}
            <TableHead className="w-28 text-right" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((record) => (
            <TableRow key={record.id}>
              {columns.map((column) => (
                <TableCell key={column.key} className={cn(['currency', 'number'].includes(column.kind ?? '') && 'text-right tabular-nums')}>
                  {formatCellValue(record, column, config)}
                </TableCell>
              ))}
              <TableCell className="px-2 py-2 text-right">
                <ErpRowActions items={actions.length > 0
                  ? actions.map(action => ({ label: action.label, destructive: action.tone === 'danger', onClick: () => onAction?.(action, record) }))
                  : [
                      // Conta do tipo cartão de crédito: a fatura (compras, importação e fechamento) abre a partir dela.
                      config.id === 'contas-financeiras' && record.tipo === 'cartao' && { label: 'Abrir fatura do cartão', onClick: () => { window.location.href = cardAccountHref(String(record.id)) } },
                      onEdit && { label: 'Editar', onClick: () => onEdit(record) },
                      onDeactivate && record.status !== 'inativo' && record.status !== 'pausado' && { label: 'Inativar', destructive: true, onClick: () => onDeactivate(record) },
                    ]} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
