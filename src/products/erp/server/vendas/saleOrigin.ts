import { runErpSystemEffects, type SQLClient } from '@/lib/postgres'

/** Uma conversão por vez na empresa: orçamento e OS viram venda, ou são liberados, sem cruzar travas. */
export async function lockCommercialConversion(client: SQLClient, tenantId: number) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`erp:commercial-conversion:${tenantId}`])
}

/**
 * VD-65: a venda que saiu de um orçamento ou de uma OS foi cancelada, desfeita ou excluída. A origem volta a poder gerar outra:
 * o orçamento reabre como aprovado e a OS perde o vínculo. Os eventos guardam qual era a venda. Vale também para o
 * orçamento de uma OS que foi excluído. Chame depois de cancelar ou excluir o documento.
 */
export async function releaseSaleOrigin(client: SQLClient, input: { tenantId: number; actorId: number; saleId: number }) {
  await runErpSystemEffects(client, 'erp.vendas.gerenciar', async () => {
    const { tenantId, actorId, saleId } = input
    // OS antigas com dois documentos (serviços e peças) ficam como estão: refazer só um duplicaria o outro.
    const orders = (await client.query(
      `UPDATE erp.ordens_servico SET venda_id = nullif(venda_id, $2), orcamento_id = nullif(orcamento_id, $2), versao = versao + 1, atualizado_por = $3
       WHERE empresa_id = $1 AND (venda_id = $2 OR orcamento_id = $2) AND venda_produtos_id IS NULL AND orcamento_produtos_id IS NULL AND excluido_em IS NULL
       RETURNING id`, [tenantId, saleId, actorId])).rows
    for (const order of orders)
      await client.query(`INSERT INTO erp.ordens_servico_eventos (empresa_id, ordem_servico_id, evento, dados, criado_por) VALUES ($1, $2, 'documento_liberado', $3::jsonb, $4)`,
        [tenantId, order.id, JSON.stringify({ documento_id: String(saleId) }), actorId])
    const quote = (await client.query(
      `UPDATE erp.vendas q SET situacao = 'aprovado', versao = q.versao + 1, atualizado_por = $3
       FROM erp.vendas v WHERE v.empresa_id = $1 AND v.id = $2 AND v.tipo_documento = 'venda' AND q.empresa_id = v.empresa_id AND q.id = v.venda_origem_id
         AND q.tipo_documento = 'orcamento' AND q.situacao = 'convertido' AND q.excluido_em IS NULL
         AND NOT EXISTS (SELECT 1 FROM erp.vendas o WHERE o.empresa_id = q.empresa_id AND o.venda_origem_id = q.id AND o.id <> v.id AND o.status <> 'cancelada' AND o.excluido_em IS NULL)
         AND NOT EXISTS (SELECT 1 FROM erp.ordens_servico s WHERE s.empresa_id = q.empresa_id AND q.id IN (s.orcamento_id, s.orcamento_produtos_id) AND s.orcamento_produtos_id IS NOT NULL AND s.excluido_em IS NULL)
       RETURNING q.id, q.versao`, [tenantId, saleId, actorId])).rows[0]
    if (!quote) return
    // Um orçamento tem uma venda só (índice único): a antiga solta o vínculo para a próxima ocupar o lugar.
    await client.query('UPDATE erp.vendas SET venda_origem_id = NULL WHERE empresa_id = $1 AND id = $2', [tenantId, saleId])
    await client.query(`INSERT INTO erp.vendas_eventos (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por) VALUES ($1, $2, 'reaberto', 'convertido', 'aprovado', $3, $4::jsonb, $5)`,
      [tenantId, quote.id, Number(quote.versao), JSON.stringify({ venda_id: String(saleId) }), actorId])
  })
}
