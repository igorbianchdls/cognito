import type { ErpEntityField } from '@/products/erp/shared/types'

// Cadastro de pessoa (cliente, fornecedor e transportadora) no padrão de mercado: um cadastro só, com papéis
// marcáveis, dados fiscais, endereço principal, contato de cobrança e observações.
type Role = 'cliente' | 'fornecedor' | 'transportadora'
const PJ = { key: 'tipo', values: ['PJ'] }

export function personFields(role: Role, extra: ErpEntityField[] = []): ErpEntityField[] {
  return [
    { key: 'tipo', label: 'Tipo de pessoa', type: 'select', required: true, section: 'Dados gerais', options: [{ value: 'PJ', label: 'Jurídica' }, { value: 'PF', label: 'Física' }, { value: 'Estrangeira', label: 'Estrangeira' }] },
    { key: 'documento', label: 'CPF/CNPJ', type: 'text', required: role === 'cliente' || role === 'fornecedor', section: 'Dados gerais', span: 2, help: 'Com o CNPJ, "Buscar dados" preenche razão social, endereço e dados fiscais pela Receita.' },
    { key: 'nome', label: 'Nome ou razão social', type: 'text', required: true, section: 'Dados gerais', span: 2 },
    { key: 'nome_fantasia', label: 'Nome fantasia', type: 'text', section: 'Dados gerais', span: 2, showWhen: PJ },
    { key: 'papeis', label: 'Tipo de papel', type: 'checkboxes', section: 'Dados gerais', span: 2, hint: 'É possível marcar mais de um.',
      options: [{ value: 'cliente', label: 'Cliente' }, { value: 'fornecedor', label: 'Fornecedor' }, { value: 'transportadora', label: 'Transportadora' }] },
    { key: 'codigo', label: 'Código do cadastro', type: 'text', section: 'Dados gerais', help: 'Código interno, se a empresa usar.' },
    { key: 'categoria', label: role === 'cliente' ? 'Categoria do cliente' : 'Categoria', type: 'text', section: 'Dados gerais', placeholder: role === 'cliente' ? 'Ex.: Varejo, atacado' : 'Ex.: Insumos, logística' },
    { key: 'status', label: 'Situação', type: 'select', section: 'Dados gerais', options: [{ value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' }] },

    { key: 'email', label: 'E-mail', type: 'email', section: 'Informações adicionais', span: 2 },
    { key: 'telefone', label: 'Telefone comercial', type: 'tel', section: 'Informações adicionais' },
    { key: 'celular', label: 'Telefone celular', type: 'tel', section: 'Informações adicionais' },
    { key: 'data_abertura', label: 'Abertura da empresa', type: 'date', section: 'Informações adicionais', showWhen: PJ },

    { key: 'contato_cobranca_emails', label: 'E-mails de cobrança', type: 'text', section: 'Contato para cobrança e faturamento', span: 2, hint: 'Vendas, cobranças e contratos vão para estes e-mails. Separe por vírgula.' },
    { key: 'contato_cobranca_whatsapp', label: 'WhatsApp de cobrança', type: 'tel', section: 'Contato para cobrança e faturamento' },

    { key: 'optante_simples', label: 'Optante pelo Simples?', type: 'select', section: 'Informações fiscais', options: [{ value: 'nao', label: 'Não' }, { value: 'sim', label: 'Sim' }] },
    { key: 'indicador_inscricao_estadual', label: 'Indicador de inscrição estadual', type: 'select', section: 'Informações fiscais', help: 'Usado na nota fiscal: contribuinte do ICMS, isento ou não contribuinte.',
      options: [{ value: 'contribuinte', label: 'Contribuinte do ICMS' }, { value: 'contribuinte_isento', label: 'Contribuinte isento' }, { value: 'nao_contribuinte', label: 'Não contribuinte' }] },
    { key: 'inscricao_estadual', label: 'Inscrição estadual', type: 'text', section: 'Informações fiscais' },
    { key: 'inscricao_municipal', label: 'Inscrição municipal', type: 'text', section: 'Informações fiscais' },
    { key: 'inscricao_suframa', label: 'Inscrição Suframa', type: 'text', section: 'Informações fiscais', showWhen: PJ },

    { key: 'cep', label: 'CEP', type: 'text', section: 'Endereço', span: 2 },
    { key: 'logradouro', label: 'Endereço', type: 'text', section: 'Endereço', span: 2 },
    { key: 'numero', label: 'Número', type: 'text', section: 'Endereço' },
    { key: 'complemento', label: 'Complemento', type: 'text', section: 'Endereço' },
    { key: 'bairro', label: 'Bairro', type: 'text', section: 'Endereço' },
    { key: 'cidade', label: 'Cidade', type: 'text', section: 'Endereço' },
    { key: 'uf', label: 'Estado (UF)', type: 'text', section: 'Endereço', placeholder: 'SP' },
    { key: 'pais', label: 'País', type: 'text', section: 'Endereço', placeholder: 'Brasil' },

    ...extra,
    { key: 'observacoes', label: 'Observações', type: 'textarea', section: 'Observações', span: 4 },
  ]
}
