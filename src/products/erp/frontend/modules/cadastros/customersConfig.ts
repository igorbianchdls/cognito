import type { ErpEntityConfig, ErpEntityRecord } from '@/products/erp/shared/types'
import { personFields } from './personFields'

export const customersConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'clientes',
  sectionId: 'cadastros',
  label: 'Clientes',
  singularLabel: 'cliente',
  description: 'Gerencie a base comercial, fiscal e de contato dos clientes.',
  route: '/erp/cadastros/clientes',
  searchPlaceholder: 'Buscar por nome, documento, email ou cidade',
  primaryActionLabel: 'Novo cliente',
  columns: [
    { key: 'nome', label: 'Nome', width: 'min-w-[220px]' },
    { key: 'documento', label: 'Documento', width: 'min-w-[160px]' },
    { key: 'email', label: 'Email', width: 'min-w-[220px]' },
    { key: 'cidade', label: 'Cidade' },
    { key: 'tipo', label: 'Tipo' },
    { key: 'status', label: 'Status', kind: 'status' },
  ],
  fields: personFields('cliente', [
    { key: 'limite_credito', label: 'Limite de crédito (R$)', type: 'number', section: 'Condições comerciais', placeholder: 'Vazio = sem limite', help: 'Vendas que passam do limite em aberto ficam bloqueadas até a liberação pelo financeiro.' },
    { key: 'bloqueio_comercial', label: 'Bloqueado para vendas', type: 'select', section: 'Condições comerciais', options: [{ value: 'nao', label: 'Não' }, { value: 'sim', label: 'Sim' }] },
    { key: 'bloqueio_motivo', label: 'Motivo do bloqueio', type: 'text', section: 'Condições comerciais', span: 2, placeholder: 'Obrigatório quando bloqueado', showWhen: { key: 'bloqueio_comercial', values: ['sim'] } },
  ]),
  filters: [
    { key: 'status', label: 'Status', allLabel: 'Todos os status', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }] },
    { key: 'tipo', label: 'Tipo', allLabel: 'Todos os tipos', options: [{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }] },
  ],
  metrics: [
    { label: 'Clientes ativos', value: '0', detail: 'base conectada', tone: 'success' },
    { label: 'Inativos', value: '0', detail: 'cadastros pausados' },
    { label: 'Ticket médio', value: 'R$ 0,00', detail: 'vendas futuras' },
  ],
  emptyState: {
    title: 'Nenhum cliente encontrado',
    description: 'Ajuste a busca ou cadastre o primeiro cliente.',
  },
  statusMap: {
    ativo: { label: 'Ativo', tone: 'success' },
    inativo: { label: 'Inativo', tone: 'default' },
  },
}
