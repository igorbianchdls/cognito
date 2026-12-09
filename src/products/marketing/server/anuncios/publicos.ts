// Públicos de anúncio: um público do CRM vira público personalizado na Meta (e-mail e telefone em SHA-256, nunca em
// claro), e dele sai um público semelhante. Os personalizados com sincronização automática recebem os contatos novos
// do público do CRM a cada volta do relógio. Quem pediu para sair de qualquer canal fica de fora.
import type { Person, Query } from '@/products/crm/server/core/db'
import { compileSegment } from '@/products/crm/server/contatos/segments'
import { parseRules } from '@/products/crm/shared/segments'
import { UUID } from '@/products/crm/server/core/http'
import { MarketingError } from '../http'
import { hashEmail, hashTelefone } from './meta'
import { clienteDaEmpresa, exigeEditor, exigeGerente, papel, registrar, type AdsDeps } from './core'

type PublicoRow = { id: string; workspace_id: string; nome: string; tipo: 'personalizado' | 'semelhante'; segmento_id: string | null; base_id: string | null; pais: string; percentual: number | null
  meta_id: string | null; enviados: number; tamanho: number | null; auto_sync: boolean; status: string; erro: string | null; sincronizado_em: string | null; criado_em: string }

/** Linhas [email, telefone] em hash dos contatos do público do CRM (no máximo 50 mil por envio). */
async function linhasDoSegmento(service: Query, ws: string, segmentoId: string) {
  const [s] = await service<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [segmentoId, ws])
  if (!s) throw new MarketingError('Público do CRM não encontrado.', 404)
  const params: unknown[] = [ws]
  const where = compileSegment(parseRules(s.rules), params)
  const rows = await service<{ email: string | null; phone: string | null }>(`SELECT c.email, c.phone FROM crm.contacts c WHERE c.workspace_id = $1 AND ${where}
    AND (c.email IS NOT NULL OR c.phone IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM crm.optouts o WHERE o.contact_id = c.id) LIMIT 50000`, params)
  return rows.map(r => [hashEmail(r.email), hashTelefone(r.phone)] as [string, string]).filter(([e, t]) => e || t)
}

export async function listarPublicos(quem: Person, d: AdsDeps) {
  await papel(quem, d.db)
  const publicos = await d.db.service<PublicoRow & { segmento_nome: string | null; base_nome: string | null }>(`SELECT p.*, s.name AS segmento_nome, b.nome AS base_nome FROM marketing.ads_publicos p
    LEFT JOIN crm.segments s ON s.id = p.segmento_id LEFT JOIN marketing.ads_publicos b ON b.id = p.base_id WHERE p.workspace_id = $1 ORDER BY p.criado_em DESC`, [quem.orgId])
  const segmentos = await d.db.service<{ id: string; name: string }>('SELECT id, name FROM crm.segments WHERE workspace_id = $1 ORDER BY name LIMIT 500', [quem.orgId])
  return { publicos: publicos.map(p => ({ id: p.id, nome: p.nome, tipo: p.tipo, segmento: p.segmento_id ? { id: p.segmento_id, nome: p.segmento_nome } : null, base: p.base_id ? { id: p.base_id, nome: p.base_nome } : null,
    percentual: p.percentual, meta_id: p.meta_id, enviados: p.enviados, tamanho: p.tamanho, auto_sync: p.auto_sync, status: p.status, erro: p.erro, sincronizado_em: p.sincronizado_em })),
    segmentos: segmentos.map(s => ({ id: s.id, nome: s.name })) }
}

/** POST { tipo: personalizado, nome, segmento_id, auto_sync } | { tipo: semelhante, nome, base_id, percentual }. */
export async function criarPublico(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  const p = await papel(quem, d.db); exigeEditor(p)
  const nome = String(e.nome ?? '').trim().slice(0, 120)
  if (!nome) throw new MarketingError('Dê um nome ao público.')
  const ws = quem.orgId
  const { c, meta } = await clienteDaEmpresa(d.db.service, ws, d.send)
  if (e.tipo === 'semelhante') {
    const base = String(e.base_id ?? ''), pct = Math.round(Number(e.percentual ?? 1))
    if (!UUID.test(base)) throw new MarketingError('Escolha o público de origem.')
    if (!(pct >= 1 && pct <= 10)) throw new MarketingError('O tamanho vai de 1% a 10% da população.')
    const [b] = await d.db.service<PublicoRow>(`SELECT * FROM marketing.ads_publicos WHERE id = $1 AND workspace_id = $2 AND tipo = 'personalizado'`, [base, ws])
    if (!b?.meta_id) throw new MarketingError('O público de origem ainda não está pronto na Meta.', 409)
    if (b.enviados < 100) throw new MarketingError('A Meta pede pelo menos 100 pessoas no público de origem para criar um semelhante.', 409)
    const metaId = await meta.criarSemelhante(c.conta_id!, b.meta_id, nome, 'BR', pct)
    const [r] = await d.db.service<{ id: string }>(`INSERT INTO marketing.ads_publicos (workspace_id, nome, tipo, base_id, percentual, meta_id, status, auto_sync, criado_por, sincronizado_em)
      VALUES ($1, $2, 'semelhante', $3, $4, $5, 'pronto', false, $6, now()) RETURNING id`, [ws, nome, base, pct, metaId, quem.userId])
    await registrar(d.db.service, ws, quem.userId, 'publico_semelhante', { publico: r.id, nome, percentual: pct })
    return { id: r.id }
  }
  const seg = String(e.segmento_id ?? '')
  if (!UUID.test(seg)) throw new MarketingError('Escolha o público do CRM.')
  const linhas = await linhasDoSegmento(d.db.service, ws, seg)
  if (!linhas.length) throw new MarketingError('Esse público do CRM não tem ninguém com e-mail ou telefone (ou todos pediram para sair).', 409)
  const [r] = await d.db.service<{ id: string }>(`INSERT INTO marketing.ads_publicos (workspace_id, nome, tipo, segmento_id, auto_sync, criado_por) VALUES ($1, $2, 'personalizado', $3, $4, $5) RETURNING id`,
    [ws, nome, seg, e.auto_sync !== false, quem.userId])
  try {
    const metaId = await meta.criarPublico(c.conta_id!, nome)
    const n = await meta.enviarUsuarios(metaId, linhas)
    await d.db.service(`UPDATE marketing.ads_publicos SET meta_id = $2, enviados = $3, status = 'pronto', sincronizado_em = now() WHERE id = $1`, [r.id, metaId, n])
  } catch (error) {
    await d.db.service(`UPDATE marketing.ads_publicos SET status = 'erro', erro = $2 WHERE id = $1`, [r.id, (error as Error).message.slice(0, 300)])
    throw error
  }
  await registrar(d.db.service, ws, quem.userId, 'publico_criado', { publico: r.id, nome, pessoas: linhas.length })
  return { id: r.id, enviados: linhas.length }
}

export async function alterarPublico(quem: Person, id: string, e: Record<string, unknown>, d: AdsDeps) {
  const p = await papel(quem, d.db)
  if (!UUID.test(id)) throw new MarketingError('Público inválido.')
  if (e.acao === 'excluir') {
    exigeGerente(p)
    const [usa] = await d.db.service(`SELECT 1 FROM marketing.ads_campanhas WHERE workspace_id = $1 AND status IN ('ativa', 'em_revisao') AND (publico->'publicos' ? $2 OR publico->'excluir' ? $2) LIMIT 1`, [quem.orgId, id])
    if (usa) throw new MarketingError('Esse público está numa campanha ativa. Pause a campanha antes.', 409)
    await d.db.service('DELETE FROM marketing.ads_publicos WHERE id = $1 AND workspace_id = $2', [id, quem.orgId])
    return { ok: true }
  }
  exigeEditor(p)
  if (e.acao === 'sincronizar') return { enviados: await sincronizarPublico(d.db.service, quem.orgId, id, d.send) }
  if (typeof e.auto_sync === 'boolean') { await d.db.service('UPDATE marketing.ads_publicos SET auto_sync = $3 WHERE id = $1 AND workspace_id = $2', [id, quem.orgId, e.auto_sync]); return { ok: true } }
  throw new MarketingError('Nada para alterar.')
}

/** Envia de novo os contatos do público do CRM (a Meta ignora quem já estava). */
async function sincronizarPublico(service: Query, ws: string, id: string, send?: typeof fetch) {
  const [pb] = await service<PublicoRow>(`SELECT * FROM marketing.ads_publicos WHERE id = $1 AND workspace_id = $2`, [id, ws])
  if (!pb || pb.tipo !== 'personalizado' || !pb.meta_id || !pb.segmento_id) throw new MarketingError('Só públicos personalizados prontos sincronizam.', 409)
  const { meta } = await clienteDaEmpresa(service, ws, send)
  const linhas = await linhasDoSegmento(service, ws, pb.segmento_id)
  const n = linhas.length ? await meta.enviarUsuarios(pb.meta_id, linhas) : 0
  const tamanho = await meta.tamanhoPublico(pb.meta_id).catch(() => null)
  await service(`UPDATE marketing.ads_publicos SET enviados = $2, tamanho = coalesce($3, tamanho), sincronizado_em = now(), status = 'pronto', erro = NULL WHERE id = $1`, [id, n, tamanho])
  return n
}

/** Relógio: públicos com sincronização automática, uma vez por dia. */
export async function sincronizarPublicosAuto(service: Query) {
  const due = await service<{ id: string; workspace_id: string }>(`SELECT p.id, p.workspace_id FROM marketing.ads_publicos p JOIN marketing.ads_conexoes c ON c.workspace_id = p.workspace_id AND c.status = 'conectado'
    WHERE p.auto_sync AND p.tipo = 'personalizado' AND p.meta_id IS NOT NULL AND (p.sincronizado_em IS NULL OR p.sincronizado_em < now() - interval '1 day') ORDER BY p.sincronizado_em NULLS FIRST LIMIT 20`)
  let n = 0
  for (const x of due) {
    try { await sincronizarPublico(service, x.workspace_id, x.id); n++ } catch (error) {
      await service(`UPDATE marketing.ads_publicos SET erro = $2, sincronizado_em = now() WHERE id = $1`, [x.id, (error as Error).message.slice(0, 300)])
    }
  }
  return { publicos: n }
}
