import { resolveErpSession } from '../../server/core/access'
import type { ErpCapability } from '../../shared/professionalContracts'
import { ErpDomainError } from '../../shared/erpErrors'
import { erpHttpContext } from './context'

export async function resolveErpApiSession() {
  return erpHttpContext.getStore()?.session ?? await resolveErpSession()
}

export async function resolveErpApiAccess(capability: ErpCapability) {
  const session = await resolveErpApiSession()
  if (!session) throw new ErpDomainError('AUTH_REQUIRED', 'Entre na sua conta para acessar o ERP.', 401)
  if (!session.capabilities.includes(capability)) throw new ErpDomainError('ACCESS_DENIED', 'Seu perfil não permite esta operação.', 403)
  return session
}

/** Libera quem tem qualquer uma das capacidades (telas que juntam assuntos, como Aprovações). */
export async function resolveErpApiAnyAccess(capabilities: ErpCapability[]) {
  const session = await resolveErpApiSession()
  if (!session) throw new ErpDomainError('AUTH_REQUIRED', 'Entre na sua conta para acessar o ERP.', 401)
  if (!capabilities.some(capability => session.capabilities.includes(capability))) throw new ErpDomainError('ACCESS_DENIED', 'Seu perfil não permite esta operação.', 403)
  return session
}
