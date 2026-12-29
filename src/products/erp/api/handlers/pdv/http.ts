import type { ErpCapability } from '../../../shared/professionalContracts'
import { ErpDomainError } from '../../../shared/erpErrors'
import { exigirPdv, noPdv, type Pdv } from '../../../server/pdv/acesso'
import { resolveErpApiAccess, resolveErpApiAnyAccess } from '../../http/access'

export type ComId = { params: Promise<{ id: string }> }
export const idDe = async (c: ComId) => Number((await c.params).id)
/** Quem chama, já conferido: tem o PDV no perfil e a empresa está liberada. `ativo`: também com a regra do estado confirmada (abrir turno e vender). */
export async function acessoPdv(capacidade: Extract<ErpCapability, `erp.pdv.${string}`>, ativo = false): Promise<Pdv> {
  const sessao = capacidade === 'erp.pdv.supervisionar' ? await resolveErpApiAccess(capacidade) : await resolveErpApiAnyAccess(['erp.pdv.operar', 'erp.pdv.supervisionar'])
  const ctx = { empresa: sessao.tenantId, pessoa: sessao.sharedUserId, supervisor: sessao.capabilities.includes('erp.pdv.supervisionar') }
  await noPdv(ctx, () => exigirPdv(ctx.empresa, ativo))
  return ctx
}
export function numero(params: URLSearchParams, nome: string) {
  const valor = params.get(nome)
  if (!valor) return undefined
  if (!/^[1-9]\d{0,15}$/.test(valor)) throw new ErpDomainError('VALIDATION_ERROR', 'Filtro inválido.')
  return Number(valor)
}
