import { productsConfig } from '@/products/erp/frontend/modules/cadastros/productsConfig'
import { servicesConfig } from '@/products/erp/frontend/modules/cadastros/servicesConfig'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// O formulário da tela é a lista de campos; aqui ficam só os que existem além dele.
const ACCEPTED: Record<string, Set<string>> = {
  produtos: new Set([...productsConfig.fields.map(field => field.key), 'ibscbs_cst']),
  servicos: new Set([...servicesConfig.fields.map(field => field.key), 'categoria', 'ibscbs_cst']),
}
const SUGGESTIONS: Record<string, string> = { preco_venda: 'preco', valor: 'preco', valor_venda: 'preco', preco_unitario: 'preco' }

/**
 * CD-33: produto e serviço recusam campo que o ERP não conhece. Ignorar em silêncio já gravou produto com preço zero
 * (quem chamou mandou `preco_venda`, e o campo é `preco`).
 */
export function assertKnownFields(entityId: string, values: Record<string, unknown>) {
  const accepted = ACCEPTED[entityId]
  const unknown = accepted ? Object.keys(values).filter(key => !accepted.has(key)) : []
  if (!unknown.length) return
  const names = unknown.map(key => SUGGESTIONS[key] ? `${key} (use ${SUGGESTIONS[key]})` : key)
  throw new ErpDomainError('VALIDATION_ERROR', `Campo não aceito: ${names.join(', ')}.`, 422, { campos: unknown.map(campo => ({ campo, mensagem: SUGGESTIONS[campo] ? `Use o campo ${SUGGESTIONS[campo]}.` : 'Campo não aceito aqui; remova-o.' })) })
}
