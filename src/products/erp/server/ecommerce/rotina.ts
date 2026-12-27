// A cada minuto, para cada loja conectada: busca pedidos novos, leva cada um até a venda, envia nota e rastreio, e
// atualiza estoque e preço nos anúncios. O que não couber no tempo continua no minuto seguinte.
import { runQuery } from '@/lib/postgres'
import { runWithErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { normalizeTimeZone } from '@/products/erp/shared/businessDate'
import { companyOwners } from '../automacoes/automationSchedule'
import { enviarMudancas, lerAnunciosDoCanal, relerAnuncio } from './anuncios'
import { comAcesso, lerCanal, marcarErroCanal, type Canal } from './canais'
import { conectorDe } from './canais/registro'
import { ErroCanal } from './canais/tipos'
import { esperaMs, mensagemDe } from './falhas'
import { buscarTaxas, pedidosParaProcessar, processarPedido, receberPedido } from './pedidos'

export const LOJAS_NA_HORA_SQL = "SELECT id::text, empresa_id::text FROM erp.canais_venda WHERE situacao = 'conectado' AND proxima_rotina_em <= now() ORDER BY proxima_rotina_em LIMIT 50"

export async function rodarLojas(lojas: { id: string; empresa_id: string }[], tempoMs = 25_000) {
  if (!lojas.length) return { lojas: 0 }
  const ate = Date.now() + tempoMs, donos = new Map((await companyOwners([...new Set(lojas.map(l => Number(l.empresa_id)))])).map(d => [Number(d.empresa_id), d]))
  let feitas = 0
  for (const l of lojas) {
    if (Date.now() >= ate) break
    const empresa = Number(l.empresa_id), dono = donos.get(empresa)
    if (!dono) continue
    try {
      await runWithErpDatabaseContext({ tenantId: empresa, userId: Number(dono.actor_id), timeZone: normalizeTimeZone(dono.fuso_horario) }, () => rodarLoja(empresa, Number(dono.actor_id), Number(l.id), ate))
      feitas++
    } catch (e) { console.error(JSON.stringify({ scope: 'erp.ecommerce.rotina', empresa, canal: l.id, message: (e as Error).message?.slice(0, 300) })) }
  }
  return { lojas: feitas }
}

/** A rotina de uma loja, já no contexto da empresa. */
export async function rodarLoja(empresa: number, pessoa: number, id: number, ate: number) {
  // Reserva a loja por alguns minutos: duas execuções ao mesmo tempo não repetem o trabalho.
  const minha = await runQuery("UPDATE erp.canais_venda SET proxima_rotina_em = now() + interval '3 minutes' WHERE empresa_id = $1 AND id = $2 AND situacao = 'conectado' AND proxima_rotina_em <= now() RETURNING id", [empresa, id])
  if (!minha.length) return
  let esperar = 60_000, erro: string | null = null
  try {
    const canal = await lerCanal(empresa, id)
    await buscarPedidos(empresa, canal)
    await atenderAvisos(empresa, canal, ate)
    for (const p of await pedidosParaProcessar(empresa, canal)) { if (Date.now() >= ate) break; await processarPedido(empresa, pessoa, canal, p) }
    // O estoque vai antes da leitura dos anúncios: numa loja grande, a leitura ocupa vários minutos.
    if (Date.now() < ate) await enviarMudancas(empresa, canal, ate)
    if (Date.now() < ate) await buscarTaxas(empresa, canal, ate)
    if (Date.now() < ate) await lerAnunciosDoCanal(empresa, canal, ate)
  } catch (e) {
    erro = mensagemDe(e)
    if (e instanceof ErroCanal && e.tipo === 'reconectar') { await marcarErroCanal(empresa, id, erro, true); return }
    esperar = Math.max(2 * 60_000, e instanceof ErroCanal && e.esperarMs ? e.esperarMs : 0)
  }
  await runQuery('UPDATE erp.canais_venda SET proxima_rotina_em = now() + make_interval(secs => $3), ultima_rotina_em = now(), erro = $4 WHERE empresa_id = $1 AND id = $2', [empresa, id, esperar / 1000, erro])
}

/** O que mudou desde a última busca vira aviso na mesma fila dos webhooks: nada se perde se o canal falhar no meio. */
async function buscarPedidos(empresa: number, canal: Canal) {
  const conector = conectorDe(canal.plataforma)
  // Com avisos, a busca é a rede de segurança (10 minutos); sem avisos, é o caminho principal.
  const [l] = await runQuery<{ de: Date }>('SELECT pedidos_lidos_ate AS de FROM erp.canais_venda WHERE empresa_id = $1 AND id = $2 AND pedidos_lidos_ate < now() - make_interval(mins => $3)', [empresa, canal.id, conector.buscaMin ?? (conector.lerAviso ? 10 : 2)])
  if (!l) return
  const de = new Date(new Date(l.de).getTime() - 5 * 60_000)
  // Até 7 dias por vez (limite de alguns canais); se voltar gente demais, o período diminui até caber.
  let ate = new Date(Math.min(Date.now(), de.getTime() + 7 * 24 * 3600_000))
  for (let i = 0; i < 6; i++) {
    const r = await comAcesso(empresa, canal, a => conector.pedidosAlterados(a, de, ate))
    if (r.truncado && ate.getTime() - de.getTime() > 20 * 60_000 && i < 5) { ate = new Date(de.getTime() + (ate.getTime() - de.getTime()) / 4); continue }
    if (r.ids.length) await runQuery(`INSERT INTO erp.canais_avisos (empresa_id, canal_id, assunto, recurso) SELECT $1, $2, 'pedido', x FROM (SELECT DISTINCT unnest($3::text[]) AS x) y
      ON CONFLICT (canal_id, assunto, recurso) WHERE processado_em IS NULL DO UPDATE SET proxima_tentativa_em = now(), criado_em = clock_timestamp()`, [empresa, canal.id, r.ids])
    await runQuery('UPDATE erp.canais_venda SET pedidos_lidos_ate = $3 WHERE empresa_id = $1 AND id = $2', [empresa, canal.id, ate])
    return
  }
}

async function atenderAvisos(empresa: number, canal: Canal, ate: number) {
  await runQuery("DELETE FROM erp.canais_avisos WHERE empresa_id = $1 AND canal_id = $2 AND processado_em < now() - interval '7 days'", [empresa, canal.id])
  const avisos = await runQuery<{ id: string; assunto: string; recurso: string; tentativas: number; criado: string }>(`SELECT id::text, assunto, recurso, tentativas, criado_em::text AS criado FROM erp.canais_avisos
    WHERE empresa_id = $1 AND canal_id = $2 AND processado_em IS NULL AND proxima_tentativa_em <= now() ORDER BY assunto = 'pedido' DESC, id LIMIT 200`, [empresa, canal.id])
  for (const a of avisos) {
    if (Date.now() >= ate) return
    try {
      if (a.assunto === 'desconectado') throw new ErroCanal('A loja removeu a autorização do Otto. Conecte de novo.', 'reconectar')
      if (a.assunto === 'pedido') await receberPedido(empresa, canal, a.recurso)
      else await relerAnuncio(empresa, canal, a.recurso)
      // Se chegou outro aviso igual enquanto isso, a linha continua pendente.
      await runQuery('UPDATE erp.canais_avisos SET processado_em = now(), erro = NULL WHERE empresa_id = $1 AND id = $2 AND criado_em = $3::timestamptz', [empresa, a.id, a.criado])
    } catch (e) {
      if (a.assunto === 'desconectado') await runQuery('UPDATE erp.canais_avisos SET processado_em = now() WHERE empresa_id = $1 AND id = $2', [empresa, a.id])
      if (e instanceof ErroCanal && (e.tipo === 'reconectar' || e.status === 429)) throw e
      // Depois de 8 tentativas (cerca de um dia) desiste: a linha fica com o erro.
      await runQuery('UPDATE erp.canais_avisos SET tentativas = tentativas + 1, erro = $3, proxima_tentativa_em = now() + make_interval(secs => $4), processado_em = CASE WHEN tentativas >= 7 THEN now() END WHERE empresa_id = $1 AND id = $2',
        [empresa, a.id, mensagemDe(e), esperaMs(a.tentativas, e) / 1000])
    }
  }
}

/** O que a empresa precisa resolver nas lojas, para o sino de donos e administradores (uma vez por dia). */
export const PROBLEMAS_LOJAS_SQL = `SELECT e.clerk_organization_id AS ws, c.id::text AS canal, c.nome, c.situacao, (SELECT count(*)::int FROM erp.canais_pedidos p WHERE p.empresa_id = c.empresa_id AND p.canal_id = c.id AND ((p.erro IS NOT NULL AND p.tentativas > 1) OR p.aviso IS NOT NULL)) AS pedidos
  FROM erp.canais_venda c JOIN shared.empresas e ON e.id = c.empresa_id AND e.status = 'active' WHERE e.clerk_organization_id IS NOT NULL AND c.situacao IN ('conectado', 'reconectar')
    AND (c.situacao = 'reconectar' OR EXISTS (SELECT 1 FROM erp.canais_pedidos p WHERE p.empresa_id = c.empresa_id AND p.canal_id = c.id AND ((p.erro IS NOT NULL AND p.tentativas > 1) OR p.aviso IS NOT NULL)))`
export function problemasDasLojas(linhas: { ws: string; canal: string; nome: string; situacao: string; pedidos: number }[], hoje = new Date().toISOString().slice(0, 10)) {
  return linhas.flatMap(l => [
    ...(l.situacao === 'reconectar' ? [{ ws: l.ws, chave: `loja:reconectar:${l.canal}:${hoje}`, link: '/erp/ecommerce/lojas', texto: `A loja "${l.nome}" parou de sincronizar pedidos e estoque. Conecte de novo em Ecommerce › Lojas.` }] : []),
    ...(l.pedidos ? [{ ws: l.ws, chave: `loja:pedidos:${l.canal}:${hoje}`, link: '/erp/ecommerce/pedidos-loja', texto: `${l.pedidos === 1 ? '1 pedido' : `${l.pedidos} pedidos`} da loja "${l.nome}" ${l.pedidos === 1 ? 'precisa' : 'precisam'} de atenção. Veja o motivo em Ecommerce › Pedidos.` }] : []),
  ])
}
