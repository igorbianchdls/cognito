import type { ErpEntityConfig, ErpEntityRecord } from '@/products/erp/shared/types'

const financialStatusMap = {
  aberto: { label: 'Aberto', tone: 'warning' },
  parcial: { label: 'Parcial', tone: 'warning' },
  pago: { label: 'Pago', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
  vencido: { label: 'Vencido', tone: 'danger' },
} satisfies ErpEntityConfig['statusMap']

export const receivablesConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'contas-a-receber',
  sectionId: 'financeiro',
  label: 'Contas a receber',
  singularLabel: 'conta a receber',
  description: 'Acompanhe títulos gerados por vendas e registre baixas totais ou parciais.',
  route: '/erp/financeiro/contas-a-receber',
  searchPlaceholder: 'Buscar por descrição, documento, cliente ou status',
  primaryActionLabel: 'Nova conta',
  columns: [
    { key: 'descricao', label: 'Descrição', width: 'min-w-[220px]' },
    { key: 'cliente', label: 'Cliente', width: 'min-w-[200px]' },
    { key: 'vencimento', label: 'Vencimento', kind: 'date' },
    { key: 'valor', label: 'Valor', kind: 'currency' },
    { key: 'valor_pago', label: 'Pago', kind: 'currency' },
    { key: 'status', label: 'Status', kind: 'status' },
  ],
  fields: [],
  filters: [
    {
      key: 'status',
      label: 'Status',
      allLabel: 'Todos os status',
      options: [
        { value: 'aberto', label: 'Aberto' },
        { value: 'parcial', label: 'Parcial' },
        { value: 'pago', label: 'Pago' },
        { value: 'vencido', label: 'Vencido' },
      ],
    },
  ],
  metrics: [
    { label: 'A receber', value: 'R$ 0,00', detail: 'títulos abertos', tone: 'warning' },
    { label: 'Recebido', value: 'R$ 0,00', detail: 'baixas registradas', tone: 'success' },
    { label: 'Vencidos', value: '0', detail: 'acompanhar cobrança', tone: 'danger' },
  ],
  emptyState: {
    title: 'Nenhuma conta a receber encontrada',
    description: 'Confirme uma venda para gerar o primeiro título.',
  },
  actions: [
    { id: 'baixar', label: 'Baixar', tone: 'success', confirmMessage: 'Registrar baixa nesta conta a receber?' },
  ],
  statusMap: financialStatusMap,
}

export const payablesConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'contas-a-pagar',
  sectionId: 'financeiro',
  label: 'Contas a pagar',
  singularLabel: 'conta a pagar',
  description: 'Acompanhe compromissos gerados por compras e registre pagamentos.',
  route: '/erp/financeiro/contas-a-pagar',
  searchPlaceholder: 'Buscar por descrição, documento, fornecedor ou status',
  primaryActionLabel: 'Nova conta',
  columns: [
    { key: 'descricao', label: 'Descrição', width: 'min-w-[220px]' },
    { key: 'fornecedor', label: 'Fornecedor', width: 'min-w-[200px]' },
    { key: 'vencimento', label: 'Vencimento', kind: 'date' },
    { key: 'valor', label: 'Valor', kind: 'currency' },
    { key: 'valor_pago', label: 'Pago', kind: 'currency' },
    { key: 'status', label: 'Status', kind: 'status' },
  ],
  fields: [],
  filters: [
    {
      key: 'status',
      label: 'Status',
      allLabel: 'Todos os status',
      options: [
        { value: 'aberto', label: 'Aberto' },
        { value: 'parcial', label: 'Parcial' },
        { value: 'pago', label: 'Pago' },
        { value: 'vencido', label: 'Vencido' },
      ],
    },
  ],
  metrics: [
    { label: 'A pagar', value: 'R$ 0,00', detail: 'títulos abertos', tone: 'warning' },
    { label: 'Pago', value: 'R$ 0,00', detail: 'baixas registradas', tone: 'success' },
    { label: 'Vencidos', value: '0', detail: 'acompanhar caixa', tone: 'danger' },
  ],
  emptyState: {
    title: 'Nenhuma conta a pagar encontrada',
    description: 'Confirme uma compra para gerar o primeiro compromisso.',
  },
  actions: [
    { id: 'baixar', label: 'Baixar', tone: 'success', confirmMessage: 'Registrar baixa nesta conta a pagar?' },
  ],
  statusMap: financialStatusMap,
}

export const financialAccountsConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'contas-financeiras',
  sectionId: 'financeiro',
  label: 'Contas financeiras',
  singularLabel: 'conta financeira',
  description: 'Cadastre caixas, bancos, carteiras e cartoes usados em recebimentos e pagamentos.',
  route: '/erp/financeiro/contas-financeiras',
  searchPlaceholder: 'Buscar por nome, banco, agência ou conta',
  primaryActionLabel: 'Nova conta financeira',
  columns: [
    { key: 'nome', label: 'Nome', width: 'min-w-[220px]' },
    { key: 'tipo_nome', label: 'Tipo' },
    { key: 'banco', label: 'Banco' },
    { key: 'conta_contabil', label: 'Conta contábil', width: 'min-w-[200px]' },
    { key: 'agencia', label: 'Agência' },
    { key: 'conta', label: 'Conta' },
    { key: 'saldo_inicial', label: 'Saldo inicial', kind: 'currency' },
    { key: 'padrao', label: 'Padrão' },
    { key: 'status', label: 'Status', kind: 'status' },
  ],
  fields: [
    {
      key: 'tipo', label: 'Tipo de conta', type: 'select', required: true, section: 'Dados da conta',
      options: [
        { value: 'banco', label: 'Conta corrente ou poupança' },
        { value: 'cartao', label: 'Cartão de crédito' },
        { value: 'caixa', label: 'Caixinha (dinheiro)' },
        { value: 'carteira', label: 'Carteira digital' },
        { value: 'maquininha', label: 'Maquininha de cartão (Stone, Cielo…)' },
        { value: 'outro', label: 'Outro' },
      ],
    },
    { key: 'nome', label: 'Nome da conta', type: 'text', placeholder: 'Ex.: Banco principal, Caixa da loja', required: true, section: 'Dados da conta', span: 2, help: 'Como a conta aparece nos lançamentos e no extrato.' },
    { key: 'banco', label: 'Banco ou instituição', type: 'text', placeholder: 'Ex.: Itaú, Nubank, Stone', section: 'Dados da conta', showWhen: { key: 'tipo', values: ['banco', 'cartao', 'maquininha'] } },
    { key: 'agencia', label: 'Agência', type: 'text', section: 'Dados da conta', showWhen: { key: 'tipo', values: ['banco'] } },
    { key: 'conta', label: 'Número da conta', type: 'text', section: 'Dados da conta', showWhen: { key: 'tipo', values: ['banco'] } },
    { key: 'digito', label: 'Dígito', type: 'text', section: 'Dados da conta', showWhen: { key: 'tipo', values: ['banco'] } },
    { key: 'saldo_inicial', label: 'Saldo inicial (R$)', type: 'number', section: 'Saldo inicial', help: 'Saldo da conta no dia escolhido. Lançamentos anteriores a essa data não entram no saldo.' },
    { key: 'data_saldo_inicial', label: 'Data do saldo inicial', type: 'date', section: 'Saldo inicial' },
    { key: 'padrao', label: 'Conta padrão', type: 'select', section: 'Configurações', help: 'Vem marcada nos novos recebimentos e pagamentos.', options: [{ value: 'nao', label: 'Não' }, { value: 'sim', label: 'Sim' }] },
    { key: 'status', label: 'Situação', type: 'select', section: 'Configurações', options: [{ value: 'ativo', label: 'Ativa' }, { value: 'inativo', label: 'Inativa' }] },
    { key: 'conta_contabil_id', label: 'Conta contábil', type: 'select', section: 'Configurações', span: 2 },
  ],
  chooseFirst: {
    field: 'tipo', title: 'Que tipo de conta você quer cadastrar?',
    descriptions: {
      banco: 'Conta em banco ou cooperativa, com agência e número.', cartao: 'Cartão de crédito da empresa: depois de salvar, informe fechamento e vencimento e lance ou importe a fatura.',
      caixa: 'Dinheiro guardado na empresa.', carteira: 'Mercado Pago, PicPay e outras contas digitais.',
      maquininha: 'Recebimentos das vendas no cartão.', outro: 'Investimentos, aplicações e outras contas.',
    },
  },
  filters: [
    {
      key: 'tipo',
      label: 'Tipo',
      allLabel: 'Todos os tipos',
      options: [
        { value: 'caixa', label: 'Caixa' },
        { value: 'banco', label: 'Banco' },
        { value: 'carteira', label: 'Carteira' },
        { value: 'maquininha', label: 'Maquininha de cartão (Stone, Cielo…)' },
        { value: 'cartao', label: 'Cartão de crédito' },
        { value: 'outro', label: 'Outro' },
      ],
    },
    { key: 'status', label: 'Status', allLabel: 'Todos os status', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }] },
  ],
  metrics: [
    { label: 'Contas ativas', value: '0', detail: 'caixas e bancos conectados', tone: 'success' },
    { label: 'Bancos', value: '0', detail: 'contas bancárias' },
    { label: 'Saldo inicial', value: 'R$ 0,00', detail: 'base cadastrada' },
  ],
  emptyState: {
    title: 'Nenhuma conta financeira encontrada',
    description: 'Cadastre caixa, banco ou carteira para usar nas baixas financeiras.',
  },
  statusMap: {
    ativo: { label: 'Ativo', tone: 'success' },
    inativo: { label: 'Inativo', tone: 'default' },
  },
}

export const financeiroEntityConfigs = [receivablesConfig, payablesConfig, financialAccountsConfig]
