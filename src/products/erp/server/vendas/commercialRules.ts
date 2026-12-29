import { financialCompositionSql } from '../financeiro/financialComposition'
import { adjustedPrice, type PriceAdjustRule } from '../../shared/priceAdjust'
import { ERP_TODAY_SQL } from '../core/businessDate'
import { excessoDeCredito, validarClienteLiberado, validarCredito, validarDescontoVendedor, validarPrecoTabela } from '../../regras/vendas'
import { validarCondicoesCliente } from '../../regras/cadastros'
import { exigirRegra } from '../core/exigirRegra'
import { adjustSaleCommissions } from './commissionAdjustments'
import { runErpSystemEffects, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// Regras comerciais da Fase 1: tabela de preço, limite de crédito/bloqueio, transporte e comissões.
// Sem dependência de erpRepository (que importa este módulo).

type Query = Pick<SQLClient, 'query'>
const optionalId = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }

// ---------------------------------------------------------------- tabela de preço

// Tabela da venda: a informada, senão a do cliente, senão a padrão da empresa; só ativa e vigente na data.
export async function resolvePriceTable(client: Query, tenantId: number, customerId: number, explicit: unknown, saleDate: string) {
  const requested = optionalId(explicit)
  const result = await client.query(
    `SELECT t.id FROM erp.tabelas_preco t
     WHERE t.empresa_id = $1 AND t.ativo AND t.excluido_em IS NULL
       AND $4::date BETWEEN coalesce(t.vigencia_inicio, '-infinity'::date) AND coalesce(t.vigencia_fim, 'infinity'::date)
       AND (t.id = $3 OR ($3::bigint IS NULL AND (t.id = (SELECT e.tabela_preco_id FROM erp.entidades e WHERE e.empresa_id = $1 AND e.id = $2) OR t.padrao)))
     ORDER BY (t.id = $3) DESC, (t.id = (SELECT e.tabela_preco_id FROM erp.entidades e WHERE e.empresa_id = $1 AND e.id = $2)) DESC, t.padrao DESC
     LIMIT 1`,
    [tenantId, customerId, requested, saleDate],
  )
  if (requested && !result.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Tabela de preço inativa, fora da vigência ou de outra empresa.')
  return result.rows[0] ? Number(result.rows[0].id) : null
}

export type TablePrice = { preco: number; precoMinimo: number | null; descontoMaximo: number | null }
// Preço da faixa de quantidade aplicável (maior quantidade mínima até a quantidade vendida).
// Tabela automática: o preço é o do cadastro com o ajuste da tabela, para todos os itens do tipo dela
// (todos_itens) ou só para os itens escolhidos; preço mínimo e desconto máximo continuam vindo da faixa do item.
export async function tablePrice(client: Query, tenantId: number, tableId: number | null, kind: 'produto' | 'servico', itemId: number, quantity: number, catalogPrice?: number): Promise<TablePrice | null> {
  if (!tableId) return null
  const column = kind === 'servico' ? 'servico_id' : 'produto_id'
  const [rule, result] = await Promise.all([
    client.query(`SELECT tipo_itens, metodo_ajuste, ajuste_operacao, ajuste_tipo, ajuste_valor, arredondamento, todos_itens FROM erp.tabelas_preco WHERE empresa_id = $1 AND id = $2`, [tenantId, tableId]),
    client.query(
      `SELECT preco, preco_minimo, desconto_maximo_percentual FROM erp.tabelas_preco_itens
       WHERE empresa_id = $1 AND tabela_preco_id = $2 AND ${column} = $3 AND excluido_em IS NULL AND quantidade_minima <= $4
       ORDER BY quantidade_minima DESC LIMIT 1`,
      [tenantId, tableId, itemId, quantity],
    ),
  ])
  const table = rule.rows[0]
  const row = result.rows[0]
  const accepts = !table || table.tipo_itens === 'ambos' || table.tipo_itens === (kind === 'servico' ? 'servicos' : 'produtos')
  if (!accepts) return null
  if (table?.metodo_ajuste === 'automatico' && (row || table.todos_itens) && catalogPrice != null) {
    return {
      preco: adjustedPrice(Number(catalogPrice), { ...(table as unknown as PriceAdjustRule), ajuste_valor: Number(table.ajuste_valor) }),
      precoMinimo: row?.preco_minimo == null ? null : Number(row.preco_minimo),
      descontoMaximo: row?.desconto_maximo_percentual == null ? null : Number(row.desconto_maximo_percentual),
    }
  }
  if (!row) return null
  return {
    preco: Number(row.preco),
    precoMinimo: row.preco_minimo === null ? null : Number(row.preco_minimo),
    descontoMaximo: row.desconto_maximo_percentual === null ? null : Number(row.desconto_maximo_percentual),
  }
}

// Preço líquido por unidade (após o desconto do item) contra o mínimo e o desconto máximo da tabela.
// VD-15 (regras/vendas.ts → validarPrecoTabela).
export function assertTablePriceRules(position: number, price: TablePrice | null, quantity: number, gross: number, discount: number) {
  exigirRegra(validarPrecoTabela({ posicao: position, tabela: price, quantidade: quantity, bruto: gross, desconto: discount }))
}

// ---------------------------------------------------------------- transporte

const freightModes = ['emitente', 'destinatario', 'terceiros', 'proprio_remetente', 'proprio_destinatario', 'sem_frete'] as const
export async function saleTransport(client: Query, tenantId: number, values: Record<string, unknown>) {
  const carrierId = optionalId(values.transportadora_id)
  if (carrierId) {
    const carrier = await client.query(
      `SELECT id FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_transportadora AND ativo AND excluido_em IS NULL`,
      [tenantId, carrierId],
    )
    if (!carrier.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Transportadora não encontrada ou não marcada como transportadora.')
  }
  const mode = values.modalidade_frete === undefined || values.modalidade_frete === null || values.modalidade_frete === '' ? null : String(values.modalidade_frete)
  if (mode && !freightModes.includes(mode as typeof freightModes[number])) throw new ErpDomainError('VALIDATION_ERROR', 'Modalidade de frete inválida.')
  const nonNegative = (value: unknown, label: string, integer = false) => {
    if (value === undefined || value === null || value === '') return null
    const n = Number(value)
    if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) throw new ErpDomainError('VALIDATION_ERROR', `${label} inválido.`)
    return n
  }
  return {
    transportadoraId: carrierId,
    modalidadeFrete: mode,
    volumes: nonNegative(values.volumes, 'Número de volumes', true),
    especieVolumes: typeof values.especie_volumes === 'string' && values.especie_volumes.trim() ? values.especie_volumes.trim().slice(0, 60) : null,
    pesoBruto: nonNegative(values.peso_bruto, 'Peso bruto'),
    pesoLiquido: nonNegative(values.peso_liquido, 'Peso líquido'),
  }
}

// ---------------------------------------------------------------- venda pela internet

const ADDRESS_FIELDS = { destinatario: 60, documento: 20, telefone: 30, cep: 12, logradouro: 200, numero: 20, complemento: 120, bairro: 120, cidade: 120, uf: 2, codigo_municipio: 7 } as const
/** Endereço de entrega (diferente do cadastro do cliente), como o comprador comprou e o marketplace que intermediou. */
export function saleDelivery(values: Record<string, unknown>) {
  let address: Record<string, string> | null = null
  if (values.entrega_endereco && typeof values.entrega_endereco === 'object' && !Array.isArray(values.entrega_endereco)) {
    const raw = values.entrega_endereco as Record<string, unknown>
    const filled: Record<string, string> = Object.fromEntries(Object.entries(ADDRESS_FIELDS).map(([key, max]) => [key, String(raw[key] ?? '').trim().slice(0, max)]).filter(([, value]) => value))
    if (filled.uf) filled.uf = filled.uf.toUpperCase()
    if (Object.keys(filled).length) {
      if (!filled.logradouro || !filled.cidade || !/^[A-Z]{2}$/.test(filled.uf ?? '')) throw new ErpDomainError('VALIDATION_ERROR', 'Endereço de entrega: informe a rua, a cidade e o estado.', 422)
      address = filled
    }
  }
  const presence = values.presenca_comprador === undefined || values.presenca_comprador === null || values.presenca_comprador === '' ? null : Number(values.presenca_comprador)
  if (presence !== null && ![1, 2, 3, 4, 5, 9].includes(presence)) throw new ErpDomainError('VALIDATION_ERROR', 'Tipo de atendimento ao comprador inválido.', 422)
  const cnpj = String(values.intermediador_cnpj ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase() || null
  const sellerId = String(values.intermediador_id ?? '').trim().slice(0, 60) || null
  if ((cnpj === null) !== (sellerId === null) || (cnpj && cnpj.length !== 14)) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o CNPJ do marketplace e o seu cadastro nele.', 422)
  return { endereco: address, presenca: presence, intermediadorCnpj: cnpj, intermediadorId: sellerId }
}

// ---------------------------------------------------------------- crédito

export type CreditOverride = { motivo: string }
// Bloqueio comercial impede a confirmação. Acima do limite, só confirma quem tem erp.financeiro.gerenciar e
// informa o motivo; a liberação fica registrada na venda.
/**
 * Resumo de crédito do cliente (VD-22): em aberto e vencido nas parcelas a receber, limite e disponível. Mesma conta
 * da trava de crédito na confirmação; também mostrado ao consultar o cliente (tela e chat), sem expor os títulos.
 */
export async function customerCreditSummary(client: Query, tenantId: number, customerId: number) {
  const customer = (await client.query(
    'SELECT limite_credito, bloqueio_comercial, bloqueio_motivo FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_cliente',
    [tenantId, customerId])).rows[0]
  if (!customer) return null
  const totals = (await client.query(
    `SELECT coalesce(sum(greatest(composicao.saldo, 0)), 0) AS aberto,
       coalesce(sum(greatest(composicao.saldo, 0)) FILTER (WHERE p.data_vencimento < ${ERP_TODAY_SQL}), 0) AS vencido
     FROM erp.contas_receber_parcelas p
     JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
     ${financialCompositionSql('receber', 'p')}
     WHERE p.empresa_id = $1 AND c.cliente_id = $2 AND p.excluido_em IS NULL AND c.excluido_em IS NULL
       AND p.status IN ('aberto', 'parcial', 'vencido') AND c.status <> 'cancelado'`,
    [tenantId, customerId])).rows[0]
  const limite = customer.limite_credito == null ? null : Number(customer.limite_credito)
  const aberto = Number(totals?.aberto || 0)
  return { em_aberto: aberto, vencido: Number(totals?.vencido || 0), limite_credito: limite,
    disponivel: limite == null ? null : Math.round((limite - aberto) * 100) / 100,
    bloqueado: Boolean(customer.bloqueio_comercial), motivo_bloqueio: (customer.bloqueio_motivo as string | null) || null }
}

/** Resumo de crédito fora de transação (consulta do cliente na tela e no chat). */
export async function getCustomerCreditSummary(tenantId: number, customerId: number) {
  return withTransaction(async (client) => {
    // Só os totais saem daqui; com o acesso de quem não vê o financeiro, o saldo em aberto apareceria como zero.
    const visible = await client.query('SELECT id FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_cliente', [tenantId, customerId])
    if (!visible.rows[0]) return null
    return runErpSystemEffects(client, 'erp.cadastros.visualizar', () => customerCreditSummary(client, tenantId, customerId))
  })
}

export async function assertCustomerCredit(client: Query, input: {
  tenantId: number; actorId: number; saleId: number; customerId: number; saleTotal: number; override?: CreditOverride | null
}) {
  // Serialize confirmations for this customer until their financial titles commit.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`erp:credito:${input.tenantId}:${input.customerId}`])
  const customer = (await client.query(
    `SELECT nome, limite_credito, bloqueio_comercial, bloqueio_motivo FROM erp.entidades WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, input.customerId],
  )).rows[0]
  if (!customer) return
  // VD-21 (regras/vendas.ts → validarClienteLiberado)
  exigirRegra(validarClienteLiberado({ bloqueado: Boolean(customer.bloqueio_comercial), motivo: customer.bloqueio_motivo as string | null }))
  if (customer.limite_credito === null || customer.limite_credito === undefined || input.saleTotal <= 0) return
  const open = (await client.query(
    `SELECT coalesce(sum(greatest(composicao.saldo, 0)), 0) AS aberto
     FROM erp.contas_receber_parcelas p
     JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
     ${financialCompositionSql('receber', 'p')}
     WHERE p.empresa_id = $1 AND c.cliente_id = $2 AND p.excluido_em IS NULL AND c.excluido_em IS NULL
       AND p.status IN ('aberto', 'parcial', 'vencido') AND c.status <> 'cancelado'`,
    [input.tenantId, input.customerId],
  )).rows[0]
  // VD-22, VD-23 (regras/vendas.ts → validarCredito). A permissão só é consultada quando há liberação a decidir.
  const credito = { limite: Number(customer.limite_credito), emAberto: Number(open?.aberto || 0), valorVenda: input.saleTotal }
  if (!excessoDeCredito(credito)) return
  const motivo = input.override?.motivo?.trim() ?? ''
  // A capacidade vai como parâmetro: a consulta não toca tabelas do schema erp.
  const podeLiberar = motivo
    ? Boolean((await client.query('SELECT shared.has_erp_capability($1::bigint, $2::text) AS ok', [input.tenantId, 'erp.financeiro.gerenciar'])).rows[0]?.ok)
    : false
  exigirRegra(validarCredito({ ...credito, motivoLiberacao: motivo, podeLiberar }))
  await client.query(
    `UPDATE erp.vendas SET credito_liberado_por = $3, credito_liberado_em = now(), credito_liberado_motivo = $4
     WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, input.saleId, input.actorId, motivo.slice(0, 500)],
  )
}

// ---------------------------------------------------------------- comissões

// Gera uma comissão por item da venda confirmada, pela regra mais específica (vendedor > item > categoria),
// sobre o valor do item proporcional ao desconto do cabeçalho (o frete não comissiona). Idempotente.
export async function generateSaleCommissions(client: Query, tenantId: number, saleId: number, actorId: number) {
  const result = await client.query(
    `INSERT INTO erp.comissoes_lancamentos (empresa_id, venda_id, venda_item_id, vendedor_id, regra_id, base, valor_base, percentual, valor, competencia, criado_por, atualizado_por)
     SELECT v.empresa_id, v.id, i.id, v.vendedor_id, r.id, r.base, base.valor, r.percentual, round(base.valor * r.percentual / 100, 2),
       coalesce(v.data_competencia, v.data_venda), $3, $3
     FROM erp.vendas v
     JOIN erp.vendas_itens i ON i.empresa_id = v.empresa_id AND i.venda_id = v.id AND i.excluido_em IS NULL
     LEFT JOIN erp.produtos pr ON pr.empresa_id = i.empresa_id AND pr.id = i.produto_id
     LEFT JOIN erp.servicos sv ON sv.empresa_id = i.empresa_id AND sv.id = i.servico_id
     CROSS JOIN LATERAL (SELECT round(i.total * CASE WHEN v.subtotal > 0 THEN greatest(v.total - v.frete, 0) / v.subtotal ELSE 0 END, 2) AS valor) base
     CROSS JOIN LATERAL (
       SELECT r.* FROM erp.comissoes_regras r
       WHERE r.empresa_id = v.empresa_id AND r.ativo AND r.excluido_em IS NULL
         AND (r.vendedor_id IS NULL OR r.vendedor_id = v.vendedor_id)
         AND (r.produto_id IS NULL OR r.produto_id = i.produto_id)
         AND (r.servico_id IS NULL OR r.servico_id = i.servico_id)
         AND (r.categoria_id IS NULL OR r.categoria_id = coalesce(pr.categoria_id, sv.categoria_id))
         AND v.data_venda BETWEEN coalesce(r.vigencia_inicio, '-infinity'::date) AND coalesce(r.vigencia_fim, 'infinity'::date)
       ORDER BY (r.vendedor_id IS NOT NULL)::int * 4 + (r.produto_id IS NOT NULL OR r.servico_id IS NOT NULL)::int * 2 + (r.categoria_id IS NOT NULL)::int DESC, r.id DESC
       LIMIT 1
     ) r
     WHERE v.empresa_id = $1 AND v.id = $2 AND v.vendedor_id IS NOT NULL AND base.valor > 0
     ON CONFLICT (empresa_id, venda_item_id) WHERE status = 'ativa' DO NOTHING`,
    [tenantId, saleId, actorId],
  )
  return result.rows.length
}

export async function cancelSaleCommissions(client: Query, tenantId: number, saleId: number, actorId: number) {
  await adjustSaleCommissions(client, { tenantId, saleId, actorId, cancel: true, motivo: 'Cancelamento da venda' })
}

// ---------------------------------------------------------------- condições comerciais do cliente

const commercialKeys = ['limite_credito', 'bloqueio_comercial', 'bloqueio_motivo', 'tabela_preco_id'] as const
// Grava só as chaves informadas: limite de crédito (vazio = sem limite), bloqueio com motivo e tabela de preço.
export async function saveCustomerCommercialTerms(client: Query, tenantId: number, customerId: number, actorId: number, values: Record<string, unknown>) {
  if (!commercialKeys.some(key => key in values)) return
  const sets: string[] = [], params: unknown[] = [tenantId, customerId, actorId]
  const set = (column: string, value: unknown) => { params.push(value); sets.push(`${column} = $${params.length}`) }
  if ('limite_credito' in values) {
    const raw = values.limite_credito
    const limit = raw === null || raw === '' || raw === undefined ? null : Number(raw)
    exigirRegra(validarCondicoesCliente({ limiteCredito: limit })) // CD-04 (regras/cadastros.ts)
    set('limite_credito', limit === null ? null : Number(limit.toFixed(2)))
  }
  if ('bloqueio_comercial' in values) {
    const blocked = values.bloqueio_comercial === true || values.bloqueio_comercial === 'sim' || values.bloqueio_comercial === 'true'
    const reason = typeof values.bloqueio_motivo === 'string' ? values.bloqueio_motivo.trim() : ''
    exigirRegra(validarCondicoesCliente({ bloqueado: blocked, motivoBloqueio: reason })) // CD-04 (regras/cadastros.ts)
    set('bloqueio_comercial', blocked); set('bloqueio_motivo', blocked ? reason.slice(0, 500) : null)
  } else if ('bloqueio_motivo' in values) set('bloqueio_motivo', typeof values.bloqueio_motivo === 'string' ? values.bloqueio_motivo.trim().slice(0, 500) || null : null)
  if ('tabela_preco_id' in values) {
    const tableId = optionalId(values.tabela_preco_id)
    if (tableId) {
      const table = await client.query('SELECT id FROM erp.tabelas_preco WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL', [tenantId, tableId])
      if (!table.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Tabela de preço não encontrada nesta empresa.')
    }
    set('tabela_preco_id', tableId)
  }
  await client.query(`UPDATE erp.entidades SET ${sets.join(', ')}, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2 AND eh_cliente`, params)
}

// ---------------------------------------------------------------- permissões do vendedor (1.7)

// Regras do vínculo do usuário da sessão (vendedor, escopo e desconto máximo). Sem contexto de empresa
// (rotinas internas) não há regras.
export type SellerRules = { vendedorId: number | null; restrito: boolean; descontoMaximo: number | null }
export async function sellerRules(client: Query): Promise<SellerRules | null> {
  const row = (await client.query('SELECT vendedor_id, escopo_vendas, desconto_maximo_percentual FROM shared.erp_regras_vendedor()')).rows[0]
  if (!row) return null
  return { vendedorId: optionalId(row.vendedor_id), restrito: row.escopo_vendas === 'proprias',
    descontoMaximo: row.desconto_maximo_percentual == null ? null : Number(row.desconto_maximo_percentual) }
}

// Vendedor da venda: usuário restrito vende sempre como ele mesmo; os demais podem escolher, e sem escolha
// a venda fica com o vendedor vinculado ao usuário (se houver).
export function saleSeller(rules: SellerRules | null, requested: unknown) {
  if (rules?.restrito) return rules.vendedorId
  return optionalId(requested) ?? rules?.vendedorId ?? null
}

// Desconto total (itens + venda) sobre o valor bruto não pode passar do máximo do usuário.
// VD-16 (regras/vendas.ts → validarDescontoVendedor).
export function assertDiscountLimit(rules: SellerRules | null, gross: number, discount: number) {
  exigirRegra(validarDescontoVendedor({ descontoMaximo: rules?.descontoMaximo, bruto: gross, desconto: discount }))
}
