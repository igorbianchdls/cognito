import { ErpDomainError } from '../../../shared/erpErrors'

export type ComId = { params: Promise<{ id: string }> }
export const idDe = async (c: ComId) => Number((await c.params).id)
/** Filtros comuns das listas de Ecommerce. */
export function filtrosDe(request: Request) {
  const p = new URL(request.url).searchParams, canal = Number(p.get('canal') || 0)
  if (!Number.isSafeInteger(canal) || canal < 0) throw new ErpDomainError('VALIDATION_ERROR', 'Loja inválida.', 422)
  return { canal: canal || undefined, busca: p.get('busca') || undefined, situacao: p.get('situacao') || undefined, pagina: Number(p.get('pagina') || 1), de: p.get('inicio') || undefined, ate: p.get('fim') || undefined }
}
