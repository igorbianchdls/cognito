import { ERP_TODAY_SQL } from '../core/businessDate'
import { financialCompositionSql } from '../core/repository'

// Relatórios financeiros recriados como consultas (as views antigas foram removidas em 09/09/2026).
// Parâmetros comuns: $1 empresa, $2 início, $3 fim. "Hoje" vem do fuso da empresa (app.erp_time_zone).
const today = ERP_TODAY_SQL

/**
 * Fluxo de caixa mensal: realizado (pagamentos e adiantamentos, líquidos; o estorno de um pagamento tem a data
 * do pagamento estornado, então anula o valor no mesmo mês) e previsto (saldo das parcelas em aberto pelo vencimento; atrasadas entram no mês atual).
 * Contas a pagar em previsão entram no previsto, porque representam saídas esperadas.
 * Transferências entre contas não alteram o caixa total e ficam de fora, exceto as da conta da maquininha
 * (cartão): o saldo da maquininha ainda não é dinheiro disponível; o caixa recebe o repasse ao banco (realizado
 * quando conciliado, previsto na data do repasse pendente).
 */
export const cashFlowSql = () => `WITH params AS (SELECT $2::date AS inicio, $3::date AS fim, ${today} AS hoje),
contas AS (
  SELECT id, coalesce(saldo_inicial, 0) AS saldo_inicial, data_saldo_inicial
  FROM erp.contas_financeiras WHERE empresa_id = $1 AND excluido_em IS NULL AND tipo <> 'maquininha'
),
maquininhas AS (SELECT id FROM erp.contas_financeiras WHERE empresa_id = $1 AND tipo = 'maquininha'),
-- lado: 1 entrada, -1 saída, sempre o do movimento original. O estorno desconta do próprio lado, em vez de somar no outro.
movimentos AS (
  SELECT p.data_pagamento AS data, p.conta_financeira_id, CASE WHEN p.tipo = 'receber' THEN 1 ELSE -1 END AS lado,
    CASE WHEN p.tipo = 'receber' THEN 1 ELSE -1 END * CASE WHEN p.estorno_de_pagamento_id IS NULL THEN 1 ELSE -1 END * p.valor_liquido AS valor
  FROM erp.pagamentos p WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND coalesce(p.conta_financeira_id, 0) NOT IN (SELECT id FROM maquininhas)
  UNION ALL
  -- Repasse da maquininha concluído entra no caixa (e o caminho inverso sai).
  SELECT t.data_transferencia, CASE WHEN t.conta_origem_id IN (SELECT id FROM maquininhas) THEN t.conta_destino_id ELSE t.conta_origem_id END,
    CASE WHEN t.conta_origem_id IN (SELECT id FROM maquininhas) THEN 1 ELSE -1 END,
    CASE WHEN t.conta_origem_id IN (SELECT id FROM maquininhas) THEN t.valor ELSE -t.valor END
  FROM erp.transferencias_financeiras t
  WHERE t.empresa_id = $1 AND t.status = 'concluida' AND t.excluido_em IS NULL
    AND (t.conta_origem_id IN (SELECT id FROM maquininhas)) <> (t.conta_destino_id IN (SELECT id FROM maquininhas))
  UNION ALL
  -- Adiantamento de cliente entra e de fornecedor sai; devolucao inverte; reversao anula o movimento original.
  SELECT a.data_movimento, a.conta_financeira_id,
    CASE WHEN a.lado = 'receber' THEN 1 ELSE -1 END * CASE coalesce(original.tipo, a.tipo) WHEN 'devolucao' THEN -1 ELSE 1 END,
    CASE WHEN a.lado = 'receber' THEN 1 ELSE -1 END
      * CASE coalesce(original.tipo, a.tipo) WHEN 'devolucao' THEN -1 ELSE 1 END
      * CASE WHEN a.tipo = 'reversao' THEN -1 ELSE 1 END * a.valor
  FROM erp.adiantamentos a
  LEFT JOIN erp.adiantamentos original ON original.empresa_id = a.empresa_id AND original.id = a.reversao_de_id
  WHERE a.empresa_id = $1 AND coalesce(a.conta_financeira_id, 0) NOT IN (SELECT id FROM maquininhas)
),
-- Movimentos anteriores ao saldo inicial de uma conta ja estão contidos nesse saldo.
validos AS (
  SELECT m.data, m.lado, m.valor FROM movimentos m LEFT JOIN contas c ON c.id = m.conta_financeira_id
  WHERE c.data_saldo_inicial IS NULL OR m.data >= c.data_saldo_inicial
),
previstos AS (
  SELECT greatest(p.data_vencimento, params.hoje) AS data, composicao.saldo AS valor
  FROM erp.contas_receber_parcelas p
  JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
  ${financialCompositionSql('receber', 'p')}
  CROSS JOIN params
  WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status <> 'cancelado' AND composicao.saldo > 0
  UNION ALL
  SELECT greatest(p.data_vencimento, params.hoje), -composicao.saldo
  FROM erp.contas_pagar_parcelas p
  JOIN erp.contas_pagar c ON c.empresa_id = p.empresa_id AND c.id = p.conta_pagar_id
  ${financialCompositionSql('pagar', 'p')}
  CROSS JOIN params
  WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status <> 'cancelado' AND composicao.saldo > 0
  UNION ALL
  -- Repasses previstos do cartão (maquininha → banco).
  SELECT greatest(t.data_transferencia, params.hoje), t.valor
  FROM erp.transferencias_financeiras t CROSS JOIN params
  WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL
    AND t.conta_origem_id IN (SELECT id FROM maquininhas) AND t.conta_destino_id NOT IN (SELECT id FROM maquininhas)
),
meses AS (
  SELECT generate_series(date_trunc('month', inicio), date_trunc('month', fim), interval '1 month')::date AS mes FROM params
),
realizado AS (
  SELECT date_trunc('month', v.data)::date AS mes, sum(v.valor) FILTER (WHERE v.lado = 1) AS entradas, -sum(v.valor) FILTER (WHERE v.lado = -1) AS saidas
  FROM validos v CROSS JOIN params WHERE v.data BETWEEN params.inicio AND params.fim GROUP BY 1
),
previsto AS (
  SELECT date_trunc('month', pv.data)::date AS mes, sum(pv.valor) FILTER (WHERE pv.valor > 0) AS entradas, -sum(pv.valor) FILTER (WHERE pv.valor < 0) AS saidas
  FROM previstos pv CROSS JOIN params WHERE pv.data BETWEEN params.inicio AND params.fim GROUP BY 1
),
aberturas AS (
  SELECT date_trunc('month', c.data_saldo_inicial)::date AS mes, sum(c.saldo_inicial) AS valor
  FROM contas c CROSS JOIN params WHERE c.data_saldo_inicial BETWEEN params.inicio AND params.fim GROUP BY 1
),
inicial AS (
  SELECT (SELECT coalesce(sum(c.saldo_inicial), 0) FROM contas c WHERE c.data_saldo_inicial IS NULL OR c.data_saldo_inicial < params.inicio)
    + (SELECT coalesce(sum(v.valor), 0) FROM validos v WHERE v.data < params.inicio)
    -- O previsto entre hoje e o início do período também chega ao saldo: o acumulado de um mês não muda com o mês inicial.
    + (SELECT coalesce(sum(pv.valor), 0) FROM previstos pv WHERE pv.data < params.inicio) AS valor
  FROM params
),
linhas AS (
  SELECT meses.mes,
    coalesce(realizado.entradas, 0) AS entradas_realizadas, coalesce(realizado.saidas, 0) AS saidas_realizadas,
    coalesce(previsto.entradas, 0) AS entradas_previstas, coalesce(previsto.saidas, 0) AS saidas_previstas,
    coalesce(aberturas.valor, 0) AS saldo_inicial_contas
  FROM meses
  LEFT JOIN realizado ON realizado.mes = meses.mes
  LEFT JOIN previsto ON previsto.mes = meses.mes
  LEFT JOIN aberturas ON aberturas.mes = meses.mes
)
SELECT linhas.mes AS competencia,
  entradas_realizadas::numeric(18,2), saidas_realizadas::numeric(18,2),
  entradas_previstas::numeric(18,2), saidas_previstas::numeric(18,2), saldo_inicial_contas::numeric(18,2),
  (entradas_realizadas - saidas_realizadas + entradas_previstas - saidas_previstas + saldo_inicial_contas)::numeric(18,2) AS saldo_mes,
  (inicial.valor + sum(entradas_realizadas - saidas_realizadas + entradas_previstas - saidas_previstas + saldo_inicial_contas)
    OVER (ORDER BY linhas.mes))::numeric(18,2) AS saldo_acumulado
FROM linhas CROSS JOIN inicial
ORDER BY linhas.mes`

/**
 * CR-70: saldos em aberto por cliente ou fornecedor e faixa de atraso, na posição da data final do período. O título conta a
 * partir da emissão, e só descontam o saldo os recebimentos, créditos e acordos feitos até essa data. Sem previsões,
 * cancelados ou excluídos.
 */
export function agingSql(side: 'receber' | 'pagar') {
  const entity = side === 'receber' ? 'cliente' : 'fornecedor'
  return `SELECT coalesce(e.nome, min(x.nome_snapshot), 'Sem ${entity}') AS ${entity},
    count(*)::int AS parcelas,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso <= 0), 0)::numeric(18,2) AS a_vencer,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso BETWEEN 1 AND 30), 0)::numeric(18,2) AS vencido_1_30,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso BETWEEN 31 AND 60), 0)::numeric(18,2) AS vencido_31_60,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso BETWEEN 61 AND 90), 0)::numeric(18,2) AS vencido_61_90,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso > 90), 0)::numeric(18,2) AS vencido_mais_90,
    coalesce(sum(x.saldo) FILTER (WHERE x.atraso > 0), 0)::numeric(18,2) AS vencido,
    sum(x.saldo)::numeric(18,2) AS total
  FROM (
    SELECT c.${entity}_id AS entidade_id, c.${entity}_nome_snapshot AS nome_snapshot, composicao.saldo, ($3::date - p.data_vencimento) AS atraso
    FROM erp.contas_${side}_parcelas p
    JOIN erp.contas_${side} c ON c.empresa_id = p.empresa_id AND c.id = p.conta_${side}_id
    ${financialCompositionSql(side, 'p', '$3::date')}
    WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status <> 'cancelado' AND c.status <> 'cancelado'
      AND c.data_emissao <= $3::date AND composicao.saldo > 0 AND $2::date <= $3::date AND c.tipo_lancamento IS DISTINCT FROM 'previsao'
  ) x
  LEFT JOIN erp.entidades e ON e.empresa_id = $1 AND e.id = x.entidade_id
  GROUP BY x.entidade_id, e.nome
  ORDER BY vencido DESC, total DESC, 1`
}

/**
 * CO-06: parte (0 a 1) de uma conta a pagar que é mercadoria para o estoque. Ela não é despesa do período: vira custo
 * (CMV) quando o produto sai. Serviços, itens sem controle de estoque e compras cuja natureza não movimenta estoque
 * (uso e consumo) seguem como despesa. Frete e desconto da compra acompanham os itens, como no custo do estoque.
 */
export const stockPurchaseShareSql = (conta: string) => `coalesce((
  SELECT sum(i.total) FILTER (WHERE p.controla_estoque AND (co.atualiza_estoque OR co.natureza_operacao_id IS NULL OR i.quantidade_recebida > 0)) / nullif(sum(i.total), 0)
  FROM erp.compras co JOIN erp.compras_itens i ON i.empresa_id = co.empresa_id AND i.compra_id = co.id AND i.excluido_em IS NULL
  LEFT JOIN erp.produtos p ON p.empresa_id = i.empresa_id AND p.id = i.produto_id
  WHERE co.empresa_id = ${conta}.empresa_id AND co.id = ${conta}.compra_id), 0)`

/**
 * Resultado por competência: títulos pela data de competência e categoria (rateios distribuem o valor),
 * sem títulos cancelados, previsões ou títulos gerados por renegociação; encargos e descontos de
 * renegociações entram na data do acordo, na categoria de ajuste. A mercadoria comprada para o estoque sai
 * marcada com `fora` (não entra no resultado; ver stockPurchaseShareSql).
 * CO-07: juros, multa, desconto e taxa informados na baixa entram na data da baixa, no grupo 7 (resultado financeiro);
 * o estorno anula na mesma data. Abatimento e crédito de devolução não são dinheiro e ficam de fora.
 * `grupo` fixa o grupo da DRE das linhas sem categoria (nulo = o grupo vem da categoria).
 */
export const settlementAdjustmentsSql = () => `SELECT p.id, p.tipo AS lado, p.data_pagamento AS data, p.estorno_de_pagamento_id IS NOT NULL AS estorno,
    CASE WHEN p.tipo = 'receber' THEN p.conta_receber_parcela_id ELSE p.conta_pagar_parcela_id END AS parcela_id,
    (p.valor_liquido - p.valor) * CASE WHEN p.estorno_de_pagamento_id IS NULL THEN 1 ELSE -1 END AS valor
  FROM erp.pagamentos p
  WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.data_pagamento BETWEEN $2::date AND $3::date
    AND p.valor_liquido <> p.valor AND p.devolucao_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM erp.pagamentos original WHERE original.empresa_id = p.empresa_id AND original.id = p.estorno_de_pagamento_id AND original.devolucao_id IS NOT NULL)`
export const SETTLEMENT_LABELS = { receber: 'Juros, multas e descontos em recebimentos', pagar: 'Juros, multas e descontos em pagamentos' } as const
export const accrualAllocationSql = () => `WITH titulos AS (
  SELECT 'receita'::text AS tipo, 'receber'::text AS lado, c.id, c.data_competencia, c.valor_total, c.categoria_id, 0::numeric AS parte_estoque
  FROM erp.contas_receber c
  WHERE c.empresa_id = $1 AND c.excluido_em IS NULL AND c.status <> 'cancelado' AND c.renegociacao_origem_id IS NULL
    AND c.tipo_lancamento IS DISTINCT FROM 'previsao' AND c.data_competencia BETWEEN $2::date AND $3::date
  UNION ALL
  SELECT 'despesa', 'pagar', c.id, c.data_competencia, c.valor_total, c.categoria_id, ${stockPurchaseShareSql('c')}
  FROM erp.contas_pagar c
  WHERE c.empresa_id = $1 AND c.excluido_em IS NULL AND c.status <> 'cancelado' AND c.renegociacao_origem_id IS NULL
    -- The return already deducts revenue; its reimbursement is a liability settlement.
    AND NOT EXISTS (SELECT 1 FROM erp.devolucoes d WHERE d.empresa_id = c.empresa_id AND d.conta_pagar_id = c.id AND d.tratamento = 'reembolso')
    AND c.tipo_lancamento IS DISTINCT FROM 'previsao' AND c.data_competencia BETWEEN $2::date AND $3::date
),
partes AS (
  SELECT t.tipo, t.lado, t.id, t.data_competencia, coalesce(r.categoria_id, t.categoria_id) AS categoria_id, coalesce(r.valor, t.valor_total) AS valor,
    round(coalesce(r.valor, t.valor_total) * t.parte_estoque, 2) AS estoque
  FROM titulos t
  LEFT JOIN erp.rateios_financeiros r ON r.empresa_id = $1 AND r.excluido_em IS NULL
    AND ((t.lado = 'receber' AND r.conta_receber_id = t.id) OR (t.lado = 'pagar' AND r.conta_pagar_id = t.id))
),
alocado AS (
  SELECT tipo, data_competencia AS data, categoria_id, valor - estoque AS valor, NULL::text AS rotulo, false AS fora, NULL::int AS grupo FROM partes WHERE valor <> estoque
  UNION ALL
  SELECT tipo, data_competencia, NULL::bigint, estoque, 'Compras para estoque', true, -1 FROM partes WHERE estoque <> 0
  UNION ALL
  SELECT CASE WHEN a.lado = 'receber' THEN 'receita' ELSE 'despesa' END, a.data_acordo, a.categoria_ajuste_id, a.encargos - a.desconto, NULL::text, false, NULL::int
  FROM erp.renegociacoes a
  WHERE a.empresa_id = $1 AND a.status = 'efetivada' AND a.data_acordo BETWEEN $2::date AND $3::date AND (a.encargos <> 0 OR a.desconto <> 0)
  UNION ALL
  -- Devoluções de venda reduzem a receita na data da devolução.
  SELECT 'receita', d.data_devolucao, NULL::bigint, -d.valor_total, 'Devoluções de vendas', false, 2
  FROM erp.devolucoes d WHERE d.empresa_id = $1 AND d.data_devolucao BETWEEN $2::date AND $3::date
  UNION ALL
  SELECT CASE WHEN j.lado = 'receber' THEN 'receita' ELSE 'despesa' END, j.data, NULL::bigint, j.valor,
    CASE WHEN j.lado = 'receber' THEN '${SETTLEMENT_LABELS.receber}' ELSE '${SETTLEMENT_LABELS.pagar}' END, false, 7
  FROM (${settlementAdjustmentsSql()}) j
)`
export const accrualResultSql = () => `${accrualAllocationSql()}
SELECT date_trunc('month', alocado.data)::date AS competencia, coalesce(alocado.rotulo, categorias.nome, 'Sem categoria') AS categoria, alocado.tipo,
  sum(CASE WHEN alocado.tipo = 'receita' THEN alocado.valor ELSE -alocado.valor END)::numeric(18,2) AS valor
FROM alocado LEFT JOIN erp.categorias ON categorias.empresa_id = $1 AND categorias.id = alocado.categoria_id
WHERE NOT alocado.fora
GROUP BY 1, alocado.rotulo, categorias.id, categorias.nome, alocado.tipo
ORDER BY 1, alocado.tipo DESC, 2`

// CMV (Fase 2D): custo das saídas de estoque por venda (custo médio no momento da saída), na data da saída;
// devolução de cliente devolve o custo. Valor com sinal de despesa (negativo). Parâmetros: $1 empresa, $2 início, $3 fim.
export const cmvSql = () => `SELECT coalesce(m.data_operacional, (m.ocorrido_em AT TIME ZONE coalesce(nullif(current_setting('app.erp_time_zone', true), ''), 'America/Sao_Paulo'))::date) AS data,
    (m.quantidade * m.custo_unitario)::numeric(18,2) AS valor, coalesce(d.venda_id, CASE WHEN m.origem_tipo = 'venda' THEN m.origem_id END) AS venda_id, m.produto_id
  FROM erp.movimentacoes_estoque m
  LEFT JOIN erp.documentos_estoque d ON d.empresa_id = m.empresa_id AND d.id = m.documento_estoque_id
  WHERE m.empresa_id = $1 AND (m.origem_tipo IN ('venda', 'cancelamento_venda') OR d.venda_id IS NOT NULL)
    AND coalesce(m.data_operacional, (m.ocorrido_em AT TIME ZONE coalesce(nullif(current_setting('app.erp_time_zone', true), ''), 'America/Sao_Paulo'))::date) BETWEEN $2::date AND $3::date`

/**
 * Itens das vendas confirmadas no período, com receita líquida (desconto da venda rateado, sem frete), valor devolvido e custo.
 * Custo: o das saídas de estoque do item, menos o que voltou. As saídas de um kit são as dos componentes, ligadas ao item pelo
 * documento da entrega ou pela reserva. O que ainda não saiu entra por estimativa: o custo das saídas desta venda ou, sem elas, o do
 * cadastro no momento da venda (componente de kit: o custo médio atual). Termina em `itens`; parâmetros: $1 empresa, $2 início, $3 fim.
 */
export const saleItemsCostSql = () => `base AS MATERIALIZED (
    SELECT i.*, v.numero, v.cliente_id,
      round(i.total * CASE WHEN v.subtotal > 0 THEN greatest(v.total - coalesce(v.frete, 0), 0) / v.subtotal ELSE 0 END, 2) AS receita,
      CASE WHEN i.produto_id IS NULL OR v.atendimento_status = 'atendido' THEN 0 ELSE greatest(i.quantidade - coalesce(i.quantidade_atendida, 0), 0) END AS pendente
    FROM erp.vendas_itens i JOIN erp.vendas v ON v.empresa_id = i.empresa_id AND v.id = i.venda_id
    WHERE i.empresa_id = $1 AND i.excluido_em IS NULL AND v.excluido_em IS NULL AND v.tipo_documento <> 'orcamento'
      AND v.status NOT IN ('rascunho', 'cancelada', 'cancelado') AND v.data_venda BETWEEN $2::date AND $3::date
  ), movimentos AS MATERIALIZED (
    SELECT m.id, coalesce(d.venda_id, m.origem_id) AS venda_id, m.produto_id, m.local_estoque_id, m.documento_estoque_id, m.quantidade, m.custo_unitario
    FROM erp.movimentacoes_estoque m LEFT JOIN erp.documentos_estoque d ON d.empresa_id = m.empresa_id AND d.id = m.documento_estoque_id
    WHERE m.empresa_id = $1 AND (d.venda_id IS NOT NULL OR m.origem_tipo = 'venda') AND coalesce(d.venda_id, m.origem_id) IN (SELECT venda_id FROM base)
  ), por_documento AS MATERIALIZED (
    SELECT documento_estoque_id, produto_id, venda_item_id, sum(quantidade) / nullif(sum(sum(quantidade)) OVER (PARTITION BY documento_estoque_id, produto_id), 0) AS parte
    FROM erp.documentos_estoque_itens WHERE empresa_id = $1 AND venda_item_id IS NOT NULL GROUP BY documento_estoque_id, produto_id, venda_item_id
  ), por_reserva AS MATERIALIZED (
    SELECT venda_id, produto_id, local_estoque_id, venda_item_id, sum(quantidade) AS quantidade, sum(quantidade) / nullif(sum(sum(quantidade)) OVER (PARTITION BY venda_id, produto_id, local_estoque_id), 0) AS parte
    FROM erp.reservas_estoque WHERE empresa_id = $1 AND venda_id IN (SELECT venda_id FROM base) GROUP BY venda_id, produto_id, local_estoque_id, venda_item_id
  ), por_produto AS MATERIALIZED (
    SELECT venda_id, produto_id, id AS venda_item_id, quantidade / nullif(sum(quantidade) OVER (PARTITION BY venda_id, produto_id), 0) AS parte FROM base WHERE produto_id IS NOT NULL
  ), ligados AS MATERIALIZED (
    SELECT m.id, m.quantidade * m.custo_unitario * p.parte AS valor, p.venda_item_id FROM movimentos m JOIN por_documento p ON p.documento_estoque_id = m.documento_estoque_id AND p.produto_id = m.produto_id
  ), reservados AS MATERIALIZED (
    SELECT m.id, m.quantidade * m.custo_unitario * p.parte AS valor, p.venda_item_id FROM movimentos m JOIN por_reserva p ON p.venda_id = m.venda_id AND p.produto_id = m.produto_id AND p.local_estoque_id = m.local_estoque_id
    WHERE m.id NOT IN (SELECT id FROM ligados)
  ), custo_real AS MATERIALIZED (
    SELECT venda_item_id, -sum(valor) AS custo FROM (
      SELECT venda_item_id, valor FROM ligados UNION ALL SELECT venda_item_id, valor FROM reservados
      UNION ALL SELECT p.venda_item_id, m.quantidade * m.custo_unitario * p.parte FROM movimentos m JOIN por_produto p ON p.venda_id = m.venda_id AND p.produto_id = m.produto_id
        WHERE m.id NOT IN (SELECT id FROM ligados) AND m.id NOT IN (SELECT id FROM reservados)) partes GROUP BY venda_item_id
  ), custo_saida AS MATERIALIZED (
    SELECT venda_id, produto_id, sum(quantidade * custo_unitario) / sum(quantidade) AS custo FROM movimentos WHERE quantidade < 0 GROUP BY venda_id, produto_id
  ), custo_medio AS MATERIALIZED (
    SELECT produto_id, sum(quantidade_fisica * custo_medio) / sum(quantidade_fisica) AS custo FROM erp.saldos_estoque WHERE empresa_id = $1 AND quantidade_fisica > 0 GROUP BY produto_id
  ), estimativa AS MATERIALIZED (
    SELECT b.id, sum(r.quantidade * coalesce(s.custo, CASE WHEN r.produto_id = b.produto_id THEN nullif(b.custo_unitario, 0) END, nullif(m.custo, 0), p.custo, 0)) / b.quantidade AS custo
    FROM base b JOIN por_reserva r ON r.venda_item_id = b.id JOIN erp.produtos p ON p.empresa_id = $1 AND p.id = r.produto_id
    LEFT JOIN custo_saida s ON s.venda_id = r.venda_id AND s.produto_id = r.produto_id LEFT JOIN custo_medio m ON m.produto_id = r.produto_id
    GROUP BY b.id, b.quantidade
  ), devolucao AS MATERIALIZED (
    SELECT venda_item_id, sum(valor) AS valor, sum(quantidade) AS quantidade FROM erp.devolucoes_itens WHERE empresa_id = $1 GROUP BY venda_item_id
  ), itens AS (
    SELECT b.*, coalesce(d.valor, 0) AS devolvido, coalesce(d.quantidade, 0) AS quantidade_devolvida,
      CASE WHEN c.venda_item_id IS NULL THEN coalesce(e.custo, b.custo_unitario, 0) * b.quantidade ELSE c.custo + coalesce(e.custo, b.custo_unitario, 0) * b.pendente END AS custo,
      b.produto_id IS NOT NULL AND (c.venda_item_id IS NULL OR b.pendente > 0) AS estimado
    FROM base b LEFT JOIN custo_real c ON c.venda_item_id = b.id LEFT JOIN estimativa e ON e.id = b.id LEFT JOIN devolucao d ON d.venda_item_id = b.id
  )`

// Margem (Fase 2D) por venda, item (produto/serviço) ou cliente: receita líquida do item, menos devoluções, menos o custo.
export function marginSql(groupBy: 'venda' | 'item' | 'cliente') {
  const key = groupBy === 'venda' ? "i.numero AS venda, c.nome AS cliente" : groupBy === 'item' ? "i.descricao AS item, CASE WHEN i.produto_id IS NOT NULL THEN 'produto' ELSE 'servico' END AS tipo" : 'c.nome AS cliente'
  const group = groupBy === 'venda' ? 'i.venda_id, i.numero, c.nome' : groupBy === 'item' ? 'i.descricao, 2' : 'c.id, c.nome'
  return `WITH ${saleItemsCostSql()}
  SELECT ${key}, count(*)::int AS itens,
    sum(i.receita - i.devolvido)::numeric(18,2) AS receita_liquida,
    sum(i.custo)::numeric(18,2) AS custo,
    sum(i.receita - i.devolvido - i.custo)::numeric(18,2) AS margem,
    CASE WHEN sum(i.receita - i.devolvido) > 0 THEN round(sum(i.receita - i.devolvido - i.custo) / sum(i.receita - i.devolvido) * 100, 1) END AS margem_percentual,
    bool_or(i.estimado) AS custo_estimado,
    bool_or(i.custo = 0) AS sem_custo
  FROM itens i JOIN erp.entidades c ON c.empresa_id = i.empresa_id AND c.id = i.cliente_id
  GROUP BY ${group} ORDER BY margem DESC NULLS LAST`
}

// Liberado: base faturamento = valor todo; base recebimento = valor × parte recebida da venda (dinheiro + créditos).
export const commissionReleasedSql = () => `WITH recebido AS (
    -- Abatimento por devolução liquida a parcela sem ser recebimento: fica fora do recebido.
    SELECT contas.venda_id, sum(composicao.dinheiro + composicao.credito - abatido.valor) AS recebido
    FROM erp.contas_receber contas
    JOIN erp.contas_receber_parcelas parcelas ON parcelas.empresa_id = contas.empresa_id AND parcelas.conta_receber_id = contas.id AND parcelas.excluido_em IS NULL
    ${financialCompositionSql('receber')}
    CROSS JOIN LATERAL (SELECT coalesce(sum(d.valor), 0) AS valor FROM erp.pagamentos d WHERE d.empresa_id = parcelas.empresa_id
      AND d.conta_receber_parcela_id = parcelas.id AND d.origem = 'devolucao' AND d.estornado_em IS NULL AND d.estorno_de_pagamento_id IS NULL) abatido
    WHERE contas.empresa_id = $1 AND contas.venda_id IS NOT NULL AND contas.excluido_em IS NULL AND contas.status <> 'cancelado'
    GROUP BY contas.venda_id
  ), lancamentos AS (
    SELECT l.*, v.numero AS venda, v.total AS venda_total, cli.nome AS cliente, vend.nome AS vendedor,
      CASE WHEN l.base = 'faturamento' THEN l.valor
        ELSE round(l.valor * least(1, coalesce(r.recebido, 0) / nullif(v.total - coalesce((SELECT sum(dv.valor_total) FROM erp.devolucoes dv
          WHERE dv.empresa_id = v.empresa_id AND dv.venda_id = v.id), 0), 0)), 2) END AS liberado
    FROM erp.comissoes_lancamentos l
    JOIN erp.vendas v ON v.empresa_id = l.empresa_id AND v.id = l.venda_id
    JOIN erp.entidades cli ON cli.empresa_id = v.empresa_id AND cli.id = v.cliente_id
    JOIN erp.entidades vend ON vend.empresa_id = l.empresa_id AND vend.id = l.vendedor_id
    LEFT JOIN recebido r ON r.venda_id = l.venda_id
    WHERE l.empresa_id = $1 AND l.status = 'ativa'
  )`


// Resumo de comissões por vendedor para a página de relatórios (parâmetros: empresa, início, fim).
export const commissionSummarySql = () => `${commissionReleasedSql()}
  SELECT vendedor, count(*)::int AS itens, sum(valor)::numeric(18,2) AS comissao, sum(liberado)::numeric(18,2) AS liberado,
    sum(valor_pago)::numeric(18,2) AS pago, sum(greatest(liberado - valor_pago, 0))::numeric(18,2) AS a_pagar
  FROM lancamentos WHERE competencia BETWEEN $2::date AND $3::date GROUP BY vendedor_id, vendedor ORDER BY vendedor`
