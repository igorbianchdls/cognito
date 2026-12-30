import type { ComponentType, CSSProperties } from 'react'

export type ErpSectionId = 'overview' | 'dashboards' | 'cadastros' | 'vendas' | 'compras' | 'estoque' | 'financeiro' | 'relatorios' | 'ecommerce' | 'pdv'

export type ErpModuleId =
  | 'turnos'
  | 'vendas-caixa'
  | 'autorizacoes'
  | 'caixas'
  | 'pedidos-loja'
  | 'expedicao'
  | 'anuncios'
  | 'repasses'
  | 'lojas'
  | 'overview'
  | 'visao-geral'
  | 'financeiro'
  | 'vendas'
  | 'compras'
  | 'estoque'
  | 'resultados'
  | 'clientes'
  | 'fornecedores'
  | 'vendedores'
  | 'transportadoras'
  | 'produtos'
  | 'servicos'
  | 'categorias'
  | 'categorias-cadastro'
  | 'contas-contabeis'
  | 'pedidos'
  | 'vendas-servicos'
  | 'orcamentos-servicos'
  | 'contratos-produtos'
  | 'parcelas-produtos'
  | 'parcelas-servicos'
  | 'parcelas'
  | 'notas-consumidor'
  | 'notas-produto'
  | 'orcamentos'
  | 'notas-fiscais'
  | 'dados-fiscais'
  | 'tabelas-preco'
  | 'gestao-comissoes'
  | 'devolucoes'
  | 'contratos'
  | 'ordens-servico'
  | 'pedidos-compra'
  | 'cotacoes'
  | 'recebimentos'
  | 'parcelas-a-pagar'
  | 'notas-compra'
  | 'notas-recebidas'
  | 'movimentacoes'
  | 'inventario'
  | 'inventarios'
  | 'posicao-estoque'
  | 'locais-estoque'
  | 'transferencias'
  | 'kits'
  | 'conversoes-unidades'
  | 'contas-a-receber'
  | 'extrato'
  | 'centros-custo'
  | 'unidades-medida'
  | 'marcas'
  | 'contas-a-pagar'
  | 'contas-financeiras'
  | 'fluxo-de-caixa'
  | 'conciliacao-bancaria'
  | 'transferencias-financeiras'
  | 'fechamentos'
  | 'formas-pagamento'
  | 'importacoes'
  | 'dre'
  | 'aging-receber'
  | 'aging-pagar'
  | 'giro-estoque'
  | 'dre-caixa'
  | 'dre-competencia'
  | 'fluxo-diario'
  | 'fluxo-mensal'
  | 'posicao-financeira'
  | 'vendas-clientes'
  | 'vendas-vendedores'
  | 'comissoes'
  | 'vendas-produtos'
  | 'compras-fornecedores'
  | 'compras-categorias'
  | 'valor-estoque'
  | 'automacoes'
  | 'contas-em-atraso'
  | 'margem'
  | 'orcado-realizado'
  | 'orcamento'
  | 'metas-vendas' | 'regras-fiscais' | 'documentos-fiscais'
  | 'aprovacoes' | 'fluxo-projetado' | 'cartoes-corporativos' | 'lembretes-cobranca' | 'sugestao-compra'
  | 'lotes' | 'numeros-serie' | 'analise-estoque'

export type ErpEntityFieldType = 'text' | 'email' | 'tel' | 'number' | 'date' | 'select' | 'textarea' | 'checkboxes'

export type ErpEntityRecord = {
  id: string
  [key: string]: string | number | boolean | null | undefined
}

export type ErpNavigationItem = {
  id: ErpSectionId
  label: string
  href: string
  icon: ComponentType<{ className?: string; style?: CSSProperties; stroke?: number }>
  description: string
  modules: ErpModuleNavigationItem[]
}

export type ErpModuleNavigationItem = {
  id: ErpModuleId
  label: string
  href: string
  description: string
}

export type ErpMetric = {
  label: string
  value: string
  detail: string
  tone?: 'default' | 'success' | 'warning' | 'danger'
}

export type ErpTableColumn<TRecord extends ErpEntityRecord = ErpEntityRecord> = {
  key: keyof TRecord & string
  label: string
  kind?: 'text' | 'currency' | 'number' | 'date' | 'status'
  width?: string
}

export type ErpFilterOption = {
  value: string
  label: string
}

export type ErpEntityFilter = {
  key: string
  label: string
  allLabel: string
  options: ErpFilterOption[]
}

export type ErpEntityField = {
  key: string
  label: string
  type: ErpEntityFieldType
  placeholder?: string
  options?: ErpFilterOption[]
  required?: boolean
  /** Seção do formulário em tela cheia ("Dados gerais", "Endereço"...). Sem seção: "Dados gerais". */
  section?: string
  /** Texto do ícone de ajuda (?) ao lado do rótulo. */
  help?: string
  /** Texto de apoio abaixo do campo. */
  hint?: string
  /** Colunas ocupadas na grade de 4 colunas. */
  span?: 1 | 2 | 3 | 4
  /** Mostra o campo só quando outro campo tem um dos valores ("tipo" = "PJ"). */
  showWhen?: { key: string; values: string[] }
}

export type ErpEntityAction = {
  id: 'confirmar' | 'atender' | 'cancelar' | 'baixar'
  label: string
  tone?: 'default' | 'success' | 'warning' | 'danger'
  confirmMessage?: string
}

export type ErpEntityConfig<TRecord extends ErpEntityRecord = ErpEntityRecord> = {
  id: ErpModuleId
  sectionId: ErpSectionId
  label: string
  singularLabel: string
  description: string
  route: string
  searchPlaceholder: string
  primaryActionLabel: string
  columns: ErpTableColumn<TRecord>[]
  fields: ErpEntityField[]
  filters: ErpEntityFilter[]
  metrics: ErpMetric[]
  emptyState: {
    title: string
    description: string
  }
  actions?: ErpEntityAction[]
  statusMap?: Record<string, { label: string; tone: 'default' | 'success' | 'warning' | 'danger' }>
  /** Assistente: ao criar, pede primeiro este campo (em cartões com descrição) e só depois mostra o formulário. */
  chooseFirst?: { field: string; title: string; descriptions?: Record<string, string> }
}
