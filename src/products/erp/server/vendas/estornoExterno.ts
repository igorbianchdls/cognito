import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { validarConfirmacaoDeEstorno } from '../../regras/vendas'
import { exigirRegra } from '../core/exigirRegra'

// Dinheiro devolvido fora do Otto (VD-62): o ERP registra o estorno, mas cartão, Pix e transferência são devolvidos na
// maquininha ou no banco. O lançamento fica pendente até alguém confirmar que já fez.
type Query = Pick<SQLClient, 'query'>

/** Marca o estorno (ou o reembolso) como pendente quando o dinheiro não saiu de uma conta em espécie. Devolve se marcou. */
export async function marcarEstornoExterno(client: Query, empresa: number, pagamento: number) {
  const { rows } = await client.query(
    `UPDATE erp.pagamentos p SET estorno_externo = 'pendente' FROM erp.contas_financeiras c
     WHERE p.empresa_id = $1 AND p.id = $2 AND c.empresa_id = p.empresa_id AND c.id = p.conta_financeira_id AND p.valor_liquido > 0
       AND NOT (c.tipo = 'caixa' OR EXISTS (SELECT 1 FROM erp.metodos_pagamento m WHERE m.empresa_id = p.empresa_id AND m.id = p.metodo_pagamento_id AND m.tipo = 'dinheiro'))
     RETURNING p.id`, [empresa, pagamento])
  return Boolean(rows[0])
}

/** Quanto entrou da venda em dinheiro de verdade (sem abatimentos e créditos) e quanto já voltou ao cliente, em centavos. */
export async function recebidoDaVenda(client: Query, empresa: number, venda: number) {
  const row = (await client.query(
    `SELECT coalesce((SELECT sum(p.valor_liquido + p.taxa) FROM erp.pagamentos p
         JOIN erp.contas_receber_parcelas x ON x.empresa_id = p.empresa_id AND x.id = p.conta_receber_parcela_id
         JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
         WHERE p.empresa_id = $1 AND c.venda_id = $2 AND p.valor_liquido > 0 AND p.excluido_em IS NULL AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL), 0) AS recebido,
       coalesce((SELECT sum(d.valor_total) FROM erp.devolucoes d WHERE d.empresa_id = $1 AND d.venda_id = $2 AND d.tratamento = 'reembolso'), 0) AS reembolsado`,
    [empresa, venda])).rows[0]
  return { recebidoCentavos: Math.round(Number(row.recebido) * 100), reembolsadoCentavos: Math.round(Number(row.reembolsado) * 100) }
}

export async function confirmarEstornoExterno(empresa: number, pessoa: number, pagamento: number) {
  return withTransaction(async client => {
    const row = (await client.query('SELECT estorno_externo FROM erp.pagamentos WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE', [empresa, pagamento])).rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Pagamento não encontrado.', 404)
    if (row.estorno_externo === 'confirmado') return { id: String(pagamento), estorno_externo: 'confirmado' }
    exigirRegra(validarConfirmacaoDeEstorno({ situacao: row.estorno_externo as string | null }))
    await client.query(`UPDATE erp.pagamentos SET estorno_externo = 'confirmado', estorno_confirmado_por = $3, estorno_confirmado_em = now() WHERE empresa_id = $1 AND id = $2`, [empresa, pagamento, pessoa])
    return { id: String(pagamento), estorno_externo: 'confirmado' }
  })
}

/** Estornos que ainda precisam ser feitos na maquininha ou no banco. `venda` limita a uma venda. */
export async function listarEstornosPendentes(empresa: number, venda?: number) {
  const registros = await runQuery<Record<string, unknown>>(
    `SELECT p.id::text, p.data_pagamento::text AS data, p.valor_liquido::float AS valor, p.criado_em, m.nome AS forma, c.nome AS conta, v.id::text AS venda_id, v.numero AS venda, e.nome AS cliente
     FROM erp.pagamentos p
     LEFT JOIN erp.metodos_pagamento m ON m.empresa_id = p.empresa_id AND m.id = p.metodo_pagamento_id
     JOIN erp.contas_financeiras c ON c.empresa_id = p.empresa_id AND c.id = p.conta_financeira_id
     LEFT JOIN erp.contas_receber_parcelas rp ON rp.empresa_id = p.empresa_id AND rp.id = p.conta_receber_parcela_id
     LEFT JOIN erp.contas_receber r ON r.empresa_id = rp.empresa_id AND r.id = rp.conta_receber_id
     LEFT JOIN erp.contas_pagar_parcelas pp ON pp.empresa_id = p.empresa_id AND pp.id = p.conta_pagar_parcela_id
     LEFT JOIN erp.devolucoes d ON d.empresa_id = pp.empresa_id AND d.conta_pagar_id = pp.conta_pagar_id
     LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = coalesce(r.venda_id, d.venda_id)
     LEFT JOIN erp.entidades e ON e.empresa_id = v.empresa_id AND e.id = v.cliente_id
     WHERE p.empresa_id = $1 AND p.estorno_externo = 'pendente' AND ($2::bigint IS NULL OR v.id = $2)
     ORDER BY p.criado_em DESC LIMIT 200`, [empresa, venda ?? null])
  return { registros }
}
