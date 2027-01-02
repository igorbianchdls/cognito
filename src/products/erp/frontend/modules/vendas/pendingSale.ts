import { ErpRequestError, parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'

/*
 * Venda ou orçamento que estava sendo salvo quando a página foi recarregada (VD-64). O pedido fica guardado nesta aba do
 * navegador, com a mesma chave de operação, até a gravação terminar. Ao abrir de novo, a tela repete o pedido: se o
 * servidor já tinha gravado, devolve a mesma venda em vez de criar outra; se não tinha, grava agora.
 */
const STORAGE = 'otto:erp:venda-sendo-salva'
const VALID_FOR = 30 * 60_000
type PendingSale = { key: string; body: string; owner: string; at: number }
export type SaleCreated = { record?: { id?: string; versao?: number }; id?: string; versao?: number }

export function rememberPendingSale(owner: string, key: string, body: string) {
  try { sessionStorage.setItem(STORAGE, JSON.stringify({ key, body, owner, at: Date.now() } satisfies PendingSale)) } catch { /* sem armazenamento, segue como antes */ }
}
export function forgetPendingSale() { try { sessionStorage.removeItem(STORAGE) } catch { /* nada guardado */ } }

/** O pedido guardado, só se for da mesma pessoa e empresa e recente. */
export function readPendingSale(owner: string): PendingSale | null {
  try {
    const pending = JSON.parse(sessionStorage.getItem(STORAGE) ?? 'null') as PendingSale | null
    if (pending && pending.owner === owner && Date.now() - pending.at < VALID_FOR) return pending
  } catch { /* conteúdo inválido */ }
  forgetPendingSale()
  return null
}

/** O servidor recusou (nada foi gravado), diferente de não saber se gravou (sem conexão, sessão expirada, erro interno). */
export const isDefiniteRefusal = (error: unknown) => error instanceof ErpRequestError && error.recovery !== 'verify'
  && error.status >= 400 && error.status < 500 && ![401, 403, 408, 429].includes(error.status)

/** Repete o pedido guardado e diz o que aconteceu com a venda. */
export async function resumePendingSale(pending: PendingSale): Promise<string> {
  const created = await parseErpResponse<SaleCreated>(await fetch('/api/erp/vendas', { method: 'POST', body: pending.body,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': pending.key } }))
  const { sale } = await parseErpResponse<{ sale: { numero?: string; status?: string; tipo_documento?: string } }>(
    await fetch(`/api/erp/vendas/${created.record?.id ?? created.id}`, { cache: 'no-store' }))
  const quote = sale.tipo_documento === 'orcamento'
  return `A página foi recarregada enquanto ${quote ? 'o orçamento' : 'a venda'} ${sale.numero ?? ''} era ${quote ? 'salvo' : 'salva'}. A gravação foi concluída, não precisa lançar de novo.`
    + (!quote && sale.status === 'rascunho' ? ' A venda está em andamento: confirme pela lista se ela já estiver aprovada.' : '')
}
