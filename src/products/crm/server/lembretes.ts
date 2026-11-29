// Lembretes das atividades do CRM: aviso no sino do Otto (e por e-mail, quando a empresa tem o e-mail configurado) alguns
// minutos antes de cada atividade, e um resumo diário (a partir das 8 h de Brasília) com o que vence hoje e o que está
// atrasado. Parte do relógio de um minuto; cada aviso sai uma vez.
import { emailHtml, emailText, sendEmail, sesConfig, type SesConfig } from './email'
import type { Query } from './db'

export type DepsLembretes = { service: Query; send?: typeof fetch; ses?: SesConfig | null; baseUrl?: string; agora?: Date }
const TIPO: Record<string, string> = { tarefa: 'Tarefa', ligacao: 'Ligação', reuniao: 'Reunião', email: 'E-mail', visita: 'Visita', mensagem: 'Mensagem' }
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

let temSino: boolean | null = null
async function avisar(service: Query, a: { ws: string; user: string; texto: string; link: string; chave: string }) {
  temSino ??= !!(await service<{ ok: boolean }>(`SELECT to_regclass('notas.notificacoes') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'notas' AND table_name = 'notificacoes' AND column_name = 'link') AS ok`))[0]?.ok
  if (!temSino) return false
  await service(`INSERT INTO notas.notificacoes (workspace_id, user_id, tipo, texto, link, chave) VALUES ($1, $2, 'lembrete', $3, $4, $5) ON CONFLICT (chave) DO NOTHING`,
    [a.ws, a.user, a.texto.slice(0, 500), a.link, a.chave])
  return true
}
async function porEmail(d: DepsLembretes, ws: string, user: string, assunto: string, texto: string) {
  const ses = d.ses === undefined ? sesConfig() : d.ses
  if (!ses) return false
  const [de] = await d.service<{ from_email: string | null; from_name: string | null }>('SELECT from_email, from_name FROM crm.email_settings WHERE workspace_id = $1', [ws])
  const [para] = await d.service<{ email: string | null }>('SELECT email::text FROM shared.usuarios WHERE clerk_user_id = $1', [user])
  if (!de?.from_email || !para?.email) return false
  const rodape = { unsubscribeUrl: `${d.baseUrl ?? 'https://ottogestao.com.br'}/crm/configuracoes` }
  await sendEmail(d.send ?? fetch, ses, { from: de.from_name ? `"${de.from_name}" <${de.from_email}>` : de.from_email, to: para.email, subject: assunto,
    html: emailHtml(texto, rodape), text: emailText(texto, rodape), unsubscribeUrl: rodape.unsubscribeUrl }).catch(e => console.error(JSON.stringify({ scope: 'crm', code: 'REMINDER_EMAIL_FAILED', message: (e as Error).message })))
  return true
}

export async function enviarLembretes(d: DepsLembretes) {
  const { service } = d
  let avisos = 0, resumos = 0
  // 1. Antes de cada atividade (o aviso é reservado antes de sair: dois relógios ao mesmo tempo não repetem).
  const proximas = await service<{ id: string; workspace_id: string; assignee: string; kind: string; title: string; due_at: string; contact: string | null; contact_id: string | null; deal_id: string | null }>(`
    UPDATE crm.tasks t SET reminded_at = now() FROM (
      SELECT t.id FROM crm.tasks t LEFT JOIN crm.settings s ON s.workspace_id = t.workspace_id
      WHERE t.done_at IS NULL AND t.reminded_at IS NULL AND t.assignee IS NOT NULL AND coalesce(s.reminder_minutes, 15) > 0
        AND t.due_at > now() - interval '5 minutes' AND t.due_at <= now() + make_interval(mins => coalesce(s.reminder_minutes, 15))
      LIMIT 200 FOR UPDATE OF t SKIP LOCKED) x
    WHERE t.id = x.id
    RETURNING t.id, t.workspace_id, t.assignee, t.kind, t.title, t.due_at, (SELECT name FROM crm.contacts WHERE id = t.contact_id) AS contact, t.contact_id, t.deal_id`)
  for (const t of proximas) {
    const texto = `${TIPO[t.kind] ?? 'Atividade'} às ${hora(t.due_at)}: ${t.title}${t.contact ? ` (${t.contact})` : ''}`
    const link = t.contact_id ? `/crm/contatos/${t.contact_id}` : t.deal_id ? `/crm/negocios?negocio=${t.deal_id}` : '/crm/atividades'
    await avisar(service, { ws: t.workspace_id, user: t.assignee, texto, link, chave: `crm-lembrete:${t.id}` })
    await porEmail(d, t.workspace_id, t.assignee, `Lembrete: ${t.title}`, `${texto}\n\nAbra no Otto: ${d.baseUrl ?? 'https://ottogestao.com.br'}${link}`)
    avisos++
  }
  // 2. Resumo do dia, uma vez por pessoa, a partir das 8 h de Brasília.
  const agora = d.agora ?? new Date()
  const horaBr = Number(agora.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }))
  if (horaBr >= 8) {
    const dia = agora.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
    const pessoas = await service<{ workspace_id: string; assignee: string; hoje: number; atrasadas: number; primeiras: string[] }>(`
      SELECT t.workspace_id, t.assignee,
        count(*) FILTER (WHERE (t.due_at AT TIME ZONE 'America/Sao_Paulo')::date = $1::date)::int AS hoje,
        count(*) FILTER (WHERE t.due_at < now() AND (t.due_at AT TIME ZONE 'America/Sao_Paulo')::date < $1::date)::int AS atrasadas,
        (array_agg(t.title ORDER BY t.due_at))[1:3] AS primeiras
      FROM crm.tasks t LEFT JOIN crm.settings s ON s.workspace_id = t.workspace_id
      WHERE t.done_at IS NULL AND t.assignee IS NOT NULL AND coalesce(s.daily_digest, true) AND (t.due_at AT TIME ZONE 'America/Sao_Paulo')::date <= $1::date
        AND NOT EXISTS (SELECT 1 FROM crm_private.digests g WHERE g.workspace_id = t.workspace_id AND g.user_id = t.assignee AND g.day = $1::date)
      GROUP BY t.workspace_id, t.assignee LIMIT 200`, [dia])
    for (const p of pessoas) {
      const [ok] = await service('INSERT INTO crm_private.digests (workspace_id, user_id, day) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING day', [p.workspace_id, p.assignee, dia])
      if (!ok) continue
      const texto = `Hoje: ${p.hoje} atividade(s)${p.atrasadas ? `, ${p.atrasadas} atrasada(s)` : ''}. ${p.primeiras.join(' · ')}`
      await avisar(service, { ws: p.workspace_id, user: p.assignee, texto, link: '/crm/atividades', chave: `crm-resumo:${p.workspace_id}:${p.assignee}:${dia}` })
      await porEmail(d, p.workspace_id, p.assignee, `Seu dia no CRM: ${p.hoje + p.atrasadas} atividade(s)`, `${texto}\n\nVeja a agenda: ${d.baseUrl ?? 'https://ottogestao.com.br'}/crm/atividades`)
      resumos++
    }
  }
  return { avisos, resumos }
}
