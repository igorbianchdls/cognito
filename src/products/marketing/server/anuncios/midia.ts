// Criativos dos anúncios: imagens e vídeos vindos do Drive (inclui o que sai do Editor), de Vídeos (IA) ou de um link.
// Os arquivos do Drive e de Vídeos ficam em buckets privados: na tela saem por URL assinada de 1 hora; para a Meta, por
// URL assinada de 7 dias (a Meta baixa na hora de criar o anúncio). No modo simulado nada é assinado nem enviado.
import type { Person } from '@/products/crm/server/core/db'
import { MarketingError } from '../http'
import { papel, CTA_ROTULO, type AdsDeps } from './core'
import type { Modo } from './meta'

type Fonte = 'editor' | 'video' | 'drive' | 'link'
export type CriativoRow = { id: string; nome: string; tipo: 'imagem' | 'video'; origem: Fonte; ref: string | null; midia_url: string; formatos: Record<string, unknown>
  texto: string; titulo: string; link: string | null; cta: string; criado_em: string }

function storage() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return base && key ? { base, headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' } } : null
}
/** midia_url guarda "drive:<caminho>" ou "video:<caminho>" para arquivos privados; links ficam como estão. */
async function assinar(refs: string[], segundos: number) {
  const out = new Map<string, string>()
  const s = storage()
  const grupos: Record<string, string[]> = {}
  for (const r of refs) {
    if (/^https:\/\//.test(r)) { out.set(r, r); continue }
    const [b, ...p] = r.split(':'), bucket = b === 'drive' ? 'drive' : b === 'video' ? 'marketing-videos' : null
    if (bucket && p.length) (grupos[bucket] ??= []).push(p.join(':'))
  }
  if (!s) return out
  for (const [bucket, paths] of Object.entries(grupos)) {
    const r = await fetch(`${s.base}/storage/v1/object/sign/${bucket}`, { method: 'POST', headers: s.headers, body: JSON.stringify({ expiresIn: segundos, paths }), cache: 'no-store' }).catch(() => null)
    if (!r?.ok) continue
    for (const item of await r.json() as { path: string | null; signedURL: string | null }[]) {
      if (item.path && item.signedURL) out.set(`${bucket === 'drive' ? 'drive' : 'video'}:${item.path}`, `${s.base}/storage/v1${encodeURI(item.signedURL)}`)
    }
  }
  return out
}

export async function urlParaMeta(cr: Pick<CriativoRow, 'midia_url'>, modo: Modo) {
  if (modo === 'simulado' || /^https:\/\//.test(cr.midia_url)) return cr.midia_url
  const u = (await assinar([cr.midia_url], 7 * 86400)).get(cr.midia_url)
  if (!u) throw new MarketingError('Não deu para preparar o arquivo do criativo para a Meta. Tente de novo.', 503)
  return u
}

/** Arquivos que podem virar criativo: imagens e vídeos do Drive (exportações do Editor incluídas) e vídeos gerados. */
export async function fontes(quem: Person, d: AdsDeps) {
  await papel(quem, d.db)
  const drive = await d.db.service<{ id: string; name: string; kind: string; storage_path: string | null; thumb_path: string | null; created_at: string }>(`SELECT id, name, kind, storage_path, thumb_path, created_at
    FROM drive.files WHERE workspace_id = $1 AND trashed_at IS NULL AND kind IN ('image', 'video') AND storage_path IS NOT NULL ORDER BY created_at DESC LIMIT 60`, [quem.orgId]).catch(() => [])
  const [temVideos] = await d.db.service<{ ok: boolean }>(`SELECT to_regclass('marketing.video_generations') IS NOT NULL AS ok`)
  const videos = temVideos?.ok ? await d.db.service<{ id: string; prompt: string; resultado_path: string; formato: string; criado_em: string }>(`SELECT id, prompt, resultado_path, formato, criado_em FROM marketing.video_generations
    WHERE workspace_id = $1 AND status = 'pronto' AND excluido_em IS NULL ORDER BY criado_em DESC LIMIT 30`, [quem.orgId]) : []
  const urls = await assinar([...drive.map(f => 'drive:' + (f.thumb_path ?? f.storage_path)), ...videos.map(v => 'video:' + v.resultado_path)], 3600)
  return {
    drive: drive.map(f => ({ id: f.id, nome: f.name, tipo: f.kind === 'video' ? 'video' : 'imagem', previa: urls.get('drive:' + (f.thumb_path ?? f.storage_path)) ?? null, criado_em: f.created_at })),
    videos: videos.map(v => ({ id: v.id, nome: v.prompt.slice(0, 80), tipo: 'video', formato: v.formato, previa: urls.get('video:' + v.resultado_path) ?? null, criado_em: v.criado_em })),
  }
}

/** Biblioteca de criativos com o desempenho de cada um (custos só para dono e administrador). */
export async function listarCriativos(quem: Person, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const rows = await d.db.service<CriativoRow & { campanhas: number; impressoes: number; cliques: number; leads: number; compras: number; gasto: string; valor: string }>(`SELECT cr.*,
      count(DISTINCT c.id)::int AS campanhas, coalesce(sum(m.impressoes), 0)::int AS impressoes, coalesce(sum(m.cliques), 0)::int AS cliques, coalesce(sum(m.leads), 0)::int AS leads,
      coalesce(sum(m.compras), 0)::int AS compras, coalesce(sum(m.gasto), 0) AS gasto, coalesce(sum(m.valor_compras), 0) AS valor
    FROM marketing.ads_criativos cr LEFT JOIN marketing.ads_campanhas c ON c.criativo_id = cr.id LEFT JOIN marketing.ads_metricas m ON m.campanha_id = c.id
    WHERE cr.workspace_id = $1 AND cr.excluido_em IS NULL GROUP BY cr.id ORDER BY cr.criado_em DESC LIMIT 200`, [quem.orgId])
  const urls = await assinar(rows.map(r => r.midia_url), 3600)
  return {
    papel: p, ctas: CTA_ROTULO,
    criativos: rows.map(r => {
      const gasto = Number(r.gasto), valor = Number(r.valor)
      const base = { id: r.id, nome: r.nome, tipo: r.tipo, origem: r.origem, ref: r.ref, previa: urls.get(r.midia_url) ?? null, texto: r.texto, titulo: r.titulo, link: r.link, cta: r.cta,
        formatos: r.formatos, criado_em: r.criado_em, campanhas: r.campanhas, impressoes: r.impressoes, cliques: r.cliques, leads: r.leads, compras: r.compras, ctr: r.impressoes ? r.cliques / r.impressoes : null }
      return p.gerente ? { ...base, gasto, cpl: r.leads ? gasto / r.leads : null, roas: gasto ? valor / gasto : null } : base
    }),
  }
}

const https = (v: unknown) => { const s = String(v ?? '').trim(); try { const u = new URL(s); return u.protocol === 'https:' && s.length <= 1000 ? s : null } catch { return null } }

export async function salvarCriativo(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  const p = await papel(quem, d.db)
  if (!p.editar) throw new MarketingError('Seu perfil só pode visualizar.', 403, 'FORBIDDEN')
  const nome = String(e.nome ?? '').trim().slice(0, 120), texto = String(e.texto ?? '').trim().slice(0, 2000), titulo = String(e.titulo ?? '').trim().slice(0, 255)
  const origem = (['drive', 'video', 'link', 'editor'] as Fonte[]).includes(e.origem as Fonte) ? e.origem as Fonte : null
  const link = e.link ? https(e.link) : null
  const cta = String(e.cta ?? 'LEARN_MORE')
  if (!nome) throw new MarketingError('Dê um nome ao criativo.')
  if (!origem) throw new MarketingError('Escolha de onde vem a imagem ou o vídeo.')
  if (e.link && !link) throw new MarketingError('O link de destino precisa começar com https://.')
  if (!CTA_ROTULO[cta]) throw new MarketingError('Botão inválido.')
  let tipo: 'imagem' | 'video', midia: string, ref: string | null = null
  if (origem === 'link') {
    const u = https(e.midia_url)
    if (!u) throw new MarketingError('Endereço da imagem ou do vídeo precisa começar com https://.')
    midia = u; tipo = e.tipo === 'video' || /\.(mp4|mov|webm)(\?|$)/i.test(u) ? 'video' : 'imagem'
  } else if (origem === 'drive' || origem === 'editor') {
    const [f] = await d.db.service<{ id: string; kind: string; storage_path: string | null }>(`SELECT id, kind, storage_path FROM drive.files WHERE id::text = $1 AND workspace_id = $2 AND trashed_at IS NULL`, [String(e.ref ?? ''), quem.orgId]).catch(() => [])
    if (!f?.storage_path || !['image', 'video'].includes(f.kind)) throw new MarketingError('Arquivo do Drive não encontrado (precisa ser imagem ou vídeo).')
    midia = 'drive:' + f.storage_path; tipo = f.kind === 'video' ? 'video' : 'imagem'; ref = f.id
  } else {
    const [v] = await d.db.service<{ id: string; resultado_path: string }>(`SELECT id, resultado_path FROM marketing.video_generations WHERE id::text = $1 AND workspace_id = $2 AND status = 'pronto' AND excluido_em IS NULL`, [String(e.ref ?? ''), quem.orgId]).catch(() => [])
    if (!v) throw new MarketingError('Vídeo não encontrado (precisa estar pronto).')
    midia = 'video:' + v.resultado_path; tipo = 'video'; ref = v.id
  }
  const formatos = e.formatos && typeof e.formatos === 'object' && !Array.isArray(e.formatos) ? Object.fromEntries(Object.entries(e.formatos as Record<string, unknown>).filter(([k]) => ['1:1', '4:5', '9:16'].includes(k)).map(([k, v]) => [k, https(v)]).filter(([, v]) => v)) : {}
  const id = typeof e.id === 'string' && /^[0-9a-f-]{36}$/.test(e.id) ? e.id : null
  if (id) {
    const r = await d.db.service<{ id: string }>(`UPDATE marketing.ads_criativos SET nome = $3, tipo = $4, origem = $5, ref = $6, midia_url = $7, texto = $8, titulo = $9, link = $10, cta = $11, formatos = $12
      WHERE id = $1 AND workspace_id = $2 AND excluido_em IS NULL RETURNING id`, [id, quem.orgId, nome, tipo, origem, ref, midia, texto, titulo, link, cta, formatos])
    if (!r.length) throw new MarketingError('Criativo não encontrado.', 404)
    return { id }
  }
  const [r] = await d.db.service<{ id: string }>(`INSERT INTO marketing.ads_criativos (workspace_id, nome, tipo, origem, ref, midia_url, texto, titulo, link, cta, formatos, criado_por)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`, [quem.orgId, nome, tipo, origem, ref, midia, texto, titulo, link, cta, formatos, quem.userId])
  return { id: r.id }
}

export async function excluirCriativo(quem: Person, id: string, d: AdsDeps) {
  const p = await papel(quem, d.db)
  if (!p.editar) throw new MarketingError('Seu perfil só pode visualizar.', 403, 'FORBIDDEN')
  const [uso] = await d.db.service<{ n: number }>(`SELECT count(*)::int AS n FROM marketing.ads_campanhas WHERE criativo_id = $1 AND status = 'ativa'`, [id])
  if (uso?.n) throw new MarketingError('Este criativo está numa campanha ativa. Pause a campanha antes.', 409)
  const r = await d.db.service('UPDATE marketing.ads_criativos SET excluido_em = now() WHERE id = $1 AND workspace_id = $2 AND excluido_em IS NULL RETURNING 1', [id, quem.orgId])
  if (!r.length) throw new MarketingError('Criativo não encontrado.', 404)
  return { ok: true }
}

