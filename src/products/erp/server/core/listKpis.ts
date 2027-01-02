import { ERP_TODAY_SQL } from './businessDate'
import { kpiAggregates, kpiClause, type KpiDefinition } from '../financeiro/financeKpis'
import { CONTRACT_ENDING_DAYS, listKpiIds, type ListKpiKind } from '@/products/erp/shared/listKpis'

/*
 * Condição (sobre as colunas da lista) e valor somado de cada cartão. A mesma condição filtra a tabela quando o cartão
 * é escolhido, então a quantidade do cartão é sempre o total de linhas que ele mostra.
 */
const DEFINITIONS: Record<ListKpiKind, KpiDefinition<string>> = {
  'ordens-servico': {
    condicao: {
      em_aberto: `status IN ('rascunho', 'orcamento_pendente')`,
      aprovadas: `status = 'aprovada'`,
      em_execucao: `status = 'em_execucao'`,
      // OS-14: proposta que o cliente ainda não aceitou não está atrasada; o prazo só conta depois de aprovada.
      atrasadas: `status IN ('aprovada', 'em_execucao') AND previsao_entrega < ${ERP_TODAY_SQL}`,
      concluidas: `status = 'concluida'`,
      a_faturar: `faturamento IN ('a_faturar', 'em_rascunho')`,
      todos: 'true',
    },
    valor: { em_aberto: 'total', aprovadas: 'total', em_execucao: 'total', atrasadas: 'total', concluidas: 'total', a_faturar: 'total', todos: `CASE WHEN status = 'cancelada' THEN 0 ELSE total END` },
  },
  contratos: {
    condicao: {
      // "vencido" é o contrato que passou da data final sem ser encerrado (CT-16); não gera mais vendas.
      encerrados: `status IN ('encerrado', 'cancelado', 'vencido')`,
      terminando: `status = 'ativo' AND data_fim IS NOT NULL AND data_fim >= ${ERP_TODAY_SQL} AND data_fim <= ${ERP_TODAY_SQL} + ${CONTRACT_ENDING_DAYS}`,
      ativos: `status = 'ativo'`,
      todos: 'true',
    },
    // Valor por mês: o valor de cada cobrança dividido pelos meses da periodicidade.
    valor: { encerrados: 'valor_mensal', terminando: 'valor_mensal', ativos: 'valor_mensal', todos: `CASE WHEN status IN ('encerrado', 'cancelado', 'vencido') THEN 0 ELSE valor_mensal END` },
  },
  // Compras: um cartão por tipo de movimento (como no Conta Azul), só com a quantidade; o valor é o total.
  compras: {
    condicao: {
      cotacao: `tipo_movimento = 'cotacao'`, pedido_recorrente: `tipo_movimento = 'pedido_recorrente'`, pedido_compra: `tipo_movimento = 'pedido_compra'`,
      compra: `tipo_movimento = 'compra'`, cancelada: `tipo_movimento = 'cancelada' OR status = 'cancelada'`, todos: 'true',
    },
    valor: { cotacao: 'total', pedido_recorrente: 'total', pedido_compra: 'total', compra: 'total', cancelada: 'total', todos: 'total' },
  },
  // Situação de estoque, por linha (produto em cada local): disponível, com reserva ou esgotado.
  estoque: {
    condicao: {
      disponivel: `quantidade_disponivel > 0`, reservado: `quantidade_reservada > 0`, esgotado: `quantidade_disponivel <= 0`,
      soma_disponivel: 'true', todos: 'true',
    },
    valor: { disponivel: 'valor_estoque', reservado: 'valor_estoque', esgotado: 'valor_estoque', soma_disponivel: 'quantidade_disponivel', todos: 'valor_estoque' },
  },
  movimentacoes: {
    condicao: {
      entradas: `tipo = 'entrada'`, saidas: `tipo = 'saida'`, transferencias: `tipo IN ('transferencia_entrada', 'transferencia_saida')`,
      ajustes: `tipo IN ('ajuste_entrada', 'ajuste_saida', 'ajuste_custo')`, todos: 'true',
    },
    valor: { entradas: 'quantidade', saidas: 'quantidade', transferencias: 'quantidade', ajustes: 'quantidade', todos: 'quantidade' },
  },
  devolucoes: {
    condicao: { abatimento: `tratamento = 'abater'`, credito: `tratamento = 'credito'`, reembolso: `tratamento = 'reembolso'`, todos: 'true' },
    valor: { abatimento: 'valor_total', credito: 'valor_total', reembolso: 'valor_total', todos: 'valor_total' },
  },
  inventarios: {
    condicao: { concluidos: `status = 'finalizado'`, andamento: `status IN ('rascunho', 'em_contagem')`, todos: 'true' },
    valor: { concluidos: '0', andamento: '0', todos: '0' },
  },
  conciliacao: {
    condicao: { pendentes: `status = 'pendente'`, conciliadas: `status = 'conciliada'`, ignoradas: `status = 'ignorada'`, todos: 'true' },
    valor: Object.fromEntries(['pendentes', 'conciliadas', 'ignoradas', 'todos'].map(id => [id, `CASE WHEN tipo = 'debito' THEN -valor ELSE valor END`])),
  },
  notas: {
    condicao: {
      canceladas: `status IN ('cancelada', 'denegada')`,
      rascunhos: `status = 'rascunho'`, falhas: `status IN ('falha', 'rejeitada')`, transmissao: `status NOT IN ('rascunho', 'falha', 'rejeitada', 'emitida', 'corrigida', 'cancelada', 'denegada')`,
      emitidas: `status IN ('emitida', 'corrigida')`, todos: 'true',
    },
    valor: { canceladas: 'valor_total', rascunhos: 'valor_total', falhas: 'valor_total', transmissao: 'valor_total', emitidas: 'valor_total', todos: `CASE WHEN status IN ('cancelada', 'denegada') THEN 0 ELSE valor_total END` },
  },
  // Extrato: cada linha é uma parcela a receber (valor positivo) ou a pagar (negativo) do período.
  extrato: {
    condicao: {
      receitas_abertas: `natureza = 'receita' AND saldo > 0`, receitas_realizadas: `natureza = 'receita' AND realizado > 0`,
      despesas_abertas: `natureza = 'despesa' AND saldo > 0`, despesas_realizadas: `natureza = 'despesa' AND realizado > 0`, todos: 'true',
    },
    valor: { receitas_abertas: 'saldo', receitas_realizadas: 'realizado', despesas_abertas: 'saldo', despesas_realizadas: 'realizado', todos: `CASE WHEN natureza = 'receita' THEN valor ELSE -valor END` },
  },
  pessoas: {
    condicao: { ativos: 'ativo', inativos: 'NOT ativo', todos: 'true' },
    valor: { ativos: '0', inativos: '0', todos: '0' },
  },
  itens: {
    condicao: { ativos: 'ativo', inativos: 'NOT ativo', todos: 'true' },
    valor: { ativos: '0', inativos: '0', todos: '0' },
  },
}

/** Filtro do cartão escolhido (ignora id desconhecido e o "todos"). */
export function listKpiClause(kind: ListKpiKind, kpi: unknown) {
  const ids = listKpiIds(kind)
  const id = typeof kpi === 'string' && ids.includes(kpi) ? kpi : null
  return kpiClause(DEFINITIONS[kind], id, ids[ids.length - 1])
}

export function listKpiAggregates(kind: ListKpiKind) {
  return kpiAggregates(DEFINITIONS[kind], listKpiIds(kind))
}

export const serviceOrderKpiClause = (kpi: unknown) => listKpiClause('ordens-servico', kpi)
export const serviceOrderKpiAggregates = () => listKpiAggregates('ordens-servico')

/**
 * Monta a lista com cartões a partir do CTE `rows`: `above` (busca e filtros de cima) vale para tabela e cartões;
 * `rowFilter` (situação e cartão escolhido) só para a tabela. Sempre volta pelo menos uma linha, com os cartões
 * (sem registro, `id` nulo), para os cartões não sumirem quando o filtro não acha nada.
 */
export function listWithKpisSql(input: { rowsSql: string; columns: string; above: string; rowFilter: string; order: string; pagination: string; kind: ListKpiKind }) {
  return `WITH rows AS (${input.rowsSql}
     ), base AS (
       SELECT * FROM rows WHERE true${input.above}
     ), kpis AS (
       SELECT ${listKpiAggregates(input.kind)} FROM base
     ), pagina AS (
       SELECT ${input.columns}, count(*) OVER ()::int AS __total FROM base
       WHERE true${input.rowFilter}
       ORDER BY ${input.order}${input.pagination}
     )
     SELECT pagina.*, kpis.* FROM kpis LEFT JOIN pagina ON true
     ORDER BY ${input.order}`
}
