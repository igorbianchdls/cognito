// Configurações gerais do ERP por empresa (página Configurações): Estoque › "Verificar estoque ao criar venda"
// (VD-27) e Vendas › modelo do e-mail de venda e orçamento. Uma linha por empresa em erp.configuracoes_empresa;
// sem linha, valem os padrões abaixo (os mesmos do banco).
import { z } from 'zod'
import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { sesConfig } from '@/products/crm/server/automacoes/email'
import { ErpDomainError } from '../../shared/erpErrors'
import { validarCategoriaDeReceita, validarEstoqueNaVenda } from '../../regras/vendas'
import { exigirRegra } from './exigirRegra'

type Row = Record<string, unknown>

export const companySettingsSchema = z.object({
  verificar_estoque_venda: z.boolean(),
  estoque_negativo_padrao: z.boolean().optional(),
  /** VD-61: a empresa aceita devolver o dinheiro na hora (na devolução e no PDV). */
  reembolso_na_hora: z.boolean().optional(),
  /** VD-66: categoria de receita usada quando a venda é criada sem categoria. `null` desliga; ausente, mantém a atual. */
  categoria_venda_produto_id: z.coerce.number().int().positive().nullable().optional(),
  categoria_venda_servico_id: z.coerce.number().int().positive().nullable().optional(),
  email_venda_assunto: z.string().trim().min(3, 'Assunto muito curto.').max(200),
  email_venda_mensagem: z.string().trim().min(10, 'Mensagem muito curta.').max(4000),
  email_venda_responder_para: z.string().trim().email('E-mail de resposta inválido.').max(200).nullable().optional(),
  // Próximo número da venda e do orçamento neste ano (Configurações › Vendas); só os informados mudam.
  numeracao: z.object({
    venda: z.coerce.number().int().min(1).max(99999999).optional(),
    orcamento: z.coerce.number().int().min(1).max(99999999).optional(),
  }).strict().optional(),
}).strict()
export type CompanySettings = z.infer<typeof companySettingsSchema>

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  verificar_estoque_venda: false,
  estoque_negativo_padrao: false,
  reembolso_na_hora: true,
  categoria_venda_produto_id: null,
  categoria_venda_servico_id: null,
  email_venda_assunto: '{documento} {numero} - {empresa}',
  email_venda_mensagem: 'Olá, {cliente}.\n\nSegue o resumo da {documento} {numero}, no valor de {valor}.\n\n{itens}\n\nQualquer dúvida, é só responder este e-mail.\n\n{empresa}',
  email_venda_responder_para: null,
}

/** Variáveis aceitas no modelo do e-mail de venda (a tela mostra esta lista). */
export const SALE_EMAIL_VARIABLES = ['cliente', 'documento', 'numero', 'valor', 'data', 'itens', 'empresa'] as const

export const saleEmailFrom = () => process.env.ERP_VENDAS_EMAIL_FROM || process.env.ERP_COBRANCA_EMAIL_FROM || process.env.ERP_FISCAL_EMAIL_FROM || ''
export const saleEmailEnabled = () => Boolean(sesConfig() && saleEmailFrom())

function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}

const fromRow = (row: Row | undefined): CompanySettings => row ? {
  verificar_estoque_venda: row.verificar_estoque_venda === true,
  estoque_negativo_padrao: row.estoque_negativo_padrao === true,
  reembolso_na_hora: row.reembolso_na_hora !== false,
  categoria_venda_produto_id: row.categoria_venda_produto_id ? Number(row.categoria_venda_produto_id) : null,
  categoria_venda_servico_id: row.categoria_venda_servico_id ? Number(row.categoria_venda_servico_id) : null,
  email_venda_assunto: String(row.email_venda_assunto),
  email_venda_mensagem: String(row.email_venda_mensagem),
  email_venda_responder_para: row.email_venda_responder_para ? String(row.email_venda_responder_para) : null,
} : DEFAULT_COMPANY_SETTINGS

export async function getCompanySettings(company: number) {
  context(company)
  const [row] = await runQuery<Row>('SELECT * FROM erp.configuracoes_empresa WHERE empresa_id = $1', [company])
  const numbering = await runQuery<Row>('SELECT * FROM erp.numeracao_vendas(empresa_id => $1)', [company])
  const numeracao = Object.fromEntries(numbering.map(item => [String(item.tipo), {
    prefixo: String(item.prefixo), ano: Number(item.ano), proximo: Number(item.proximo),
    exemplo: `${item.prefixo}-${item.ano}-${String(item.proximo).padStart(4, '0')}`,
  }]))
  const categorias = await runQuery<Row>(`SELECT categorias.id::text, coalesce(pai.nome || ' › ', '') || categorias.nome AS nome FROM erp.categorias categorias
    LEFT JOIN erp.categorias pai ON pai.empresa_id = categorias.empresa_id AND pai.id = categorias.categoria_pai_id WHERE categorias.empresa_id = $1 AND ${CATEGORIA_DE_RECEITA_SQL} ORDER BY 2`, [company])
  return { config: fromRow(row), categorias_receita: categorias, numeracao, email_ligado: saleEmailEnabled(), variaveis: SALE_EMAIL_VARIABLES }
}

/** Categoria que pode classificar uma venda: de receita, ativa e sem subcategorias. */
const CATEGORIA_DE_RECEITA_SQL = `categorias.tipo = 'receita' AND categorias.ativo AND categorias.excluido_em IS NULL
  AND NOT EXISTS (SELECT 1 FROM erp.categorias filhas WHERE filhas.empresa_id = categorias.empresa_id AND filhas.categoria_pai_id = categorias.id AND filhas.ativo AND filhas.excluido_em IS NULL)`

/** VD-66 e CT-15: a categoria da venda ou do contrato é de receita. Uma de despesa derrubaria a receita da DRE. */
export async function exigirCategoriaDeReceita(client: SQLClient, company: number, categoryId: number) {
  const row = (await client.query(`SELECT categorias.tipo, ${CATEGORIA_DE_RECEITA_SQL} AS serve FROM erp.categorias categorias WHERE categorias.empresa_id = $1 AND categorias.id = $2`, [company, categoryId])).rows[0]
  exigirRegra(validarCategoriaDeReceita({ encontrada: Boolean(row), tipo: row ? String(row.tipo) : null, serve: row?.serve === true }))
}

/** VD-66: a categoria padrão da empresa, ou nenhuma se não foi escolhida ou deixou de servir. Venda com produto usa a de produtos. */
export async function categoriaPadraoDaVenda(client: SQLClient, company: number, itemKind: string) {
  const column = itemKind === 'servico' ? 'categoria_venda_servico_id' : 'categoria_venda_produto_id'
  const { rows } = await client.query(`SELECT categorias.id FROM erp.configuracoes_empresa c JOIN erp.categorias categorias ON categorias.empresa_id = c.empresa_id AND categorias.id = c.${column}
    WHERE c.empresa_id = $1 AND ${CATEGORIA_DE_RECEITA_SQL}`, [company])
  return rows[0] ? Number(rows[0].id) : null
}

/** A venda gerada pelo contrato leva a categoria dele. Contrato antigo com categoria de despesa usa a padrão, para a receita não sumir da DRE (CT-15). */
export async function categoriaDaVendaDoContrato(client: SQLClient, company: number, categoryId: unknown, itemKind: string) {
  const row = categoryId ? (await client.query(`SELECT id FROM erp.categorias WHERE empresa_id = $1 AND id = $2 AND tipo = 'receita'`, [company, categoryId])).rows[0] : null
  return row ? Number(row.id) : categoriaPadraoDaVenda(client, company, itemKind)
}

export async function saveCompanySettings(company: number, actor: number, input: CompanySettings) {
  context(company, actor)
  const current = fromRow((await runQuery<Row>('SELECT * FROM erp.configuracoes_empresa WHERE empresa_id = $1', [company]))[0])
  const categorias = (['categoria_venda_produto_id', 'categoria_venda_servico_id'] as const).map(campo => input[campo] === undefined ? current[campo] ?? null : input[campo])
  for (const [indice, campo] of (['categoria_venda_produto_id', 'categoria_venda_servico_id'] as const).entries())
    if (categorias[indice] && categorias[indice] !== current[campo]) await withTransaction(client => exigirCategoriaDeReceita(client, company, categorias[indice]!))
  await runQuery(`INSERT INTO erp.configuracoes_empresa(empresa_id, verificar_estoque_venda, email_venda_assunto, email_venda_mensagem, email_venda_responder_para, atualizado_por, atualizado_em, estoque_negativo_padrao, reembolso_na_hora, categoria_venda_produto_id, categoria_venda_servico_id)
    VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8,$9,$10)
    ON CONFLICT (empresa_id) DO UPDATE SET verificar_estoque_venda = EXCLUDED.verificar_estoque_venda, estoque_negativo_padrao = EXCLUDED.estoque_negativo_padrao, reembolso_na_hora = EXCLUDED.reembolso_na_hora, categoria_venda_produto_id = EXCLUDED.categoria_venda_produto_id, categoria_venda_servico_id = EXCLUDED.categoria_venda_servico_id, email_venda_assunto = EXCLUDED.email_venda_assunto,
      email_venda_mensagem = EXCLUDED.email_venda_mensagem, email_venda_responder_para = EXCLUDED.email_venda_responder_para,
      atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()`,
  [company, input.verificar_estoque_venda, input.email_venda_assunto, input.email_venda_mensagem, input.email_venda_responder_para ?? null, actor,
    input.estoque_negativo_padrao ?? current.estoque_negativo_padrao, input.reembolso_na_hora ?? current.reembolso_na_hora, ...categorias])
  for (const tipo of ['venda', 'orcamento'] as const) {
    const next = input.numeracao?.[tipo]
    if (next !== undefined) await runQuery('SELECT erp.definir_proximo_numero(empresa_id => $1, tipo => $2, proximo => $3)', [company, tipo, next])
  }
  return getCompanySettings(company)
}

/** Lê a configuração dentro de uma transação já aberta (criação da venda). */
export async function companySettingsIn(client: SQLClient, company: number) {
  const result = await client.query('SELECT * FROM erp.configuracoes_empresa WHERE empresa_id = $1', [company])
  return fromRow(result.rows[0] as Row | undefined)
}

/**
 * VD-27: com a verificação ligada, a venda não pede mais do que o disponível (físico − reservado) dos produtos que
 * controlam estoque e não aceitam negativo. Sem local na venda, soma todos os locais. Quantidades do mesmo produto
 * em linhas diferentes somam.
 */
export async function assertSaleStock(client: SQLClient, company: number, localId: number | null,
  items: Array<{ tipo: 'produto' | 'servico'; itemId: number; quantidade: number }>, separado: Map<number, number> = new Map()) {
  if (!(await companySettingsIn(client, company)).verificar_estoque_venda) return
  const wanted = new Map<number, { posicao: number; quantidade: number }>()
  items.forEach((item, index) => {
    if (item.tipo !== 'produto') return
    const current = wanted.get(item.itemId)
    wanted.set(item.itemId, { posicao: current?.posicao ?? index + 1, quantidade: (current?.quantidade ?? 0) + item.quantidade })
  })
  if (!wanted.size) return
  const result = await client.query(
    `SELECT p.id, p.nome, coalesce(sum(s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id)), 0) AS disponivel
     FROM erp.produtos p
     LEFT JOIN erp.saldos_estoque s ON s.empresa_id = p.empresa_id AND s.produto_id = p.id AND ($3::bigint IS NULL OR s.local_estoque_id = $3)
     WHERE p.empresa_id = $1 AND p.id = ANY($2::bigint[]) AND p.controla_estoque AND NOT p.permite_estoque_negativo
     GROUP BY p.id, p.nome`,
    [company, [...wanted.keys()], localId],
  )
  exigirRegra(validarEstoqueNaVenda((result.rows as Row[]).map(row => {
    const item = wanted.get(Number(row.id))!
    return { posicao: item.posicao, nome: String(row.nome), quantidade: item.quantidade, disponivel: Number(row.disponivel) + (separado.get(Number(row.id)) ?? 0) }
  }).sort((a, b) => a.posicao - b.posicao)))
}
