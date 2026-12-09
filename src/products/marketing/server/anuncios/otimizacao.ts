// Conversões (API de Conversões), regras automáticas e resultados.
// * Conversões: leads dos formulários e vendas confirmadas do ERP (do contato ligado ao cliente) vão para o pixel da
//   empresa como eventos Lead e Purchase, com e-mail e telefone em hash. Cada um vai uma vez (ads_conversoes).
// * Regras: "se o custo por lead dos últimos 3 dias passar de R$ 20, pausar" — avaliadas a cada hora; pausar nunca gasta.
// * Resultados: gasto, alcance, cliques, leads, CPL, vendas e ROAS por dia e por campanha, e o caminho até a venda
//   no ERP (leads que viraram clientes). Custos só para dono e administrador.
import type { Person, Query } from '@/products/crm/server/core/db'
import { UUID } from '@/products/crm/server/core/http'
import { MarketingError } from '../http'
import { clienteDaEmpresa, exigeEditor, exigeGerente, num, papel, registrar, type AdsDeps } from './core'
import type { Conversao } from './meta'

// ---------------------------------------------------------------- conversões

/** Vendas do ERP desde a última volta → conversões pendentes (só das empresas conectadas com pixel). */
async function coletarVendas(service: Query, ws: string) {
  const [reg] = await service<{ ok: boolean }>(`SELECT to_regclass('erp.vendas') IS NOT NULL AND to_regclass('shared.empresas') IS NOT NULL AS ok`)
  if (!reg?.ok) return 0
  await service('INSERT INTO marketing.ads_cursor (workspace_id) VALUES ($1) ON CONFLICT DO NOTHING', [ws])
  const [cur] = await service<{ ultima_venda: string }>('SELECT ultima_venda FROM marketing.ads_cursor WHERE workspace_id = $1', [ws])
  const vendas = await service<{ id: string; total: string; atualizado_em: string }>(`SELECT v.id::text, v.total::text, v.atualizado_em FROM erp.vendas v JOIN shared.empresas e ON e.id = v.empresa_id
    WHERE e.clerk_organization_id = $1 AND v.status IN ('confirmada', 'atendida', 'faturada', 'concluida') AND v.excluido_em IS NULL AND v.atualizado_em > $2 ORDER BY v.atualizado_em LIMIT 500`, [ws, cur.ultima_venda])
  for (const v of vendas) await service(`INSERT INTO marketing.ads_conversoes (workspace_id, origem, ref, evento, valor) VALUES ($1, 'erp_venda', $2, 'Purchase', $3) ON CONFLICT DO NOTHING`, [ws, v.id, Number(v.total)])
  if (vendas.length) await service('UPDATE marketing.ads_cursor SET ultima_venda = $2 WHERE workspace_id = $1', [ws, vendas[vendas.length - 1].atualizado_em])
  return vendas.length
}

/** Quem é a pessoa de cada conversão (para a Meta casar): e-mail e telefone do contato do CRM. */
async function pessoaDa(service: Query, ws: string, origem: string, ref: string) {
  if (origem === 'lead') {
    const [r] = await service<{ email: string | null; phone: string | null; quando: string }>(`SELECT k.email, k.phone, l.recebido_em AS quando FROM marketing.ads_leads l LEFT JOIN crm.contacts k ON k.id = l.contato_id
      WHERE l.workspace_id = $1 AND l.lead_meta_id = $2`, [ws, ref])
    return r ?? null
  }
  // O momento da venda é quando ela foi confirmada (última alteração).
  const [r] = await service<{ email: string | null; phone: string | null; quando: string }>(`SELECT k.email, k.phone, v.atualizado_em AS quando FROM erp.vendas v JOIN shared.empresas e ON e.id = v.empresa_id
    LEFT JOIN crm.contacts k ON k.workspace_id = e.clerk_organization_id AND k.erp_cliente_id = v.cliente_id WHERE e.clerk_organization_id = $1 AND v.id::text = $2 LIMIT 1`, [ws, ref])
  return r ?? null
}

export async function enviarConversoes(service: Query, ws: string, send?: typeof fetch) {
  const { c, meta } = await clienteDaEmpresa(service, ws, send)
  if (!c.pixel_id) return { enviadas: 0, motivo: 'sem pixel' }
  await coletarVendas(service, ws)
  const pend = await service<{ id: string; origem: string; ref: string; evento: string; valor: string | null }>(`SELECT id, origem, ref, evento, valor FROM marketing.ads_conversoes
    WHERE workspace_id = $1 AND status = 'pendente' ORDER BY criado_em LIMIT 500`, [ws])
  const eventos: (Conversao & { linha: string })[] = []
  for (const p of pend) {
    const quem = await pessoaDa(service, ws, p.origem, p.ref)
    // Sem e-mail nem telefone a Meta não tem como casar: marca e segue.
    if (!quem?.email && !quem?.phone) { await service(`UPDATE marketing.ads_conversoes SET status = 'ignorado', erro = 'sem e-mail ou telefone' WHERE id = $1`, [p.id]); continue }
    const quando = quem.quando ? new Date(quem.quando) : new Date()
    // A Meta só aceita eventos dos últimos 7 dias.
    if (Date.now() - quando.getTime() > 7 * 86400000) { await service(`UPDATE marketing.ads_conversoes SET status = 'ignorado', erro = 'mais de 7 dias' WHERE id = $1`, [p.id]); continue }
    eventos.push({ linha: p.id, evento: p.evento, quando, id: `${p.origem}:${p.ref}`, valor: p.valor != null ? num(p.valor) : undefined, moeda: 'BRL', email: quem.email, telefone: quem.phone, origem: p.origem === 'lead' ? 'system_generated' : 'crm' })
  }
  if (!eventos.length) return { enviadas: 0 }
  try {
    for (let i = 0; i < eventos.length; i += 100) await meta.enviarConversoes(c.pixel_id, eventos.slice(i, i + 100).map(({ linha: _l, ...e }) => e))
    await service(`UPDATE marketing.ads_conversoes SET status = 'enviado', enviado_em = now(), erro = NULL WHERE id = ANY($1::uuid[])`, [eventos.map(e => e.linha)])
    return { enviadas: eventos.length }
  } catch (error) {
    await service(`UPDATE marketing.ads_conversoes SET erro = $2 WHERE id = ANY($1::uuid[])`, [eventos.map(e => e.linha), (error as Error).message.slice(0, 300)])
    throw error
  }
}

// ---------------------------------------------------------------- regras

type RegraRow = { id: string; workspace_id: string; nome: string; campanha_id: string | null; metrica: 'cpl' | 'gasto' | 'ctr' | 'roas' | 'cpc'; operador: 'maior' | 'menor'; valor: string; janela_dias: number
  acao: 'pausar' | 'avisar'; ativo: boolean; ultima_execucao: string | null }
export const METRICAS = { cpl: 'Custo por lead', gasto: 'Gasto no período', ctr: 'Taxa de cliques (%)', roas: 'Retorno (ROAS)', cpc: 'Custo por clique' } as const

export async function listarRegras(quem: Person, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const regras = await d.db.service<RegraRow & { campanha_nome: string | null }>(`SELECT r.*, c.nome AS campanha_nome FROM marketing.ads_regras r LEFT JOIN marketing.ads_campanhas c ON c.id = r.campanha_id
    WHERE r.workspace_id = $1 ORDER BY r.criado_em`, [quem.orgId])
  const campanhas = await d.db.service<{ id: string; nome: string }>(`SELECT id, nome FROM marketing.ads_campanhas WHERE workspace_id = $1 AND status NOT IN ('arquivada', 'concluida') ORDER BY nome`, [quem.orgId])
  const acoes = await d.db.service<{ acao: string; detalhe: Record<string, unknown>; em: string; campanha_nome: string | null }>(`SELECT a.acao, a.detalhe, a.em, c.nome AS campanha_nome FROM marketing.ads_acoes a
    LEFT JOIN marketing.ads_campanhas c ON c.id = a.campanha_id WHERE a.workspace_id = $1 AND a.acao LIKE 'regra_%' ORDER BY a.em DESC LIMIT 30`, [quem.orgId])
  return { papel: p, metricas: METRICAS, campanhas, regras: regras.map(r => ({ id: r.id, nome: r.nome, campanha: r.campanha_id ? { id: r.campanha_id, nome: r.campanha_nome } : null, metrica: r.metrica, operador: r.operador,
    valor: num(r.valor), janela_dias: r.janela_dias, acao: r.acao, ativo: r.ativo, ultima_execucao: r.ultima_execucao })), disparos: acoes }
}

/** POST { nome, campanha_id?, metrica, operador, valor, janela_dias, acao } | { id, ativo } | { id, excluir: true }. Regras mexem em gasto: só gerente. */
export async function salvarRegra(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  const p = await papel(quem, d.db); exigeEditor(p); exigeGerente(p)
  if (typeof e.id === 'string') {
    if (!UUID.test(e.id)) throw new MarketingError('Regra inválida.')
    if (e.excluir === true) await d.db.service('DELETE FROM marketing.ads_regras WHERE id = $1 AND workspace_id = $2', [e.id, quem.orgId])
    else if (typeof e.ativo === 'boolean') await d.db.service('UPDATE marketing.ads_regras SET ativo = $3 WHERE id = $1 AND workspace_id = $2', [e.id, quem.orgId, e.ativo])
    return { ok: true }
  }
  const nome = String(e.nome ?? '').trim().slice(0, 120)
  const metrica = String(e.metrica), operador = String(e.operador), acao = String(e.acao), valor = Number(e.valor), janela = Math.round(Number(e.janela_dias ?? 3))
  if (!nome) throw new MarketingError('Dê um nome à regra.')
  if (!(metrica in METRICAS)) throw new MarketingError('Métrica inválida.')
  if (!['maior', 'menor'].includes(operador) || !['pausar', 'avisar'].includes(acao)) throw new MarketingError('Condição inválida.')
  if (!Number.isFinite(valor) || valor < 0) throw new MarketingError('Valor inválido.')
  if (!(janela >= 1 && janela <= 30)) throw new MarketingError('O período vai de 1 a 30 dias.')
  const campanha = e.campanha_id ? String(e.campanha_id) : null
  if (campanha) {
    const [ok] = UUID.test(campanha) ? await d.db.service('SELECT 1 FROM marketing.ads_campanhas WHERE id = $1 AND workspace_id = $2', [campanha, quem.orgId]) : []
    if (!ok) throw new MarketingError('Campanha não encontrada.', 404)
  }
  const [r] = await d.db.service<{ id: string }>(`INSERT INTO marketing.ads_regras (workspace_id, nome, campanha_id, metrica, operador, valor, janela_dias, acao, criado_por)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [quem.orgId, nome, campanha, metrica, operador, metrica === 'ctr' ? valor / 100 : valor, janela, acao, quem.userId])
  return { id: r.id }
}

const medir = (m: string, x: { gasto: number; impressoes: number; cliques: number; leads: number; valor: number }) =>
  m === 'gasto' ? x.gasto : m === 'cpl' ? (x.leads ? x.gasto / x.leads : x.gasto > 0 ? Infinity : null) : m === 'ctr' ? (x.impressoes ? x.cliques / x.impressoes : null)
    : m === 'cpc' ? (x.cliques ? x.gasto / x.cliques : null) : x.gasto ? x.valor / x.gasto : null

/** Avalia as regras ativas (uma vez a cada 6 horas por regra e campanha). Só pausa ou avisa; nunca ativa nem aumenta gasto. */
export async function avaliarRegras(service: Query, ws?: string, send?: typeof fetch) {
  const regras = await service<RegraRow>(`SELECT r.* FROM marketing.ads_regras r JOIN marketing.ads_conexoes c ON c.workspace_id = r.workspace_id AND c.status = 'conectado'
    WHERE r.ativo AND ($1::text IS NULL OR r.workspace_id = $1) AND (r.ultima_execucao IS NULL OR r.ultima_execucao < now() - interval '6 hours') ORDER BY r.criado_em LIMIT 200`, [ws ?? null])
  let disparos = 0
  for (const r of regras) {
    const alvos = await service<{ id: string; nome: string; meta_id: string | null; gasto: string; impressoes: number; cliques: number; leads: number; valor: string }>(`SELECT c.id, c.nome, c.meta_id,
      coalesce(sum(m.gasto), 0) AS gasto, coalesce(sum(m.impressoes), 0)::int AS impressoes, coalesce(sum(m.cliques), 0)::int AS cliques, coalesce(sum(m.leads), 0)::int AS leads, coalesce(sum(m.valor_compras), 0) AS valor
      FROM marketing.ads_campanhas c LEFT JOIN marketing.ads_metricas m ON m.campanha_id = c.id AND m.dia > current_date - $3::int
      WHERE c.workspace_id = $1 AND c.status = 'ativa' AND ($2::uuid IS NULL OR c.id = $2) GROUP BY c.id`, [r.workspace_id, r.campanha_id, r.janela_dias])
    for (const a of alvos) {
      const x = { gasto: num(a.gasto), impressoes: a.impressoes, cliques: a.cliques, leads: a.leads, valor: num(a.valor) }
      // Pouco dado ainda: não julga (evita pausar no primeiro dia por um clique caro).
      if (r.metrica !== 'gasto' && x.impressoes < 500) continue
      const v = medir(r.metrica, x)
      if (v == null) continue
      const bateu = r.operador === 'maior' ? v > num(r.valor) : v < num(r.valor)
      if (!bateu) continue
      const detalhe = { regra: r.id, nome: r.nome, metrica: r.metrica, medido: Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 'sem leads', limite: num(r.valor), janela_dias: r.janela_dias }
      if (r.acao === 'pausar') {
        try {
          const { meta } = await clienteDaEmpresa(service, r.workspace_id, send)
          if (a.meta_id) await meta.mudarStatus(a.meta_id, false)
          await service(`UPDATE marketing.ads_campanhas SET status = 'pausada', atualizado_em = now() WHERE id = $1`, [a.id])
          await registrar(service, r.workspace_id, 'regra', 'regra_pausou', detalhe, a.id)
        } catch (error) { await registrar(service, r.workspace_id, 'regra', 'regra_erro', { ...detalhe, erro: (error as Error).message.slice(0, 200) }, a.id) }
      } else await registrar(service, r.workspace_id, 'regra', 'regra_avisou', detalhe, a.id)
      disparos++
    }
    await service('UPDATE marketing.ads_regras SET ultima_execucao = now() WHERE id = $1', [r.id])
  }
  return { regras: regras.length, disparos }
}

// ---------------------------------------------------------------- resultados

export async function resultados(quem: Person, e: { dias?: number }, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const dias = [7, 14, 30, 90].includes(Number(e.dias)) ? Number(e.dias) : 30
  const ws = quem.orgId
  const serie = await d.db.service<{ dia: string; gasto: string; impressoes: number; alcance: number; cliques: number; leads: number; compras: number; valor: string }>(`SELECT to_char(m.dia, 'YYYY-MM-DD') AS dia,
    sum(m.gasto) AS gasto, sum(m.impressoes)::int AS impressoes, sum(m.alcance)::int AS alcance, sum(m.cliques)::int AS cliques, sum(m.leads)::int AS leads, sum(m.compras)::int AS compras, sum(m.valor_compras) AS valor
    FROM marketing.ads_metricas m WHERE m.workspace_id = $1 AND m.dia > current_date - $2::int GROUP BY m.dia ORDER BY m.dia`, [ws, dias])
  const [crm] = await d.db.service<{ leads: number; no_crm: number; erros: number }>(`SELECT count(*)::int AS leads, count(*) FILTER (WHERE status = 'no_crm')::int AS no_crm, count(*) FILTER (WHERE status = 'erro')::int AS erros
    FROM marketing.ads_leads WHERE workspace_id = $1 AND recebido_em > now() - make_interval(days => $2::int)`, [ws, dias])
  // Leads que compraram no ERP depois de chegar pelo anúncio.
  let vendas = { clientes: 0, vendas: 0, receita: 0 }
  const [reg] = await d.db.service<{ ok: boolean }>(`SELECT to_regclass('erp.vendas') IS NOT NULL AND to_regclass('shared.empresas') IS NOT NULL AS ok`)
  if (reg?.ok) {
    const [v] = await d.db.service<{ clientes: number; vendas: number; receita: string }>(`SELECT count(DISTINCT k.id)::int AS clientes, count(v.id)::int AS vendas, coalesce(sum(v.total), 0) AS receita
      FROM marketing.ads_leads l JOIN crm.contacts k ON k.id = l.contato_id JOIN shared.empresas e ON e.clerk_organization_id = l.workspace_id
      JOIN erp.vendas v ON v.empresa_id = e.id AND v.cliente_id = k.erp_cliente_id AND v.status IN ('confirmada', 'atendida', 'faturada', 'concluida') AND v.excluido_em IS NULL AND v.atualizado_em >= l.recebido_em
      WHERE l.workspace_id = $1 AND l.recebido_em > now() - make_interval(days => $2::int)`, [ws, dias]).catch(() => [{ clientes: 0, vendas: 0, receita: '0' }])
    vendas = { clientes: v.clientes, vendas: v.vendas, receita: num(v.receita) }
  }
  const [conv] = await d.db.service<{ enviadas: number; pendentes: number }>(`SELECT count(*) FILTER (WHERE status = 'enviado')::int AS enviadas, count(*) FILTER (WHERE status = 'pendente')::int AS pendentes
    FROM marketing.ads_conversoes WHERE workspace_id = $1 AND criado_em > now() - make_interval(days => $2::int)`, [ws, dias])
  const t = serie.reduce((s, x) => ({ gasto: s.gasto + num(x.gasto), impressoes: s.impressoes + x.impressoes, alcance: s.alcance + x.alcance, cliques: s.cliques + x.cliques, leads: s.leads + x.leads, compras: s.compras + x.compras, valor: s.valor + num(x.valor) }),
    { gasto: 0, impressoes: 0, alcance: 0, cliques: 0, leads: 0, compras: 0, valor: 0 })
  const custo = p.gerente
  return {
    dias, papel: p,
    totais: { impressoes: t.impressoes, alcance: t.alcance, cliques: t.cliques, leads: t.leads, compras: t.compras, ctr: t.impressoes ? t.cliques / t.impressoes : null,
      ...(custo ? { gasto: t.gasto, valor_compras: t.valor, cpl: t.leads ? t.gasto / t.leads : null, cpc: t.cliques ? t.gasto / t.cliques : null, roas: t.gasto ? t.valor / t.gasto : null,
        roas_erp: t.gasto ? vendas.receita / t.gasto : null } : {}) },
    serie: serie.map(x => ({ dia: x.dia, impressoes: x.impressoes, cliques: x.cliques, leads: x.leads, ...(custo ? { gasto: num(x.gasto) } : {}) })),
    funil: { leads: crm.leads, no_crm: crm.no_crm, erros: crm.erros, clientes: vendas.clientes, vendas: vendas.vendas, ...(custo ? { receita: vendas.receita } : {}) },
    conversoes: conv,
  }
}

/** A parte do relógio dos anúncios: sincroniza números (de hora em hora), avalia regras, públicos e conversões. */
export async function tickAnuncios(service: Query) {
  const { sincronizar } = await import('./core')
  const { sincronizarPublicosAuto } = await import('./publicos')
  const out: Record<string, unknown> = {}
  const empresas = await service<{ workspace_id: string; sync: boolean }>(`SELECT workspace_id, (sincronizado_em IS NULL OR sincronizado_em < now() - interval '1 hour') AS sync
    FROM marketing.ads_conexoes WHERE status = 'conectado' LIMIT 500`)
  let s = 0, cv = 0
  for (const e of empresas) {
    if (e.sync) { try { await sincronizar(service, e.workspace_id); s++ } catch (error) { await service('UPDATE marketing.ads_conexoes SET erro = $2 WHERE workspace_id = $1', [e.workspace_id, (error as Error).message.slice(0, 300)]) } }
    try { cv += (await enviarConversoes(service, e.workspace_id)).enviadas } catch (error) { console.error(JSON.stringify({ scope: 'marketing', code: 'CAPI_FAILED', message: (error as Error).message })) }
  }
  out.sincronizadas = s; out.conversoes = cv
  for (const [nome, fn] of [['regras', () => avaliarRegras(service)], ['publicos', () => sincronizarPublicosAuto(service)]] as const) {
    try { out[nome] = await fn() } catch (error) { out[nome] = { erro: true }; console.error(JSON.stringify({ scope: 'marketing', code: 'ADS_TICK_FAILED', part: nome, message: (error as Error).message })) }
  }
  return out
}
