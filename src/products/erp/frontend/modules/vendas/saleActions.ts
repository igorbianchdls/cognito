import type { ErpMenuAction } from '@/products/erp/frontend/components/ErpListControls'
import type { SaleRecord } from './salesWorkspaceModel'

export type QuoteAction = 'enviar' | 'aprovar' | 'recusar' | 'cancelar' | 'converter'
export type SaleHandlers = {
  openDetails: (record: SaleRecord) => void
  openEdit: (record: SaleRecord) => void
  duplicate: (record: SaleRecord) => void
  confirm: (record: SaleRecord, entregarDepois?: boolean) => void
  cancel: (record: SaleRecord) => void
  /** Cancela só o que ainda não foi entregue (VD-45). */
  cancelRemainder: (record: SaleRecord) => void
  /** Desfaz a venda confirmada: nota, recebimentos, estoque e venda. */
  undo: (record: SaleRecord) => void
  openFulfill: (record: SaleRecord) => void
  openReturns: (record: SaleRecord, register: boolean) => void
  openEmail: (record: SaleRecord) => void
  runQuoteAction: (record: SaleRecord, action: QuoteAction) => void
}

export const isQuote = (record: Pick<SaleRecord, 'tipo_documento'>) => record.tipo_documento === 'orcamento'
const CLOSED_QUOTE = ['recusado', 'cancelado', 'convertido']

/** Falta entregar: só existe quando a venda foi marcada como "Entregar depois" (ou é anterior à baixa automática). */
export const pendingDelivery = (record: Pick<SaleRecord, 'status' | 'atendimento_status'>) => record.status === 'confirmada' && ['pendente', 'parcial'].includes(record.atendimento_status)

/**
 * Opções do "Ações ▾" da venda, as mesmas na lista e no resumo. Imprimir, e-mail e nota ficam fora de propósito: a nota tem
 * coluna e botão próprios. No resumo entra a devolução da venda só de serviços, que é rara e não aparece na lista.
 */
export function saleActions(record: SaleRecord, on: SaleHandlers, canManage: boolean, place: 'lista' | 'resumo' = 'lista'): Array<ErpMenuAction | false> {
  if (isQuote(record)) return quoteActions(record, on, canManage)
  const draft = record.status === 'rascunho', confirmed = record.status === 'confirmada'
  const delivered = ['atendido', 'parcial'].includes(record.atendimento_status)
  return [
    place === 'lista' && { label: 'Ver resumo', onClick: () => on.openDetails(record) },
    canManage && draft && { label: 'Editar', onClick: () => on.openEdit(record) },
    canManage && draft && { label: 'Confirmar venda', onClick: () => on.confirm(record) },
    canManage && draft && Boolean(record.tem_produto) && { label: 'Confirmar e entregar depois', onClick: () => on.confirm(record, true) },
    canManage && { label: 'Duplicar', onClick: () => on.duplicate(record) },
    canManage && pendingDelivery(record) && { label: 'Registrar entrega', onClick: () => on.openFulfill(record) },
    canManage && confirmed && (delivered || place === 'resumo') && { label: 'Registrar devolução', onClick: () => on.openReturns(record, true) },
    Boolean(record.tem_devolucao) && { label: 'Ver devoluções', onClick: () => on.openReturns(record, false) },
    canManage && confirmed && record.atendimento_status === 'parcial' && { label: 'Cancelar o que falta entregar', destructive: true, onClick: () => on.cancelRemainder(record) },
    canManage && confirmed && { label: 'Desfazer venda', destructive: true, onClick: () => on.undo(record) },
    canManage && record.status !== 'cancelada' && !delivered && { label: 'Cancelar venda', destructive: true, onClick: () => on.cancel(record) },
  ]
}

function quoteActions(record: SaleRecord, on: SaleHandlers, canManage: boolean): Array<ErpMenuAction | false> {
  const open = ['em_andamento', 'enviada'].includes(record.situacao), closed = CLOSED_QUOTE.includes(record.situacao)
  return [
    { label: 'Ver detalhes', onClick: () => on.openDetails(record) },
    canManage && record.status === 'rascunho' && !closed && { label: 'Editar orçamento', onClick: () => on.openEdit(record) },
    canManage && record.status !== 'cancelada' && { label: 'Enviar por e-mail', onClick: () => on.openEmail(record) },
    canManage && open && { label: 'Registrar envio', onClick: () => on.runQuoteAction(record, 'enviar') },
    canManage && open && { label: 'Aprovar', onClick: () => on.runQuoteAction(record, 'aprovar') },
    canManage && record.situacao === 'aprovado' && { label: 'Converter em venda', onClick: () => on.runQuoteAction(record, 'converter') },
    canManage && !closed && record.status !== 'cancelada' && { label: 'Recusar', destructive: true, onClick: () => on.runQuoteAction(record, 'recusar') },
  ]
}
