/**
 * Cartões das listas de OS, contratos, compras, estoque e cadastros: os ids (iguais no servidor e na tela) e os nomes.
 * O último id de cada lista é o "todos" (sem filtro).
 */
export type KpiValues = Record<string, { valor: number; quantidade: number }>
export type KpiCardSpec = { id: string; label: string; tone?: 'danger' | 'warning' | 'success' | 'info' }

export const LIST_KPIS = {
  // OS: o Conta Azul não tem cartões nessa lista; o servidor continua calculando (API e conector usam).
  'ordens-servico': [
    { id: 'em_aberto', label: 'Em aberto', tone: 'warning' },
    { id: 'aprovadas', label: 'Aprovadas' },
    { id: 'em_execucao', label: 'Em execução' },
    { id: 'atrasadas', label: 'Atrasadas', tone: 'danger' },
    { id: 'concluidas', label: 'Concluídas', tone: 'success' },
    { id: 'a_faturar', label: 'A faturar', tone: 'warning' },
    { id: 'todos', label: 'Total do período', tone: 'info' },
  ],
  contratos: [
    { id: 'encerrados', label: 'Encerrados', tone: 'danger' },
    { id: 'terminando', label: 'Próximos do término', tone: 'warning' },
    { id: 'ativos', label: 'Ativos', tone: 'success' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  // Compras: um cartão por tipo de movimento, só com a quantidade.
  compras: [
    { id: 'cotacao', label: 'Cotação de compra' },
    { id: 'pedido_recorrente', label: 'Pedido recorrente', tone: 'warning' },
    { id: 'pedido_compra', label: 'Pedido de compra', tone: 'info' },
    { id: 'compra', label: 'Compra', tone: 'success' },
    { id: 'cancelada', label: 'Cancelada', tone: 'danger' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  // Situação de estoque: quantidade de produtos. "soma_disponivel" não vira cartão: é o total disponível do rodapé.
  estoque: [
    { id: 'disponivel', label: 'Disponível', tone: 'success' },
    { id: 'reservado', label: 'Reservado', tone: 'warning' },
    { id: 'esgotado', label: 'Esgotado', tone: 'danger' },
    { id: 'soma_disponivel', label: '' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  movimentacoes: [
    { id: 'entradas', label: 'Entradas', tone: 'success' },
    { id: 'saidas', label: 'Saídas', tone: 'danger' },
    { id: 'transferencias', label: 'Transferências', tone: 'info' },
    { id: 'ajustes', label: 'Ajustes' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  pessoas: [
    { id: 'ativos', label: 'Ativo', tone: 'success' },
    { id: 'inativos', label: 'Inativo' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  itens: [
    { id: 'ativos', label: 'Ativo', tone: 'success' },
    { id: 'inativos', label: 'Inativos' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  devolucoes: [
    { id: 'abatimento', label: 'Abatimentos', tone: 'info' },
    { id: 'credito', label: 'Créditos', tone: 'success' },
    { id: 'reembolso', label: 'Reembolsos', tone: 'warning' },
    { id: 'todos', label: 'Todas', tone: 'info' },
  ],
  inventarios: [
    { id: 'concluidos', label: 'Concluídos', tone: 'success' },
    { id: 'andamento', label: 'Em andamento', tone: 'warning' },
    { id: 'todos', label: 'Todos', tone: 'info' },
  ],
  // Conciliação: transações do extrato. Valor com sinal (crédito soma, débito subtrai).
  conciliacao: [
    { id: 'pendentes', label: 'Pendentes', tone: 'warning' },
    { id: 'conciliadas', label: 'Conciliadas', tone: 'success' },
    { id: 'ignoradas', label: 'Ignoradas' },
    { id: 'todos', label: 'Todas', tone: 'info' },
  ],
  notas: [
    { id: 'rascunhos', label: 'Rascunho' },
    { id: 'transmissao', label: 'Em transmissão', tone: 'warning' },
    { id: 'emitidas', label: 'Emitidas', tone: 'success' },
    { id: 'falhas', label: 'Com falha', tone: 'danger' },
    { id: 'canceladas', label: 'Canceladas' },
    { id: 'todos', label: 'Total do período', tone: 'info' },
  ],
  extrato: [
    { id: 'receitas_abertas', label: 'Receitas em aberto (R$)', tone: 'success' },
    { id: 'receitas_realizadas', label: 'Receitas realizadas (R$)', tone: 'success' },
    { id: 'despesas_abertas', label: 'Despesas em aberto (R$)', tone: 'danger' },
    { id: 'despesas_realizadas', label: 'Despesas realizadas (R$)', tone: 'danger' },
    { id: 'todos', label: 'Total do período (R$)', tone: 'info' },
  ],
} as const satisfies Record<string, readonly KpiCardSpec[]>

export type ListKpiKind = keyof typeof LIST_KPIS
/** Contratos terminam "em breve" quando a data de fim cai nos próximos dias abaixo. */
export const CONTRACT_ENDING_DAYS = 30

export function listKpiIds(kind: ListKpiKind): string[] {
  return LIST_KPIS[kind].map(card => card.id)
}

export function listKpiCards(kind: ListKpiKind, values: KpiValues | null) {
  return (LIST_KPIS[kind] as readonly KpiCardSpec[]).filter(card => !card.id.startsWith('soma_')).map(card => ({ ...card, amount: values?.[card.id]?.valor ?? 0, count: values?.[card.id]?.quantidade ?? 0 }))
}
