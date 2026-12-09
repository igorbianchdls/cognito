// Gerenciador de anúncios: conexão com a Meta, limite de gasto da empresa, campanhas (lista, sincronização, pausar,
// ativar, orçamento) e criação em duas etapas. Quem gasta dinheiro (criar, ativar, aumentar orçamento, limite) é só
// dono ou administrador; custos também só eles veem. Pausar pode quem edita (pausar nunca gasta).
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Db, Person, Query } from '@/products/crm/server/core/db'
import { seal, unseal } from '@/products/crm/server/core/crypto'
import { MarketingError } from '../http'
import { metaReal, metaSimulado, modoAtual, trocarCodigo, urlLogin, type MetaAds, type Modo, type NovaCampanha, type Objetivo, type Opcoes, type Posicionamentos, type Publico } from './meta'

export type AdsDeps = { db: Db; send?: typeof fetch; now?: () => Date }
export type Papel = { papel: string | null; editar: boolean; gerente: boolean }
type Conexao = { workspace_id: string; modo: Modo; status: 'pendente' | 'conectado' | 'erro'; meta_usuario: string | null; opcoes: Partial<Opcoes>; conta_id: string | null; conta_nome: string | null; moeda: string
  pagina_id: string | null; pagina_nome: string | null; instagram_id: string | null; instagram_nome: string | null; pixel_id: string | null; limite_diario: string | null
  conectado_por: string | null; conectado_em: string | null; sincronizado_em: string | null; erro: string | null }

// Os testes trocam o cliente da Meta por um falso.
let fabrica: ((modo: Modo, token: string | null, send?: typeof fetch) => MetaAds) | null = null
export function registrarMetaFalso(f: typeof fabrica) { fabrica = f }
function cliente(modo: Modo, token: string | null, send?: typeof fetch): MetaAds {
  if (fabrica) return fabrica(modo, token, send)
  if (modo === 'real') { if (!token) throw new MarketingError('Conecte a conta da Meta de novo.', 409, 'META_TOKEN'); return metaReal(token, send) }
  return metaSimulado()
}

export const num = (v: unknown) => (v == null ? 0 : Number(v))
export const hojeSP = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
function chaveSegura(): string {
  const k = process.env.INBOX_CREDENTIAL_KEY
  if (!k) throw new MarketingError('Configuração do servidor incompleta.', 503, 'CREDENTIALS_UNAVAILABLE')
  return k
}
const mac = (s: string) => createHmac('sha256', chaveSegura()).update(s).digest('base64url').slice(0, 32)
const igual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export async function papel(quem: Person, db: Db): Promise<Papel> {
  return db.asPerson(quem, async q => {
    const [r] = await q<{ r: string | null; l: boolean; w: boolean }>('SELECT acesso.member_role($1) AS r, acesso.can_read($1) AS l, acesso.can_write($1) AS w', [quem.orgId])
    if (!r?.l) throw new MarketingError('Sem acesso a esta empresa.', 403, 'FORBIDDEN')
    return { papel: r.r, editar: !!r.w, gerente: r.r === 'owner' || r.r === 'admin' }
  })
}
export const exigeGerente = (p: Papel) => { if (!p.gerente) throw new MarketingError('Só dono ou administrador da empresa pode mexer em gasto de anúncios.', 403, 'FORBIDDEN') }
export const exigeEditor = (p: Papel) => { if (!p.editar) throw new MarketingError('Seu perfil só pode visualizar.', 403, 'FORBIDDEN') }

export async function conexao(service: Query, ws: string) {
  const [c] = await service<Conexao>('SELECT * FROM marketing.ads_conexoes WHERE workspace_id = $1', [ws])
  return c ?? null
}
/** O cliente da Meta da empresa (o modo é o da conexão: uma conexão simulada continua simulada). */
export async function clienteDaEmpresa(service: Query, ws: string, send?: typeof fetch) {
  const c = await conexao(service, ws)
  if (!c || c.status !== 'conectado' || !c.conta_id) throw new MarketingError('Conecte uma conta de anúncios da Meta primeiro.', 409, 'NAO_CONECTADO')
  let token: string | null = null
  if (c.modo === 'real') {
    const [t] = await service<{ token: string }>('SELECT token FROM marketing_private.ads_tokens WHERE workspace_id = $1', [ws])
    token = t ? unseal(t.token) : null
  }
  return { c, meta: cliente(c.modo, token, send) }
}
export const registrar = (service: Query, ws: string, por: string, acao: string, detalhe: Record<string, unknown> = {}, campanha: string | null = null) =>
  service('INSERT INTO marketing.ads_acoes (workspace_id, campanha_id, acao, detalhe, por) VALUES ($1, $2, $3, $4, $5)', [ws, campanha, acao, detalhe, por])

// ---------------------------------------------------------------- conexão

export async function estado(quem: Person, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const c = await conexao(d.db.service, quem.orgId)
  const modo = c?.modo ?? modoAtual()
  return {
    modo, modo_servidor: modoAtual(), aguardando_meta: modoAtual() === 'simulado', papel: p,
    conexao: c ? { status: c.status, modo: c.modo, usuario: c.meta_usuario, conta: c.conta_id ? { id: c.conta_id, nome: c.conta_nome, moeda: c.moeda } : null,
      pagina: c.pagina_id ? { id: c.pagina_id, nome: c.pagina_nome } : null, instagram: c.instagram_id ? { id: c.instagram_id, nome: c.instagram_nome } : null,
      pixel_id: c.pixel_id, conectado_em: c.conectado_em, sincronizado_em: c.sincronizado_em, erro: c.erro,
      opcoes: c.status !== 'conectado' && p.gerente ? c.opcoes : undefined } : null,
    limite_diario: p.gerente && c?.limite_diario != null ? Number(c.limite_diario) : p.gerente ? null : undefined,
  }
}

/** Começa a conexão: no modo real devolve o link de login da Meta; no simulado já traz as contas de demonstração. */
export async function conectar(quem: Person, base: string, d: AdsDeps) {
  exigeGerente(await papel(quem, d.db))
  const modo = modoAtual()
  if (modo === 'real') {
    const ts = Date.now().toString(36), corpo = `${quem.orgId}.${quem.userId}.${ts}`
    return { modo, url: urlLogin(`${base}/api/marketing/anuncios/conexao/retorno`, `${Buffer.from(corpo).toString('base64url')}.${mac('meta-login:' + corpo)}`) }
  }
  const opcoes = await cliente('simulado', null).opcoes()
  await guardarOpcoes(d.db.service, quem, 'simulado', opcoes)
  return { modo, opcoes }
}
async function guardarOpcoes(service: Query, quem: Person, modo: Modo, o: Opcoes) {
  await service(`INSERT INTO marketing.ads_conexoes (workspace_id, modo, status, meta_usuario, opcoes, conectado_por) VALUES ($1, $2, 'pendente', $3, $4, $5)
    ON CONFLICT (workspace_id) DO UPDATE SET modo = EXCLUDED.modo, status = CASE WHEN marketing.ads_conexoes.modo = EXCLUDED.modo AND marketing.ads_conexoes.status = 'conectado' THEN 'conectado' ELSE 'pendente' END,
      meta_usuario = EXCLUDED.meta_usuario, opcoes = EXCLUDED.opcoes, conectado_por = EXCLUDED.conectado_por, erro = NULL, atualizado_em = now()`, [quem.orgId, modo, o.usuario, o, quem.userId])
}

/** Volta do login da Meta (modo real): confere o state, troca o código por um token de 60 dias e lacra. */
export async function retornoLogin(code: string | null, state: string | null, base: string, d: AdsDeps) {
  const [b64, assinatura] = (state ?? '').split('.')
  const corpo = b64 ? Buffer.from(b64, 'base64url').toString() : ''
  if (!code || !corpo || !assinatura || !igual(assinatura, mac('meta-login:' + corpo))) throw new MarketingError('Login da Meta inválido. Tente conectar de novo.', 400)
  const [orgId, userId, ts] = corpo.split('.')
  if (Date.now() - parseInt(ts, 36) > 15 * 60000) throw new MarketingError('O login da Meta demorou demais. Tente conectar de novo.', 400)
  const quem = { orgId, userId }
  exigeGerente(await papel(quem, d.db))
  const { token, expira } = await trocarCodigo(code, `${base}/api/marketing/anuncios/conexao/retorno`, d.send)
  const opcoes = await cliente('real', token, d.send).opcoes()
  await d.db.service(`INSERT INTO marketing_private.ads_tokens (workspace_id, token, expira_em) VALUES ($1, $2, $3)
    ON CONFLICT (workspace_id) DO UPDATE SET token = EXCLUDED.token, expira_em = EXCLUDED.expira_em, atualizado_em = now()`, [orgId, seal(token), expira])
  await guardarOpcoes(d.db.service, quem, 'real', opcoes)
  await registrar(d.db.service, orgId, userId, 'conectou', { modo: 'real' })
  return { orgId }
}

/** Escolhe a conta de anúncios, a página (com o Instagram dela) e o pixel. */
export async function escolher(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  exigeGerente(await papel(quem, d.db))
  const c = await conexao(d.db.service, quem.orgId)
  if (!c) throw new MarketingError('Comece a conexão com a Meta primeiro.', 409)
  const o = c.opcoes as Opcoes
  const conta = o.contas?.find(x => x.id === e.conta_id), pagina = o.paginas?.find(x => x.id === e.pagina_id)
  if (!conta) throw new MarketingError('Escolha uma conta de anúncios da lista.')
  if (!conta.ativa) throw new MarketingError('Essa conta de anúncios está desativada na Meta (pagamento ou restrição).')
  if (!pagina) throw new MarketingError('Escolha a página do Facebook que vai assinar os anúncios.')
  const pixel = e.pixel_id ? (o.pixels?.[conta.id] ?? []).find(x => x.id === e.pixel_id) : null
  if (e.pixel_id && !pixel) throw new MarketingError('Pixel não encontrado nessa conta.')
  await d.db.service(`UPDATE marketing.ads_conexoes SET status = 'conectado', conta_id = $2, conta_nome = $3, moeda = $4, pagina_id = $5, pagina_nome = $6,
      instagram_id = $7, instagram_nome = $8, pixel_id = $9, conectado_em = now(), conectado_por = $10, erro = NULL, atualizado_em = now() WHERE workspace_id = $1`,
  [quem.orgId, conta.id, conta.nome, conta.moeda, pagina.id, pagina.nome, pagina.instagram?.id ?? null, pagina.instagram?.nome ?? null, pixel?.id ?? null, quem.userId])
  await registrar(d.db.service, quem.orgId, quem.userId, 'escolheu_conta', { conta: conta.id, pagina: pagina.id })
  return { ok: true }
}

export async function desconectar(quem: Person, d: AdsDeps) {
  exigeGerente(await papel(quem, d.db))
  await d.db.service('DELETE FROM marketing_private.ads_tokens WHERE workspace_id = $1', [quem.orgId])
  await d.db.service(`UPDATE marketing.ads_conexoes SET status = 'pendente', opcoes = '{}', conta_id = NULL, conta_nome = NULL, pagina_id = NULL, pagina_nome = NULL,
    instagram_id = NULL, instagram_nome = NULL, pixel_id = NULL, atualizado_em = now() WHERE workspace_id = $1`, [quem.orgId])
  await registrar(d.db.service, quem.orgId, quem.userId, 'desconectou')
  return { ok: true }
}

/** Limite de gasto por dia da empresa: a soma dos orçamentos das campanhas ativas nunca passa dele. */
export async function salvarLimite(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  exigeGerente(await papel(quem, d.db))
  const v = Number(e.limite_diario)
  if (!Number.isFinite(v) || v < 1 || v > 1_000_000) throw new MarketingError('Limite diário entre R$ 1 e R$ 1.000.000.')
  const [ativas] = await d.db.service<{ soma: string }>(`SELECT coalesce(sum(orcamento_diario), 0) AS soma FROM marketing.ads_campanhas WHERE workspace_id = $1 AND status = 'ativa'`, [quem.orgId])
  if (num(ativas?.soma) > v) throw new MarketingError(`As campanhas ativas já somam ${brl(num(ativas.soma))} por dia. Pause alguma ou use um limite maior.`)
  await d.db.service(`INSERT INTO marketing.ads_conexoes (workspace_id, modo, limite_diario) VALUES ($1, $2, $3)
    ON CONFLICT (workspace_id) DO UPDATE SET limite_diario = EXCLUDED.limite_diario, atualizado_em = now()`, [quem.orgId, modoAtual(), Math.round(v * 100) / 100])
  await registrar(d.db.service, quem.orgId, quem.userId, 'limite', { limite_diario: v })
  return { limite_diario: v }
}

export async function buscar(quem: Person, tipo: 'locais' | 'interesses', q: string, d: AdsDeps) {
  await papel(quem, d.db)
  if (q.trim().length < 2) return { itens: [] }
  const { meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
  return { itens: tipo === 'locais' ? await meta.buscarLocais(q.trim().slice(0, 60)) : await meta.buscarInteresses(q.trim().slice(0, 60)) }
}

// ---------------------------------------------------------------- campanhas

export type CampanhaRow = { id: string; nome: string; objetivo: Objetivo; status: string; simulada: boolean; orcamento_diario: string; inicio: string; fim: string | null; meta_id: string | null
  conjunto_meta_id: string | null; criativo_id: string | null; criado_em: string; publico: Publico; posicionamentos: Posicionamentos; erro: string | null }

/** Campanhas com os números do período. Custos (gasto, orçamento, CPL, ROAS) só para dono e administrador. */
export async function listarCampanhas(quem: Person, e: { dias?: number }, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const dias = [7, 14, 30, 90].includes(Number(e.dias)) ? Number(e.dias) : 30
  const rows = await d.db.service<CampanhaRow & { criativo_nome: string | null; criativo_tipo: string | null; gasto: string; impressoes: number; alcance: number; cliques: number; leads: number; compras: number; valor_compras: string }>(
    `SELECT c.*, to_char(c.inicio, 'YYYY-MM-DD') AS inicio, to_char(c.fim, 'YYYY-MM-DD') AS fim, cr.nome AS criativo_nome, cr.tipo AS criativo_tipo, coalesce(sum(m.gasto), 0) AS gasto, coalesce(sum(m.impressoes), 0)::int AS impressoes, coalesce(sum(m.alcance), 0)::int AS alcance,
      coalesce(sum(m.cliques), 0)::int AS cliques, coalesce(sum(m.leads), 0)::int AS leads, coalesce(sum(m.compras), 0)::int AS compras, coalesce(sum(m.valor_compras), 0) AS valor_compras
    FROM marketing.ads_campanhas c LEFT JOIN marketing.ads_criativos cr ON cr.id = c.criativo_id
    LEFT JOIN marketing.ads_metricas m ON m.campanha_id = c.id AND m.dia > current_date - $2::int
    WHERE c.workspace_id = $1 AND c.status <> 'arquivada' GROUP BY c.id, cr.nome, cr.tipo ORDER BY c.status = 'ativa' DESC, c.criado_em DESC LIMIT 500`, [quem.orgId, dias])
  const c = await conexao(d.db.service, quem.orgId)
  const campanhas = rows.map(r => {
    const gasto = num(r.gasto), valor = num(r.valor_compras)
    const base = { id: r.id, nome: r.nome, objetivo: r.objetivo, status: r.status, simulada: r.simulada, inicio: r.inicio, fim: r.fim, criado_em: r.criado_em, erro: r.erro,
      criativo: r.criativo_id ? { id: r.criativo_id, nome: r.criativo_nome, tipo: r.criativo_tipo } : null,
      impressoes: r.impressoes, alcance: r.alcance, cliques: r.cliques, leads: r.leads, compras: r.compras, ctr: r.impressoes ? r.cliques / r.impressoes : null }
    return p.gerente ? { ...base, orcamento_diario: num(r.orcamento_diario), gasto, valor_compras: valor, cpl: r.leads ? gasto / r.leads : null, cpc: r.cliques ? gasto / r.cliques : null, roas: gasto ? valor / gasto : null } : base
  })
  const soma = (k: 'impressoes' | 'alcance' | 'cliques' | 'leads' | 'compras') => campanhas.reduce((s, x) => s + x[k], 0)
  const gasto = rows.reduce((s, r) => s + num(r.gasto), 0), valor = rows.reduce((s, r) => s + num(r.valor_compras), 0)
  const ativas = rows.filter(r => r.status === 'ativa').reduce((s, r) => s + num(r.orcamento_diario), 0)
  return {
    dias, campanhas, papel: p, sincronizado_em: c?.sincronizado_em ?? null,
    totais: { impressoes: soma('impressoes'), alcance: soma('alcance'), cliques: soma('cliques'), leads: soma('leads'), compras: soma('compras'),
      ...(p.gerente ? { gasto, valor_compras: valor, cpl: soma('leads') ? gasto / soma('leads') : null, roas: gasto ? valor / gasto : null, orcamento_ativo: ativas, limite_diario: c?.limite_diario != null ? num(c.limite_diario) : null } : {}) },
  }
}

/** Busca na Meta os números dos últimos 30 dias (e, no modo real, a situação de cada campanha). */
export async function sincronizar(service: Query, ws: string, o: { send?: typeof fetch; now?: () => Date } = {}) {
  const { c, meta } = await clienteDaEmpresa(service, ws, o.send)
  const now = o.now?.() ?? new Date()
  const ate = hojeSP(now), desde = hojeSP(new Date(now.getTime() - 29 * 86400000))
  const campanhas = await service<CampanhaRow>(`SELECT *, to_char(inicio, 'YYYY-MM-DD') AS inicio, to_char(fim, 'YYYY-MM-DD') AS fim FROM marketing.ads_campanhas WHERE workspace_id = $1 AND meta_id IS NOT NULL AND status <> 'arquivada'`, [ws])
  const porMeta = new Map(campanhas.map(x => [x.meta_id!, x]))
  if (c.modo === 'real') {
    for (const m of await meta.campanhas(c.conta_id!)) {
      const x = porMeta.get(m.id)
      if (x && x.status !== m.status) { await service('UPDATE marketing.ads_campanhas SET status = $2, atualizado_em = now() WHERE id = $1', [x.id, m.status]); x.status = m.status }
    }
  }
  const linhas = await meta.insights(c.conta_id!, desde, ate, campanhas.map(x => ({ id: x.meta_id!, orcamento: num(x.orcamento_diario), ativa: x.status === 'ativa', objetivo: x.objetivo, inicio: x.inicio > desde ? x.inicio : desde })))
  let n = 0
  for (const l of linhas) {
    const x = porMeta.get(l.campanha)
    if (!x) continue
    await service(`INSERT INTO marketing.ads_metricas (campanha_id, workspace_id, dia, gasto, impressoes, alcance, cliques, leads, compras, valor_compras) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (campanha_id, dia) DO UPDATE SET gasto = EXCLUDED.gasto, impressoes = EXCLUDED.impressoes, alcance = EXCLUDED.alcance, cliques = EXCLUDED.cliques, leads = EXCLUDED.leads,
        compras = EXCLUDED.compras, valor_compras = EXCLUDED.valor_compras`, [x.id, ws, l.dia, l.gasto, l.impressoes, l.alcance, l.cliques, l.leads, l.compras, l.valor_compras])
    n++
  }
  await service('UPDATE marketing.ads_conexoes SET sincronizado_em = $2, erro = NULL WHERE workspace_id = $1', [ws, now])
  return { linhas: n }
}
export async function sincronizarAgora(quem: Person, d: AdsDeps) {
  await papel(quem, d.db)
  return sincronizar(d.db.service, quem.orgId, d)
}

async function somaAtivas(service: Query, ws: string, exceto?: string) {
  const [r] = await service<{ soma: string }>(`SELECT coalesce(sum(orcamento_diario), 0) AS soma FROM marketing.ads_campanhas WHERE workspace_id = $1 AND status = 'ativa' AND id <> coalesce($2::uuid, '00000000-0000-0000-0000-000000000000')`, [ws, exceto ?? null])
  return num(r?.soma)
}
async function limiteDe(service: Query, ws: string) {
  const c = await conexao(service, ws)
  if (c?.limite_diario == null) throw new MarketingError('Defina o limite de gasto por dia da empresa antes (Campanhas → Limite de gasto).', 409, 'SEM_LIMITE')
  return num(c.limite_diario)
}

/** Pausar (direto), ativar e mudar orçamento (prévia + confirmação, dentro do limite). */
export async function alterarCampanha(quem: Person, id: string, e: Record<string, unknown>, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const acao = String(e.acao ?? '')
  const [x] = await d.db.service<CampanhaRow>(`SELECT *, to_char(inicio, 'YYYY-MM-DD') AS inicio, to_char(fim, 'YYYY-MM-DD') AS fim` + ' FROM marketing.ads_campanhas WHERE id = $1 AND workspace_id = $2', [id, quem.orgId])
  if (!x) throw new MarketingError('Campanha não encontrada.', 404, 'NOT_FOUND')
  const { meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
  if (acao === 'pausar') {
    exigeEditor(p)
    if (x.status !== 'ativa') return { status: x.status }
    await meta.mudarStatus(x.meta_id!, false)
    await d.db.service(`UPDATE marketing.ads_campanhas SET status = 'pausada', atualizado_em = now() WHERE id = $1`, [id])
    await registrar(d.db.service, quem.orgId, quem.userId, 'pausou', {}, id)
    return { status: 'pausada' }
  }
  if (acao === 'arquivar') {
    exigeGerente(p)
    if (x.status === 'ativa') await meta.mudarStatus(x.meta_id!, false)
    await d.db.service(`UPDATE marketing.ads_campanhas SET status = 'arquivada', atualizado_em = now() WHERE id = $1`, [id])
    await registrar(d.db.service, quem.orgId, quem.userId, 'arquivou', {}, id)
    return { status: 'arquivada' }
  }
  if (acao !== 'ativar' && acao !== 'orcamento') throw new MarketingError('Ação desconhecida.')
  exigeGerente(p)
  const limite = await limiteDe(d.db.service, quem.orgId)
  const outras = await somaAtivas(d.db.service, quem.orgId, id)
  const novo = acao === 'orcamento' ? Math.round(Number(e.orcamento_diario) * 100) / 100 : num(x.orcamento_diario)
  if (!Number.isFinite(novo) || novo < 1) throw new MarketingError('Orçamento diário a partir de R$ 1.')
  const vaiFicarAtiva = acao === 'ativar' || x.status === 'ativa'
  if (acao === 'ativar' && !['pausada'].includes(x.status)) throw new MarketingError(x.status === 'ativa' ? 'A campanha já está ativa.' : 'Esta campanha não pode ser ativada agora (em revisão, rejeitada ou concluída).', 409, 'INVALID_STATE')
  const total = (vaiFicarAtiva ? outras + novo : outras)
  if (vaiFicarAtiva && total > limite) throw new MarketingError(`Passaria do limite da empresa: ${brl(total)} por dia com as campanhas ativas, e o limite é ${brl(limite)}.`, 409, 'LIMITE')
  const dias = x.fim ? Math.max(1, Math.round((Date.parse(x.fim) - Math.max(Date.parse(x.inicio), Date.parse(hojeSP(d.now?.() ?? new Date())))) / 86400000) + 1) : null
  const previa = { acao, campanha: x.nome, orcamento_diario: novo, antes: num(x.orcamento_diario), gasto_maximo: dias ? novo * dias : novo * 30, periodo: dias ? `${dias} dia(s)` : 'por mês, sem data de fim',
    total_ativas_por_dia: total, limite_diario: limite, simulada: x.simulada }
  const chave = mac(`ads-alterar:${quem.orgId}:${id}:${acao}:${novo}`)
  if (e.confirmar !== true) return { previa, chave }
  if (typeof e.chave !== 'string' || !igual(e.chave, chave)) throw new MarketingError('A prévia mudou. Veja a prévia de novo antes de confirmar.', 409, 'STALE')
  if (acao === 'orcamento') {
    await meta.mudarOrcamento(x.conjunto_meta_id!, novo)
    await d.db.service('UPDATE marketing.ads_campanhas SET orcamento_diario = $2, atualizado_em = now() WHERE id = $1', [id, novo])
  } else {
    await meta.mudarStatus(x.meta_id!, true)
    await d.db.service(`UPDATE marketing.ads_campanhas SET status = 'ativa', confirmado_por = $2, confirmado_em = now(), atualizado_em = now() WHERE id = $1`, [id, quem.userId])
  }
  await registrar(d.db.service, quem.orgId, quem.userId, acao === 'ativar' ? 'ativou' : 'orcamento', { de: num(x.orcamento_diario), para: novo }, id)
  return { ok: true, status: acao === 'ativar' ? 'ativa' : x.status, orcamento_diario: novo }
}

// ---------------------------------------------------------------- criação

const OBJETIVOS: Objetivo[] = ['leads', 'trafego', 'vendas', 'reconhecimento', 'engajamento', 'mensagens']
const FB_POS = ['feed', 'story', 'facebook_reels', 'marketplace', 'video_feeds', 'right_hand_column', 'search']
const IG_POS = ['stream', 'story', 'reels', 'explore', 'explore_home', 'profile_feed']
const CTAS = ['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'CONTACT_US', 'SEND_MESSAGE', 'WHATSAPP_MESSAGE', 'GET_OFFER', 'SUBSCRIBE', 'BOOK_NOW', 'DOWNLOAD', 'APPLY_NOW', 'ORDER_NOW']
export const CTA_ROTULO: Record<string, string> = { LEARN_MORE: 'Saiba mais', SHOP_NOW: 'Comprar agora', SIGN_UP: 'Cadastre-se', CONTACT_US: 'Fale conosco', SEND_MESSAGE: 'Enviar mensagem',
  WHATSAPP_MESSAGE: 'Enviar mensagem no WhatsApp', GET_OFFER: 'Obter oferta', SUBSCRIBE: 'Assinar', BOOK_NOW: 'Reservar', DOWNLOAD: 'Baixar', APPLY_NOW: 'Inscreva-se', ORDER_NOW: 'Pedir agora' }
const lista = <T>(v: unknown, f: (x: unknown) => T | null, max: number) => (Array.isArray(v) ? v.map(f).filter((x): x is T => x !== null).slice(0, max) : [])
const data = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : null)

/** Lê e confere o que veio do assistente; devolve a campanha normalizada (a mesma prévia e a mesma confirmação). */
export function lerCampanha(e: Record<string, unknown>, hoje: string) {
  const problemas: string[] = []
  const nome = String(e.nome ?? '').trim().slice(0, 200)
  if (!nome) problemas.push('Dê um nome à campanha.')
  const objetivo = OBJETIVOS.includes(e.objetivo as Objetivo) ? e.objetivo as Objetivo : null
  if (!objetivo) problemas.push('Escolha o objetivo.')
  const orcamento = Math.round(Number(e.orcamento_diario) * 100) / 100
  if (!Number.isFinite(orcamento) || orcamento < 6) problemas.push('Orçamento diário mínimo de R$ 6 (exigência da Meta).')
  const inicio = data(e.inicio) ?? hoje, fim = e.fim ? data(e.fim) : null
  if (inicio < hoje) problemas.push('A data de início não pode estar no passado.')
  if (e.fim && !fim) problemas.push('Data de fim inválida.')
  if (fim && fim < inicio) problemas.push('A data de fim é antes do início.')
  const pu = (e.publico && typeof e.publico === 'object' ? e.publico : {}) as Record<string, unknown>
  const idadeMin = Math.max(18, Math.min(65, Number(pu.idade_min) || 18)), idadeMax = Math.max(idadeMin, Math.min(65, Number(pu.idade_max) || 65))
  const local = (x: unknown) => { const o = x as { key?: unknown; nome?: unknown }; return typeof o?.key === 'string' && /^[\w-]{1,40}$/.test(o.key) ? { key: o.key, nome: String(o.nome ?? o.key).slice(0, 80) } : null }
  const publico: Publico = {
    idade_min: idadeMin, idade_max: idadeMax, generos: pu.generos === 'mulheres' || pu.generos === 'homens' ? pu.generos : 'todos',
    cidades: lista(pu.cidades, local, 50), estados: lista(pu.estados, local, 27),
    interesses: lista(pu.interesses, x => { const o = x as { id?: unknown; nome?: unknown }; return typeof o?.id === 'string' && /^\d{1,20}$/.test(o.id) ? { id: o.id, nome: String(o.nome ?? '').slice(0, 80) } : null }, 25),
    publicos: lista(pu.publicos, x => (typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x) ? x : null), 10),
    excluir: lista(pu.excluir, x => (typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x) ? x : null), 10),
  }
  const po = (e.posicionamentos && typeof e.posicionamentos === 'object' ? e.posicionamentos : {}) as Record<string, unknown>
  const posicionamentos: Posicionamentos = { automatico: po.automatico !== false,
    facebook: lista(po.facebook, x => (FB_POS.includes(String(x)) ? String(x) : null), 10), instagram: lista(po.instagram, x => (IG_POS.includes(String(x)) ? String(x) : null), 10) }
  if (!posicionamentos.automatico && !posicionamentos.facebook.length && !posicionamentos.instagram.length) problemas.push('Escolha ao menos um posicionamento (ou deixe automático).')
  const criativoId = typeof e.criativo_id === 'string' && /^[0-9a-f-]{36}$/.test(e.criativo_id) ? e.criativo_id : null
  if (!criativoId) problemas.push('Escolha o criativo (imagem ou vídeo).')
  const formulario = typeof e.formulario_id === 'string' && /^[\w-]{1,40}$/.test(e.formulario_id) ? e.formulario_id : null
  if (objetivo === 'leads' && !formulario) problemas.push('Campanha de leads precisa de um formulário de lead (Anúncios → Formulários de lead).')
  const cta = CTAS.includes(String(e.cta)) ? String(e.cta) : objetivo === 'leads' ? 'SIGN_UP' : objetivo === 'vendas' ? 'SHOP_NOW' : objetivo === 'mensagens' ? 'WHATSAPP_MESSAGE' : 'LEARN_MORE'
  return { problemas, campanha: { nome, objetivo: objetivo ?? 'trafego', orcamento_diario: orcamento, inicio, fim, publico, posicionamentos, criativo_id: criativoId, formulario_id: formulario, cta } }
}

/** POST /api/marketing/anuncios/campanhas: sem confirmar, a prévia (com o gasto máximo); com confirmar e a chave, cria pausada. */
export async function criarCampanha(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  exigeGerente(await papel(quem, d.db))
  const now = d.now?.() ?? new Date()
  const { problemas, campanha: n } = lerCampanha(e, hojeSP(now))
  const { c, meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
  const limite = await limiteDe(d.db.service, quem.orgId)
  if (n.orcamento_diario > limite) problemas.push(`O orçamento diário (${brl(n.orcamento_diario)}) passa do limite da empresa (${brl(limite)}).`)
  const [cr] = n.criativo_id ? await d.db.service<{ id: string; nome: string; tipo: 'imagem' | 'video'; origem: string; ref: string | null; midia_url: string; texto: string; titulo: string; link: string | null; cta: string; formatos: Record<string, unknown> }>(
    'SELECT * FROM marketing.ads_criativos WHERE id = $1 AND workspace_id = $2 AND excluido_em IS NULL', [n.criativo_id, quem.orgId]) : []
  if (n.criativo_id && !cr) problemas.push('Criativo não encontrado.')
  if (cr && !cr.texto.trim()) problemas.push('O criativo está sem texto principal.')
  if (cr && !cr.link && n.objetivo !== 'leads' && n.objetivo !== 'mensagens') problemas.push('O criativo precisa de um link de destino para este objetivo.')
  if (n.objetivo === 'vendas' && !c.pixel_id) problemas.push('Campanha de vendas precisa do pixel (Anúncios → Campanhas → Conexão).')
  const publicos = n.publico.publicos.length + n.publico.excluir.length ? await d.db.service<{ id: string; meta_id: string | null; nome: string }>('SELECT id, meta_id, nome FROM marketing.ads_publicos WHERE workspace_id = $1 AND id = ANY($2)', [quem.orgId, [...n.publico.publicos, ...n.publico.excluir]]) : []
  for (const id of [...n.publico.publicos, ...n.publico.excluir]) { const pu = publicos.find(x => x.id === id); if (!pu?.meta_id) problemas.push(`Público ${pu?.nome ?? ''} ainda não está pronto na Meta.`.replace('  ', ' ')) }
  const dias = n.fim ? Math.round((Date.parse(n.fim) - Date.parse(n.inicio)) / 86400000) + 1 : null
  const previa = { ...n, criativo: cr ? { id: cr.id, nome: cr.nome, tipo: cr.tipo, texto: cr.texto, titulo: cr.titulo, link: cr.link } : null, conta: c.conta_nome, pagina: c.pagina_nome, instagram: c.instagram_nome,
    gasto_maximo: dias ? n.orcamento_diario * dias : n.orcamento_diario * 30, periodo: dias ? `${dias} dia(s)` : 'por mês, sem data de fim', limite_diario: limite,
    simulada: c.modo === 'simulado', nasce: 'pausada', problemas }
  const chave = mac(`ads-criar:${quem.orgId}:${JSON.stringify(n)}`)
  if (e.confirmar !== true || problemas.length) return { previa, chave: problemas.length ? null : chave }
  if (typeof e.chave !== 'string' || !igual(e.chave, chave)) throw new MarketingError('A campanha mudou desde a prévia. Veja a prévia de novo.', 409, 'STALE')
  const id = randomUUID()
  await d.db.service(`INSERT INTO marketing.ads_campanhas (id, workspace_id, simulada, conta_id, nome, objetivo, status, orcamento_diario, inicio, fim, publico, posicionamentos, criativo_id, formulario_id, criado_por)
    VALUES ($1, $2, $3, $4, $5, $6, 'pausada', $7, $8, $9, $10, $11, $12, $13, $14)`,
  [id, quem.orgId, c.modo === 'simulado', c.conta_id, n.nome, n.objetivo, n.orcamento_diario, n.inicio, n.fim, n.publico, n.posicionamentos, n.criativo_id, n.formulario_id, quem.userId])
  try {
    const midia = await (await import('./midia')).urlParaMeta(cr!, c.modo)
    const nova: NovaCampanha = { ...n, publico: { ...n.publico, publicos: n.publico.publicos.map(x => publicos.find(p => p.id === x)!.meta_id!), excluir: n.publico.excluir.map(x => publicos.find(p => p.id === x)!.meta_id!) },
      criativo: { tipo: cr!.tipo, midia_url: midia, texto: cr!.texto, titulo: cr!.titulo, link: cr!.link, cta: n.cta }, pagina_id: c.pagina_id!, instagram_id: c.instagram_id, pixel_id: c.pixel_id }
    const r = await meta.criarCampanha(c.conta_id!, nova)
    await d.db.service(`UPDATE marketing.ads_campanhas SET meta_id = $2, conjunto_meta_id = $3, criativo_meta_id = $4, anuncio_meta_id = $5, status = $6, atualizado_em = now() WHERE id = $1`,
      [id, r.campanha, r.conjunto, r.criativo, r.anuncio, r.status])
  } catch (error) {
    await d.db.service(`UPDATE marketing.ads_campanhas SET status = 'erro', erro = $2 WHERE id = $1`, [id, (error as Error).message.slice(0, 300)])
    throw error
  }
  await registrar(d.db.service, quem.orgId, quem.userId, 'criou', { orcamento_diario: n.orcamento_diario, objetivo: n.objetivo }, id)
  return { id, status: 'pausada' }
}

export async function historico(quem: Person, d: AdsDeps) {
  const p = await papel(quem, d.db)
  const rows = await d.db.service<{ acao: string; detalhe: Record<string, unknown>; por: string; em: string; campanha: string | null }>(`SELECT a.acao, a.detalhe, a.por, a.em, c.nome AS campanha
    FROM marketing.ads_acoes a LEFT JOIN marketing.ads_campanhas c ON c.id = a.campanha_id WHERE a.workspace_id = $1 ORDER BY a.em DESC LIMIT 100`, [quem.orgId])
  return { acoes: p.gerente ? rows : rows.map(r => ({ ...r, detalhe: {} })) }
}
