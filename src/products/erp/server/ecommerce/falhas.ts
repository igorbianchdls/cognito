// Quando tentar de novo e o que dizer: igual para anúncios, pedidos e avisos.
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { ErroCanal } from './canais/tipos'

const ESPERAS_MIN = [1, 5, 15, 60, 180, 360, 720]
/** Espera antes da próxima tentativa (tentativas já feitas, sem contar esta). Erro que só a pessoa resolve espera mais. */
export function esperaMs(tentativas: number, erro: unknown) {
  if (erro instanceof ErroCanal && erro.esperarMs) return Math.max(60_000, erro.esperarMs)
  const minutos = ESPERAS_MIN[Math.min(tentativas, ESPERAS_MIN.length - 1)]
  const daPessoa = (erro instanceof ErroCanal && erro.tipo === 'definitivo') || erro instanceof ErpDomainError
  return (daPessoa ? Math.max(30, minutos) : minutos) * 60_000
}
/** Mensagens do canal e do ERP são para a pessoa; falha interna vira um texto comum e vai para o registro do servidor. */
export function mensagemDe(erro: unknown) {
  if (erro instanceof ErroCanal || erro instanceof ErpDomainError) return erro.message.slice(0, 1000)
  console.error(JSON.stringify({ scope: 'erp.ecommerce', code: 'FALHA', message: erro instanceof Error ? erro.message.slice(0, 500) : 'erro' }))
  return 'Falha ao processar. Vamos tentar de novo.'
}
/** Numa ação da pessoa (não na rotina), a recusa do canal vira um erro comum do ERP, com o motivo. */
export async function comErroDaLoja<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (e) { if (e instanceof ErroCanal) throw new ErpDomainError('INVALID_STATE', e.message, 409); throw e }
}
