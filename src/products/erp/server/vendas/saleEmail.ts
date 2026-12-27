// Enviar venda ou orçamento por e-mail (como no Conta Azul), com o modelo de Configurações › Vendas.
// O orçamento vai com o PDF anexo; a venda vai com o resumo dos itens no corpo. Sai pelo Amazon SES, com o
// remetente em ERP_VENDAS_EMAIL_FROM (ou o da cobrança/fiscal). Cada envio fica no histórico da venda.
import { readFiscalConfig } from '../fiscal/acesso'
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { sesConfig, type SesConfig } from '@/products/crm/server/automacoes/email'
import { ErpDomainError } from '../../shared/erpErrors'
import { mimeMessage, sendRawEmail } from '../fiscal/fiscalDocumentsRepository'
import { getCompanySettings, saleEmailFrom } from '../core/companySettings'
import { commercialDocumentPdf } from './documentos/commercialDocumentRepository'

type Row = Record<string, unknown>
type Deps = { send?: typeof fetch; ses?: SesConfig | null; from?: string }

export const saleEmailSchema = z.object({
  para: z.string().trim().email('E-mail do destinatário inválido.').max(200).optional(),
  assunto: z.string().trim().min(3).max(200).optional(),
  mensagem: z.string().trim().min(10).max(4000).optional(),
}).strict()

const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
const brDate = (value: string) => value.slice(0, 10).split('-').reverse().join('/')
const quantity = (value: number) => Number.isInteger(value) ? String(value) : value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
export function renderSaleTemplate(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match)
}
const firstEmail = (...values: unknown[]) => {
  for (const value of values) {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[;,\s]+/) : []
    const found = list.map(item => String(item).trim()).find(item => z.string().email().safeParse(item).success)
    if (found) return found
  }
  return null
}

/** Dados da venda para o e-mail: destinatário sugerido, assunto e mensagem já preenchidos. */
export async function saleEmailDraft(company: number, saleId: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  const [sale] = await runQuery<Row>(`SELECT v.id, v.numero, v.tipo_documento, v.total, v.data_venda::text AS data, v.versao, v.cobranca_emails,
      coalesce(e.nome, v.cliente_snapshot->>'nome', 'cliente') AS cliente, e.email, e.contato_cobranca_emails
    FROM erp.vendas v LEFT JOIN erp.entidades e ON e.empresa_id = v.empresa_id AND e.id = v.cliente_id
    WHERE v.empresa_id = $1 AND v.id = $2 AND v.excluido_em IS NULL`, [company, saleId])
  if (!sale) throw new ErpDomainError('NOT_FOUND', 'Venda não encontrada.', 404)
  const items = await runQuery<Row>(`SELECT descricao, quantidade, total FROM erp.vendas_itens
    WHERE empresa_id = $1 AND venda_id = $2 AND excluido_em IS NULL ORDER BY id`, [company, saleId])
  const [fiscal] = await readFiscalConfig<Row>(null, `SELECT coalesce(nullif(nome_fantasia, ''), razao_social) AS nome FROM erp.configuracoes_fiscais
    WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1`, [company])
  const { config, email_ligado } = await getCompanySettings(company)
  const quote = sale.tipo_documento === 'orcamento'
  const values = {
    cliente: String(sale.cliente), documento: quote ? 'orçamento' : 'venda', numero: String(sale.numero ?? sale.id),
    valor: money(Number(sale.total ?? 0)), data: sale.data ? brDate(String(sale.data)) : '',
    itens: items.map(item => `- ${quantity(Number(item.quantidade))} x ${String(item.descricao)}: ${money(Number(item.total ?? 0))}`).join('\n'),
    empresa: fiscal?.nome ? String(fiscal.nome) : '',
  }
  return {
    venda: { id: String(sale.id), numero: values.numero, documento: values.documento, versao: Number(sale.versao ?? 1) },
    para: firstEmail(sale.cobranca_emails, sale.contato_cobranca_emails, sale.email),
    assunto: renderSaleTemplate(config.email_venda_assunto, values),
    mensagem: renderSaleTemplate(config.email_venda_mensagem, values),
    anexo: quote ? `orcamento-${values.numero}.pdf` : null,
    responder_para: config.email_venda_responder_para ?? null,
    email_ligado,
  }
}

export async function sendSaleEmail(company: number, actor: number, saleId: number, input: z.infer<typeof saleEmailSchema>, deps: Deps = {}) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || ctx.userId !== actor || ctx.readOnly) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  const draft = await saleEmailDraft(company, saleId)
  const to = input.para || draft.para
  if (!to) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o e-mail do cliente (o cadastro não tem e-mail).', 422)
  const ses = deps.ses === undefined ? sesConfig() : deps.ses, from = deps.from ?? saleEmailFrom()
  if (!ses || !from) throw new ErpDomainError('INVALID_STATE', 'O envio de e-mail ainda não foi ligado no servidor (Amazon SES e o remetente em ERP_VENDAS_EMAIL_FROM).', 409)
  const attachments = draft.anexo
    ? [{ name: draft.anexo, contentType: 'application/pdf', bytes: (await commercialDocumentPdf(company, 'orcamento', saleId)).bytes }]
    : []
  const subject = input.assunto || draft.assunto
  let raw = mimeMessage({ from, to, subject, text: input.mensagem || draft.mensagem, attachments })
  if (draft.responder_para) raw = raw.replace(/\r\nTo: /, `\r\nReply-To: ${draft.responder_para}\r\nTo: `)
  const id = await sendRawEmail(deps.send ?? fetch, ses, raw)
  await runQuery(`INSERT INTO erp.vendas_eventos (empresa_id, venda_id, evento, versao, dados, criado_por)
    VALUES ($1, $2, 'email_enviado', $3, $4::jsonb, $5)`,
  [company, saleId, draft.venda.versao, JSON.stringify({ para: to, assunto: subject, anexo: draft.anexo, referencia: id }), actor])
  return { enviado: true, para: to, anexo: draft.anexo }
}
