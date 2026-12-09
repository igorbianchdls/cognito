// A lista completa das operações do CRM, na ordem da documentação: daqui saem a API v1, a especificação OpenAPI, a
// página de documentação, o CLI e as ferramentas crm_ do conector. Cada operação fica na pasta do seu domínio; o formato
// e os ajudantes comuns em ./operacao.ts.
import { OPERACOES_ATENDIMENTO, OPERACOES_CONHECIMENTO } from '../atendimento/operacoes'
import { OPERACOES_CAMPOS, OPERACOES_CONTATOS, OPERACOES_EMPRESAS, OPERACOES_PONTUACAO, OPERACOES_SEGMENTOS } from '../contatos/operacoes'
import { OPERACOES_ERP, OPERACOES_WEBHOOKS } from '../integracoes/operacoes'
import { OPERACOES_RELATORIOS } from '../relatorios/operacoes'
import { OPERACOES_ATIVIDADES, OPERACOES_NEGOCIOS } from '../vendas/operacoes'
import { OPERACOES_VENDAS } from '../vendas/operacoesPacote'
import type { OperacaoCrm } from './operacao'

export type { DepsCrm, EscopoCrm, OperacaoCrm } from './operacao'

export const OPERACOES_CRM: OperacaoCrm[] = [...OPERACOES_ATENDIMENTO, ...OPERACOES_CONTATOS, ...OPERACOES_EMPRESAS, ...OPERACOES_CAMPOS,
  ...OPERACOES_NEGOCIOS, ...OPERACOES_ATIVIDADES, ...OPERACOES_PONTUACAO, ...OPERACOES_SEGMENTOS, ...OPERACOES_CONHECIMENTO,
  ...OPERACOES_RELATORIOS, ...OPERACOES_VENDAS, ...OPERACOES_ERP, ...OPERACOES_WEBHOOKS]
export const operacaoCrm = new Map(OPERACOES_CRM.map(o => [o.id, o]))
