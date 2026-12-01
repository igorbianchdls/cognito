import { ERP_TODAY_SQL } from './erpBusinessDate'
import { kpiAggregates, kpiClause, type KpiDefinition } from './erpFinanceKpis'
import { CONTRACT_ENDING_DAYS, listKpiIds, type ListKpiKind } from '@/products/erp/shared/listKpis'

/*
 * Condição (sobre as colunas da lista) e valor somado de cada cartão. A mesma condição filtra a tabela quando o cartão
 * é escolhido, então a quantidade do cartão é sempre o total de linhas que ele mostra.
 */
const DEFINITIONS: Record<ListKpiKind, KpiDefinition<string>> = {
  'ordens-servico': {
    condicao: {
      em_aberto: `status IN ('rascunho', 'orcamento_pendente')`,
      em_execucao: `status IN ('aprovada', 'em_execucao')`,
      atrasadas: `status NOT IN ('concluida', 'cancelada') AND previsao_entrega < ${ERP_TODAY_SQL}`,
      concluidas: `status = 'concluida'`,
      todos: 'true',
    },
    valor: { em_aberto: 'total', em_execucao: 'total', atrasadas: 'total', concluidas: 'total', todos: `CASE WHEN status = 'cancelada' THEN 0 ELSE total END` },
  },
  contratos: {
    condicao: {
      ativos: `status = 'ativo'`,
      terminando: `status = 'ativo' AND data_fim IS NOT NULL AND data_fim >= ${ERP_TODAY_SQL} AND data_fim <= ${ERP_TODAY_SQL} + ${CONTRACT_ENDING_DAYS}`,
      pausados: `status = 'pausado'`,
      encerrados: `status IN ('encerrado', 'cancelado')`,
      todos: 'true',
    },
    // Valor por mês: o valor de cada cobrança dividido pelos meses da periodicidade.
    valor: { ativos: 'valor_mensal', terminando: 'valor_mensal', pausados: 'valor_mensal', encerrados: 'valor_mensal', todos: `CASE WHEN status IN ('ativo', 'pausado', 'rascunho') THEN valor_mensal ELSE 0 END` },
  },
  compras: {
    condicao: {
      em_aberto: `status = 'rascunho'`,
      a_receber: `status IN ('confirmada', 'parcialmente_recebida')`,
      recebidas: `status = 'recebida'`,
      canceladas: `status = 'cancelada'`,
      todos: 'true',
    },
    valor: { em_aberto: 'total', a_receber: 'total', recebidas: 'total', canceladas: 'total', todos: `CASE WHEN status = 'cancelada' THEN 0 ELSE total END` },
  },
  estoque: {
    condicao: {
      abaixo_minimo: `coalesce(estoque_minimo, 0) > 0 AND quantidade_fisica > 0 AND quantidade_fisica < estoque_minimo`,
      sem_estoque: `quantidade_fisica <= 0`,
      com_estoque: `quantidade_fisica > 0`,
      todos: 'true',
    },
    valor: { abaixo_minimo: 'valor_estoque', sem_estoque: '0', com_estoque: 'valor_estoque', todos: 'greatest(valor_estoque, 0)' },
  },
  pessoas: {
    condicao: { ativos: 'ativo', inativos: 'NOT ativo', bloqueados: 'coalesce(bloqueio_comercial, false)', todos: 'true' },
    valor: { ativos: '0', inativos: '0', bloqueados: '0', todos: '0' },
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
