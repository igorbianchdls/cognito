import type { SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'

const round = (value: number, places: number) => Number(value.toFixed(places))
// Jeitos de escrever "unidade" que aparecem nas notas e não pedem conversão.
const UNIT_NAMES = new Set(['UN', 'UND', 'UNI', 'UNID', 'UNIDADE', 'PC', 'PCA', 'PECA'])
const unitKey = (value: unknown) => {
  const unit = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.\s]/g, '').toUpperCase() || 'UN'
  return UNIT_NAMES.has(unit) ? 'UN' : unit
}

export type PurchaseLine = { unidade: string | null; quantidade: number; valorUnitario: number; valorDesconto: number; valorBruto: number; total: number; fator: number }

/** Preço unitário de 4 casas que fecha com o total da linha; a sobra de centavos vira desconto do item (BD-07). */
export function priceLine(quantidade: number, bruto: number, total: number, preferido?: number) {
  if (preferido !== undefined && round(quantidade * round(preferido, 4), 2) === round(bruto, 2))
    return { valorUnitario: round(preferido, 4), valorBruto: round(bruto, 2), valorDesconto: round(bruto - total, 2) }
  let valorUnitario = round(bruto / quantidade, 4)
  if (round(quantidade * valorUnitario, 2) < round(bruto, 2)) valorUnitario = round(valorUnitario + 0.0001, 4)
  const valorBruto = round(quantidade * valorUnitario, 2)
  return { valorUnitario, valorBruto, valorDesconto: round(valorBruto - total, 2) }
}

/**
 * CP-54: a compra guarda o item na unidade de estoque do produto. Com a unidade informada diferente e a conversão
 * cadastrada (CX → UN = 12), 2 caixas a R$ 60 viram 24 unidades a R$ 5; o total da linha não muda.
 * `exigir`: sem conversão cadastrada, recusa em vez de guardar a quantidade na unidade errada.
 */
export async function toStockUnit(client: Pick<SQLClient, 'query'>, tenantId: number, line: {
  produtoId: number; unidade: string | null; quantidade: number; valorUnitario: number; bruto: number; total: number; exigir?: boolean
}): Promise<PurchaseLine> {
  const same = (unidade: string | null, fator = 1): PurchaseLine => {
    const quantidade = round(line.quantidade * fator, 4)
    if (quantidade <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'A quantidade convertida para a unidade de estoque ficou zerada. Confira o fator da conversão.', 422)
    return { unidade, quantidade, total: line.total, fator, ...priceLine(quantidade, line.bruto, line.total, fator === 1 ? line.valorUnitario : undefined) }
  }
  if (!line.unidade) return same(null)
  const product = (await client.query(
    `SELECT p.nome, p.controla_estoque, coalesce(nullif(trim(p.unidade_medida), ''), 'UN') AS unidade, c.fator
     FROM erp.produtos p LEFT JOIN erp.conversoes_unidades_produto c ON c.empresa_id = p.empresa_id AND c.produto_id = p.id
       AND lower(c.unidade_origem) = lower($3) AND lower(c.unidade_destino) = lower(coalesce(nullif(trim(p.unidade_medida), ''), 'UN')) AND c.ativo AND c.excluido_em IS NULL
     WHERE p.empresa_id = $1 AND p.id = $2`, [tenantId, line.produtoId, line.unidade.trim()])).rows[0]
  if (!product) return same(line.unidade)
  const unidade = String(product.unidade)
  if (line.unidade.trim().toLowerCase() === unidade.toLowerCase()) return same(unidade)
  if (product.fator) return same(unidade, Number(product.fator))
  if (line.exigir && product.controla_estoque && unitKey(line.unidade) !== unitKey(unidade))
    throw new ErpDomainError('UNIT_CONVERSION_REQUIRED', `O produto "${String(product.nome)}" é controlado em ${unidade}, e a nota veio em ${line.unidade}. Cadastre a conversão de ${line.unidade} para ${unidade} em Estoque › Conversões de unidades e importe de novo.`, 422)
  return same(line.unidade)
}
