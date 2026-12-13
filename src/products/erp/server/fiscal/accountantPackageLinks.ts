import { createHmac, timingSafeEqual } from 'node:crypto'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// Link temporário do pacote do contador (zip do mês) para baixar fora da sessão do ERP, pedido pelo conector.
// O token carrega empresa, usuário que pediu, mês e validade, assinado com HMAC (chave própria derivada do
// CLERK_SECRET_KEY). O download roda com o contexto de quem pediu: RLS e permissões continuam valendo.
export const ACCOUNTANT_PACKAGE_LINK_TTL_SECONDS = 15 * 60
export const ACCOUNTANT_PACKAGE_PUBLIC_PATH = '/api/public/pacote-contador/'
export type AccountantPackageLink = { empresa: number; usuario: number; mes: string; exp: number }

function key() {
  const secret = process.env.CLERK_SECRET_KEY?.trim()
  if (!secret) throw new ErpDomainError('UNAVAILABLE', 'Links temporários indisponíveis: configuração ausente.', 503)
  return createHmac('sha256', secret).update('cognito:pacote-contador-link:v1').digest()
}
const sign = (payload: string) => createHmac('sha256', key()).update(payload).digest('base64url')

export function createAccountantPackageLink(link: Omit<AccountantPackageLink, 'exp'>, now = Date.now()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(link.mes)) throw new ErpDomainError('VALIDATION_ERROR', 'Mês inválido (AAAA-MM).', 422)
  const exp = Math.floor(now / 1000) + ACCOUNTANT_PACKAGE_LINK_TTL_SECONDS
  const payload = Buffer.from(JSON.stringify({ ...link, exp })).toString('base64url')
  return { token: `${payload}.${sign(payload)}`, expiresAt: new Date(exp * 1000).toISOString() }
}

export function verifyAccountantPackageLink(token: string, now = Date.now()): AccountantPackageLink {
  const invalid = new ErpDomainError('NOT_FOUND', 'Link inválido ou expirado. Peça um novo link na conversa ou baixe o pacote no ERP.', 404)
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(payload + signature)) throw invalid
  const expected = Buffer.from(sign(payload)), given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid
  let link: AccountantPackageLink
  try { link = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) } catch { throw invalid }
  const ok = [link.empresa, link.usuario, link.exp].every(value => Number.isSafeInteger(value) && value > 0) && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(link.mes))
  if (!ok || link.exp * 1000 <= now) throw invalid
  return link
}
