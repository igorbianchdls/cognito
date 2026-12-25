import { INDICADORES_NFSE } from '@/products/erp/shared/indicadorOperacao'
import type { ErpEntityConfig, ErpEntityRecord } from '@/products/erp/shared/types'

export const servicesConfig: ErpEntityConfig<ErpEntityRecord> = {
  id: 'servicos',
  sectionId: 'cadastros',
  label: 'Serviços',
  singularLabel: 'servico',
  description: 'Cadastre serviços vendidos, preços, custos e classificação comercial.',
  route: '/erp/cadastros/servicos',
  searchPlaceholder: 'Buscar por serviço, código ou categoria',
  primaryActionLabel: 'Novo serviço',
  columns: [
    { key: 'nome', label: 'Serviço', width: 'min-w-[220px]' },
    { key: 'codigo', label: 'Código' },
    { key: 'categoria', label: 'Categoria' },
    { key: 'preco', label: 'Preço', kind: 'currency' },
    { key: 'custo', label: 'Custo', kind: 'currency' },
    { key: 'status', label: 'Status', kind: 'status' },
  ],
  fields: [
    { key: 'nome', label: 'Nome do serviço', type: 'text', required: true, section: 'Informações do serviço', span: 2 },
    { key: 'codigo', label: 'Código interno', type: 'text', placeholder: 'Ex: SERV-001', section: 'Informações do serviço' },
    { key: 'tipo_servico', label: 'Tipo', type: 'select', section: 'Informações do serviço', help: 'Prestado: você vende. Tomado: você contrata de terceiros.', options: [{ value: 'prestado', label: 'Prestado' }, { value: 'tomado', label: 'Tomado' }, { value: 'ambos', label: 'Prestado e tomado' }] },
    { key: 'preco', label: 'Valor de venda', type: 'number', required: true, section: 'Informações do serviço' },
    { key: 'custo', label: 'Valor de custo', type: 'number', section: 'Informações do serviço' },
    { key: 'categoria_id', label: 'Categoria', type: 'select', section: 'Informações do serviço' },
    { key: 'centro_custo_id', label: 'Centro de custo', type: 'select', section: 'Informações do serviço' },
    { key: 'status', label: 'Situação', type: 'select', section: 'Informações do serviço', options: [{value:'ativo',label:'Ativo'},{value:'pausado',label:'Inativo'}] },
    { key: 'descricao', label: 'Descrição', type: 'textarea', section: 'Informações do serviço', span: 4 },
    { key: 'codigo_tributacao_nacional', label: 'Código de tributação nacional (NFS-e)', type: 'text', placeholder: 'Ex: 01.07.01', section: 'Dados fiscais', help: 'Item da Lei Complementar 116 com o desdobro. Confira com o contador.' },
    { key: 'codigo_servico_municipal', label: 'Código de serviço municipal', type: 'text', placeholder: 'Se a prefeitura exigir', section: 'Dados fiscais' },
    { key: 'codigo_nbs', label: 'Código NBS', type: 'text', placeholder: '9 dígitos', section: 'Dados fiscais', help: 'Nomenclatura Brasileira de Serviços. Obrigatório na NFS-e quando a nota leva IBS/CBS.' },
    { key: 'ibscbs_classificacao', label: 'Classificação do IBS/CBS', type: 'text', span: 2, section: 'Reforma tributária (IBS/CBS)', help: 'Tabela oficial da reforma (cClassTrib); o CST vem junto. Vazio: a classificação padrão dos dados fiscais ou, sem ela, a do provedor. Na NFS-e pelo governo é obrigatória em 2027 (Simples e regime normal). Confira com o contador.' },
    { key: 'ibscbs_indicador_operacao', label: 'Indicador da operação (cIndOp)', type: 'select', span: 2, options: INDICADORES_NFSE.map(item => ({ value: item.codigo, label: `${item.codigo} · ${item.nome}` })), section: 'Reforma tributária (IBS/CBS)', help: 'Onde a operação é consumida. Obrigatório com a classificação, menos nos CST 400, 410 e 820. Quando é o domicílio do cliente, a nota exige o endereço dele.' },
  ],
  filters: [
    { key: 'status', label: 'Status', allLabel: 'Todos os status', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'pausado', label: 'Pausado' }] },
  ],
  metrics: [
    { label: 'Serviços ativos', value: '0', detail: 'catálogo conectado' },
    { label: 'Categorias', value: '0', detail: 'classificação comercial' },
    { label: 'Preço médio', value: 'R$ 0,00', detail: 'serviços cadastrados' },
  ],
  emptyState: {
    title: 'Nenhum serviço encontrado',
    description: 'Altere a busca ou cadastre um novo serviço.',
  },
  statusMap: {
    ativo: { label: 'Ativo', tone: 'success' },
    pausado: { label: 'Pausado', tone: 'warning' },
  },
}
