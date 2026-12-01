import type { ErpEntityConfig, ErpEntityRecord } from '@/products/erp/shared/types'

/** Transportadoras: cadastro de pessoas com o papel de transportadora (frete das vendas). */
export const carriersConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'transportadoras',
  sectionId: 'cadastros',
  label: 'Transportadoras',
  singularLabel: 'transportadora',
  description: 'Transportadoras usadas no frete das vendas e notas.',
  route: '/erp/cadastros/transportadoras',
  searchPlaceholder: 'Nome, documento, e-mail ou cidade',
  primaryActionLabel: 'Nova transportadora',
  columns: [
    { key: 'nome', label: 'Nome', width: 'min-w-[220px]' },
    { key: 'documento', label: 'CPF/CNPJ', width: 'min-w-[160px]' },
    { key: 'email', label: 'E-mail', width: 'min-w-[220px]' },
    { key: 'telefone', label: 'Telefone' },
    { key: 'status', label: 'Situação', kind: 'status' },
  ],
  fields: [
    { key: 'status', label: 'Situação', type: 'select', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }] },
    { key: 'nome', label: 'Nome', type: 'text', required: true },
    { key: 'tipo', label: 'Tipo de pessoa', type: 'select', options: [{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }] },
    { key: 'documento', label: 'CPF/CNPJ', type: 'text' },
    { key: 'email', label: 'E-mail', type: 'text' },
    { key: 'telefone', label: 'Telefone', type: 'text' },
    { key: 'cidade', label: 'Cidade', type: 'text' },
  ],
  filters: [
    { key: 'status', label: 'Situação', allLabel: 'Todas', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }] },
    { key: 'tipo', label: 'Tipo de pessoa', allLabel: 'Todos', options: [{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }] },
  ],
  metrics: [],
  emptyState: { title: 'Nenhuma transportadora encontrada', description: 'Cadastre a primeira transportadora.' },
  statusMap: {
    ativo: { label: 'Ativo', tone: 'success' },
    inativo: { label: 'Inativo', tone: 'default' },
  },
}
