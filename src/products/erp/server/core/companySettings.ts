// Configurações gerais do ERP por empresa (página Configurações): Estoque › "Verificar estoque ao criar venda"
// (VD-27) e Vendas › modelo do e-mail de venda e orçamento. Uma linha por empresa em erp.configuracoes_empresa;
// sem linha, valem os padrões abaixo (os mesmos do banco).
import { z } from 'zod'
import { runQuery, type SQLClient } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { sesConfig } from '@/products/crm/server/automacoes/email'
import { ErpDomainError } from '../../shared/erpErrors'
import { validarEstoqueNaVenda } from '../../regras/vendas'
import { exigirRegra } from './exigirRegra'

type Row = Record<string, unknown>

export const companySettingsSchema = z.object({
  verificar_estoque_venda: z.boolean(),
  estoque_negativo_padrao: z.boolean().optional(),
  /** VD-61: a empresa aceita devolver o dinheiro na hora (na devolução e no PDV). */
  reembolso_na_hora: z.boolean().optional(),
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
  return { config: fromRow(row), numeracao, email_ligado: saleEmailEnabled(), variaveis: SALE_EMAIL_VARIABLES }
}

export async function saveCompanySettings(company: number, actor: number, input: CompanySettings) {
  context(company, actor)
  const current = fromRow((await runQuery<Row>('SELECT * FROM erp.configuracoes_empresa WHERE empresa_id = $1', [company]))[0])
  await runQuery(`INSERT INTO erp.configuracoes_empresa(empresa_id, verificar_estoque_venda, email_venda_assunto, email_venda_mensagem, email_venda_responder_para, atualizado_por, atualizado_em, estoque_negativo_padrao, reembolso_na_hora)
    VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8)
    ON CONFLICT (empresa_id) DO UPDATE SET verificar_estoque_venda = EXCLUDED.verificar_estoque_venda, estoque_negativo_padrao = EXCLUDED.estoque_negativo_padrao, reembolso_na_hora = EXCLUDED.reembolso_na_hora, email_venda_assunto = EXCLUDED.email_venda_assunto,
      email_venda_mensagem = EXCLUDED.email_venda_mensagem, email_venda_responder_para = EXCLUDED.email_venda_responder_para,
      atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()`,
  [company, input.verificar_estoque_venda, input.email_venda_assunto, input.email_venda_mensagem, input.email_venda_responder_para ?? null, actor,
    input.estoque_negativo_padrao ?? current.estoque_negativo_padrao, input.reembolso_na_hora ?? current.reembolso_na_hora])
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
  items: Array<{ tipo: 'produto' | 'servico'; itemId: number; quantidade: number }>) {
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
    return { posicao: item.posicao, nome: String(row.nome), quantidade: item.quantidade, disponivel: Number(row.disponivel) }
  }).sort((a, b) => a.posicao - b.posicao)))
}
