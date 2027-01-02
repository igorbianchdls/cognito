/**
 * Composição do saldo de uma parcela. Com `ate` (expressão SQL de data, ex.: `$3::date`), é a posição daquele dia: só contam
 * pagamentos, créditos e acordos feitos até ele. O que foi estornado ou revertido não conta em dia nenhum, como no fluxo de
 * caixa (o estorno anula o valor na data do lançamento original).
 */
export function financialCompositionSql(financialSide: 'receber' | 'pagar', installmentAlias = 'parcelas', ate?: string) {
  const installmentColumn = `conta_${financialSide}_parcela_id`
  return `CROSS JOIN LATERAL (
    SELECT somas.valor, somas.dinheiro, somas.credito, somas.transferido,
      somas.valor - somas.dinheiro - somas.credito - somas.transferido AS saldo
    FROM (
      SELECT ${installmentAlias}.valor,
        COALESCE((SELECT sum(valor) FROM erp.pagamentos pagamento
          WHERE pagamento.empresa_id=${installmentAlias}.empresa_id AND pagamento.${installmentColumn}=${installmentAlias}.id
            AND pagamento.estorno_de_pagamento_id IS NULL AND pagamento.estornado_em IS NULL AND pagamento.excluido_em IS NULL${ate ? ` AND pagamento.data_pagamento<=${ate}` : ''}),0) AS dinheiro,
        COALESCE((SELECT sum(CASE WHEN aplicacao.reversao_de_id IS NULL THEN aplicacao.valor ELSE -aplicacao.valor END)
          FROM erp.adiantamentos_aplicacoes aplicacao WHERE aplicacao.empresa_id=${installmentAlias}.empresa_id
            AND aplicacao.${installmentColumn}=${installmentAlias}.id${ate ? ` AND aplicacao.data_aplicacao<=${ate} AND aplicacao.reversao_de_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos_aplicacoes reversao WHERE reversao.empresa_id=aplicacao.empresa_id AND reversao.reversao_de_id=aplicacao.id)` : ''}),0) AS credito,
        COALESCE((SELECT sum(link.valor) FROM erp.renegociacoes_parcelas link
          JOIN erp.renegociacoes acordo ON acordo.empresa_id=link.empresa_id AND acordo.id=link.renegociacao_id
          WHERE link.empresa_id=${installmentAlias}.empresa_id AND link.${installmentColumn}=${installmentAlias}.id
            AND link.papel='origem' AND acordo.status='efetivada'${ate ? ` AND acordo.data_acordo<=${ate}` : ''}),0) AS transferido
      OFFSET 0
    ) somas
  ) composicao`
}

// Mesma composição para leituras que precisam de todas as parcelas da empresa (painéis, totais, análises): soma os
// pagamentos, créditos e renegociações uma vez por parcela, em vez de uma busca por parcela. Exige a empresa em $1.
export function financialCompositionBulkSql(financialSide: 'receber' | 'pagar', installmentAlias = 'parcelas') {
  const column = `conta_${financialSide}_parcela_id`, a = installmentAlias
  return `LEFT JOIN (SELECT pagamento.${column} AS parcela_id, sum(pagamento.valor) AS total FROM erp.pagamentos pagamento
      WHERE pagamento.empresa_id=$1 AND pagamento.${column} IS NOT NULL AND pagamento.estorno_de_pagamento_id IS NULL
        AND pagamento.estornado_em IS NULL AND pagamento.excluido_em IS NULL GROUP BY 1) soma_dinheiro ON soma_dinheiro.parcela_id=${a}.id
    LEFT JOIN (SELECT aplicacao.${column} AS parcela_id, sum(CASE WHEN aplicacao.reversao_de_id IS NULL THEN aplicacao.valor ELSE -aplicacao.valor END) AS total
      FROM erp.adiantamentos_aplicacoes aplicacao WHERE aplicacao.empresa_id=$1 AND aplicacao.${column} IS NOT NULL GROUP BY 1) soma_credito ON soma_credito.parcela_id=${a}.id
    LEFT JOIN (SELECT link.${column} AS parcela_id, sum(link.valor) AS total FROM erp.renegociacoes_parcelas link
      JOIN erp.renegociacoes acordo ON acordo.empresa_id=link.empresa_id AND acordo.id=link.renegociacao_id
      WHERE link.empresa_id=$1 AND link.${column} IS NOT NULL AND link.papel='origem' AND acordo.status='efetivada' GROUP BY 1) soma_transferido ON soma_transferido.parcela_id=${a}.id
    CROSS JOIN LATERAL (
      SELECT somas.valor, somas.dinheiro, somas.credito, somas.transferido,
        somas.valor - somas.dinheiro - somas.credito - somas.transferido AS saldo
      FROM (SELECT ${a}.valor, COALESCE(soma_dinheiro.total,0) AS dinheiro, COALESCE(soma_credito.total,0) AS credito,
        COALESCE(soma_transferido.total,0) AS transferido) somas
    ) composicao`
}


/** Parte da parcela quitada por devolução (abatimento, sem dinheiro). A composição a soma em `dinheiro`, porque também baixa o saldo. */
export const returnedAmountSql = (installmentAlias = 'parcelas') => `COALESCE((SELECT sum(p.valor) FROM erp.pagamentos p WHERE p.empresa_id=${installmentAlias}.empresa_id AND p.conta_receber_parcela_id=${installmentAlias}.id
    AND p.origem='devolucao' AND p.valor_liquido=0 AND p.estorno_de_pagamento_id IS NULL AND p.estornado_em IS NULL AND p.excluido_em IS NULL),0)`
