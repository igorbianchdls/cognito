// Ponte do CRM com o ERP: o contato (ou a empresa) vira cliente do ERP e o negócio vira orçamento ou venda, pelas mesmas
// operações da API v1 do ERP, como a pessoa (perfil, capacidades, período fechado e versão valem igual à tela do ERP).
import { InboxError, type Person } from './db'

export type ClienteErp = { nome: string; tipo: 'PF' | 'PJ'; documento: string; email?: string | null; telefone?: string | null }
export type VendaErp = { cliente_id: number; tipo: 'venda' | 'orcamento'; observacoes?: string; itens: { produto_id?: number; servico_id?: number; quantidade: number; valor_unitario: number; desconto_percentual?: number; descricao?: string }[] }
export type PonteErp = {
  criarCliente: (p: Person, c: ClienteErp, chave: string) => Promise<{ id: number }>
  lerCliente: (p: Person, id: number) => Promise<{ id: number; nome: string } | null>
  criarVenda: (p: Person, v: VendaErp, chave: string) => Promise<{ id: number }>
}

async function chamar(p: Person, opId: string, caminho: Record<string, string>, corpo: unknown, chave?: string) {
  const [{ OPERACOES_ERP }, { executarOperacaoErp }, { sessaoErpDaPessoa }] = await Promise.all([
    import('@/products/erp/api/v1/operacoes'), import('@/products/erp/api/v1/executar'), import('@/products/erp/server/erpSessaoDaPessoa')])
  const op = OPERACOES_ERP.find(o => o.id === opId)
  if (!op) throw new InboxError('ERP', `Operação do ERP indisponível (${opId}).`, 503)
  const sessao = await sessaoErpDaPessoa(p.userId, { clerkOrganizationId: p.orgId })
  if (!sessao) throw new InboxError('FORBIDDEN', 'Você não tem acesso ao ERP desta empresa.', 403)
  const r = await executarOperacaoErp(op, sessao, { caminho, query: new URLSearchParams(), corpo, cabecalhos: new Headers(chave ? { 'idempotency-key': chave } : {}), origem: '' })
  const dados = await r.json().catch(() => ({})) as { record?: { id?: number | string; nome?: string }; error?: { code?: string; message?: string } }
  if (r.status === 404) return null
  if (!r.ok) throw new InboxError(r.status === 403 ? 'FORBIDDEN' : 'ERP', `ERP: ${dados.error?.message ?? `respondeu ${r.status}`}`, r.status >= 500 ? 502 : r.status === 403 ? 403 : 400)
  return dados
}

export const ponteErpPadrao: PonteErp = {
  async criarCliente(p, c, chave) {
    const d = await chamar(p, 'clientes.criar', {}, { values: { nome: c.nome, tipo: c.tipo, documento: c.documento, status: 'ativo', ...(c.email ? { email: c.email } : {}), ...(c.telefone ? { telefone: c.telefone } : {}) } }, chave)
    const id = Number(d?.record?.id)
    if (!id) throw new InboxError('ERP', 'O ERP não devolveu o cliente criado.', 502)
    return { id }
  },
  async lerCliente(p, id) {
    const d = await chamar(p, 'clientes.ler', { id: String(id) }, undefined)
    return d?.record ? { id: Number(d.record.id), nome: String(d.record.nome ?? '') } : null
  },
  async criarVenda(p, v, chave) {
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
    const d = await chamar(p, 'vendas.criar', {}, { values: { cliente_id: v.cliente_id, tipo: v.tipo, data_venda: hoje, observacoes: v.observacoes, itens: v.itens } }, chave)
    const id = Number(d?.record?.id)
    if (!id) throw new InboxError('ERP', 'O ERP não devolveu o documento criado.', 502)
    return { id }
  },
}
