// Lembretes de cobrança: antes do vencimento, no dia e depois, para as parcelas a receber em aberto.
// E-mail sai pelo Amazon SES (remetente em ERP_COBRANCA_EMAIL_FROM ou ERP_FISCAL_EMAIL_FROM); WhatsApp sai como
// link pronto (wa.me) que alguém abre e envia, porque não há API de WhatsApp ligada ao ERP. Cada envio fica registrado;
// o automático não repete o mesmo lembrete (parcela + momento + canal).
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { sesConfig, type SesConfig } from '@/products/crm/server/automacoes/email'
import { ErpDomainError } from '../../shared/erpErrors'
import { mimeMessage, sendRawEmail } from '../fiscal/fiscalDocumentsRepository'

type Row = Record<string, unknown>
export const BEFORE_DAYS = [1, 2, 3, 4, 5, 6, 7, 10, 15, 30] as const
export const AFTER_DAYS = [1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60, 90] as const

export const reminderConfigSchema = z.object({
  ativo: z.boolean(),
  dias_antes: z.array(z.number().int().refine(value => (BEFORE_DAYS as readonly number[]).includes(value), 'Dia inválido.')).max(10),
  no_vencimento: z.boolean(),
  dias_depois: z.array(z.number().int().refine(value => (AFTER_DAYS as readonly number[]).includes(value), 'Dia inválido.')).max(12),
  enviar_email: z.boolean(),
  preparar_whatsapp: z.boolean(),
  assunto: z.string().trim().min(3).max(200),
  mensagem: z.string().trim().min(10).max(4000),
  responder_para: z.string().trim().email('E-mail de resposta inválido.').max(200).nullable().optional(),
}).strict()
export type ReminderConfig = z.infer<typeof reminderConfigSchema>
export const reminderSendSchema = z.object({ parcela_id: z.coerce.number().int().positive(), canal: z.enum(['email', 'whatsapp']) }).strict()

const DEFAULT_CONFIG: ReminderConfig = {
  ativo: false, dias_antes: [3], no_vencimento: true, dias_depois: [1, 7], enviar_email: true, preparar_whatsapp: true,
  assunto: 'Lembrete de pagamento: {descricao}',
  mensagem: 'Olá, {cliente}.\n\nEste é um lembrete da parcela de {valor} com vencimento em {vencimento} ({situacao}).\n\nReferência: {descricao}.\n\nSe já pagou, por favor desconsidere esta mensagem.\n\n{empresa}',
  responder_para: null,
}

function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000)
const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
const brDate = (value: string) => value.split('-').reverse().join('/')
const fromAddress = () => process.env.ERP_COBRANCA_EMAIL_FROM || process.env.ERP_FISCAL_EMAIL_FROM || ''

/** Momento do lembrete de hoje: dias para o vencimento (negativo = antes, 0 = no dia, positivo = depois), ou null. */
export function reminderMoment(due: string, today: string, config: Pick<ReminderConfig, 'dias_antes' | 'no_vencimento' | 'dias_depois'>) {
  const late = days(due, today)
  if (late === 0) return config.no_vencimento ? 0 : null
  if (late < 0) return config.dias_antes.includes(-late) ? late : null
  return config.dias_depois.includes(late) ? late : null
}
export function momentLabel(moment: number) {
  return moment === 0 ? 'vence hoje' : moment < 0 ? `vence em ${-moment} dia${moment === -1 ? '' : 's'}` : `vencida há ${moment} dia${moment === 1 ? '' : 's'}`
}
export function renderTemplate(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match)
}
/** Link do WhatsApp com a mensagem pronta; números brasileiros sem DDI ganham o 55. */
export function whatsappLink(phone: string, text: string) {
  let digits = phone.replace(/\D/g, '')
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`
  if (digits.length < 12 || digits.length > 13) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}
const firstEmail = (...values: unknown[]) => {
  for (const value of values) {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[;,\s]+/) : []
    const found = list.map(item => String(item).trim()).find(item => z.string().email().safeParse(item).success)
    if (found) return found
  }
  return null
}
const firstPhone = (...values: unknown[]) => values.map(value => typeof value === 'string' ? value.trim() : '').find(value => value.replace(/\D/g, '').length >= 10) ?? null

export async function getReminderConfig(company: number) {
  context(company)
  const [row] = await runQuery<Row>('SELECT * FROM erp.lembretes_cobranca_config WHERE empresa_id = $1', [company])
  const config: ReminderConfig = row ? { ativo: Boolean(row.ativo), dias_antes: (row.dias_antes as number[]).map(Number), no_vencimento: Boolean(row.no_vencimento),
    dias_depois: (row.dias_depois as number[]).map(Number), enviar_email: Boolean(row.enviar_email), preparar_whatsapp: Boolean(row.preparar_whatsapp),
    assunto: String(row.assunto), mensagem: String(row.mensagem), responder_para: row.responder_para ? String(row.responder_para) : null } : DEFAULT_CONFIG
  return { config, email_ligado: Boolean(sesConfig() && fromAddress()) }
}

export async function saveReminderConfig(company: number, actor: number, input: ReminderConfig) {
  context(company, actor)
  const sorted = (list: number[]) => [...new Set(list)].sort((a, b) => a - b)
  await runQuery(`INSERT INTO erp.lembretes_cobranca_config(empresa_id, ativo, dias_antes, no_vencimento, dias_depois, enviar_email, preparar_whatsapp, assunto, mensagem, responder_para, atualizado_por, atualizado_em)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
    ON CONFLICT (empresa_id) DO UPDATE SET ativo = EXCLUDED.ativo, dias_antes = EXCLUDED.dias_antes, no_vencimento = EXCLUDED.no_vencimento, dias_depois = EXCLUDED.dias_depois,
      enviar_email = EXCLUDED.enviar_email, preparar_whatsapp = EXCLUDED.preparar_whatsapp, assunto = EXCLUDED.assunto, mensagem = EXCLUDED.mensagem,
      responder_para = EXCLUDED.responder_para, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()`,
  [company, input.ativo, sorted(input.dias_antes), input.no_vencimento, sorted(input.dias_depois), input.enviar_email, input.preparar_whatsapp, input.assunto, input.mensagem, input.responder_para ?? null, actor])
  return getReminderConfig(company)
}

type Installment = { parcela_id: string; conta_id: string; descricao: string; cliente: string; vencimento: string; valor: number; email: string | null; telefone: string | null }
const OPEN_SQL = `SELECT p.id::text AS parcela_id, cr.id::text AS conta_id, nullif(p.descricao, '') AS parcela_descricao, cr.descricao AS titulo,
    (SELECT string_agg(o.numero, ', ' ORDER BY o.id) FROM erp.ordens_servico o WHERE o.empresa_id = cr.empresa_id AND cr.venda_id IN (o.venda_id, o.venda_produtos_id) AND o.excluido_em IS NULL) AS ordens,
    coalesce(e.nome, cr.cliente_nome_snapshot, 'cliente') AS cliente, p.data_vencimento::text AS vencimento,
    greatest(p.valor - coalesce(p.valor_pago, 0), 0) AS valor, cr.cobranca_emails, cr.cobranca_whatsapp, e.contato_cobranca_emails, e.contato_cobranca_whatsapp, e.email, e.celular, e.telefone
  FROM erp.contas_receber_parcelas p
  JOIN erp.contas_receber cr ON cr.empresa_id = p.empresa_id AND cr.id = p.conta_receber_id AND cr.excluido_em IS NULL AND cr.status NOT IN ('cancelado', 'pago')
    AND coalesce(cr.tipo_lancamento, 'real') <> 'previsao'
  LEFT JOIN erp.entidades e ON e.empresa_id = cr.empresa_id AND e.id = cr.cliente_id
  WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.status IN ('aberto', 'parcial', 'vencido')
    AND p.data_vencimento BETWEEN $2::date - 90 AND $2::date + 30`
/** O que o cliente lê em "Referência": o título (com o número da venda), a ordem de serviço e a parcela. Só "Parcela 1" não diz do que é a conta. */
export function referenciaDaCobranca(dados: { titulo?: unknown; parcela?: unknown; ordens?: unknown }) {
  const texto = (valor: unknown) => String(valor ?? '').trim()
  const titulo = texto(dados.titulo), parcela = texto(dados.parcela), ordens = texto(dados.ordens)
  const ordem = ordens && !titulo.includes(ordens) ? `ordem de serviço ${ordens}` : ''
  return [titulo, ordem, parcela && !titulo.includes(parcela) ? parcela : ''].filter(Boolean).join(' · ')
}
const toInstallment = (row: Row): Installment => ({ parcela_id: String(row.parcela_id), conta_id: String(row.conta_id), descricao: referenciaDaCobranca({ titulo: row.titulo, parcela: row.parcela_descricao, ordens: row.ordens }), cliente: String(row.cliente),
  vencimento: String(row.vencimento), valor: Number(row.valor), email: firstEmail(row.cobranca_emails, row.contato_cobranca_emails, row.email),
  telefone: firstPhone(row.cobranca_whatsapp, row.contato_cobranca_whatsapp, row.celular, row.telefone) })

async function companyName(company: number) {
  const [row] = await runQuery<Row>(`SELECT coalesce(nullif(nome_fantasia, ''), razao_social) AS nome FROM erp.configuracoes_fiscais WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1`, [company])
  return row?.nome ? String(row.nome) : ''
}
function messageFor(config: ReminderConfig, item: Installment, today: string, company: string) {
  const values = { cliente: item.cliente, valor: money(item.valor), vencimento: brDate(item.vencimento), situacao: momentLabel(days(item.vencimento, today)), descricao: item.descricao, empresa: company }
  return { assunto: renderTemplate(config.assunto, values), texto: renderTemplate(config.mensagem, values) }
}
async function today(company: number) {
  const [row] = await runQuery<{ hoje: string }>('SELECT erp.hoje()::text AS hoje FROM (SELECT $1::bigint AS empresa_id) e', [company])
  return row.hoje
}

/** Fila de hoje (o que o automático manda ou mandaria) e as parcelas em aberto com o último lembrete. */
export async function listReminderQueue(company: number) {
  context(company)
  const [{ config, email_ligado }, hoje, name] = await Promise.all([getReminderConfig(company), today(company), companyName(company)])
  const rows = (await runQuery<Row>(`${OPEN_SQL} ORDER BY p.data_vencimento, p.id LIMIT 1000`, [company, hoje])).map(toInstallment)
  const sent = await runQuery<Row>(`SELECT DISTINCT ON (parcela_id) parcela_id::text, canal, status, enviado_em FROM erp.lembretes_cobranca_envios
    WHERE empresa_id = $1 AND parcela_id = ANY($2::bigint[]) ORDER BY parcela_id, enviado_em DESC`, [company, rows.map(row => row.parcela_id)])
  const todaySent = await runQuery<Row>(`SELECT parcela_id::text, canal FROM erp.lembretes_cobranca_envios WHERE empresa_id = $1 AND enviado_em >= $2::date AND status IN ('enviado', 'aberto_whatsapp')`, [company, hoje])
  const history = await runQuery<Row>(`SELECT l.id::text, l.parcela_id::text, l.momento, l.canal, l.destinatario, l.status, l.erro, l.manual, l.enviado_em, coalesce(e.nome, cr.cliente_nome_snapshot) AS cliente, p.valor
    FROM erp.lembretes_cobranca_envios l JOIN erp.contas_receber_parcelas p ON p.empresa_id = l.empresa_id AND p.id = l.parcela_id
    JOIN erp.contas_receber cr ON cr.empresa_id = p.empresa_id AND cr.id = p.conta_receber_id LEFT JOIN erp.entidades e ON e.empresa_id = cr.empresa_id AND e.id = cr.cliente_id
    WHERE l.empresa_id = $1 ORDER BY l.enviado_em DESC LIMIT 100`, [company])
  const last = new Map(sent.map(row => [String(row.parcela_id), row]))
  const records = rows.map(item => {
    const moment = reminderMoment(item.vencimento, hoje, config)
    const message = messageFor(config, item, hoje, name)
    return { ...item, dias: days(item.vencimento, hoje), momento_hoje: moment, situacao: momentLabel(days(item.vencimento, hoje)),
      whatsapp_link: item.telefone ? whatsappLink(item.telefone, message.texto) : null,
      whatsapp_hoje: todaySent.some(row => row.parcela_id === item.parcela_id && row.canal === 'whatsapp'),
      email_hoje: todaySent.some(row => row.parcela_id === item.parcela_id && row.canal === 'email'),
      ultimo: last.get(item.parcela_id) ?? null }
  })
  return { hoje, config, email_ligado, records, historico: history.map(row => ({ ...row, valor: Number(row.valor) })),
    resumo: { hoje: records.filter(row => row.momento_hoje !== null).length, vencidas: records.filter(row => row.dias > 0).length,
      sem_contato: records.filter(row => !row.email && !row.telefone).length, valor_vencido: Math.round(records.filter(row => row.dias > 0).reduce((sum, row) => sum + row.valor, 0) * 100) / 100 } }
}

type Deps = { send?: typeof fetch; ses?: SesConfig | null; from?: string }
async function sendEmailReminder(config: ReminderConfig, to: string, subject: string, text: string, deps: Deps) {
  const ses = deps.ses === undefined ? sesConfig() : deps.ses, from = deps.from ?? fromAddress()
  if (!ses || !from) throw new ErpDomainError('INVALID_STATE', 'O envio de e-mail ainda não foi ligado no servidor (Amazon SES e o remetente em ERP_COBRANCA_EMAIL_FROM).', 409)
  let raw = mimeMessage({ from, to, subject, text, attachments: [] })
  if (config.responder_para) raw = raw.replace(/\r\nTo: /, `\r\nReply-To: ${config.responder_para}\r\nTo: `)
  return sendRawEmail(deps.send ?? fetch, ses, raw)
}
async function logSend(company: number, actor: number | null, parcel: string, moment: number, channel: string, to: string | null, status: string, error: string | null, manual: boolean, reference: string | null = null) {
  const rows = await runQuery<Row>(`INSERT INTO erp.lembretes_cobranca_envios(empresa_id, parcela_id, momento, canal, destinatario, status, erro, manual, referencia_externa, enviado_por)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id::text`, [company, parcel, moment, channel, to, status, error?.slice(0, 500) ?? null, manual, reference, actor])
  return rows[0]?.id ?? null
}

/** Envio manual de uma parcela: e-mail agora, ou registra o WhatsApp e devolve o link para abrir. */
export async function sendReminderNow(company: number, actor: number, input: z.infer<typeof reminderSendSchema>, deps: Deps = {}) {
  context(company, actor)
  const [{ config }, hoje, name] = await Promise.all([getReminderConfig(company), today(company), companyName(company)])
  const [row] = await runQuery<Row>(`${OPEN_SQL} AND p.id = $3`, [company, hoje, input.parcela_id])
  if (!row) throw new ErpDomainError('NOT_FOUND', 'Parcela em aberto não encontrada.', 404)
  const item = toInstallment(row), moment = days(item.vencimento, hoje), message = messageFor(config, item, hoje, name)
  if (input.canal === 'whatsapp') {
    const link = item.telefone ? whatsappLink(item.telefone, message.texto) : null
    if (!link) throw new ErpDomainError('VALIDATION_ERROR', 'O cliente não tem celular válido no cadastro (nem WhatsApp de cobrança).', 422)
    await logSend(company, actor, item.parcela_id, moment, 'whatsapp', item.telefone, 'aberto_whatsapp', null, true)
    return { canal: 'whatsapp', link }
  }
  if (!item.email) throw new ErpDomainError('VALIDATION_ERROR', 'O cliente não tem e-mail no cadastro (nem e-mail de cobrança).', 422)
  try {
    const id = await sendEmailReminder(config, item.email, message.assunto, message.texto, deps)
    await logSend(company, actor, item.parcela_id, moment, 'email', item.email, 'enviado', null, true, id)
    return { canal: 'email', para: item.email }
  } catch (error) {
    if (!(error instanceof ErpDomainError && error.code === 'INVALID_STATE')) await logSend(company, actor, item.parcela_id, moment, 'email', item.email, 'falha', error instanceof Error ? error.message : 'Falha', true)
    throw error
  }
}

/** Rotina diária: manda os e-mails do dia e deixa os WhatsApps preparados na fila da tela. Não repete o mesmo lembrete. */
export async function runDailyReminders(company: number, actor: number, deps: Deps = {}) {
  context(company)
  const { config, email_ligado } = await getReminderConfig(company)
  if (!config.ativo) return { status: 'desligado', enviados: 0, preparados: 0, falhas: 0, sem_contato: 0 }
  const [hoje, name] = await Promise.all([today(company), companyName(company)])
  const rows = (await runQuery<Row>(`${OPEN_SQL} ORDER BY p.data_vencimento, p.id LIMIT 2000`, [company, hoje])).map(toInstallment)
  const done = await runQuery<Row>(`SELECT parcela_id::text, momento, canal FROM erp.lembretes_cobranca_envios WHERE empresa_id = $1 AND NOT manual AND parcela_id = ANY($2::bigint[])`, [company, rows.map(row => row.parcela_id)])
  const already = new Set(done.map(row => `${row.parcela_id}:${row.momento}:${row.canal}`))
  const result = { status: 'concluida', enviados: 0, preparados: 0, falhas: 0, sem_contato: 0 }
  for (const item of rows) {
    const moment = reminderMoment(item.vencimento, hoje, config)
    if (moment === null || item.valor <= 0) continue
    const message = messageFor(config, item, hoje, name)
    if (config.enviar_email && (email_ligado || deps.ses) && !already.has(`${item.parcela_id}:${moment}:email`)) {
      if (!item.email) { if (!item.telefone) { await logSend(company, null, item.parcela_id, moment, 'email', null, 'sem_contato', null, false); result.sem_contato++ } }
      else {
        try { const id = await sendEmailReminder(config, item.email, message.assunto, message.texto, deps); await logSend(company, null, item.parcela_id, moment, 'email', item.email, 'enviado', null, false, id); result.enviados++ }
        catch (error) { await logSend(company, null, item.parcela_id, moment, 'email', item.email, 'falha', error instanceof Error ? error.message : 'Falha', false); result.falhas++ }
      }
    }
    if (config.preparar_whatsapp && item.telefone && !already.has(`${item.parcela_id}:${moment}:whatsapp`)) {
      await logSend(company, null, item.parcela_id, moment, 'whatsapp', item.telefone, 'preparado', null, false); result.preparados++
    }
  }
  void actor
  return result
}
