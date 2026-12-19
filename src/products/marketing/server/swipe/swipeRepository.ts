// Swipe File (Marketing › Swipe): anúncios guardados pela equipe, em pastas. Tudo por empresa (workspace_id = organização
// do Clerk). As tabelas ficam no schema swipe e são lidas pelo servidor; quem pode ver ou mudar é conferido aqui com
// acesso.can_read / acesso.can_write (papel). Tirar um anúncio apaga o registro e os arquivos. Os arquivos vão do navegador direto ao bucket privado "swipe" por um link
// de envio assinado (vídeos passam do limite de corpo das funções) e voltam por URL assinada de 1 hora.
import { randomUUID } from 'node:crypto'
import type { Person, Query } from '@/products/crm/server/core/db'
import { MarketingError } from '../http'
import { exigeEditor, papel, type AdsDeps } from '../anuncios/core'
import { formatoDosArquivos, MSG_TIPO, problemaArquivos, problemaCampos, SWIPE_MAX_BYTES, SWIPE_MIMES } from '../../shared/swipeRegras'

export const SWIPE_BUCKET = 'swipe'
export const SWIPE_PAGE_SIZE = 48
export const SWIPE_PLATAFORMAS = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'google', 'outra'] as const
export const SWIPE_FORMATOS = ['video', 'imagem', 'carrossel'] as const
const MIMES = SWIPE_MIMES

export type SwipeMidia = { id: string; ordem: number; tipo: 'video' | 'imagem'; mime: string; url: string | null }
export type SwipeAnuncio = {
  id: string; origem: 'upload' | 'link'; plataforma: string; marca: string; titulo: string; texto: string; cta: string
  link_destino: string | null; link_origem: string | null; formato: string; iniciado_em: string | null; encerrado_em: string | null
  anotacao: string; etiquetas: string[]; criado_por: string; criado_em: string; pastas: string[]; midias: SwipeMidia[]
}

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim() : '').slice(0, max)
const opcional = (v: unknown, max: number) => texto(v, max) || null
const uuid = (v: unknown, campo: string) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new MarketingError(`${campo} inválido.`)
  return v.toLowerCase()
}
const data = (v: unknown) => {
  const s = texto(v, 10)
  if (!s) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T12:00:00Z'))) throw new MarketingError('Data inválida.')
  return s
}
const link = (v: unknown) => {
  const s = opcional(v, 2000)
  if (!s) return null
  try { const u = new URL(s); if (!['http:', 'https:'].includes(u.protocol)) throw new Error() } catch { throw new MarketingError('Link inválido: use um endereço que comece com http.') }
  return s
}
const umDe = <T extends string>(v: unknown, lista: readonly T[], padrao: T) => (lista as readonly string[]).includes(String(v)) ? v as T : padrao
const etiquetas = (v: unknown) => Array.isArray(v)
  ? [...new Set(v.map(item => texto(item, 40).toLowerCase()).filter(Boolean))].slice(0, 20)
  : []

function storage() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) throw new MarketingError('O armazenamento de arquivos não está configurado.', 503, 'STORAGE_UNAVAILABLE')
  return { base: base.replace(/\/+$/, ''), headers: { apikey: key, authorization: `Bearer ${key}` } }
}
const caminhoUrl = (caminho: string) => [SWIPE_BUCKET, ...caminho.split('/')].map(encodeURIComponent).join('/')

/** URLs assinadas (1 hora) dos arquivos, por caminho. */
async function assinar(caminhos: string[], send: typeof fetch = fetch) {
  const out = new Map<string, string>()
  if (!caminhos.length) return out
  const s = storage()
  for (let i = 0; i < caminhos.length; i += 100) {
    const r = await send(`${s.base}/storage/v1/object/sign/${SWIPE_BUCKET}`, {
      method: 'POST', headers: { ...s.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ expiresIn: 3600, paths: caminhos.slice(i, i + 100) }), cache: 'no-store',
    }).catch(() => null)
    if (!r?.ok) continue
    for (const item of await r.json() as { path: string | null; signedURL: string | null }[]) {
      if (item.path && item.signedURL) out.set(item.path, `${s.base}/storage/v1${encodeURI(item.signedURL)}`)
    }
  }
  return out
}

async function acesso(quem: Person, deps: AdsDeps, escrever: boolean) {
  const p = await papel(quem, deps.db)
  if (escrever) exigeEditor(p)
  return p
}

/** Link para o navegador enviar o arquivo direto ao bucket (vídeo ou imagem, até 500 MB). */
export async function prepararEnvio(quem: Person, body: Record<string, unknown>, deps: AdsDeps) {
  await acesso(quem, deps, true)
  const mime = texto(body.mime, 100).toLowerCase(), tamanho = Number(body.tamanho)
  if (!MIMES[mime]) throw new MarketingError(MSG_TIPO)
  if (!Number.isFinite(tamanho) || tamanho <= 0 || tamanho > SWIPE_MAX_BYTES) throw new MarketingError('O arquivo precisa ter até 500 MB.')
  const nome = texto(body.nome, 120).normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'arquivo'
  const caminho = `${quem.orgId}/${randomUUID()}/${nome}`
  const s = storage(), send = deps.send ?? fetch
  const r = await send(`${s.base}/storage/v1/object/upload/sign/${caminhoUrl(caminho)}`, {
    method: 'POST', headers: { ...s.headers, 'content-type': 'application/json' }, body: '{}', cache: 'no-store',
  }).catch(() => null)
  const assinado = r?.ok ? await r.json() as { url?: string } : null
  if (!assinado?.url?.startsWith('/object/upload/sign/')) throw new MarketingError('Não foi possível preparar o envio. Tente de novo.', 503, 'STORAGE_UNAVAILABLE')
  return { caminho, url: `${s.base}/storage/v1${assinado.url}`, tipo: MIMES[mime] }
}

/** Confere se o arquivo chegou ao bucket (o navegador pode ter desistido no meio). */
async function arquivoExiste(caminho: string, send: typeof fetch) {
  const s = storage()
  const r = await send(`${s.base}/storage/v1/object/info/authenticated/${caminhoUrl(caminho)}`, { headers: s.headers, cache: 'no-store' }).catch(() => null)
  if (r?.ok) return true
  const head = await send(`${s.base}/storage/v1/object/authenticated/${caminhoUrl(caminho)}`, { method: 'HEAD', headers: s.headers, cache: 'no-store' }).catch(() => null)
  return Boolean(head?.ok)
}

function campos(body: Record<string, unknown>) {
  const iniciado = data(body.iniciado_em), encerrado = data(body.encerrado_em)
  const problema = problemaCampos({ link_destino: texto(body.link_destino, 2000), link_origem: texto(body.link_origem, 2000), iniciado_em: iniciado, encerrado_em: encerrado })
  if (problema) throw new MarketingError(problema)
  return {
    plataforma: umDe(body.plataforma, SWIPE_PLATAFORMAS, 'outra'),
    marca: texto(body.marca, 120), titulo: texto(body.titulo, 255), texto: texto(body.texto, 5000), cta: texto(body.cta, 60),
    link_destino: link(body.link_destino), link_origem: link(body.link_origem),
    iniciado_em: iniciado, encerrado_em: encerrado, anotacao: texto(body.anotacao, 2000), etiquetas: etiquetas(body.etiquetas),
  }
}

async function conferirPastas(q: Query, ws: string, ids: unknown) {
  const lista = Array.isArray(ids) ? [...new Set(ids.map(id => uuid(id, 'Pasta')))] : []
  if (!lista.length) return []
  const rows = await q<{ id: string }>('SELECT id FROM swipe.pastas WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND excluido_em IS NULL', [ws, lista])
  if (rows.length !== lista.length) throw new MarketingError('Pasta não encontrada.', 404)
  return lista
}

/** Salva um anúncio a partir dos arquivos já enviados (uma mídia: vídeo ou imagem; várias: carrossel). */
export async function salvarAnuncio(quem: Person, body: Record<string, unknown>, deps: AdsDeps) {
  await acesso(quem, deps, true)
  const arquivos = Array.isArray(body.arquivos) ? body.arquivos as Record<string, unknown>[] : []
  if (!arquivos.length || arquivos.length > 10) throw new MarketingError('Envie de 1 a 10 arquivos do anúncio.')
  const midias = arquivos.map((a, ordem) => {
    const caminho = texto(a.caminho, 500), mime = texto(a.mime, 100).toLowerCase()
    if (!caminho.startsWith(quem.orgId + '/') || caminho.includes('..') || !MIMES[mime]) throw new MarketingError('Arquivo inválido.')
    return { caminho, mime, tipo: MIMES[mime], ordem, tamanho: Number(a.tamanho) > 0 ? Math.round(Number(a.tamanho)) : null }
  })
  const problema = problemaArquivos(midias.map(m => ({ type: m.mime, size: m.tamanho ?? 1 })))
  if (problema) throw new MarketingError(problema)
  const send = deps.send ?? fetch
  for (const m of midias) if (!(await arquivoExiste(m.caminho, send))) throw new MarketingError('O envio do arquivo não terminou. Envie de novo.', 409, 'ARQUIVO_AUSENTE')
  const c = campos(body)
  const formato = formatoDosArquivos(midias.map(m => m.tipo))
  const id = await (async () => {
    const q = deps.db.service
    const pastas = await conferirPastas(q, quem.orgId, body.pastas)
    const [row] = await q<{ id: string }>(
      `INSERT INTO swipe.anuncios (workspace_id, origem, plataforma, marca, titulo, texto, cta, link_destino, link_origem, formato,
         iniciado_em, encerrado_em, anotacao, etiquetas, criado_por)
       VALUES ($1, 'upload', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [quem.orgId, c.plataforma, c.marca, c.titulo, c.texto, c.cta, c.link_destino, c.link_origem, formato, c.iniciado_em, c.encerrado_em, c.anotacao, c.etiquetas, quem.userId])
    for (const m of midias) {
      await q('INSERT INTO swipe.midias (workspace_id, anuncio_id, ordem, tipo, caminho, tamanho_bytes, mime) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [quem.orgId, row.id, m.ordem, m.tipo, m.caminho, m.tamanho, m.mime])
    }
    for (const pasta of pastas) await q('INSERT INTO swipe.salvos (workspace_id, anuncio_id, pasta_id, salvo_por) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [quem.orgId, row.id, pasta, quem.userId])
    return row.id
  })()
  return { id }
}

type Filtros = { pasta?: string; autor?: string; formato?: string; plataforma?: string; marca?: string; busca?: string; de?: string; ate?: string; pagina?: number }

/** A grade: anúncios com a primeira mídia (URL assinada), mais as pastas com a contagem, as marcas e o total. */
export async function listarSwipe(quem: Person, filtros: Filtros, deps: AdsDeps) {
  const p = await acesso(quem, deps, false)
  const q = deps.db.service, ws = quem.orgId
  const where = ['a.workspace_id = $1', 'a.excluido_em IS NULL'], params: unknown[] = [ws]
  if (filtros.pasta) { params.push(uuid(filtros.pasta, 'Pasta')); where.push(`EXISTS (SELECT 1 FROM swipe.salvos s WHERE s.anuncio_id = a.id AND s.pasta_id = $${params.length})`) }
  if (filtros.autor === 'meus') { params.push(quem.userId); where.push(`a.criado_por = $${params.length}`) }
  if (filtros.autor === 'equipe') { params.push(quem.userId); where.push(`a.criado_por <> $${params.length}`) }
  if (filtros.formato && (SWIPE_FORMATOS as readonly string[]).includes(filtros.formato)) { params.push(filtros.formato); where.push(`a.formato = $${params.length}`) }
  if (filtros.plataforma && (SWIPE_PLATAFORMAS as readonly string[]).includes(filtros.plataforma)) { params.push(filtros.plataforma); where.push(`a.plataforma = $${params.length}`) }
  if (filtros.marca) { params.push(texto(filtros.marca, 120)); where.push(`a.marca = $${params.length}`) }
  if (filtros.busca) {
    params.push(`%${texto(filtros.busca, 100).replace(/[%_\\]/g, m => '\\' + m)}%`)
    where.push(`(a.marca ILIKE $${params.length} OR a.titulo ILIKE $${params.length} OR a.texto ILIKE $${params.length} OR a.anotacao ILIKE $${params.length} OR array_to_string(a.etiquetas, ' ') ILIKE $${params.length})`)
  }
  if (filtros.de) { params.push(data(filtros.de)); where.push(`a.criado_em >= $${params.length}::date`) }
  if (filtros.ate) { params.push(data(filtros.ate)); where.push(`a.criado_em < $${params.length}::date + 1`) }
  const pagina = Math.max(1, Math.floor(filtros.pagina || 1))
  const [{ total }] = await q<{ total: number }>(`SELECT count(*)::int AS total FROM swipe.anuncios a WHERE ${where.join(' AND ')}`, params)
  type MidiaRaw = { id: string; ordem: number; tipo: 'video' | 'imagem'; mime: string; caminho: string }
  const rows = await q<Omit<SwipeAnuncio, 'midias'> & { midias_raw: MidiaRaw[] }>(
    `SELECT a.id, a.origem, a.plataforma, a.marca, a.titulo, a.texto, a.cta, a.link_destino, a.link_origem, a.formato,
       a.iniciado_em::text, a.encerrado_em::text, a.anotacao, a.etiquetas, a.criado_por, a.criado_em,
       coalesce((SELECT array_agg(s.pasta_id::text) FROM swipe.salvos s WHERE s.anuncio_id = a.id), '{}') AS pastas,
       coalesce((SELECT json_agg(json_build_object('id', x.id, 'ordem', x.ordem, 'tipo', x.tipo, 'mime', x.mime, 'caminho', x.caminho) ORDER BY x.ordem)
         FROM swipe.midias x WHERE x.anuncio_id = a.id), '[]'::json) AS midias_raw
     FROM swipe.anuncios a
     WHERE ${where.join(' AND ')}
     ORDER BY a.criado_em DESC, a.id
     LIMIT ${SWIPE_PAGE_SIZE} OFFSET ${(pagina - 1) * SWIPE_PAGE_SIZE}`, params)
  const urls = await assinar(rows.flatMap(r => r.midias_raw.map(m => m.caminho)), deps.send)
  const pastas = await q<{ id: string; nome: string; total: number }>(
    `SELECT p.id, p.nome, (SELECT count(*)::int FROM swipe.salvos s JOIN swipe.anuncios a ON a.id = s.anuncio_id AND a.excluido_em IS NULL WHERE s.pasta_id = p.id) AS total
     FROM swipe.pastas p WHERE p.workspace_id = $1 AND p.excluido_em IS NULL ORDER BY lower(p.nome)`, [ws])
  const marcas = (await q<{ marca: string }>(`SELECT DISTINCT marca FROM swipe.anuncios WHERE workspace_id = $1 AND excluido_em IS NULL AND marca <> '' ORDER BY marca LIMIT 300`, [ws])).map(r => r.marca)
  return {
    anuncios: rows.map(({ midias_raw, ...a }) => ({
      ...a, qtd_midias: midias_raw.length,
      midias: midias_raw.map(({ caminho, ...m }) => ({ ...m, url: urls.get(caminho) ?? null })),
    })),
    total, pagina, por_pagina: SWIPE_PAGE_SIZE, pastas, marcas, pode_editar: p.editar,
  }
}

/** Um anúncio com todas as mídias. */
export async function obterAnuncio(quem: Person, id: string, deps: AdsDeps): Promise<SwipeAnuncio> {
  await acesso(quem, deps, false)
  const q = deps.db.service
  const [a] = await q<Omit<SwipeAnuncio, 'midias'>>(
    `SELECT a.id, a.origem, a.plataforma, a.marca, a.titulo, a.texto, a.cta, a.link_destino, a.link_origem, a.formato,
       a.iniciado_em::text, a.encerrado_em::text, a.anotacao, a.etiquetas, a.criado_por, a.criado_em,
       coalesce((SELECT array_agg(s.pasta_id::text) FROM swipe.salvos s WHERE s.anuncio_id = a.id), '{}') AS pastas
     FROM swipe.anuncios a WHERE a.workspace_id = $1 AND a.id = $2 AND a.excluido_em IS NULL`, [quem.orgId, uuid(id, 'Anúncio')])
  if (!a) throw new MarketingError('Anúncio não encontrado.', 404)
  const midias = await q<{ id: string; ordem: number; tipo: 'video' | 'imagem'; mime: string; caminho: string }>(
    'SELECT id, ordem, tipo, mime, caminho FROM swipe.midias WHERE anuncio_id = $1 ORDER BY ordem', [a.id])
  const urls = await assinar(midias.map(m => m.caminho), deps.send)
  return { ...a, midias: midias.map(({ caminho, ...m }) => ({ ...m, url: urls.get(caminho) ?? null })) }
}

/** Altera os dados e as pastas de um anúncio. */
export async function atualizarAnuncio(quem: Person, id: string, body: Record<string, unknown>, deps: AdsDeps) {
  await acesso(quem, deps, true)
  const anuncio = uuid(id, 'Anúncio'), c = campos(body)
  await (async () => {
    const q = deps.db.service
    const pastas = 'pastas' in body ? await conferirPastas(q, quem.orgId, body.pastas) : null
    const rows = await q(`UPDATE swipe.anuncios SET plataforma = $3, marca = $4, titulo = $5, texto = $6, cta = $7, link_destino = $8, link_origem = $9,
         iniciado_em = $10, encerrado_em = $11, anotacao = $12, etiquetas = $13, atualizado_em = now()
       WHERE workspace_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id`,
    [quem.orgId, anuncio, c.plataforma, c.marca, c.titulo, c.texto, c.cta, c.link_destino, c.link_origem, c.iniciado_em, c.encerrado_em, c.anotacao, c.etiquetas])
    if (!rows.length) throw new MarketingError('Anúncio não encontrado.', 404)
    if (pastas) {
      await q('DELETE FROM swipe.salvos WHERE anuncio_id = $1 AND NOT (pasta_id = ANY($2::uuid[]))', [anuncio, pastas])
      for (const pasta of pastas) await q('INSERT INTO swipe.salvos (workspace_id, anuncio_id, pasta_id, salvo_por) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [quem.orgId, anuncio, pasta, quem.userId])
    }
  })()
  return obterAnuncio(quem, anuncio, deps)
}

/** Tira o anúncio do Swipe File: apaga os arquivos do armazenamento e o registro (com as mídias e as pastas). */
export async function excluirAnuncio(quem: Person, id: string, deps: AdsDeps) {
  await acesso(quem, deps, true)
  const q = deps.db.service, anuncio = uuid(id, 'Anúncio')
  const arquivos = (await q<{ caminho: string }>(
    'SELECT m.caminho FROM swipe.midias m JOIN swipe.anuncios a ON a.id = m.anuncio_id WHERE a.workspace_id = $1 AND a.id = $2', [quem.orgId, anuncio])).map(r => r.caminho)
  const rows = await q('DELETE FROM swipe.anuncios WHERE workspace_id = $1 AND id = $2 RETURNING id', [quem.orgId, anuncio])
  if (!rows.length) throw new MarketingError('Anúncio não encontrado.', 404)
  if (arquivos.length) {
    // Falha ao apagar o arquivo não desfaz a exclusão: o registro já saiu e o arquivo fica sem uso no bucket.
    const s = storage()
    await (deps.send ?? fetch)(`${s.base}/storage/v1/object/${SWIPE_BUCKET}`, {
      method: 'DELETE', headers: { ...s.headers, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: arquivos }), cache: 'no-store',
    }).catch(() => null)
  }
  return { ok: true }
}

/** Cria, renomeia ou exclui uma pasta (acao: criar | renomear | excluir). */
export async function salvarPasta(quem: Person, body: Record<string, unknown>, deps: AdsDeps) {
  await acesso(quem, deps, true)
  const q = deps.db.service, acao = texto(body.acao, 20)
  const nome = texto(body.nome, 80)
  try {
    if (acao === 'criar') {
      if (!nome) throw new MarketingError('Dê um nome para a pasta.')
      const [row] = await q<{ id: string; nome: string }>('INSERT INTO swipe.pastas (workspace_id, nome, criado_por) VALUES ($1, $2, $3) RETURNING id, nome', [quem.orgId, nome, quem.userId])
      return row
    }
    const id = uuid(body.id, 'Pasta')
    if (acao === 'renomear') {
      if (!nome) throw new MarketingError('Dê um nome para a pasta.')
      const [row] = await q<{ id: string; nome: string }>('UPDATE swipe.pastas SET nome = $3 WHERE workspace_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id, nome', [quem.orgId, id, nome])
      if (!row) throw new MarketingError('Pasta não encontrada.', 404)
      return row
    }
    if (acao === 'excluir') {
      // Os anúncios continuam no Swipe File; só deixam de estar nesta pasta.
      const [row] = await q<{ id: string }>('UPDATE swipe.pastas SET excluido_em = now() WHERE workspace_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id', [quem.orgId, id])
      if (!row) throw new MarketingError('Pasta não encontrada.', 404)
      await q('DELETE FROM swipe.salvos WHERE pasta_id = $1', [id])
      return { ok: true }
    }
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new MarketingError('Já existe uma pasta com esse nome.', 409, 'PASTA_DUPLICADA')
    throw error
  }
  throw new MarketingError('Ação inválida.')
}

/** Apaga do bucket os arquivos da empresa que não pertencem a nenhum anúncio. Só dono ou administrador. */
export async function limparArquivosSoltos(quem: Person, deps: AdsDeps) {
  const p = await acesso(quem, deps, true)
  if (!p.gerente) throw new MarketingError('Só dono ou administrador pode limpar o armazenamento.', 403, 'FORBIDDEN')
  const s = storage(), send = deps.send ?? fetch
  // Envio que acabou de começar não é apagado: só arquivos com mais de 1 hora.
  const limite = Date.now() - 3600_000
  const usados = new Set((await deps.db.service<{ caminho: string }>('SELECT caminho FROM swipe.midias WHERE workspace_id = $1', [quem.orgId])).map(r => r.caminho))
  const soltos: string[] = []
  const pastas = await listar(s, send, `${quem.orgId}/`)
  for (const pasta of pastas.filter(item => !item.id)) {
    for (const arquivo of await listar(s, send, `${quem.orgId}/${pasta.name}/`)) {
      const caminho = `${quem.orgId}/${pasta.name}/${arquivo.name}`
      if (arquivo.id && !usados.has(caminho) && Date.parse(arquivo.created_at ?? '') < limite) soltos.push(caminho)
    }
  }
  for (let i = 0; i < soltos.length; i += 100) {
    await send(`${s.base}/storage/v1/object/${SWIPE_BUCKET}`, { method: 'DELETE', headers: { ...s.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: soltos.slice(i, i + 100) }), cache: 'no-store' })
  }
  return { apagados: soltos.length }
}

async function listar(s: ReturnType<typeof storage>, send: typeof fetch, prefixo: string) {
  const r = await send(`${s.base}/storage/v1/object/list/${SWIPE_BUCKET}`, { method: 'POST', headers: { ...s.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ prefix: prefixo, limit: 1000, offset: 0 }), cache: 'no-store' })
  if (!r.ok) throw new MarketingError('Não foi possível ler o armazenamento.', 503, 'STORAGE_UNAVAILABLE')
  return await r.json() as { name: string; id: string | null; created_at?: string }[]
}
