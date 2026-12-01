/**
 * Cartões das listas de OS, contratos, compras, estoque e cadastros: os ids (iguais no servidor e na tela) e os nomes.
 * O último id de cada lista é o "todos" (sem filtro).
 */
export type KpiValues = Record<string, { valor: number; quantidade: number }>
export type KpiCardSpec = { id: string; label: string; tone?: 'danger' | 'warning' | 'success' }

export const LIST_KPIS = {
  'ordens-servico': [
    { id: 'em_aberto', label: 'Em aberto', tone: 'warning' },
    { id: 'em_execucao', label: 'Em execução' },
    { id: 'atrasadas', label: 'Atrasadas', tone: 'danger' },
    { id: 'concluidas', label: 'Concluídas', tone: 'success' },
    { id: 'todos', label: 'Total do período' },
  ],
  contratos: [
    { id: 'ativos', label: 'Ativos', tone: 'success' },
    { id: 'terminando', label: 'Próximos do término', tone: 'warning' },
    { id: 'pausados', label: 'Pausados' },
    { id: 'encerrados', label: 'Encerrados e cancelados', tone: 'danger' },
    { id: 'todos', label: 'Total' },
  ],
  compras: [
    { id: 'em_aberto', label: 'Em aberto', tone: 'warning' },
    { id: 'a_receber', label: 'A receber' },
    { id: 'recebidas', label: 'Recebidas', tone: 'success' },
    { id: 'canceladas', label: 'Canceladas', tone: 'danger' },
    { id: 'todos', label: 'Total do período' },
  ],
  estoque: [
    { id: 'abaixo_minimo', label: 'Abaixo do mínimo', tone: 'warning' },
    { id: 'sem_estoque', label: 'Sem estoque', tone: 'danger' },
    { id: 'com_estoque', label: 'Com estoque', tone: 'success' },
    { id: 'todos', label: 'Total em estoque' },
  ],
  pessoas: [
    { id: 'ativos', label: 'Ativos', tone: 'success' },
    { id: 'inativos', label: 'Inativos' },
    { id: 'bloqueados', label: 'Com bloqueio comercial', tone: 'danger' },
    { id: 'todos', label: 'Total' },
  ],
  itens: [
    { id: 'ativos', label: 'Ativos', tone: 'success' },
    { id: 'inativos', label: 'Inativos' },
    { id: 'todos', label: 'Total' },
  ],
} as const satisfies Record<string, readonly KpiCardSpec[]>

export type ListKpiKind = keyof typeof LIST_KPIS
/** Contratos terminam "em breve" quando a data de fim cai nos próximos dias abaixo. */
export const CONTRACT_ENDING_DAYS = 30

export function listKpiIds(kind: ListKpiKind): string[] {
  return LIST_KPIS[kind].map(card => card.id)
}

export function listKpiCards(kind: ListKpiKind, values: KpiValues | null) {
  return LIST_KPIS[kind].map((card: KpiCardSpec) => ({ ...card, amount: values?.[card.id]?.valor ?? 0, count: values?.[card.id]?.quantidade ?? 0 }))
}
