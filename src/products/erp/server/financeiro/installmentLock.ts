import type { SQLClient } from '@/lib/postgres'

/**
 * Trava as parcelas antes de ler o saldo delas. Precisa ser uma consulta separada da que calcula o saldo: numa só, quem
 * espera a trava continua com o saldo lido antes da operação concorrente. A ordem é título e depois parcela, a mesma da
 * edição e da exclusão do título; na ordem contrária as duas operações se travariam uma à outra.
 */
export async function lockInstallments(client: Pick<SQLClient, 'query'>, side: 'receber' | 'pagar', tenantId: number, ids: Array<string | number>) {
  await client.query(
    `SELECT c.id FROM erp.contas_${side} c WHERE c.empresa_id = $1 AND c.id IN (
       SELECT p.conta_${side}_id FROM erp.contas_${side}_parcelas p WHERE p.empresa_id = $1 AND p.id = ANY($2::bigint[])) ORDER BY c.id FOR UPDATE`, [tenantId, ids])
  await client.query(`SELECT id FROM erp.contas_${side}_parcelas WHERE empresa_id = $1 AND id = ANY($2::bigint[]) ORDER BY id FOR UPDATE`, [tenantId, ids])
}
