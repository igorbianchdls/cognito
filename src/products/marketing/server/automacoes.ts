// Marketing → Automações, lado do servidor: regras de envio, marca e domínio do e-mail (SPF, DKIM, DMARC), modelos de
// e-mail em blocos, envio de teste, públicos (alcance por canal e importação de lista), resultados por canal (com vendas
// do ERP atribuídas) e rastreio de aberturas, cliques, devoluções e reclamações. Leitura como a pessoa (as regras de
// acesso decidem); escrita só para quem pode alterar (acesso.can_write), conferido antes.
import { resolveCname, resolveTxt } from 'node:dns/promises'
import { InboxError, requireWriter, type Db, type Person, type Query } from '@/products/crm/server/db'
import { sesConfig, signAws, sendEmail, type SesConfig } from '@/products/crm/server/email'
import { checkEmailHealth, setConsent } from '@/products/crm/server/marketingSend'
import { smsProvider } from '@/products/crm/server/sms'
import { optoutToken } from '@/products/crm/server/broadcasts'
import { executarOperacaoCrm } from '@/products/crm/server/apiV1'
import { operacaoCrm } from '@/products/crm/server/operacoes'
import { UUID } from '@/products/crm/server/http'
import { emailProblems, renderEmailHtml, renderEmailText, type EmailBlock } from '../shared/email'
import { MarketingError } from './http'

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL ?? 'https://cognito-seven.vercel.app').replace(/\/+$/, '')
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

async function escrever<T>(db: Db, quem: Person, fn: (q: Query) => Promise<T>) {
  return db.asPerson(quem, async q => { await requireWriter(q, quem.orgId); return fn(q) })
}

/** GET /api/marketing/automacoes/config: o que está ligado e as regras da empresa. */
export async function configuracao(quem: Person, db: Db) {
  return db.asPerson(quem, async q => {
    const [regras] = await q<Record<string, unknown>>(`SELECT daily_limit, to_char(send_from, 'HH24:MI') AS send_from, to_char(send_until, 'HH24:MI') AS send_until, timezone, sms_sender
      FROM crm.marketing_settings WHERE workspace_id = $1`, [quem.orgId])
    const [email] = await q<Record<string, unknown>>(`SELECT from_name, from_email, reply_to, address, logo_url, brand_color, domain, domain_status, domain_checked_at, suspended_at, suspended_reason
      FROM crm.email_settings WHERE workspace_id = $1`, [quem.orgId])
    const [{ ok }] = await q<{ ok: boolean }>('SELECT acesso.can_write($1) AS ok', [quem.orgId])
    return {
      email_ligado: !!sesConfig(), sms_provedor: smsProvider()?.name ?? null, pode_editar: ok,
      regras: regras ?? { daily_limit: 3, send_from: '08:00', send_until: '21:00', timezone: 'America/Sao_Paulo', sms_sender: null },
      email: email ?? null,
    }
  })
}

/** PUT /api/marketing/automacoes/config { limite_diario, de, ate, remetente_sms }. */
export async function salvarRegras(quem: Person, e: Record<string, unknown>, db: Db) {
  const limite = Number(e.limite_diario), de = String(e.de ?? ''), ate = String(e.ate ?? '')
  if (!Number.isInteger(limite) || limite < 1 || limite > 20) throw new MarketingError('Limite por pessoa entre 1 e 20 mensagens por dia.')
  if (!HORA.test(de) || !HORA.test(ate) || de >= ate) throw new MarketingError('Horário permitido inválido: use 08:00 a 21:00, por exemplo.')
  const sms = typeof e.remetente_sms === 'string' && e.remetente_sms.trim() ? e.remetente_sms.trim().slice(0, 30) : null
  await escrever(db, quem, q => q(`INSERT INTO crm.marketing_settings (workspace_id, daily_limit, send_from, send_until, sms_sender) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (workspace_id) DO UPDATE SET daily_limit = $2, send_from = $3, send_until = $4, sms_sender = $5`, [quem.orgId, limite, de, ate, sms]))
  return { ok: true }
}

/** PUT /api/marketing/automacoes/email/marca { logo_url, cor, dominio }. */
export async function salvarMarca(quem: Person, e: Record<string, unknown>, db: Db) {
  const logo = typeof e.logo_url === 'string' && e.logo_url.trim() ? e.logo_url.trim() : null
  const cor = typeof e.cor === 'string' && e.cor.trim() ? e.cor.trim() : null
  const dominio = typeof e.dominio === 'string' && e.dominio.trim() ? e.dominio.trim().toLowerCase() : null
  if (logo && !/^https:\/\/[^\s"'<>]{4,490}$/.test(logo)) throw new MarketingError('O logo precisa de um endereço https://.')
  if (cor && !/^#[0-9a-fA-F]{6}$/.test(cor)) throw new MarketingError('Cor no formato #1a2b3c.')
  if (dominio && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dominio)) throw new MarketingError('Domínio inválido (ex.: minhaloja.com.br).')
  await escrever(db, quem, q => q(`INSERT INTO crm.email_settings (workspace_id, logo_url, brand_color, domain) VALUES ($1, $2, $3, $4)
    ON CONFLICT (workspace_id) DO UPDATE SET logo_url = $2, brand_color = $3, domain = $4,
      domain_status = CASE WHEN crm.email_settings.domain IS DISTINCT FROM $4 THEN '{}'::jsonb ELSE crm.email_settings.domain_status END`, [quem.orgId, logo, cor, dominio]))
  return { ok: true }
}

// ---- Domínio de envio ----
type Dns = { txt: (name: string) => Promise<string[][]>; cname: (name: string) => Promise<string[]> }
const realDns: Dns = { txt: resolveTxt, cname: resolveCname }
export type Registro = { tipo: 'TXT' | 'CNAME'; nome: string; valor: string; para: string; ok: boolean }

async function sesIdentity(cfg: SesConfig, domain: string, send: typeof fetch) {
  const base = cfg.endpoint ?? `https://email.${cfg.region}.amazonaws.com`
  const get = new URL(`/v2/email/identities/${encodeURIComponent(domain)}`, base)
  let r = await send(get, { method: 'GET', headers: signAws(cfg, 'GET', get, ''), signal: AbortSignal.timeout(10000) }).catch(() => null)
  if (r?.status === 404) {
    const post = new URL('/v2/email/identities', base), body = JSON.stringify({ EmailIdentity: domain })
    await send(post, { method: 'POST', headers: signAws(cfg, 'POST', post, body), body, signal: AbortSignal.timeout(10000) }).catch(() => null)
    r = await send(get, { method: 'GET', headers: signAws(cfg, 'GET', get, ''), signal: AbortSignal.timeout(10000) }).catch(() => null)
  }
  if (!r?.ok) return null
  const d = await r.json().catch(() => ({})) as { DkimAttributes?: { Tokens?: string[]; Status?: string }; VerifiedForSendingStatus?: boolean }
  return { tokens: d.DkimAttributes?.Tokens ?? [], verificado: !!d.VerifiedForSendingStatus, dkim: d.DkimAttributes?.Status ?? null }
}

/** Confere no DNS os registros que o domínio precisa (SPF, DKIM do Amazon SES e DMARC) e guarda o resultado. */
export async function conferirDominio(domain: string, o: { dns?: Dns; ses?: SesConfig | null; send?: typeof fetch } = {}) {
  const dns = o.dns ?? realDns
  const txt = async (n: string) => (await dns.txt(n).catch(() => [] as string[][])).map(r => r.join(''))
  const spf = (await txt(domain)).find(v => v.toLowerCase().startsWith('v=spf1'))
  const dmarc = (await txt('_dmarc.' + domain)).find(v => v.toUpperCase().startsWith('V=DMARC1'))
  const ses = o.ses === undefined ? sesConfig() : o.ses
  const ident = ses ? await sesIdentity(ses, domain, o.send ?? fetch) : null
  const registros: Registro[] = [
    { tipo: 'TXT', nome: domain, valor: spf ?? '', para: 'v=spf1 include:amazonses.com ~all', ok: !!spf && /include:amazonses\.com/i.test(spf) },
    { tipo: 'TXT', nome: '_dmarc.' + domain, valor: dmarc ?? '', para: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`, ok: !!dmarc },
  ]
  for (const t of ident?.tokens ?? []) {
    const nome = `${t}._domainkey.${domain}`, para = `${t}.dkim.amazonses.com`
    const got = (await dns.cname(nome).catch(() => [] as string[]))[0] ?? ''
    registros.push({ tipo: 'CNAME', nome, valor: got, para, ok: got.replace(/\.$/, '').toLowerCase() === para })
  }
  const dkim = ident ? (ident.tokens.length > 0 && registros.filter(r => r.tipo === 'CNAME').every(r => r.ok)) : null
  return { dominio: domain, spf: registros[0].ok, dmarc: registros[1].ok, dkim, ses_verificado: ident?.verificado ?? null, registros,
    pronto: registros[0].ok && registros[1].ok && dkim !== false, aviso: ses ? null : 'O Amazon SES ainda não foi ligado no servidor: o DKIM aparece quando ele for configurado.' }
}

/** POST /api/marketing/automacoes/email/dominio: confere o domínio salvo agora. */
export async function verificarDominio(quem: Person, db: Db, o: Parameters<typeof conferirDominio>[1] = {}) {
  const [s] = await db.asPerson(quem, q => q<{ domain: string | null }>('SELECT domain FROM crm.email_settings WHERE workspace_id = $1', [quem.orgId]))
  if (!s?.domain) throw new MarketingError('Informe o domínio do remetente antes (ex.: minhaloja.com.br).')
  const r = await conferirDominio(s.domain, o)
  await escrever(db, quem, q => q('UPDATE crm.email_settings SET domain_status = $2, domain_checked_at = now() WHERE workspace_id = $1', [quem.orgId, r]))
  return r
}

// ---- Modelos de e-mail ----
export async function listarModelos(quem: Person, db: Db) {
  return { modelos: await db.asPerson(quem, q => q(`SELECT id, name AS nome, subject AS assunto, preheader AS pre_cabecalho, blocks AS blocos, updated_at AS atualizado_em
    FROM crm.email_templates WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 500`, [quem.orgId])) }
}

export async function salvarModelo(quem: Person, e: Record<string, unknown>, db: Db) {
  const nome = String(e.nome ?? '').trim(), assunto = String(e.assunto ?? '').trim(), pre = typeof e.pre_cabecalho === 'string' ? e.pre_cabecalho.trim() || null : null
  if (!nome || nome.length > 120) throw new MarketingError('Dê um nome ao modelo (até 120 caracteres).')
  if (!assunto || assunto.length > 200) throw new MarketingError('Escreva o assunto (até 200 caracteres).')
  const problemas = emailProblems(e.blocos)
  if (problemas.length) throw new MarketingError(problemas.join(' '))
  const id = typeof e.id === 'string' && UUID.test(e.id) ? e.id : null
  return escrever(db, quem, async q => {
    if (id) {
      const rows = await q<{ id: string }>('UPDATE crm.email_templates SET name = $3, subject = $4, preheader = $5, blocks = $6 WHERE id = $1 AND workspace_id = $2 RETURNING id', [id, quem.orgId, nome, assunto, pre, JSON.stringify(e.blocos)])
      if (!rows.length) throw new MarketingError('Modelo não encontrado.', 404)
      return { id }
    }
    const [r] = await q<{ id: string }>('INSERT INTO crm.email_templates (workspace_id, name, subject, preheader, blocks) VALUES ($1, $2, $3, $4, $5) RETURNING id', [quem.orgId, nome, assunto, pre, JSON.stringify(e.blocos)])
    return { id: r.id }
  })
}

export async function excluirModelo(quem: Person, id: string, db: Db) {
  if (!UUID.test(id)) throw new MarketingError('Modelo inválido.')
  const rows = await escrever(db, quem, q => q('DELETE FROM crm.email_templates WHERE id = $1 AND workspace_id = $2 RETURNING 1', [id, quem.orgId]))
  if (!rows.length) throw new MarketingError('Modelo não encontrado.', 404)
  return { ok: true }
}

/** POST /api/marketing/automacoes/email/modelos/[id]/teste { email }: envia o modelo só para o remetente ou o "responder para". */
export async function enviarTeste(quem: Person, id: string, e: Record<string, unknown>, db: Db, deps: { ses?: SesConfig | null; send?: typeof fetch } = {}) {
  if (!UUID.test(id)) throw new MarketingError('Modelo inválido.')
  const para = String(e.email ?? '').trim().toLowerCase()
  const { t, s } = await escrever(db, quem, async q => ({
    t: (await q<{ subject: string; preheader: string | null; blocks: EmailBlock[] }>('SELECT subject, preheader, blocks FROM crm.email_templates WHERE id = $1 AND workspace_id = $2', [id, quem.orgId]))[0],
    s: (await q<{ from_name: string | null; from_email: string | null; reply_to: string | null; address: string | null; logo_url: string | null; brand_color: string | null }>('SELECT from_name, from_email, reply_to, address, logo_url, brand_color FROM crm.email_settings WHERE workspace_id = $1', [quem.orgId]))[0],
  }))
  if (!t) throw new MarketingError('Modelo não encontrado.', 404)
  if (!s?.from_email) throw new MarketingError('Configure o remetente antes (E-mail → Configurações).')
  if (para !== s.from_email.toLowerCase() && para !== s.reply_to?.toLowerCase()) throw new MarketingError('O teste vai só para o e-mail do remetente ou o "responder para".')
  const ses = deps.ses === undefined ? sesConfig() : deps.ses
  if (!ses) throw new MarketingError('O envio de e-mail ainda não foi ligado no servidor (Amazon SES).', 409)
  const vars = { nome: 'Maria Souza', primeiro_nome: 'Maria', email: para }, unsub = `${appUrl()}/api/crm/sair?t=teste`
  await sendEmail(deps.send ?? fetch, ses, { from: s.from_name ? `"${s.from_name.replace(/["\r\n<>]/g, '')}" <${s.from_email}>` : s.from_email, to: para, replyTo: s.reply_to, unsubscribeUrl: unsub,
    subject: '[Teste] ' + t.subject.replace(/\{\{\s*primeiro_nome\s*\}\}/g, 'Maria'), html: renderEmailHtml(t.blocks, { vars, brand: s, unsubscribeUrl: unsub, preheader: t.preheader }), text: renderEmailText(t.blocks, { vars, brand: s, unsubscribeUrl: unsub }) })
  return { ok: true, para }
}

// ---- Públicos ----
/** Quantos do público dá para alcançar em cada canal (com contato e sem ter pedido para sair). */
export async function alcance(quem: Person, segmentoId: string, db: Db) {
  if (!UUID.test(segmentoId)) throw new MarketingError('Público inválido.')
  const { compileSegment } = await import('@/products/crm/server/segments')
  const { parseRules } = await import('@/products/crm/shared/segments')
  return db.asPerson(quem, async q => {
    const [s] = await q<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [segmentoId, quem.orgId])
    if (!s) throw new MarketingError('Público não encontrado.', 404)
    const params: unknown[] = [quem.orgId]
    const where = compileSegment(parseRules(s.rules), params)
    const out = (k: string) => `NOT EXISTS (SELECT 1 FROM crm.optouts o WHERE o.contact_id = c.id AND o.kind = '${k}')`
    const [r] = await q<Record<string, number>>(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE c.email IS NOT NULL AND ${out('email')})::int AS email,
      count(*) FILTER (WHERE c.phone IS NOT NULL AND ${out('sms')})::int AS sms,
      count(*) FILTER (WHERE (c.phone IS NOT NULL OR EXISTS (SELECT 1 FROM crm.contact_identities i JOIN crm.channels ch ON ch.id = i.channel_id WHERE i.contact_id = c.id AND ch.kind = 'whatsapp')) AND ${out('whatsapp')})::int AS whatsapp,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm.contact_identities i JOIN crm.channels ch ON ch.id = i.channel_id WHERE i.contact_id = c.id AND ch.kind = 'instagram') AND ${out('instagram')})::int AS instagram
      FROM crm.contacts c WHERE c.workspace_id = $1 AND ${where}`, params)
    return r
  })
}

/** POST /api/marketing/automacoes/publicos/importar { nome, contatos: [{ nome, email?, telefone? }] }: importa a lista
 * (cria ou atualiza contatos com a etiqueta "Lista: nome") e cria o público dessa etiqueta. */
export async function importarLista(quem: Person, e: Record<string, unknown>, db: Db) {
  const nome = String(e.nome ?? '').trim()
  if (!nome || nome.length > 30) throw new MarketingError('Dê um nome curto à lista (até 30 caracteres).')
  const linhas = Array.isArray(e.contatos) ? e.contatos as Record<string, unknown>[] : []
  if (!linhas.length) throw new MarketingError('A planilha não tem contatos.')
  if (linhas.length > 5000) throw new MarketingError('Até 5.000 contatos por importação.')
  const etiqueta = `Lista: ${nome}`
  const contatos = linhas.map(l => {
    const email = typeof l.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(l.email.trim()) ? l.email.trim().toLowerCase().slice(0, 200) : undefined
    const telefone = typeof l.telefone === 'string' && l.telefone.replace(/\D/g, '').length >= 8 ? l.telefone.slice(0, 30) : undefined
    const n = (typeof l.nome === 'string' && l.nome.trim() ? l.nome.trim() : email ?? telefone ?? '').slice(0, 120)
    return n && (email || telefone) ? { nome: n, ...(email ? { email } : {}), ...(telefone ? { telefone } : {}), origem: etiqueta, etiquetas: [etiqueta] } : null
  })
  const validos = contatos.filter(Boolean) as Record<string, unknown>[]
  const ignorados = contatos.length - validos.length
  if (!validos.length) throw new MarketingError('Nenhuma linha tem e-mail ou telefone válido.')
  const op = operacaoCrm.get('contatos.importar')!
  let criados = 0, atualizados = 0
  const erros: { linha: number; erro: string }[] = []
  for (let i = 0; i < validos.length; i += 1000) {
    let body: { criados?: number; atualizados?: number; erros?: { linha: number; erro: string }[] }
    try { body = await executarOperacaoCrm(op, quem, { caminho: {}, corpo: { contatos: validos.slice(i, i + 1000) } }, appUrl(), { db }) as typeof body }
    catch (err) { if (err instanceof InboxError) throw err; throw new MarketingError('Planilha com dados inválidos: confira nomes, e-mails e telefones.') }
    criados += body.criados ?? 0; atualizados += body.atualizados ?? 0
    for (const x of body.erros ?? []) erros.push({ linha: x.linha + i, erro: x.erro })
  }
  const segmento = await escrever(db, quem, async q => {
    const [tag] = await q<{ id: string }>('SELECT id FROM crm.tags WHERE workspace_id = $1 AND lower(name) = lower($2)', [quem.orgId, etiqueta])
    if (!tag) throw new MarketingError('Não foi possível criar a etiqueta da lista.')
    const regras = { modo: 'todas', condicoes: [{ campo: 'etiqueta', op: 'tem', valor: tag.id }] }
    const [ja] = await q<{ id: string }>('SELECT id FROM crm.segments WHERE workspace_id = $1 AND name = $2', [quem.orgId, etiqueta])
    if (ja) return ja.id
    const [s] = await q<{ id: string }>('INSERT INTO crm.segments (workspace_id, name, rules) VALUES ($1, $2, $3) RETURNING id', [quem.orgId, etiqueta, regras])
    return s.id
  })
  return { criados, atualizados, ignorados, erros: erros.slice(0, 50), segmento_id: segmento }
}

// ---- Resultados ----
const CANAIS = ['email', 'sms', 'whatsapp', 'instagram'] as const
/** GET /api/marketing/automacoes/resultados?canal=&dias=: envios e o que veio depois, por canal, jornada e campanha. */
export async function resultados(quem: Person, e: { canal?: string | null; dias?: number }, db: Db) {
  const canal = e.canal && (CANAIS as readonly string[]).includes(e.canal) ? e.canal : null
  const dias = Math.min(365, Math.max(1, Math.round(e.dias ?? 30)))
  return db.asPerson(quem, async q => {
    const filtro = `s.workspace_id = $1 AND s.sent_at > now() - make_interval(days => $2) AND ($3::text IS NULL OR s.channel = $3)`
    const p = [quem.orgId, dias, canal]
    const [t] = await q<Record<string, number>>(`SELECT count(*) FILTER (WHERE s.status IN ('enviado', 'entregue', 'lido', 'devolvido'))::int AS enviados,
      count(*) FILTER (WHERE s.status = 'ignorado')::int AS ignorados, count(*) FILTER (WHERE s.status = 'falhou')::int AS falhas,
      count(s.opened_at)::int AS aberturas, count(s.clicked_at)::int AS cliques, count(s.bounced_at)::int AS devolvidos, count(s.complained_at)::int AS reclamacoes,
      count(s.unsubscribed_at)::int AS descadastros, count(*) FILTER (WHERE s.status IN ('entregue', 'lido'))::int AS entregues, count(*) FILTER (WHERE s.status = 'lido')::int AS lidos
      FROM crm.marketing_sends s WHERE ${filtro}`, p)
    const porCanal = await q<Record<string, unknown>>(`SELECT s.channel AS canal, count(*) FILTER (WHERE s.status NOT IN ('ignorado', 'falhou'))::int AS enviados,
      count(s.opened_at)::int AS aberturas, count(s.clicked_at)::int AS cliques FROM crm.marketing_sends s WHERE ${filtro} GROUP BY 1 ORDER BY 2 DESC`, p)
    const porJornada = await q<Record<string, unknown>>(`SELECT f.id, f.name AS nome, count(*) FILTER (WHERE s.status NOT IN ('ignorado', 'falhou'))::int AS enviados,
      count(s.opened_at)::int AS aberturas, count(s.clicked_at)::int AS cliques, count(*) FILTER (WHERE s.status = 'ignorado')::int AS ignorados
      FROM crm.marketing_sends s JOIN crm.flows f ON f.id = s.flow_id WHERE ${filtro} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50`, p)
    const porCampanha = await q<Record<string, unknown>>(`SELECT b.id, b.name AS nome, s.channel AS canal, count(*) FILTER (WHERE s.status NOT IN ('ignorado', 'falhou'))::int AS enviados,
      count(s.opened_at)::int AS aberturas, count(s.clicked_at)::int AS cliques, count(*) FILTER (WHERE s.variant = 'a' AND s.opened_at IS NOT NULL)::int AS aberturas_a,
      count(*) FILTER (WHERE s.variant = 'b' AND s.opened_at IS NOT NULL)::int AS aberturas_b, count(*) FILTER (WHERE s.variant = 'a')::int AS enviados_a, count(*) FILTER (WHERE s.variant = 'b')::int AS enviados_b
      FROM crm.marketing_sends s JOIN crm.broadcasts b ON b.id = s.broadcast_id WHERE ${filtro} GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 50`, p)
    const porDia = await q<Record<string, unknown>>(`SELECT to_char(date_trunc('day', s.sent_at AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') AS dia,
      count(*) FILTER (WHERE s.status NOT IN ('ignorado', 'falhou'))::int AS enviados, count(s.clicked_at)::int AS cliques FROM crm.marketing_sends s WHERE ${filtro} GROUP BY 1 ORDER BY 1`, p)
    const motivos = await q<Record<string, unknown>>(`SELECT coalesce(s.error, '—') AS motivo, count(*)::int AS n FROM crm.marketing_sends s WHERE ${filtro} AND s.status IN ('ignorado', 'falhou') GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, p)
    const vendas = await vendasAtribuidas(q, quem.orgId, dias, canal)
    return { canal, dias, totais: t, por_canal: porCanal, por_jornada: porJornada, por_campanha: porCampanha, por_dia: porDia, motivos, vendas }
  })
}

/** Vendas (integrações de venda do CRM e ERP) de quem recebeu uma mensagem até 7 dias antes da compra. */
async function vendasAtribuidas(q: Query, ws: string, dias: number, canal: string | null) {
  const janela = `EXISTS (SELECT 1 FROM crm.marketing_sends s WHERE s.contact_id = k.id AND s.status NOT IN ('ignorado', 'falhou') AND ($3::text IS NULL OR s.channel = $3)
    AND s.sent_at <= X.quando AND s.sent_at > X.quando - interval '7 days')`
  const [crm] = await q<{ n: number; valor: string }>(`SELECT count(*)::int AS n, coalesce(sum(X.amount), 0)::text AS valor FROM (SELECT p.contact_id, p.amount, p.created_at AS quando FROM crm.purchases p
      WHERE p.workspace_id = $1 AND p.status = 'aprovada' AND p.created_at > now() - make_interval(days => $2)) X JOIN crm.contacts k ON k.id = X.contact_id WHERE ${janela}`, [ws, dias, canal]).catch(() => [{ n: 0, valor: '0' }])
  let erp = { n: 0, valor: '0' }
  const [reg] = await q<{ ok: boolean }>(`SELECT to_regclass('erp.vendas') IS NOT NULL AND has_table_privilege('erp.vendas', 'SELECT') AS ok`).catch(() => [{ ok: false }])
  if (reg?.ok) {
    ;[erp] = await q<{ n: number; valor: string }>(`SELECT count(*)::int AS n, coalesce(sum(X.total), 0)::text AS valor FROM (SELECT v.cliente_id, v.total, v.criado_em AS quando FROM erp.vendas v
        JOIN shared.empresas e ON e.id = v.empresa_id WHERE e.clerk_organization_id = $1 AND v.status IN ('confirmada', 'atendida', 'faturada', 'concluida') AND v.excluido_em IS NULL
        AND v.criado_em > now() - make_interval(days => $2)) X JOIN crm.contacts k ON k.workspace_id = $1 AND k.erp_cliente_id = X.cliente_id WHERE ${janela}`, [ws, dias, canal]).catch(() => [{ n: 0, valor: '0' }])
  }
  return { integracoes: { vendas: crm?.n ?? 0, valor: Number(crm?.valor ?? 0) }, erp: { vendas: erp.n, valor: Number(erp.valor) }, total: Number(crm?.valor ?? 0) + Number(erp.valor) }
}

// ---- Rastreio e avisos do Amazon SES (sem pessoa) ----
export async function registrarAbertura(service: Query, sendId: string) {
  await service(`UPDATE crm.marketing_sends SET opened_at = coalesce(opened_at, now()) WHERE id = $1`, [sendId])
}
export async function registrarClique(service: Query, sendId: string) {
  await service(`UPDATE crm.marketing_sends SET clicked_at = coalesce(clicked_at, now()), opened_at = coalesce(opened_at, now()), clicks = clicks + 1 WHERE id = $1`, [sendId])
}

type SesEvent = { eventType?: string; notificationType?: string; mail?: { messageId?: string }; bounce?: { bounceType?: string }; complaint?: unknown }
/** Um aviso do SES (por SNS): devolução permanente e reclamação tiram o contato da lista de e-mail; entrega marca entregue. */
export async function eventoSes(service: Query, ev: SesEvent) {
  const tipo = ev.eventType ?? ev.notificationType, id = ev.mail?.messageId
  if (!tipo || !id) return { ok: false }
  const [s] = await service<{ id: string; workspace_id: string; contact_id: string | null }>('SELECT id, workspace_id, contact_id FROM crm.marketing_sends WHERE external_id = $1 AND channel = $2 LIMIT 1', [id, 'email'])
  if (!s) return { ok: false }
  if (tipo === 'Delivery') await service(`UPDATE crm.marketing_sends SET status = CASE WHEN status = 'enviado' THEN 'entregue' ELSE status END WHERE id = $1`, [s.id])
  else if (tipo === 'Bounce' && ev.bounce?.bounceType === 'Permanent') {
    await service(`UPDATE crm.marketing_sends SET bounced_at = coalesce(bounced_at, now()), status = 'devolvido' WHERE id = $1`, [s.id])
    if (s.contact_id) await setConsent(service, { workspaceId: s.workspace_id, contactId: s.contact_id, channel: 'email', allow: false, source: 'E-mail devolvido (endereço não existe)' })
  } else if (tipo === 'Complaint') {
    await service(`UPDATE crm.marketing_sends SET complained_at = coalesce(complained_at, now()) WHERE id = $1`, [s.id])
    if (s.contact_id) await setConsent(service, { workspaceId: s.workspace_id, contactId: s.contact_id, channel: 'email', allow: false, source: 'Marcou como spam' })
  } else if (tipo === 'Open') await registrarAbertura(service, s.id)
  else if (tipo === 'Click') await registrarClique(service, s.id)
  const suspenso = await checkEmailHealth(service, s.workspace_id)
  return { ok: true, suspenso }
}

export { optoutToken, InboxError }

/** GET /api/marketing/automacoes/instagram: contas, jornadas do Instagram e o que fizeram nos últimos 30 dias. */
export async function resumoInstagram(quem: Person, db: Db) {
  return db.asPerson(quem, async q => {
    const contas = await q<{ id: string; name: string; status: string }>(`SELECT id, name, status FROM crm.channels WHERE workspace_id = $1 AND kind = 'instagram' ORDER BY created_at`, [quem.orgId])
    const jornadas = await q<{ id: string; nome: string; status: string; gatilhos: string[]; pessoas: number }>(`SELECT f.id, f.name AS nome, f.status::text AS status,
        array_agg(DISTINCT t.kind::text) AS gatilhos, (SELECT count(*) FROM crm.flow_runs r WHERE r.flow_id = f.id AND r.started_at > now() - interval '30 days')::int AS pessoas
      FROM crm.flows f JOIN crm.triggers t ON t.flow_id = f.id LEFT JOIN crm.channels ch ON ch.id = t.channel_id
      WHERE f.workspace_id = $1 AND (t.kind::text IN ('comentario', 'story') OR ch.kind = 'instagram') GROUP BY f.id ORDER BY pessoas DESC, f.name`, [quem.orgId])
    const [m] = await q<{ enviadas: number; recebidas: number; comentarios: number }>(`SELECT
        count(*) FILTER (WHERE m.direction = 'saida')::int AS enviadas, count(*) FILTER (WHERE m.direction = 'entrada')::int AS recebidas,
        (SELECT count(*) FROM crm.flow_runs r WHERE r.workspace_id = $1 AND r.vars ? 'comment_id' AND r.started_at > now() - interval '30 days')::int AS comentarios
      FROM crm.messages m JOIN crm.conversations c ON c.id = m.conversation_id JOIN crm.channels ch ON ch.id = c.channel_id
      WHERE m.workspace_id = $1 AND ch.kind = 'instagram' AND m.created_at > now() - interval '30 days'`, [quem.orgId])
    return { contas, jornadas, ultimos_30_dias: m }
  })
}
