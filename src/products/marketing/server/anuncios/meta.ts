// Cliente da API de Marketing da Meta (Graph API), no mesmo app do CRM. Dois modos com a mesma interface:
//   * simulado (padrão): nada sai do servidor; devolve contas, páginas e números de exemplo. É o modo até a Meta
//     liberar o app (verificação da empresa e revisão das permissões ads_management, ads_read, leads_retrieval…).
//   * real: META_ADS_MODO=real, com INBOX_META_APP_ID e INBOX_META_APP_SECRET. Cada chamada leva appsecret_proof.
// Tudo que cria algo na Meta cria PAUSADO; quem ativa é sempre uma pessoa, com confirmação.
import { createHash, createHmac } from 'node:crypto'
import { graphBase } from '@/products/crm/server/atendimento/meta'

export type Modo = 'simulado' | 'real'
export type Objetivo = 'leads' | 'trafego' | 'vendas' | 'reconhecimento' | 'engajamento' | 'mensagens'
export type Publico = { idade_min: number; idade_max: number; generos: 'todos' | 'mulheres' | 'homens'; cidades: { key: string; nome: string }[]; estados: { key: string; nome: string }[]
  interesses: { id: string; nome: string }[]; publicos: string[]; excluir: string[] }
export type Posicionamentos = { automatico: boolean; facebook: string[]; instagram: string[] }
export type Criativo = { tipo: 'imagem' | 'video'; midia_url: string; texto: string; titulo: string; link: string | null; cta: string }
export type NovaCampanha = { nome: string; objetivo: Objetivo; orcamento_diario: number; inicio: string; fim: string | null; publico: Publico; posicionamentos: Posicionamentos
  criativo: Criativo; pagina_id: string; instagram_id: string | null; pixel_id: string | null; formulario_id: string | null }
export type Insight = { campanha: string; dia: string; gasto: number; impressoes: number; alcance: number; cliques: number; leads: number; compras: number; valor_compras: number }
export type Opcoes = { usuario: string; contas: { id: string; nome: string; moeda: string; ativa: boolean }[]; paginas: { id: string; nome: string; instagram: { id: string; nome: string } | null }[]
  pixels: Record<string, { id: string; nome: string }[]> }
export type Lead = { id: string; formulario: string; campanha: string | null; criado: string; campos: Record<string, string> }
export type Conversao = { evento: string; quando: Date; id: string; valor?: number; moeda?: string; email?: string | null; telefone?: string | null; origem: 'website' | 'system_generated' | 'crm' }

export class MetaAdsError extends Error {
  constructor(message: string, readonly code = 'META_ERROR', readonly status = 502) { super(message) }
}

export interface MetaAds {
  modo: Modo
  opcoes(): Promise<Opcoes>
  criarCampanha(conta: string, c: NovaCampanha): Promise<{ campanha: string; conjunto: string; criativo: string; anuncio: string; status: 'pausada' | 'em_revisao' }>
  mudarStatus(metaId: string, ativo: boolean): Promise<void>
  mudarOrcamento(conjuntoId: string, diario: number): Promise<void>
  campanhas(conta: string): Promise<{ id: string; nome: string; status: 'ativa' | 'pausada' | 'em_revisao' | 'rejeitada' | 'concluida' | 'arquivada' }[]>
  insights(conta: string, desde: string, ate: string, campanhas: { id: string; orcamento: number; ativa: boolean; objetivo: Objetivo; inicio: string }[]): Promise<Insight[]>
  criarPublico(conta: string, nome: string): Promise<string>
  enviarUsuarios(publicoId: string, linhas: [string, string][]): Promise<number>
  criarSemelhante(conta: string, base: string, nome: string, pais: string, percentual: number): Promise<string>
  tamanhoPublico(publicoId: string): Promise<number | null>
  lead(leadId: string): Promise<Lead>
  formularios(pagina: string): Promise<{ id: string; nome: string; status: string }[]>
  enviarConversoes(pixel: string, eventos: Conversao[]): Promise<number>
  buscarLocais(q: string): Promise<{ key: string; nome: string; tipo: 'cidade' | 'estado' }[]>
  buscarInteresses(q: string): Promise<{ id: string; nome: string; tamanho: number | null }[]>
}

export const modoAtual = (): Modo => (process.env.META_ADS_MODO === 'real' && process.env.INBOX_META_APP_ID && process.env.INBOX_META_APP_SECRET ? 'real' : 'simulado')

/** E-mail e telefone em SHA-256, normalizados como a Meta pede (minúsculas; telefone só dígitos com DDI). */
export const hashEmail = (e: string | null | undefined) => (e && /@/.test(e) ? createHash('sha256').update(e.trim().toLowerCase()).digest('hex') : '')
export function hashTelefone(t: string | null | undefined) {
  let d = (t ?? '').replace(/\D/g, '')
  if (!d) return ''
  if (d.length <= 11) d = '55' + d.replace(/^0+/, '')
  return createHash('sha256').update(d).digest('hex')
}

const OBJETIVO: Record<Objetivo, { objective: string; goal: string }> = {
  leads: { objective: 'OUTCOME_LEADS', goal: 'LEAD_GENERATION' },
  trafego: { objective: 'OUTCOME_TRAFFIC', goal: 'LINK_CLICKS' },
  vendas: { objective: 'OUTCOME_SALES', goal: 'OFFSITE_CONVERSIONS' },
  reconhecimento: { objective: 'OUTCOME_AWARENESS', goal: 'REACH' },
  engajamento: { objective: 'OUTCOME_ENGAGEMENT', goal: 'POST_ENGAGEMENT' },
  mensagens: { objective: 'OUTCOME_ENGAGEMENT', goal: 'CONVERSATIONS' },
}
const STATUS: Record<string, 'ativa' | 'pausada' | 'em_revisao' | 'rejeitada' | 'concluida' | 'arquivada'> = {
  ACTIVE: 'ativa', PAUSED: 'pausada', CAMPAIGN_PAUSED: 'pausada', ADSET_PAUSED: 'pausada', IN_PROCESS: 'em_revisao', PENDING_REVIEW: 'em_revisao',
  DISAPPROVED: 'rejeitada', WITH_ISSUES: 'rejeitada', ARCHIVED: 'arquivada', DELETED: 'arquivada', COMPLETED: 'concluida',
}
const centavos = (reais: number) => String(Math.round(reais * 100))
const act = (conta: string) => (conta.startsWith('act_') ? conta : 'act_' + conta)

// ---------------- Real ----------------
export function metaReal(token: string, send: typeof fetch = fetch): MetaAds {
  const secret = process.env.INBOX_META_APP_SECRET ?? ''
  const proof = createHmac('sha256', secret).update(token).digest('hex')
  async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, unknown> = {}): Promise<T> {
    const url = new URL(graphBase() + '/' + path.replace(/^\/+/, ''))
    const form = new URLSearchParams({ access_token: token, appsecret_proof: proof })
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) form.set(k, typeof v === 'string' ? v : JSON.stringify(v))
    const init: RequestInit = { method, signal: AbortSignal.timeout(20000) }
    if (method === 'GET' || method === 'DELETE') form.forEach((v, k) => url.searchParams.set(k, v)); else { init.body = form; init.headers = { 'content-type': 'application/x-www-form-urlencoded' } }
    const r = await send(url, init).catch(() => null)
    if (!r) throw new MetaAdsError('A Meta não respondeu. Tente de novo em instantes.', 'META_TIMEOUT', 504)
    const data = await r.json().catch(() => ({})) as T & { error?: { message?: string; error_user_msg?: string; code?: number } }
    if (!r.ok || data.error) {
      const e = data.error ?? {}
      if (e.code === 190) throw new MetaAdsError('A conexão com a Meta expirou. Conecte de novo.', 'META_TOKEN', 401)
      if (e.code === 17 || e.code === 80004) throw new MetaAdsError('A Meta pediu para esperar (limite de chamadas). Tente em alguns minutos.', 'META_RATE', 429)
      throw new MetaAdsError(`A Meta recusou: ${(e.error_user_msg ?? e.message ?? `HTTP ${r.status}`).slice(0, 300)}`)
    }
    return data
  }
  const todas = async <T>(path: string, params: Record<string, unknown>) => {
    const out: T[] = []
    let after: string | undefined
    for (let i = 0; i < 20; i++) {
      const r = await call<{ data: T[]; paging?: { cursors?: { after?: string }; next?: string } }>('GET', path, { ...params, limit: 100, after })
      out.push(...r.data)
      if (!r.paging?.next || !r.paging.cursors?.after) break
      after = r.paging.cursors.after
    }
    return out
  }
  const acao = (actions: { action_type: string; value: string }[] | undefined, tipos: string[]) => (actions ?? []).filter(a => tipos.includes(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0)
  return {
    modo: 'real',
    async opcoes() {
      const me = await call<{ id: string; name: string }>('GET', 'me', { fields: 'id,name' })
      const contas = await todas<{ id: string; name: string; currency: string; account_status: number }>('me/adaccounts', { fields: 'id,name,currency,account_status' })
      const paginas = await todas<{ id: string; name: string; instagram_business_account?: { id: string; username?: string } }>('me/accounts', { fields: 'id,name,instagram_business_account{id,username}' })
      const pixels: Opcoes['pixels'] = {}
      for (const c of contas.slice(0, 20)) pixels[c.id] = (await todas<{ id: string; name: string }>(`${c.id}/adspixels`, { fields: 'id,name' }).catch(() => [])).map(p => ({ id: p.id, nome: p.name }))
      return { usuario: me.name, contas: contas.map(c => ({ id: c.id, nome: c.name, moeda: c.currency, ativa: c.account_status === 1 })),
        paginas: paginas.map(p => ({ id: p.id, nome: p.name, instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, nome: p.instagram_business_account.username ?? p.instagram_business_account.id } : null })), pixels }
    },
    async criarCampanha(conta, c) {
      const o = OBJETIVO[c.objetivo]
      const campanha = await call<{ id: string }>('POST', `${act(conta)}/campaigns`, { name: c.nome, objective: o.objective, status: 'PAUSED', special_ad_categories: [], buying_type: 'AUCTION' })
      const p = c.publico
      const targeting: Record<string, unknown> = {
        age_min: p.idade_min, age_max: p.idade_max,
        geo_locations: p.cidades.length || p.estados.length ? { cities: p.cidades.map(x => ({ key: x.key })), regions: p.estados.map(x => ({ key: x.key })) } : { countries: ['BR'] },
        ...(p.generos === 'todos' ? {} : { genders: [p.generos === 'homens' ? 1 : 2] }),
        ...(p.interesses.length ? { flexible_spec: [{ interests: p.interesses.map(i => ({ id: i.id, name: i.nome })) }] } : {}),
        ...(p.publicos.length ? { custom_audiences: p.publicos.map(id => ({ id })) } : {}),
        ...(p.excluir.length ? { excluded_custom_audiences: p.excluir.map(id => ({ id })) } : {}),
        ...(c.posicionamentos.automatico ? {} : {
          publisher_platforms: [...(c.posicionamentos.facebook.length ? ['facebook'] : []), ...(c.posicionamentos.instagram.length ? ['instagram'] : [])],
          facebook_positions: c.posicionamentos.facebook, instagram_positions: c.posicionamentos.instagram,
        }),
      }
      const promoted = c.objetivo === 'leads' || c.objetivo === 'mensagens' ? { page_id: c.pagina_id } : c.objetivo === 'vendas' && c.pixel_id ? { pixel_id: c.pixel_id, custom_event_type: 'PURCHASE' } : undefined
      const conjunto = await call<{ id: string }>('POST', `${act(conta)}/adsets`, {
        name: c.nome + ' · público', campaign_id: campanha.id, daily_budget: centavos(c.orcamento_diario), billing_event: 'IMPRESSIONS', optimization_goal: o.goal,
        bid_strategy: 'LOWEST_COST_WITHOUT_CAP', targeting, status: 'PAUSED', start_time: new Date(c.inicio + 'T00:00:00-03:00').toISOString(),
        ...(c.fim ? { end_time: new Date(c.fim + 'T23:59:00-03:00').toISOString() } : {}), ...(promoted ? { promoted_object: promoted } : {}),
        ...(c.objetivo === 'mensagens' ? { destination_type: 'WHATSAPP' } : {}),
      })
      const cta = { type: c.criativo.cta, value: c.objetivo === 'leads' && c.formulario_id ? { lead_gen_form_id: c.formulario_id } : { link: c.criativo.link ?? undefined } }
      let spec: Record<string, unknown>
      if (c.criativo.tipo === 'video') {
        const v = await call<{ id: string }>('POST', `${act(conta)}/advideos`, { file_url: c.criativo.midia_url, name: c.nome })
        spec = { page_id: c.pagina_id, ...(c.instagram_id ? { instagram_user_id: c.instagram_id } : {}), video_data: { video_id: v.id, message: c.criativo.texto, title: c.criativo.titulo, call_to_action: cta } }
      } else {
        spec = { page_id: c.pagina_id, ...(c.instagram_id ? { instagram_user_id: c.instagram_id } : {}), link_data: { link: c.criativo.link ?? `https://facebook.com/${c.pagina_id}`, message: c.criativo.texto, name: c.criativo.titulo, picture: c.criativo.midia_url, call_to_action: cta } }
      }
      const criativo = await call<{ id: string }>('POST', `${act(conta)}/adcreatives`, { name: c.nome + ' · criativo', object_story_spec: spec })
      const anuncio = await call<{ id: string }>('POST', `${act(conta)}/ads`, { name: c.nome + ' · anúncio', adset_id: conjunto.id, creative: { creative_id: criativo.id }, status: 'PAUSED' })
      return { campanha: campanha.id, conjunto: conjunto.id, criativo: criativo.id, anuncio: anuncio.id, status: 'pausada' }
    },
    async mudarStatus(id, ativo) {
      // Campanha, conjuntos e anúncios: a campanha manda; os filhos foram criados pausados e são ligados junto.
      if (ativo) {
        for (const s of await todas<{ id: string }>(`${id}/adsets`, { fields: 'id' })) await call('POST', s.id, { status: 'ACTIVE' })
        for (const a of await todas<{ id: string }>(`${id}/ads`, { fields: 'id' })) await call('POST', a.id, { status: 'ACTIVE' })
      }
      await call('POST', id, { status: ativo ? 'ACTIVE' : 'PAUSED' })
    },
    async mudarOrcamento(conjunto, diario) { await call('POST', conjunto, { daily_budget: centavos(diario) }) },
    async campanhas(conta) {
      return (await todas<{ id: string; name: string; effective_status: string }>(`${act(conta)}/campaigns`, { fields: 'id,name,effective_status' }))
        .map(c => ({ id: c.id, nome: c.name, status: STATUS[c.effective_status] ?? 'pausada' }))
    },
    async insights(conta, desde, ate) {
      const rows = await todas<{ campaign_id: string; date_start: string; spend: string; impressions: string; reach: string; clicks: string; actions?: { action_type: string; value: string }[]; action_values?: { action_type: string; value: string }[] }>(
        `${act(conta)}/insights`, { level: 'campaign', time_increment: 1, time_range: { since: desde, until: ate }, fields: 'campaign_id,spend,impressions,reach,clicks,actions,action_values' })
      return rows.map(r => ({ campanha: r.campaign_id, dia: r.date_start, gasto: Number(r.spend || 0), impressoes: Number(r.impressions || 0), alcance: Number(r.reach || 0), cliques: Number(r.clicks || 0),
        leads: acao(r.actions, ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead']),
        compras: acao(r.actions, ['purchase', 'offsite_conversion.fb_pixel_purchase']), valor_compras: acao(r.action_values, ['purchase', 'offsite_conversion.fb_pixel_purchase']) }))
    },
    async criarPublico(conta, nome) {
      return (await call<{ id: string }>('POST', `${act(conta)}/customaudiences`, { name: nome, subtype: 'CUSTOM', description: 'Criado pelo Otto a partir de um público do CRM', customer_file_source: 'USER_PROVIDED_ONLY' })).id
    },
    async enviarUsuarios(publico, linhas) {
      let n = 0
      for (let i = 0; i < linhas.length; i += 10000) {
        const parte = linhas.slice(i, i + 10000)
        const r = await call<{ num_received?: number }>('POST', `${publico}/users`, { payload: { schema: ['EMAIL', 'PHONE'], data: parte } })
        n += r.num_received ?? parte.length
      }
      return n
    },
    async criarSemelhante(conta, base, nome, pais, percentual) {
      return (await call<{ id: string }>('POST', `${act(conta)}/customaudiences`, { name: nome, subtype: 'LOOKALIKE', origin_audience_id: base, lookalike_spec: { type: 'similarity', country: pais, ratio: percentual / 100 } })).id
    },
    async tamanhoPublico(id) {
      const r = await call<{ approximate_count_lower_bound?: number }>('GET', id, { fields: 'approximate_count_lower_bound' })
      return r.approximate_count_lower_bound ?? null
    },
    async lead(id) {
      const r = await call<{ id: string; form_id: string; campaign_id?: string; created_time: string; field_data: { name: string; values: string[] }[] }>('GET', id, { fields: 'id,form_id,campaign_id,created_time,field_data' })
      return { id: r.id, formulario: r.form_id, campanha: r.campaign_id ?? null, criado: r.created_time, campos: Object.fromEntries(r.field_data.map(f => [f.name, f.values?.[0] ?? ''])) }
    },
    async formularios(pagina) {
      return (await todas<{ id: string; name: string; status: string }>(`${pagina}/leadgen_forms`, { fields: 'id,name,status' })).map(f => ({ id: f.id, nome: f.name, status: f.status }))
    },
    async enviarConversoes(pixel, eventos) {
      if (!eventos.length) return 0
      const data = eventos.map(e => ({
        event_name: e.evento, event_time: Math.floor(e.quando.getTime() / 1000), event_id: e.id, action_source: e.origem,
        user_data: { ...(e.email ? { em: [hashEmail(e.email)] } : {}), ...(e.telefone ? { ph: [hashTelefone(e.telefone)] } : {}) },
        ...(e.valor != null ? { custom_data: { value: e.valor, currency: e.moeda ?? 'BRL' } } : {}),
      }))
      const r = await call<{ events_received?: number }>('POST', `${pixel}/events`, { data })
      return r.events_received ?? eventos.length
    },
    async buscarLocais(q) {
      const r = await call<{ data: { key: string; name: string; type: string; region?: string }[] }>('GET', 'search', { type: 'adgeolocation', q, location_types: ['city', 'region'], country_code: 'BR', limit: 10 })
      return r.data.map(x => ({ key: x.key, nome: x.region && x.type === 'city' ? `${x.name}, ${x.region}` : x.name, tipo: x.type === 'city' ? 'cidade' : 'estado' }))
    },
    async buscarInteresses(q) {
      const r = await call<{ data: { id: string; name: string; audience_size_lower_bound?: number }[] }>('GET', 'search', { type: 'adinterest', q, limit: 10, locale: 'pt_BR' })
      return r.data.map(x => ({ id: x.id, nome: x.name, tamanho: x.audience_size_lower_bound ?? null }))
    },
  }
}

// ---------------- Simulado ----------------
const sim = (prefixo: string) => `${prefixo}_sim_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
/** Número estável entre 0 e 1 para uma chave (os números simulados não pulam a cada sincronização). */
const ruido = (k: string) => { let h = 2166136261; for (const ch of k) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) } return (h >>> 0) / 4294967295 }

export function metaSimulado(): MetaAds {
  return {
    modo: 'simulado',
    async opcoes() {
      return { usuario: 'Conta de demonstração', contas: [{ id: 'act_sim_1001', nome: 'Conta de anúncios (simulada)', moeda: 'BRL', ativa: true }, { id: 'act_sim_1002', nome: 'Conta da agência (simulada)', moeda: 'BRL', ativa: true }],
        paginas: [{ id: 'pg_sim_2001', nome: 'Página da empresa (simulada)', instagram: { id: 'ig_sim_3001', nome: 'empresa.simulada' } }],
        pixels: { act_sim_1001: [{ id: 'px_sim_4001', nome: 'Pixel do site (simulado)' }], act_sim_1002: [] } }
    },
    async criarCampanha() { return { campanha: sim('cmp'), conjunto: sim('set'), criativo: sim('crv'), anuncio: sim('ad'), status: 'pausada' } },
    async mudarStatus() {},
    async mudarOrcamento() {},
    async campanhas() { return [] },
    async insights(_conta, desde, ate, campanhas) {
      const out: Insight[] = []
      for (const c of campanhas) {
        if (!c.ativa) continue
        for (let d = new Date(Math.max(Date.parse(desde), Date.parse(c.inicio)) + 0); d <= new Date(ate); d = new Date(d.getTime() + 86400000)) {
          const dia = d.toISOString().slice(0, 10), r = ruido(c.id + dia)
          const gasto = Math.round(c.orcamento * (0.75 + 0.25 * r) * 100) / 100
          const impressoes = Math.round(gasto * (55 + 40 * r)), alcance = Math.round(impressoes * 0.72), cliques = Math.round(impressoes * (0.008 + 0.012 * r))
          const leads = c.objetivo === 'leads' ? Math.round(cliques * (0.12 + 0.1 * r)) : 0
          const compras = c.objetivo === 'vendas' ? Math.round(cliques * (0.02 + 0.03 * r)) : 0
          out.push({ campanha: c.id, dia, gasto, impressoes, alcance, cliques, leads, compras, valor_compras: compras * Math.round(120 + 200 * r) })
        }
      }
      return out
    },
    async criarPublico() { return sim('aud') },
    async enviarUsuarios(_p, linhas) { return linhas.length },
    async criarSemelhante() { return sim('lal') },
    async tamanhoPublico() { return null },
    async lead(id) { return { id, formulario: 'form_sim_1', campanha: null, criado: new Date().toISOString(), campos: { full_name: 'Lead de Teste', email: `lead.${id.slice(-6)}@exemplo.com`, phone_number: '+5511900000000' } } },
    async formularios() { return [{ id: 'form_sim_5001', nome: 'Cadastro de interesse (simulado)', status: 'ACTIVE' }, { id: 'form_sim_5002', nome: 'Orçamento (simulado)', status: 'ACTIVE' }] },
    async enviarConversoes(_p, eventos) { return eventos.length },
    async buscarLocais(q) {
      const base = [['2643743', 'São Paulo, SP', 'cidade'], ['2645456', 'Rio de Janeiro, RJ', 'cidade'], ['2646191', 'Belo Horizonte, MG', 'cidade'], ['2643734', 'Campinas, SP', 'cidade'], ['2647022', 'Curitiba, PR', 'cidade'],
        ['460', 'São Paulo (estado)', 'estado'], ['453', 'Rio de Janeiro (estado)', 'estado'], ['447', 'Minas Gerais', 'estado'], ['454', 'Paraná', 'estado']] as const
      const n = q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      return base.filter(b => b[1].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(n)).map(b => ({ key: b[0], nome: b[1], tipo: b[2] }))
    },
    async buscarInteresses(q) {
      const base = ['Moda', 'Beleza', 'Fitness', 'Culinária', 'Empreendedorismo', 'Marketing digital', 'Viagens', 'Tecnologia', 'Pets', 'Decoração', 'Educação', 'Finanças pessoais']
      const n = q.toLowerCase()
      return base.filter(b => b.toLowerCase().includes(n)).map((b, i) => ({ id: '6003' + String(100000 + i), nome: b, tamanho: 5_000_000 + i * 750_000 }))
    },
  }
}

/** O link de login da Meta (modo real). O state é assinado e leva a empresa e a hora. */
export function urlLogin(redirect: string, state: string) {
  const u = new URL('https://www.facebook.com/v23.0/dialog/oauth')
  u.searchParams.set('client_id', process.env.INBOX_META_APP_ID ?? '')
  u.searchParams.set('redirect_uri', redirect)
  u.searchParams.set('state', state)
  u.searchParams.set('scope', 'ads_management,ads_read,business_management,pages_show_list,pages_read_engagement,leads_retrieval,pages_manage_ads,pages_manage_metadata,instagram_basic')
  u.searchParams.set('response_type', 'code')
  return u.toString()
}

/** Troca o código do login por um token de longa duração (60 dias). */
export async function trocarCodigo(code: string, redirect: string, send: typeof fetch = fetch) {
  const base = graphBase(), id = process.env.INBOX_META_APP_ID ?? '', secret = process.env.INBOX_META_APP_SECRET ?? ''
  const get = async (q: Record<string, string>) => {
    const r = await send(`${base}/oauth/access_token?${new URLSearchParams(q)}`, { signal: AbortSignal.timeout(15000) }).catch(() => null)
    const d = await r?.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: { message?: string } }
    if (!r?.ok || !d.access_token) throw new MetaAdsError(`Não deu para concluir o login na Meta: ${d.error?.message ?? 'sem resposta'}`.slice(0, 300))
    return d
  }
  const curto = await get({ client_id: id, client_secret: secret, redirect_uri: redirect, code })
  const longo = await get({ grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: curto.access_token! })
  return { token: longo.access_token!, expira: longo.expires_in ? new Date(Date.now() + longo.expires_in * 1000) : null }
}
