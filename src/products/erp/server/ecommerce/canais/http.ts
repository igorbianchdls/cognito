// Chamadas HTTP aos canais: tempo limite, limite de uso (429) e erros em português, iguais para todos.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { ErroCanal } from './tipos'

type Pedido = { canal: string; url: string; metodo?: string; cabecalhos?: Record<string, string>; json?: unknown; corpo?: BodyInit; vazioEm404?: boolean
  /** Texto com que o canal diz, fora do 401, que o token não vale mais. */ tokenInvalido?: RegExp
  /** Endereço digitado pela pessoa: um desvio não é seguido, para as chaves não irem parar em outro site. */ semDesvio?: boolean }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

export async function chamarCanal(p: Pedido): Promise<{ dados: Json; cabecalhos: Headers }> {
  const r = await buscar(p)
  if (r === null) return { dados: null, cabecalhos: new Headers() }
  const texto = await r.text()
  try { return { dados: texto ? JSON.parse(texto) : null, cabecalhos: r.headers } }
  catch { throw new ErroCanal(`${p.canal} respondeu num formato inesperado.`, 'temporario') }
}
export async function baixarDoCanal(p: Pedido): Promise<Uint8Array> {
  const r = await buscar(p)
  if (!r) throw new ErroCanal(`${p.canal}: arquivo não encontrado.`)
  return new Uint8Array(await r.arrayBuffer())
}

async function buscar(p: Pedido): Promise<Response | null> {
  let r: Response
  try {
    r = await fetch(p.url, { method: p.metodo ?? 'GET', cache: 'no-store', ...(p.semDesvio ? { redirect: 'manual' as const } : {}), signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/json', 'user-agent': 'Otto ERP (https://www.ottogestao.com.br)', ...(p.json !== undefined ? { 'content-type': 'application/json' } : {}), ...p.cabecalhos },
      ...(p.json !== undefined ? { body: JSON.stringify(p.json) } : p.corpo !== undefined ? { body: p.corpo } : {}) })
  } catch { throw new ErroCanal(`${p.canal} não respondeu. Vamos tentar de novo.`, 'temporario') }
  if (r.ok) return r
  if (r.status === 404 && p.vazioEm404) return null
  if (r.status >= 300 && r.status < 400) throw new ErroCanal(`${p.canal}: o endereço informado leva para outro (${(r.headers.get('location') ?? 'desconhecido').split('?')[0].slice(0, 200)}). Conecte usando o endereço final da loja.`, 'definitivo', undefined, r.status)
  const motivo = await motivoDoErro(r)
  if (r.status === 401 || (r.status < 429 && p.tokenInvalido?.test(motivo))) throw new ErroCanal(`${p.canal} recusou o acesso${motivo}. Conecte a loja de novo.`, 'reconectar', undefined, 401)
  if (r.status === 429 || r.status >= 500) {
    const espera = Number(r.headers.get('retry-after')) * 1000 || Number(r.headers.get('x-rate-limit-reset')) || 0
    throw new ErroCanal(r.status === 429 ? `${p.canal} pediu para esperar (muitas chamadas).` : `${p.canal} está com problema no momento${motivo}.`, 'temporario', Math.min(Math.max(espera, 0), 3_600_000) || undefined, r.status)
  }
  throw new ErroCanal(`${p.canal} recusou${motivo || ` (${r.status})`}.`, 'definitivo', undefined, r.status)
}

async function motivoDoErro(r: Response) {
  const texto = (await r.text().catch(() => '')).slice(0, 4000)
  let m: unknown
  try {
    const d = JSON.parse(texto)
    m = d?.cause?.[0]?.message ?? d?.errors?.[0]?.message ?? d?.details?.[0]?.message ?? d?.description ?? d?.error_description ?? d?.message ?? d?.error
    if (m && typeof m === 'object') m = JSON.stringify(m)
  } catch { m = '' }
  return m ? `: ${String(m).slice(0, 300).replace(/\.$/, '')}` : ''
}

export const reais = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100
export const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
export const textoOuNulo = (v: unknown) => { const t = String(v ?? '').trim(); return t || null }
/** Preço unitário e desconto que dão exatamente o subtotal da linha (o canal informa só o subtotal). */
export function dividir(subtotal: number, quantidade: number) {
  const valor_unitario = Math.ceil(Math.round(subtotal * 10000) / 100 / quantidade - 1e-9) / 100
  return { valor_unitario, desconto: reais(valor_unitario * quantidade - subtotal) }
}
/** Fecha o pedido no total que o comprador pagou: o que faltar é acréscimo (imposto, embrulho), o que sobrar é desconto. */
export function fecharTotal(itens: number, desconto: number, frete: number, total: number) {
  const resto = reais(total - (itens - desconto) - frete)
  return resto < 0 ? { frete, desconto: reais(desconto - resto), acrescimo: 0 } : { frete: reais(frete + resto), desconto: reais(desconto), acrescimo: resto }
}
/** Compara assinaturas sem revelar, pelo tempo, onde elas diferem. */
export function mesmaAssinatura(certa: string, veio: string | null | undefined) {
  const a = Buffer.from(certa), b = Buffer.from(veio ?? '')
  return a.length === b.length && timingSafeEqual(a, b)
}
/** Segredo dos avisos de uma loja que não tem aplicativo do Otto: sai da chave do servidor, sem precisar ser guardado. */
export const segredoDaLoja = (conta: string) => createHmac('sha256', `avisos-loja:${variavel('INBOX_CREDENTIAL_KEY')}`).update(conta).digest('hex')
const NUMERO = /^(.+?),?\s+(?:n[º°o.]?\s*)?(\d+[a-z]?(?:[-/]\d+)?|s\/?n)(?:\s*[,-]\s*(.+))?$/i
/** Rua e número escritos na mesma linha ("Rua A, 10 - casa 2"). */
export function lerRua(linha: unknown) {
  const t = String(linha ?? '').trim(), m = NUMERO.exec(t)
  return m ? { logradouro: m[1].replace(/,$/, ''), numero: /^s/i.test(m[2]) ? 'SN' : m[2], complemento: m[3] ?? '' } : { logradouro: t, numero: 'SN', complemento: '' }
}
/** Renovação recusada: o token guardado não serve mais e a pessoa precisa conectar de novo. */
export async function renovando<T>(canal: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (e) {
    if (e instanceof ErroCanal && e.tipo === 'definitivo') throw new ErroCanal(`A autorização do ${canal} venceu. Conecte a loja de novo.`, 'reconectar')
    throw e
  }
}
export const venceEm = (segundos: unknown, padrao: number) => new Date(Date.now() + (Number(segundos) || padrao) * 1000)
export const esperar = (ms: number) => new Promise(r => setTimeout(r, ms))
const UFS: Record<string, string> = { acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF', 'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS', 'minas gerais': 'MG', para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO' }
/** Sigla do estado, vindo por extenso, com sigla ou como BR-SP. */
export function uf(v: unknown) {
  const t = String(v ?? '').trim().replace(/^BR-/i, '')
  if (/^[a-z]{2}$/i.test(t)) return t.toUpperCase()
  return UFS[t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()] ?? ''
}
export const variavel = (nome: string) => {
  const v = process.env[nome]?.trim()
  if (!v) throw new ErroCanal(`Falta configurar ${nome} no servidor.`)
  return v
}
