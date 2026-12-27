// What the Inbox does every minute (called by the database through pg_cron, and once a day by Vercel as a fallback).
// Each part is independent: one failing does not stop the others.
import { appDb } from '@/products/crm/server/core/db'
import { mediaStore } from '@/products/crm/server/atendimento/media'
import { conferirConexoes } from '@/products/crm/server/atendimento/qrcode'
import { retryPending } from '@/products/crm/server/atendimento/webhooks'
import { wakeRuns } from '@/products/crm/server/automacoes/motor'
import { runBroadcasts } from '@/products/crm/server/automacoes/disparos'
import { askRatings, slaAlerts } from '@/products/crm/server/atendimento/teams'
import { entregarFila } from '@/products/crm/server/integracoes/webhooksSaida'
import { pontuarPendentes } from '@/products/crm/server/contatos/pontuacao'
import { rodarRegrasVendas } from '@/products/crm/server/vendas/regrasVendas'
import { enviarLembretes } from '@/products/crm/server/vendas/lembretes'
import { runMarketingTriggers } from '@/products/crm/server/automacoes/gatilhos'
import { avisar, avisarCanaisParados, avisarProblemas } from '@/products/crm/server/atendimento/saude'

type Part = { name: string; run: () => Promise<unknown> }
const parts: Part[] = [
  { name: 'automacoes', run: () => wakeRuns({ service: appDb.service }) },
  { name: 'gatilhos_marketing', run: () => runMarketingTriggers({ service: appDb.service }) },
  // Notas fiscais reais (serviço, NF-e e NFC-e) sem resposta do governo há mais de 10 minutos, e as NFC-e em contingência.
  { name: 'notas_fiscais', run: async () => {
    const erp = await import('@/products/erp/server/automacoes/automationSchedule')
    const { PENDING_FISCAL_COMPANIES_SQL } = await import('@/products/erp/server/fiscal/notasPendentes')
    const rows = await appDb.service<{ empresa_id: string }>(PENDING_FISCAL_COMPANIES_SQL)
    return erp.runPendingFiscalNotes(rows.map(row => Number(row.empresa_id)))
  } },
  // Lojas e marketplaces ligados ao ERP: pedidos, estoque, notas e rastreio.
  { name: 'ecommerce', run: async () => {
    const lojas = await import('@/products/erp/server/ecommerce/rotina')
    return lojas.rodarLojas(await appDb.service<{ id: string; empresa_id: string }>(lojas.LOJAS_NA_HORA_SQL))
  } },
  { name: 'ecommerce_avisos', run: async () => {
    if (new Date().getUTCMinutes() !== 8) return null
    const lojas = await import('@/products/erp/server/ecommerce/rotina')
    return avisar(appDb.service, lojas.problemasDasLojas(await appDb.service(lojas.PROBLEMAS_LOJAS_SQL)))
  } },
  { name: 'avisos_meta', run: () => retryPending({ service: appDb.service, storeMedia: mediaStore(appDb.service) }, 20) },
  // Números por QR Code: a cada 5 minutos confere se continuam ligados e avisa quem resolve se algum caiu.
  { name: 'canais_qrcode', run: async () => (new Date().getUTCMinutes() % 5 === 0 ? { ...await conferirConexoes(appDb.service), ...await avisarCanaisParados(appDb.service) } : null) },
  { name: 'prazos', run: () => slaAlerts(appDb.service) },
  { name: 'avaliacoes', run: () => askRatings({ service: appDb.service }) },
  { name: 'disparos', run: () => runBroadcasts({ service: appDb.service }, { budgetMs: 30000 }) },
  { name: 'webhooks_saida', run: () => entregarFila(appDb.service) },
  { name: 'pontuacao', run: () => pontuarPendentes(appDb.service) },
  { name: 'regras_vendas', run: () => rodarRegrasVendas(appDb.service) },
  { name: 'lembretes', run: () => enviarLembretes({ service: appDb.service, baseUrl: process.env.NEXT_PUBLIC_APP_URL }) },
  // Clínica: lembrete de consulta pelo WhatsApp, com o link de confirmação.
  { name: 'clinica_lembretes', run: async () => (await import('@/products/clinica/server/agenda/lembretes')).enviarLembretesClinica(appDb.service, { baseUrl: process.env.NEXT_PUBLIC_APP_URL }) },
  // Uma vez por hora: o que parou de funcionar vira aviso no sino de donos e administradores.
  { name: 'saude', run: () => (new Date().getUTCMinutes() === 7 ? avisarProblemas(appDb.service) : Promise.resolve(null)) },
]
/** Later stages add their own minute work here (broadcasts, response times…). */
export function addTickPart(part: Part) { if (!parts.some(p => p.name === part.name)) parts.push(part) }

export async function runTick() {
  const out: Record<string, unknown> = {}
  for (const p of parts) {
    try { out[p.name] = await p.run() } catch (error) {
      out[p.name] = { erro: true }
      console.error(JSON.stringify({ scope: 'crm', code: 'TICK_PART_FAILED', part: p.name, message: (error as Error).message }))
    }
  }
  return out
}

/** The tick secret (pg_cron) or Vercel's cron secret. */
export function tickAllowed(header: string | null) {
  const secrets = [process.env.INBOX_TICK_SECRET, process.env.CRON_SECRET].filter((s): s is string => !!s && s.length >= 16)
  return !!header && secrets.some(s => header === `Bearer ${s}`)
}
