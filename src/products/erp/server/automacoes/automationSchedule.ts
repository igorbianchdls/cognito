import { runQuery } from '@/lib/postgres'
import { runWithErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { runErpAutomation } from '../servicos/ordensServicoRepository'
import { listFiscalProviders } from '../fiscal/providers/registry'
import { consultPendingFiscalNotes } from '../fiscal/nfse/providerReturns'
import { runDailyReminders } from '../financeiro/collectionReminders'
import { syncReceivedInvoices } from '../fiscal/nfe/receivedInvoicesRepository'
import { ErpDomainError } from '../../shared/erpErrors'
import { DEFAULT_ERP_TIME_ZONE, businessDay, normalizeTimeZone } from '@/products/erp/shared/businessDate'

const routineTypes = ['contratos', 'recorrencias_financeiras', 'titulos_vencidos', 'indicadores', 'estoque_minimo'] as const
const tenantConcurrency = 4

type AutomationResult = { tenantId: number; routine: string; status: string; error?: string }

async function runTenantAutomations(
  tenant: { empresa_id: number; actor_id: number },
  competence: string,
): Promise<AutomationResult[]> {
  const results: AutomationResult[] = []
  for (const routine of routineTypes) {
    try {
      const result = await runErpAutomation({
        tenantId: tenant.empresa_id,
        actorId: tenant.actor_id,
        tipo: routine,
        competencia: competence,
      })
      results.push({ tenantId: tenant.empresa_id, routine, status: String(result?.status || 'concluida') })
    } catch (error) {
      results.push({
        tenantId: tenant.empresa_id,
        routine,
        status: 'falha',
        error: error instanceof Error ? error.message.slice(0, 500) : 'Falha desconhecida.',
      })
    }
  }
  // Notas reais paradas em "aguardando retorno": consulta no provedor (rede de segurança do webhook). Sem provedor real, não roda.
  if (listFiscalProviders().some((provider) => !provider.simulated)) {
    try {
      const fiscal = await consultPendingFiscalNotes(tenant.empresa_id, tenant.actor_id)
      results.push({ tenantId: tenant.empresa_id, routine: 'notas_fiscais_pendentes', status: fiscal.resultados.some((item) => item.status === 'falha_consulta') ? 'falha' : 'concluida' })
    } catch (error) {
      results.push({ tenantId: tenant.empresa_id, routine: 'notas_fiscais_pendentes', status: 'falha', error: error instanceof Error ? error.message.slice(0, 500) : 'Falha desconhecida.' })
    }
  }
  // Lembretes de cobrança do dia (só quando a empresa ligou).
  try {
    const reminders = await runDailyReminders(tenant.empresa_id, tenant.actor_id)
    if (reminders.status !== 'desligado') results.push({ tenantId: tenant.empresa_id, routine: 'lembretes_cobranca', status: reminders.falhas ? 'falha' : 'concluida', ...(reminders.falhas ? { error: `${reminders.falhas} e-mail(s) não saíram.` } : {}) })
  } catch (error) {
    results.push({ tenantId: tenant.empresa_id, routine: 'lembretes_cobranca', status: 'falha', error: error instanceof Error ? error.message.slice(0, 500) : 'Falha desconhecida.' })
  }
  // Notas emitidas contra a empresa: busca as novas no provedor real. Sem provedor ou sem chave, não é falha.
  try {
    await syncReceivedInvoices(tenant.empresa_id, tenant.actor_id)
    results.push({ tenantId: tenant.empresa_id, routine: 'notas_recebidas', status: 'concluida' })
  } catch (error) {
    const notConfigured = error instanceof ErpDomainError && ['INVALID_STATE', 'VALIDATION_ERROR'].includes(error.code)
    if (!notConfigured) results.push({ tenantId: tenant.empresa_id, routine: 'notas_recebidas', status: 'falha', error: error instanceof Error ? error.message.slice(0, 500) : 'Falha desconhecida.' })
  }
  return results
}


export async function runScheduledErpAutomations() {
    const tenants = await runQuery<{ empresa_id: number; actor_id: number; fuso_horario: string | null }>(
      `SELECT DISTINCT ON (memberships.empresa_id) memberships.empresa_id, memberships.usuario_id AS actor_id,
         to_jsonb(tenants)->>'fuso_horario' AS fuso_horario
       FROM shared.usuarios_empresas memberships
       JOIN shared.empresas tenants ON tenants.id=memberships.empresa_id AND tenants.status='active'
       JOIN shared.usuarios users ON users.id=memberships.usuario_id AND users.clerk_user_id IS NOT NULL
       WHERE memberships.status = 'active' AND memberships.role IN ('owner', 'admin')
       ORDER BY memberships.empresa_id, CASE memberships.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, memberships.usuario_id`,
    )
    // Cada empresa usa o próprio dia; a competência devolvida é a do fuso padrão.
    const now = new Date(), competence = businessDay(DEFAULT_ERP_TIME_ZONE, now)
    const results: AutomationResult[] = []
    for (let index = 0; index < tenants.length; index += tenantConcurrency) {
      const batch = tenants.slice(index, index + tenantConcurrency)
      const batchResults = await Promise.allSettled(batch.map((tenant) => runWithErpDatabaseContext(
        { tenantId: tenant.empresa_id, userId: tenant.actor_id, timeZone: normalizeTimeZone(tenant.fuso_horario) },
        () => runTenantAutomations(tenant, businessDay(tenant.fuso_horario, now)),
      )))
      batchResults.forEach((result,index) => {
        if(result.status==='fulfilled') results.push(...result.value)
        else results.push({tenantId:batch[index].empresa_id,routine:'empresa',status:'falha',error:result.reason instanceof Error ? result.reason.message.slice(0,500) : 'Falha ao processar a empresa.'})
      })
    }
    const failures=results.filter(result=>result.status==='falha').length
    if (failures) console.error(JSON.stringify({scope:'erp.automacoes',competence,failures,tenants:tenants.length,routines:results.filter(result=>result.status==='falha').map(result=>({tenantId:result.tenantId,routine:result.routine}))}))
    return {
      competence,
      tenants: tenants.length,
      executions: results.length,
      failures,
      results,
    }
}

export async function listAutomationExecutions(tenantId:number,page=1) {
  const records = await runQuery(`SELECT id::text, tipo, competencia, status, tentativas, resultado, erro, iniciado_em, finalizado_em,historico_estados,evento_cobranca_id::text FROM erp.execucoes_automacao WHERE empresa_id = $1 ORDER BY criado_em DESC,id DESC LIMIT 31 OFFSET $2`, [tenantId,(page-1)*30])
  // Saúde: rotina sem execução concluída nas últimas 26 h indica agendamento parado (cron, segredo ou falha).
  const latest = await runQuery<{ tipo: string; ultima: string | null }>(`SELECT tipo, max(finalizado_em)::text AS ultima FROM erp.execucoes_automacao
    WHERE empresa_id = $1 AND status = 'concluida' GROUP BY tipo`, [tenantId])
  const lastRun = new Map(latest.map(row => [row.tipo, row.ultima]))
  const limit = Date.now() - 26 * 60 * 60 * 1000
  const atrasadas = routineTypes.filter(tipo => { const last = lastRun.get(tipo); return !last || new Date(last).getTime() < limit })
  return { records:records.slice(0,30),hasMore:records.length>30,saude:{ atrasadas, ultimaExecucao:Object.fromEntries(routineTypes.map(tipo => [tipo, lastRun.get(tipo) ?? null])) } }
}

/** A cada minuto (relógio do servidor): só as empresas com nota real aguardando o provedor ou com cancelamento pedido.
 * Quem lista essas empresas é o relógio, pela conexão de serviço (consulta sem empresa fixa); aqui cada empresa roda
 * no próprio contexto. Sem provedor real registrado ou sem nota pendente, não faz nada. */
export const PENDING_FISCAL_COMPANIES_SQL = `SELECT DISTINCT empresa_id FROM erp.notas_fiscais WHERE tipo='nfse' AND direcao='saida' AND modo_operacao='real' AND excluido_em IS NULL
  AND (status='aguardando_retorno' OR (status='emitida' AND resposta_provedor->'cancelamento'->>'pendente'='true'))
  AND atualizado_em < now() - interval '10 minutes' LIMIT 50`
export async function runPendingFiscalNotes(companies: number[]) {
  if (!companies.length || !listFiscalProviders().some((provider) => !provider.simulated)) return { empresas: 0, consultadas: 0 }
  const tenants = await runQuery<{ empresa_id: number; actor_id: number; fuso_horario: string | null }>(
    `SELECT DISTINCT ON (memberships.empresa_id) memberships.empresa_id, memberships.usuario_id AS actor_id,
       to_jsonb(tenants)->>'fuso_horario' AS fuso_horario
     FROM shared.usuarios_empresas memberships
     JOIN shared.empresas tenants ON tenants.id=memberships.empresa_id AND tenants.status='active'
     JOIN shared.usuarios users ON users.id=memberships.usuario_id AND users.clerk_user_id IS NOT NULL
     WHERE memberships.status = 'active' AND memberships.role IN ('owner', 'admin') AND memberships.empresa_id = ANY($1::bigint[])
     ORDER BY memberships.empresa_id, CASE memberships.role WHEN 'owner' THEN 0 ELSE 1 END, memberships.usuario_id`,
    [companies],
  )
  let consultadas = 0
  for (const tenant of tenants) {
    try {
      const out = await runWithErpDatabaseContext({ tenantId: Number(tenant.empresa_id), userId: Number(tenant.actor_id), timeZone: normalizeTimeZone(tenant.fuso_horario) },
        () => consultPendingFiscalNotes(Number(tenant.empresa_id), Number(tenant.actor_id)))
      consultadas += out.consultadas
    } catch (error) {
      console.error(JSON.stringify({ scope: 'erp.fiscal.pendentes', empresa: tenant.empresa_id, error: error instanceof Error ? error.message.slice(0, 300) : 'erro' }))
    }
  }
  return { empresas: tenants.length, consultadas }
}
