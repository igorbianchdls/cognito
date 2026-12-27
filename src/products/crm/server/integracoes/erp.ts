// Ponte do CRM com o ERP: o contato (ou a empresa) vira cliente do ERP e o negócio vira orçamento ou venda, pelas mesmas
// operações da API v1 do ERP, como a pessoa (perfil, capacidades, período fechado e versão valem igual à tela do ERP).
// Os campos seguem o cadastro de clientes (cadastros/registrationsRepository: nome, tipo, documento, email, telefone) e a venda
// (erpSalesRepository.createSaleRecord: cliente_id, tipo_documento, data_venda, itens com tipo, item_id, quantidade,
// valor_unitario e desconto em reais).
import { appDb, InboxError, type Person } from '../core/db'

export type ClienteErp = { nome: string; tipo: 'PF' | 'PJ'; documento: string; email?: string | null; telefone?: string | null }
export type ItemVendaErp = { produto_id?: number; servico_id?: number; quantidade: number; valor_unitario: number; desconto_percentual?: number; descricao?: string }
export type VendaErp = { cliente_id: number; tipo: 'venda' | 'orcamento'; observacoes?: string; itens: ItemVendaErp[] }
export type ItemCatalogoErp = { tipo: 'produto' | 'servico'; id: number; nome: string; preco: number; codigo?: string }
export type LinhaMeta = { meta: number | null; realizado: number; vendas: number; percentual: number | null }
export type MetasErp = { empresa: LinhaMeta | null; vendedores: (LinhaMeta & { vendedor_id: string; nome: string; responsavel_id?: string })[] }
export type PonteErp = {
  criarCliente: (p: Person, c: ClienteErp, chave: string) => Promise<{ id: number; ja_existia?: boolean }>
  lerCliente: (p: Person, id: number) => Promise<{ id: number; nome: string } | null>
  criarVenda: (p: Person, v: VendaErp, chave: string) => Promise<{ id: number }>
  buscarItens?: (p: Person, busca: string) => Promise<ItemCatalogoErp[]>
  /** Painel do vendedor no ERP (vendido, meta, comissão, orçamentos e ranking); null sem acesso ao ERP. */
  /** Metas de venda guardadas no ERP (a mesma da tela Vendas › Metas), com o realizado das vendas confirmadas. */
  metas?: {
    ler: (p: Person, mes: string) => Promise<MetasErp>
    salvar: (p: Person, mes: string, vendedorId: number | null, valor: number | null) => Promise<void>
  }
  painelVendedor?: (p: Person, q: { mes?: string; vendedor_id?: number }) => Promise<Record<string, unknown> | null>
}

/** Os valores que a venda do ERP recebe (desconto do item em reais, como o ERP calcula). */
export function valoresDaVenda(v: VendaErp, hoje: string) {
  return {
    cliente_id: v.cliente_id, tipo_documento: v.tipo, data_venda: hoje, observacoes: v.observacoes,
    itens: v.itens.map(i => {
      const bruto = Math.round(i.quantidade * i.valor_unitario * 100) / 100
      return { tipo: i.servico_id ? 'servico' : 'produto', item_id: i.servico_id ?? i.produto_id, quantidade: i.quantidade, valor_unitario: i.valor_unitario,
        desconto: Math.round(bruto * (i.desconto_percentual ?? 0)) / 100, ...(i.descricao ? { descricao: i.descricao } : {}) }
    }),
  }
}

// Endereço do app: a operação do ERP monta a URL da rota (e os links que devolve) a partir dele; vazio, a URL é inválida.
const origemDoApp = () => (process.env.NEXT_PUBLIC_APP_URL ?? 'https://cognito-seven.vercel.app').replace(/\/+$/, '')

/** Uma operação da API v1 do ERP, como a pessoa (usada também pela Clínica). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function chamar(p: Person, opId: string, caminho: Record<string, string>, corpo: unknown, chave?: string, query?: Record<string, string>): Promise<any> {
  const [{ OPERACOES_ERP }, { executarOperacaoErp }, { sessaoErpDaPessoa }] = await Promise.all([
    import('@/products/erp/api/v1/operacoes'), import('@/products/erp/api/v1/executar'), import('@/products/erp/server/core/sessaoDaPessoa')])
  const op = OPERACOES_ERP.find(o => o.id === opId)
  if (!op) throw new InboxError('ERP', `Operação do ERP indisponível (${opId}).`, 503)
  const sessao = await sessaoErpDaPessoa(p.userId, { clerkOrganizationId: p.orgId })
  if (!sessao) throw new InboxError('FORBIDDEN', 'Você não tem acesso ao ERP desta empresa.', 403)
  const r = await executarOperacaoErp(op, sessao, { caminho, query: new URLSearchParams(query ?? {}), corpo, cabecalhos: new Headers(chave ? { 'idempotency-key': chave } : {}), origem: origemDoApp() })
  const dados = await r.json().catch(() => ({})) as { error?: { message?: string } }
  if (r.status === 404) return null
  if (!r.ok) throw new InboxError(r.status === 403 ? 'FORBIDDEN' : 'ERP', `ERP: ${dados.error?.message ?? `respondeu ${r.status}`}`, r.status >= 500 ? 502 : r.status === 403 ? 403 : 400)
  return dados
}

export const ponteErpPadrao: PonteErp = {
  async criarCliente(p, c, chave) {
    // O mesmo CPF/CNPJ já cadastrado no ERP: liga a ele em vez de criar outro.
    const lista = await chamar(p, 'clientes.listar', {}, undefined, undefined, { query: c.documento, pageSize: '20' })
    const igual = (lista?.records ?? []).find((r: { documento?: string }) => String(r.documento ?? '').replace(/\D/g, '') === c.documento)
    if (igual) return { id: Number(igual.id), ja_existia: true }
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
    const d = await chamar(p, 'vendas.criar', {}, { values: valoresDaVenda(v, hoje) }, chave)
    const id = Number(d?.record?.id)
    if (!id) throw new InboxError('ERP', 'O ERP não devolveu o documento criado.', 502)
    return { id }
  },
  async buscarItens(p, busca) {
    const q = { query: busca, pageSize: '15' }
    const [prod, serv] = await Promise.all([chamar(p, 'produtos.listar', {}, undefined, undefined, q), chamar(p, 'servicos.listar', {}, undefined, undefined, q).catch(() => null)])
    const conv = (tipo: 'produto' | 'servico') => (r: { id: string; nome: string; preco?: number; sku?: string; codigo?: string; status?: string }) =>
      ({ tipo, id: Number(r.id), nome: r.nome, preco: Number(r.preco ?? 0), codigo: r.sku || r.codigo || undefined, ativo: r.status === 'ativo' || r.status === undefined })
    return [...(prod?.records ?? []).map(conv('produto')), ...(serv?.records ?? []).map(conv('servico'))].filter(i => i.ativo).map(({ ativo: _a, ...i }) => i)
  },
  metas: {
    async ler(p, mes) {
      const d = await chamar(p, 'metas.listar', {}, undefined, undefined, { mes }) as MetasErp
      // A pessoa do CRM é o vendedor do ERP com o mesmo e-mail (como no painel do vendedor).
      const pares = await appDb.service<{ pessoa: string; vendedor_id: string }>(`SELECT DISTINCT ON (u.clerk_user_id) u.clerk_user_id AS pessoa, e.id::text AS vendedor_id
        FROM shared.empresas c JOIN shared.usuarios_empresas m ON m.empresa_id = c.id AND m.status = 'active' JOIN shared.usuarios u ON u.id = m.usuario_id
        JOIN erp.entidades e ON e.empresa_id = c.id AND lower(e.email) = lower(u.email) AND e.eh_vendedor AND e.excluido_em IS NULL
        WHERE c.clerk_organization_id = $1 AND u.clerk_user_id IS NOT NULL AND coalesce(e.email, '') <> '' ORDER BY u.clerk_user_id, e.ativo DESC, e.id`, [p.orgId])
      const pessoa = new Map(pares.map(x => [x.vendedor_id, x.pessoa]))
      return { empresa: d.empresa, vendedores: d.vendedores.map(v => ({ ...v, responsavel_id: pessoa.get(v.vendedor_id) })) }
    },
    async salvar(p, mes, vendedorId, valor) {
      await chamar(p, 'metas.definir', {}, { values: { mes, vendedor_id: vendedorId, valor } }, crypto.randomUUID())
    },
  },
  async painelVendedor(p, q) {
    const query: Record<string, string> = {}
    if (q.mes) query.mes = q.mes
    if (q.vendedor_id) query.vendedor_id = String(q.vendedor_id)
    return chamar(p, 'vendas.painel_vendedor', {}, undefined, undefined, query)
  },
}
