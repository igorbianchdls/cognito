// As operações da API v1 do ERP, num lugar só. Cada uma tem caminho previsível, descrição, os parâmetros e o corpo
// documentados (os mesmos esquemas que a rota valida, ou os campos dos formulários das telas) e aponta para a rota que
// já existe: as regras, permissões, versão e período fechado não são reescritos. Daqui saem a API v1, a especificação
// OpenAPI, a página de documentação, o CLI e as ferramentas do conector que ainda não existiam.
import { z } from 'zod'
import { cadastrosEntityConfigs } from '../../frontend/modules/cadastros/cadastrosConfig'
import { financeiroEntityConfigs } from '../../frontend/modules/financeiro/financeiroConfig'
import { ERP_OPERATION_CONFIGS, type ErpOperationField } from '../../shared/operations'
import type { ErpCapability } from '../../shared/professionalContracts'
import type { ErpEntityConfig } from '../../shared/types'
import { commissionPaymentSchema, commissionRuleSchema, creditUseSchema, priceTableSchema, saleReturnSchema } from '../../shared/commercialPolicyContracts'
import { automationRunSchema, partialStockActionSchema, periodCloseSchema, periodReopenSchema, quoteActionSchema, quoteConvertSchema, reconciliationRuleSchema,
  serviceOrderActionSchema, serviceOrderCreateSchema } from '../../shared/professionalContracts'
import { serviceInvoiceCreateSchema, serviceInvoiceEditSchema } from '../../shared/serviceInvoiceContracts'
import { erpVersionSchema } from '../../shared/erpTransport'
import { bankImportBody } from '../contracts/bankImport'
import { corpoCancelarTransferencia } from '../handlers/transferencias-financeiras/cancelar'
import { contractExecutionBody, recurrenceExecutionBody, reversePaymentBody } from '../contracts/routineExecution'
import { commercialDeleteBody } from '../contracts/commercialDeletion'
import { financialTitleDeleteBody } from '../contracts/financialTitles'
import { approvalConfigSchema, approvalDecisionSchema } from '../../server/core/approvalsRepository'
import { cardEntrySchema, cardImportSchema, cardInvoiceCloseSchema, cardSchema } from '../../server/financeiro/corporateCardsRepository'
import { reminderConfigSchema, reminderSendSchema } from '../../server/financeiro/collectionReminders'
import { purchaseSuggestionOrderSchema } from '../../server/compras/purchaseSuggestionsRepository'

import { fiscalSettingsSchema as fiscal_fiscalSettings_fiscalSettingsSchema } from '../../server/fiscal/settings'
import { corpoConfirmar as anexos_confirmar_corpoConfirmar } from '../handlers/anexos/confirmar'
import { prepareSchema as anexos_index_prepareSchema } from '../handlers/anexos/index'
import { corpoCancelarCompra as compras_cancelar_corpoCancelar } from '../handlers/compras/cancelar'
import { corpoDevolver as compras_devolver_corpoDevolver } from '../handlers/compras/devolver'
import { ruleSchema as conciliacao_lancamentos_ruleSchema } from '../handlers/conciliacao/lancamentos'
import { corpoIgnorar as conciliacao_transacoes_ignorar_corpoIgnorar } from '../handlers/conciliacao/transacoes-ignorar'
import { corpoAlterar as contratos_registro_corpoAlterar } from '../handlers/contratos/registro'
import { corpoPdf as documentos_comerciais_pdf_corpoPdf } from '../handlers/documentos-comerciais/pdf'
import { bodySchema as financeiro_formas_pagamento_bodySchema } from '../handlers/financeiro/formas-pagamento'
import { corpoImportar as importacoes_type_corpoImportar } from '../handlers/importacoes/type'
import { bodySchema as metas_vendas_index_bodySchema } from '../handlers/metas-vendas/index'
import { bodySchema as orcamentos_financeiros_index_bodySchema } from '../handlers/orcamentos-financeiros/index'
import { corpoAlterar as ordens_servico_registro_corpoAlterar } from '../handlers/ordens-servico/registro'
import { corpoAlterar as recorrencias_index_corpoAlterar } from '../handlers/recorrencias/index'
import { corpoConfirmar as vendas_confirmar_corpoConfirmar } from '../handlers/vendas/confirmar'
import { corpoCancelar as vendas_cancelar_corpoCancelar } from '../handlers/vendas/cancelar'

type Modulo = Record<string, unknown>
export type OperacaoErp = {
  id: string; titulo: string; descricao: string; grupo: string
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; caminho: string; escopo: 'leitura' | 'escrita'
  /** Capacidade do perfil que a rota exige (documentação; quem decide é a rota). */
  capacidade?: ErpCapability
  /** Parâmetros da URL (caminho e consulta), validados antes de chamar a rota. */
  parametros?: () => z.AnyZodObject
  /** Corpo JSON: o mesmo esquema que a rota valida. */
  corpo?: () => z.ZodTypeAny
  /** Ferramenta do conector do Claude/ChatGPT que faz o mesmo (existente) ou que nasce desta operação (nova). */
  ferramenta?: { nome: string; nova?: boolean }
  /** A rota pede chave_operacao (UUID) no corpo: vem da Idempotency-Key (obrigatória nesta operação). */
  chaveNoCorpo?: boolean
  /** Resposta não é JSON (PDF, CSV, XML). */
  arquivo?: boolean
  destino: { modulo: () => Promise<Modulo>; params: (p: Record<string, string>) => Record<string, string> }
}

// ---------------------------------------------------------------- campos comuns

const id = (d = 'Identificador do registro.') => z.string().regex(/^[1-9]\d*$/).describe(d)
const lista = (extra: z.ZodRawShape = {}) => z.object({
  page: z.number().int().min(1).max(10000).optional().describe('Página, a partir de 1.'),
  pageSize: z.number().int().min(1).max(100).optional().describe('Itens por página (1 a 100, padrão 20).'),
  query: z.string().max(500).optional().describe('Busca por texto (nome, número, documento…).'),
  ...extra,
}).strict()
const periodo = (de = 'from', ate = 'to') => ({
  [de]: z.string().date().optional().describe('Início do período (AAAA-MM-DD).'),
  [ate]: z.string().date().optional().describe('Fim do período, incluído (AAAA-MM-DD).'),
})
const versao = () => erpVersionSchema.describe('Versão atual do registro (campo versao da leitura): evita gravar por cima de uma alteração de outra pessoa.')
const camposRenegociacao = () => z.object({
  lado: z.enum(['receber', 'pagar']).describe('receber (cliente) ou pagar (fornecedor).'),
  origens: z.array(z.number().int().positive()).min(1).max(100).describe('IDs das parcelas em aberto que entram no acordo (da parcela, não do título), todas do mesmo cliente ou fornecedor.'),
  destinos: z.array(z.object({
    data_vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Vencimento da nova parcela (AAAA-MM-DD).'),
    valor: z.number().positive().multipleOf(0.01).describe('Valor da nova parcela em reais.'),
    descricao: z.string().trim().max(200).optional().describe('Descrição da nova parcela.'),
  }).strict()).min(1).max(48).describe('As novas parcelas. A soma é o saldo das origens, menos o desconto, mais os encargos.'),
  motivo: z.string().trim().min(3).max(1000).describe('Motivo do acordo.'),
  data_acordo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Data do acordo (AAAA-MM-DD), até hoje. Sem ela, vale hoje.'),
  numero: z.string().trim().max(60).optional().describe('Número do acordo. Sem ele, o ERP gera um.'),
  entidade_id: z.number().int().positive().optional().describe('Cliente ou fornecedor. Sem ele, vale o das parcelas de origem.'),
  desconto: z.number().min(0).multipleOf(0.01).optional().describe('Desconto total do acordo em reais.'),
  encargos: z.number().min(0).multipleOf(0.01).optional().describe('Juros e multa do acordo em reais.'),
  categoria_ajuste_id: z.number().int().positive().optional().describe('Categoria financeira do desconto ou dos encargos. Obrigatória quando houver um deles.'),
}).strict()
const envelope = (valores: z.ZodTypeAny, d = 'Os campos do registro.') => z.object({ values: valores.describe(d) }).strict()
const vazio = () => z.object({}).strict()

/** Os campos de um formulário das telas viram um esquema documentado (tipo, opções, obrigatórios). */
function doFormulario(campos: { key: string; label: string; type: string; required?: boolean; options?: { value: string; label: string }[]; placeholder?: string }[], parcial = false) {
  const forma: z.ZodRawShape = {}
  for (const c of campos) {
    let t: z.ZodTypeAny = c.options?.length ? z.enum(c.options.map(o => o.value) as [string, ...string[]])
      : c.type === 'number' ? z.number() : c.type === 'date' ? z.string().date() : z.string()
    const opcoes = c.options?.length ? ` (${c.options.map(o => `${o.value} = ${o.label}`).join(', ')})` : ''
    t = t.describe(`${c.label}${opcoes}${c.placeholder ? `. Ex.: ${c.placeholder}` : ''}.`)
    forma[c.key] = c.required && !parcial ? t : t.optional()
  }
  return z.object(forma).passthrough()
}
const camposOperacao = (f?: ErpOperationField[]) => doFormulario((f ?? []).map(c => ({ ...c, label: c.optionSource ? `${c.label} (id de ${c.optionSource === 'origin-locations' ? 'locations' : c.optionSource})` : c.label })))

// ---------------------------------------------------------------- cadastros (um conjunto de rotas por tipo)

const handlers = {
  cadastrosIndex: () => import('../handlers/cadastros/index'), cadastrosRegistro: () => import('../handlers/cadastros/registro'), cadastrosResumo: () => import('../handlers/cadastros/resumo'),
}
const CADASTROS: { caminho: string; entidade: string; nome: string; plural: string; config: ErpEntityConfig; capacidade: [ErpCapability, ErpCapability] }[] = [
  ...(['clientes', 'fornecedores', 'vendedores', 'produtos', 'servicos', 'categorias', 'categorias-cadastro', 'contas-contabeis'] as const).map(e => {
    const config = cadastrosEntityConfigs.find(c => c.id === e) as ErpEntityConfig
    return { caminho: e, entidade: e, nome: config.singularLabel ?? e, plural: config.label, config, capacidade: ['erp.cadastros.visualizar', 'erp.cadastros.gerenciar'] as [ErpCapability, ErpCapability] }
  }),
  { caminho: 'contas-financeiras', entidade: 'contas-financeiras', nome: 'conta financeira', plural: 'Contas financeiras', config: financeiroEntityConfigs.find(c => c.id === 'contas-financeiras') as ErpEntityConfig,
    capacidade: ['erp.financeiro.visualizar', 'erp.configuracoes.gerenciar'] },
]
function cadastros(): OperacaoErp[] {
  return CADASTROS.flatMap(c => {
    const filtros = Object.fromEntries((c.config.filters ?? []).map(f => [`filter.${f.key}`, z.string().max(100).optional().describe(`Filtro: ${f.label}${f.options?.length ? ` (${f.options.map(o => o.value).join(', ')})` : ''}.`)]))
    const ferramenta = { nome: c.entidade === 'contas-contabeis' || c.entidade === 'categorias-cadastro' ? 'buscar_cadastros' : 'buscar_cadastros' }
    const base = { grupo: 'Cadastros', destino: { modulo: handlers.cadastrosIndex, params: () => ({ entityId: c.entidade }) } }
    const reg = { modulo: handlers.cadastrosRegistro, params: (p: Record<string, string>) => ({ entityId: c.entidade, id: p.id }) }
    return [
      { ...base, id: `${c.caminho}.listar`, titulo: `Listar ${c.plural.toLowerCase()}`, metodo: 'GET', caminho: `/${c.caminho}`, escopo: 'leitura', capacidade: c.capacidade[0],
        descricao: `${c.plural}, com busca, filtros e paginação. Cada item traz id e versao (use em alterar e excluir).`, parametros: () => lista(filtros), ferramenta },
      { ...base, id: `${c.caminho}.criar`, titulo: `Cadastrar ${c.nome}`, metodo: 'POST', caminho: `/${c.caminho}`, escopo: 'escrita', capacidade: c.capacidade[1],
        descricao: `Cria ${c.nome}. Os campos são os do formulário da tela; os obrigatórios estão marcados.`, corpo: () => envelope(doFormulario(c.config.fields), `Campos de ${c.nome}.`),
        ferramenta: c.entidade === 'contas-contabeis' ? { nome: 'criar_conta_contabil', nova: true } : c.entidade === 'categorias-cadastro' ? undefined : { nome: 'criar_cadastro' } },
      { id: `${c.caminho}.ler`, grupo: 'Cadastros', titulo: `Ler ${c.nome}`, metodo: 'GET', caminho: `/${c.caminho}/{id}`, escopo: 'leitura', capacidade: c.capacidade[0],
        descricao: `Um(a) ${c.nome} completo(a), com a versao atual.`, parametros: () => z.object({ id: id() }).strict(), destino: reg, ferramenta: { nome: 'obter_cadastro' } },
      { id: `${c.caminho}.alterar`, grupo: 'Cadastros', titulo: `Alterar ${c.nome}`, metodo: 'PATCH', caminho: `/${c.caminho}/{id}`, escopo: 'escrita', capacidade: c.capacidade[1],
        descricao: `Altera ${c.nome}. Envie a versao lida: se outra pessoa alterou antes, a resposta é 409 VERSION_CONFLICT.`, parametros: () => z.object({ id: id() }).strict(),
        corpo: () => z.object({ values: doFormulario(c.config.fields, true).describe('Campos a alterar.'), expectedVersion: versao() }).strict(), destino: reg, ferramenta: { nome: 'editar_cadastro' } },
      { id: `${c.caminho}.excluir`, grupo: 'Cadastros', titulo: `Excluir ${c.nome}`, metodo: 'DELETE', caminho: `/${c.caminho}/{id}`, escopo: 'escrita', capacidade: c.capacidade[1],
        descricao: `Exclui ${c.nome} sem movimentos (com movimentos, inative pelo campo status).`, parametros: () => z.object({ id: id() }).strict(),
        corpo: () => z.object({ expectedVersion: versao() }).strict(), destino: reg, ferramenta: { nome: 'excluir_cadastro' } },
      { id: `${c.caminho}.resumo`, grupo: 'Cadastros', titulo: `Resumo de ${c.plural.toLowerCase()}`, metodo: 'GET', caminho: `/${c.caminho}/resumo`, escopo: 'leitura', capacidade: c.capacidade[0],
        descricao: `Os números do topo da tela de ${c.plural.toLowerCase()} (ativos, inativos…).`, destino: { modulo: handlers.cadastrosResumo, params: () => ({ entityId: c.entidade }) } },
    ] satisfies OperacaoErp[]
  })
}

// ---------------------------------------------------------------- vendas, compras, financeiro, estoque…

const h = (p: string) => () => import(`../handlers/${p}`) as Promise<Modulo>
const comId = (p: Record<string, string>) => ({ id: p.id })
const sem = () => ({})
const pid = (d?: string) => () => z.object({ id: id(d) }).strict()

function comerciais(): OperacaoErp[] {
  return [
    // Vendas e orçamentos
    { id: 'vendas.listar', grupo: 'Vendas', titulo: 'Listar vendas e orçamentos', metodo: 'GET', caminho: '/vendas', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Vendas e orçamentos (propostas) com busca e paginação.', parametros: () => lista(), destino: { modulo: h('vendas/index'), params: sem }, ferramenta: { nome: 'listar_vendas' } },
    { id: 'vendas.criar', grupo: 'Vendas', titulo: 'Criar venda ou orçamento', metodo: 'POST', caminho: '/vendas', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria uma venda ou orçamento em rascunho com cliente, itens, datas e parcelas. Sem valor unitário, o ERP usa a tabela de preço do cliente ou o preço do cadastro. Envie Idempotency-Key.',
      corpo: () => envelope(z.record(z.unknown()), 'Campos da venda: cliente_id, vendedor_id, tipo (venda ou orcamento), data_venda, data_vencimento, tabela_preco_id, itens [{ produto_id ou servico_id, quantidade, valor_unitario }], parcelas, observacoes.'),
      destino: { modulo: h('vendas/index'), params: sem }, ferramenta: { nome: 'criar_venda' } },
    { id: 'vendas.ler', grupo: 'Vendas', titulo: 'Ler venda', metodo: 'GET', caminho: '/vendas/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Uma venda com itens, parcelas, estoque reservado, versao e histórico.', parametros: pid('Venda.'), destino: { modulo: h('vendas/registro'), params: comId }, ferramenta: { nome: 'obter_venda' } },
    { id: 'vendas.alterar', grupo: 'Vendas', titulo: 'Alterar venda', metodo: 'PATCH', caminho: '/vendas/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Altera uma venda em rascunho (ou o que a situação permite), com a versao lida.', parametros: pid('Venda.'),
      corpo: () => z.object({ values: z.record(z.unknown()).describe('Campos a alterar (os mesmos da criação).'), expectedVersion: versao() }).strict(), destino: { modulo: h('vendas/registro'), params: comId }, ferramenta: { nome: 'editar_venda' } },
    { id: 'vendas.excluir', grupo: 'Vendas', titulo: 'Excluir rascunho de venda', metodo: 'DELETE', caminho: '/vendas/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Exclui uma venda ainda em rascunho (confirmada: cancele).', parametros: pid('Venda.'), corpo: () => commercialDeleteBody, destino: { modulo: h('vendas/registro'), params: comId }, ferramenta: { nome: 'excluir_venda' } },
    { id: 'vendas.confirmar', grupo: 'Vendas', titulo: 'Confirmar venda', metodo: 'POST', caminho: '/vendas/{id}/confirmar', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Confirma: gera as contas a receber e dá baixa no estoque. Com entregarDepois, só reserva, e a baixa é em /atender. Valida crédito, bloqueio e desconto máximo.', parametros: pid('Venda.'),
      corpo: () => vendas_confirmar_corpoConfirmar, destino: { modulo: h('vendas/confirmar'), params: comId }, ferramenta: { nome: 'confirmar_venda' } },
    { id: 'vendas.cancelar', grupo: 'Vendas', titulo: 'Cancelar venda', metodo: 'POST', caminho: '/vendas/{id}/cancelar', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cancela: desfaz as contas em aberto e devolve ao estoque a baixa feita na confirmação. Com entrega registrada à parte ou pagamento, use devolução. Entregue em parte: somenteRestante cancela só o que falta entregar.', parametros: pid('Venda.'), corpo: () => vendas_cancelar_corpoCancelar, destino: { modulo: h('vendas/cancelar'), params: comId }, ferramenta: { nome: 'cancelar_venda' } },
    { id: 'vendas.atender', grupo: 'Vendas', titulo: 'Entregar venda (baixa de estoque)', metodo: 'POST', caminho: '/vendas/{id}/atender', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Dá saída no estoque da venda confirmada com entregarDepois.', parametros: pid('Venda.'), corpo: vazio, destino: { modulo: h('vendas/atender'), params: comId }, ferramenta: { nome: 'atender_venda' } },
    { id: 'vendas.atender_parcial', grupo: 'Vendas', titulo: 'Entregar parte da venda', metodo: 'POST', caminho: '/vendas/{id}/atender-parcial', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Dá saída só das quantidades informadas de cada item.', parametros: pid('Venda.'), corpo: () => partialStockActionSchema, destino: { modulo: h('vendas/atender-parcial'), params: comId } },
    { id: 'vendas.devolucoes', grupo: 'Vendas', titulo: 'Devoluções de uma venda', metodo: 'GET', caminho: '/vendas/{id}/devolucoes', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'As devoluções já feitas numa venda e o que ainda pode voltar.', parametros: pid('Venda.'), destino: { modulo: h('devolucoes/venda'), params: comId } },
    { id: 'vendas.devolver', grupo: 'Vendas', titulo: 'Registrar devolução de venda', metodo: 'POST', caminho: '/vendas/{id}/devolucoes', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Devolve itens: volta o estoque e trata o valor como abatimento, crédito do cliente ou reembolso. Exige Idempotency-Key.', parametros: pid('Venda.'),
      corpo: () => z.object({ values: saleReturnSchema.describe('Itens, quantidades, tratamento (abatimento, credito ou reembolso) e motivo.') }).strict(), destino: { modulo: h('devolucoes/venda'), params: comId }, ferramenta: { nome: 'registrar_devolucao' } },
    { id: 'vendas.pre_validacao_fiscal', grupo: 'Vendas', titulo: 'Conferir dados fiscais da venda', metodo: 'GET', caminho: '/vendas/{id}/pre-validacao-fiscal', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Lista o que falta para emitir a nota da venda (cadastro do cliente, NCM, CFOP…).', parametros: () => z.object({ id: id('Venda.'), ambiente: z.enum(['homologacao', 'producao']).optional().describe('Ambiente fiscal.') }).strict(),
      destino: { modulo: h('vendas/pre-validacao-fiscal'), params: comId } },
    { id: 'vendas.catalogos', grupo: 'Vendas', titulo: 'Opções para vendas', metodo: 'GET', caminho: '/vendas/catalogos', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Clientes, vendedores, produtos, serviços, formas de pagamento e tabelas de preço para montar uma venda.', destino: { modulo: h('vendas/catalogos'), params: sem }, ferramenta: { nome: 'buscar_apoio' } },
    { id: 'orcamentos.acao', grupo: 'Vendas', titulo: 'Enviar, aprovar ou recusar orçamento', metodo: 'POST', caminho: '/orcamentos/{id}/acao', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Muda a situação de um orçamento (enviar, aprovar, recusar, reabrir, arquivar).', parametros: pid('Orçamento (id da venda tipo orcamento).'), corpo: () => quoteActionSchema,
      destino: { modulo: h('orcamentos/acao'), params: comId }, ferramenta: { nome: 'alterar_orcamento' } },
    { id: 'orcamentos.converter', grupo: 'Vendas', titulo: 'Converter orçamento em venda', metodo: 'POST', caminho: '/orcamentos/{id}/converter', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Transforma o orçamento aprovado numa venda.', parametros: pid('Orçamento.'), corpo: () => quoteConvertSchema, destino: { modulo: h('orcamentos/converter'), params: comId }, ferramenta: { nome: 'converter_orcamento' } },
    { id: 'documentos.pdf', grupo: 'Vendas', titulo: 'PDF de orçamento ou ordem de serviço', metodo: 'GET', caminho: '/documentos/{tipo}/{id}/pdf', escopo: 'leitura', capacidade: 'erp.vendas.visualizar', arquivo: true,
      descricao: 'O PDF do orçamento ou da ordem de serviço (para enviar ao cliente).', parametros: () => z.object({ tipo: z.enum(['orcamento', 'ordem_servico']).describe('Tipo do documento.'), id: id('Documento.'),
        revisao: z.number().int().positive().optional().describe('Revisão arquivada (padrão: a atual).') }).strict(),
      destino: { modulo: h('documentos-comerciais/pdf'), params: p => ({ tipo: p.tipo, id: p.id }) }, ferramenta: { nome: 'obter_documento_comercial' } },
    { id: 'documentos.arquivar', grupo: 'Vendas', titulo: 'Arquivar revisão do documento', metodo: 'POST', caminho: '/documentos/{tipo}/{id}/pdf', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Guarda o PDF da revisão atual (o que foi enviado ao cliente fica registrado).', parametros: () => z.object({ tipo: z.enum(['orcamento', 'ordem_servico']).describe('Tipo do documento.'), id: id('Documento.') }).strict(),
      corpo: () => documentos_comerciais_pdf_corpoPdf, destino: { modulo: h('documentos-comerciais/pdf'), params: p => ({ tipo: p.tipo, id: p.id }) }, ferramenta: { nome: 'arquivar_documento_comercial' } },
    // Devoluções
    { id: 'devolucoes.listar', grupo: 'Vendas', titulo: 'Listar devoluções', metodo: 'GET', caminho: '/devolucoes', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Devoluções de venda, com o tratamento do valor e o crédito restante do cliente.', parametros: () => lista({ com_credito: z.enum(['1', 'true']).optional().describe('Só as que ainda têm crédito para usar.') }),
      destino: { modulo: h('devolucoes/index'), params: sem }, ferramenta: { nome: 'listar_devolucoes', nova: true } },
    { id: 'devolucoes.ler', grupo: 'Vendas', titulo: 'Ler devolução', metodo: 'GET', caminho: '/devolucoes/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Uma devolução com itens e o uso do crédito.', parametros: pid('Devolução.'), destino: { modulo: h('devolucoes/registro'), params: comId } },
    { id: 'devolucoes.usar_credito', grupo: 'Vendas', titulo: 'Usar crédito de devolução', metodo: 'POST', caminho: '/devolucoes/{id}/usar-credito', escopo: 'escrita', capacidade: 'erp.financeiro.baixar',
      descricao: 'Abate o crédito do cliente numa parcela a receber (sem entrada de caixa).', parametros: pid('Devolução.'),
      corpo: () => z.object({ values: creditUseSchema.describe('Parcela a abater e valor.') }).strict(), destino: { modulo: h('devolucoes/usar-credito'), params: comId }, ferramenta: { nome: 'usar_credito_devolucao', nova: true } },
    // Tabelas de preço, metas, comissões
    { id: 'tabelas_preco.listar', grupo: 'Preços e comissões', titulo: 'Listar tabelas de preço', metodo: 'GET', caminho: '/tabelas-preco', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'Tabelas de preço (por cliente, faixa de quantidade, preço mínimo e desconto máximo).', parametros: () => lista(), destino: { modulo: h('tabelas-preco/index'), params: sem }, ferramenta: { nome: 'listar_tabelas_preco', nova: true } },
    { id: 'tabelas_preco.criar', grupo: 'Preços e comissões', titulo: 'Criar tabela de preço', metodo: 'POST', caminho: '/tabelas-preco', escopo: 'escrita', capacidade: 'erp.cadastros.gerenciar',
      descricao: 'Cria uma tabela de preço com os itens e as faixas.', corpo: () => z.object({ values: priceTableSchema.describe('Nome, vigência, itens (produto ou serviço, preço, faixas de quantidade), preço mínimo e desconto máximo.') }).strict(),
      destino: { modulo: h('tabelas-preco/index'), params: sem }, ferramenta: { nome: 'criar_tabela_preco', nova: true } },
    { id: 'tabelas_preco.ler', grupo: 'Preços e comissões', titulo: 'Ler tabela de preço', metodo: 'GET', caminho: '/tabelas-preco/{id}', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'Uma tabela de preço com os itens e a versao.', parametros: pid('Tabela de preço.'), destino: { modulo: h('tabelas-preco/registro'), params: comId } },
    { id: 'tabelas_preco.alterar', grupo: 'Preços e comissões', titulo: 'Alterar tabela de preço', metodo: 'PATCH', caminho: '/tabelas-preco/{id}', escopo: 'escrita', capacidade: 'erp.cadastros.gerenciar',
      descricao: 'Substitui a tabela de preço (a tabela inteira, com a versao lida).', parametros: pid('Tabela de preço.'),
      corpo: () => z.object({ expectedVersion: versao(), values: priceTableSchema.describe('A tabela completa.') }).strict(), destino: { modulo: h('tabelas-preco/registro'), params: comId }, ferramenta: { nome: 'alterar_tabela_preco', nova: true } },
    { id: 'tabelas_preco.excluir', grupo: 'Preços e comissões', titulo: 'Excluir tabela de preço', metodo: 'DELETE', caminho: '/tabelas-preco/{id}', escopo: 'escrita', capacidade: 'erp.cadastros.gerenciar',
      descricao: 'Exclui uma tabela de preço que nenhum cliente usa.', parametros: pid('Tabela de preço.'), corpo: () => z.object({ expectedVersion: versao() }).strict(), destino: { modulo: h('tabelas-preco/registro'), params: comId } },
    { id: 'metas.listar', grupo: 'Preços e comissões', titulo: 'Metas de venda e atingimento', metodo: 'GET', caminho: '/metas-vendas', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Metas por mês e vendedor (ou da empresa) e quanto já foi vendido.', parametros: () => z.object(periodo('inicio', 'fim')).strict(), destino: { modulo: h('metas-vendas/index'), params: sem }, ferramenta: { nome: 'listar_metas_vendas', nova: true } },
    { id: 'metas.definir', grupo: 'Preços e comissões', titulo: 'Definir meta de venda', metodo: 'POST', caminho: '/metas-vendas', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Define (ou troca) a meta de um mês, da empresa ou de um vendedor.', corpo: () => metas_vendas_index_bodySchema,
      destino: { modulo: h('metas-vendas/index'), params: sem }, ferramenta: { nome: 'definir_meta_venda', nova: true } },
    { id: 'comissoes.listar', grupo: 'Preços e comissões', titulo: 'Comissões', metodo: 'GET', caminho: '/comissoes', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Comissões por vendedor: previstas, liberadas (venda recebida) e pagas. Sem período, traz o mês atual até hoje; `periodo` diz as datas usadas.', parametros: () => lista({ ...periodo('inicio', 'fim'), vendedor_id: id('Vendedor.').optional() }),
      destino: { modulo: h('comissoes/index'), params: sem }, ferramenta: { nome: 'listar_comissoes', nova: true } },
    { id: 'comissoes.pagar', grupo: 'Preços e comissões', titulo: 'Pagar comissões', metodo: 'POST', caminho: '/comissoes/pagar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Gera a conta a pagar das comissões liberadas de um vendedor. Exige Idempotency-Key.', corpo: () => z.object({ values: commissionPaymentSchema.describe('Vendedor, comissões e vencimento.') }).strict(),
      destino: { modulo: h('comissoes/pagar'), params: sem }, ferramenta: { nome: 'pagar_comissoes', nova: true } },
    { id: 'comissoes.regras', grupo: 'Preços e comissões', titulo: 'Regras de comissão', metodo: 'GET', caminho: '/comissoes/regras', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'As regras de comissão (por vendedor, produto, categoria; percentual sobre venda ou recebimento).', parametros: () => lista(), destino: { modulo: h('comissoes/regras'), params: sem } },
    { id: 'comissoes.criar_regra', grupo: 'Preços e comissões', titulo: 'Criar regra de comissão', metodo: 'POST', caminho: '/comissoes/regras', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria uma regra de comissão.', corpo: () => z.object({ values: commissionRuleSchema.describe('Vendedor, alcance, percentual e base.') }).strict(), destino: { modulo: h('comissoes/regras'), params: sem }, ferramenta: { nome: 'criar_regra_comissao', nova: true } },
    { id: 'comissoes.alterar_regra', grupo: 'Preços e comissões', titulo: 'Alterar regra de comissão', metodo: 'PATCH', caminho: '/comissoes/regras/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Altera uma regra de comissão (vale para as próximas vendas).', parametros: pid('Regra.'), corpo: () => z.object({ expectedVersion: versao(), values: commissionRuleSchema.describe('A regra completa.') }).strict(),
      destino: { modulo: h('comissoes/regra'), params: comId } },
    { id: 'comissoes.excluir_regra', grupo: 'Preços e comissões', titulo: 'Excluir regra de comissão', metodo: 'DELETE', caminho: '/comissoes/regras/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Exclui uma regra de comissão.', parametros: pid('Regra.'), corpo: () => z.object({ expectedVersion: versao() }).strict(), destino: { modulo: h('comissoes/regra'), params: comId } },
    // Ordens de serviço e contratos
    { id: 'ordens.listar', grupo: 'Serviços e contratos', titulo: 'Listar ordens de serviço', metodo: 'GET', caminho: '/ordens-servico', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Ordens de serviço com situação, cliente e equipamento.', parametros: () => z.object({ pagina: z.number().int().min(1).optional().describe('Página.'), por_pagina: z.number().int().min(1).max(100).optional().describe('Itens por página.'),
        query: z.string().max(500).optional().describe('Busca.'), status: z.string().max(40).optional().describe('Situação.'),
        faturamento: z.enum(['a_faturar', 'em_rascunho', 'faturada']).optional().describe('Concluídas sem venda, com a venda em rascunho ou já faturadas.') }).strict(), destino: { modulo: h('ordens-servico/index'), params: sem }, ferramenta: { nome: 'listar_ordens_servico' } },
    { id: 'ordens.criar', grupo: 'Serviços e contratos', titulo: 'Criar ordem de serviço', metodo: 'POST', caminho: '/ordens-servico', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Abre uma ordem de serviço.', corpo: () => serviceOrderCreateSchema, destino: { modulo: h('ordens-servico/index'), params: sem }, ferramenta: { nome: 'criar_ordem_servico' } },
    { id: 'ordens.ler', grupo: 'Serviços e contratos', titulo: 'Ler ordem de serviço', metodo: 'GET', caminho: '/ordens-servico/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Uma ordem de serviço com itens, histórico e versao.', parametros: pid('Ordem de serviço.'), destino: { modulo: h('ordens-servico/registro'), params: comId }, ferramenta: { nome: 'obter_ordem_servico' } },
    { id: 'ordens.alterar', grupo: 'Serviços e contratos', titulo: 'Alterar ordem de serviço', metodo: 'PATCH', caminho: '/ordens-servico/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Altera uma ordem de serviço com a versao lida.', parametros: pid('Ordem de serviço.'), corpo: () => ordens_servico_registro_corpoAlterar,
      destino: { modulo: h('ordens-servico/registro'), params: comId }, ferramenta: { nome: 'editar_ordem_servico' } },
    { id: 'ordens.acao', grupo: 'Serviços e contratos', titulo: 'Aprovar, iniciar ou concluir ordem de serviço', metodo: 'POST', caminho: '/ordens-servico/{id}/acao', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Avança a ordem (aprovar → iniciar → concluir) ou gera orçamento ou venda dela.', parametros: pid('Ordem de serviço.'), corpo: () => serviceOrderActionSchema,
      destino: { modulo: h('ordens-servico/acao'), params: comId }, ferramenta: { nome: 'alterar_ordem_servico' } },
    { id: 'contratos.listar', grupo: 'Serviços e contratos', titulo: 'Listar contratos', metodo: 'GET', caminho: '/contratos', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Contratos de venda recorrente, com próxima geração e situação.', parametros: () => lista(), destino: { modulo: h('operacoes/resource'), params: () => ({ resource: 'contratos' }) }, ferramenta: { nome: 'listar_contratos' } },
    { id: 'contratos.criar', grupo: 'Serviços e contratos', titulo: 'Criar contrato', metodo: 'POST', caminho: '/contratos', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria um contrato recorrente (gera as vendas no calendário).', corpo: () => envelope(camposOperacao(ERP_OPERATION_CONFIGS.contratos.fields), 'Campos do contrato.'),
      destino: { modulo: h('operacoes/resource'), params: () => ({ resource: 'contratos' }) }, ferramenta: { nome: 'criar_contrato' } },
    { id: 'contratos.ler', grupo: 'Serviços e contratos', titulo: 'Ler contrato', metodo: 'GET', caminho: '/contratos/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Um contrato com versões, itens e gerações.', parametros: pid('Contrato.'), destino: { modulo: h('contratos/registro'), params: comId }, ferramenta: { nome: 'obter_contrato' } },
    { id: 'contratos.alterar', grupo: 'Serviços e contratos', titulo: 'Nova versão, suspender, retomar ou encerrar contrato', metodo: 'PATCH', caminho: '/contratos/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria uma nova versão (itens e valores a partir de uma data) ou muda a situação.', parametros: pid('Contrato.'), corpo: () => contratos_registro_corpoAlterar,
      destino: { modulo: h('contratos/registro'), params: comId }, ferramenta: { nome: 'alterar_contrato' } },
    { id: 'contratos.processar', grupo: 'Serviços e contratos', titulo: 'Gerar as vendas dos contratos agora', metodo: 'POST', caminho: '/contratos/processar', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Roda a geração das vendas dos contratos vencidos (o ERP também roda sozinho todo dia).', corpo: () => contractExecutionBody, destino: { modulo: h('contratos/processar'), params: sem } },
    // NFS-e simulada
    { id: 'nfse.listar', grupo: 'Notas de serviço', titulo: 'Listar notas de serviço', metodo: 'GET', caminho: '/notas-servico', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'NFS-e simuladas (sem validade fiscal): rascunhos, emitidas e canceladas.', parametros: () => z.object({ busca: z.string().max(200).optional().describe('Número ou cliente.'), status: z.string().max(40).optional().describe('Situação.'),
        ...periodo('inicio', 'fim'), pagina: z.number().int().min(1).optional().describe('Página.'), por_pagina: z.number().int().min(1).max(100).optional().describe('Itens por página.') }).strict(),
      destino: { modulo: h('notas-servico/index'), params: sem }, ferramenta: { nome: 'listar_notas_servico' } },
    { id: 'nfse.criar', grupo: 'Notas de serviço', titulo: 'Criar rascunho de NFS-e', metodo: 'POST', caminho: '/notas-servico', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria o rascunho de uma NFS-e simulada.', corpo: () => serviceInvoiceCreateSchema, destino: { modulo: h('notas-servico/index'), params: sem }, ferramenta: { nome: 'criar_nota_servico' } },
    { id: 'nfse.ler', grupo: 'Notas de serviço', titulo: 'Ler NFS-e', metodo: 'GET', caminho: '/notas-servico/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Uma NFS-e simulada com itens, retenções, eventos e versao.', parametros: pid('Nota.'), destino: { modulo: h('notas-servico/detail'), params: comId }, ferramenta: { nome: 'obter_nota_servico' } },
    { id: 'nfse.alterar', grupo: 'Notas de serviço', titulo: 'Alterar rascunho de NFS-e', metodo: 'PATCH', caminho: '/notas-servico/{id}', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Altera o rascunho.', parametros: pid('Nota.'), corpo: () => serviceInvoiceEditSchema, destino: { modulo: h('notas-servico/detail'), params: comId }, ferramenta: { nome: 'editar_nota_servico' } },
    ...(['simular', 'consultar', 'cancelar', 'excluir'] as const).map(op => ({ id: `nfse.${op}`, grupo: 'Notas de serviço', titulo: { simular: 'Emitir NFS-e (simulada)', consultar: 'Consultar retorno da NFS-e', cancelar: 'Cancelar NFS-e', excluir: 'Excluir rascunho de NFS-e' }[op],
      metodo: 'POST' as const, caminho: `/notas-servico/{id}/${op}`, escopo: 'escrita' as const, capacidade: 'erp.vendas.gerenciar' as const,
      descricao: { simular: 'Monta a DPS nacional e simula o envio (cenario: sucesso, rejeicao ou demora).', consultar: 'Consulta o retorno de uma emissão em andamento.', cancelar: 'Cancela uma NFS-e emitida (com motivo e código).', excluir: 'Exclui um rascunho (com motivo).' }[op],
      parametros: pid('Nota.'), corpo: () => z.object({ chave_operacao: z.string().uuid().describe('UUID que identifica o pedido (repetir o mesmo não emite duas vezes).'), versao: versao(),
        cenario: z.enum(['sucesso', 'rejeicao', 'demora']).optional().describe('Simulação: o que o provedor responde.'), motivo: z.string().max(1000).optional().describe('Motivo (cancelar e excluir).'),
        codigo_motivo: z.string().max(10).optional().describe('Código do motivo do cancelamento.') }).passthrough(),
      destino: { modulo: h('notas-servico/operation'), params: (p: Record<string, string>) => ({ id: p.id, operation: op }) },
      ferramenta: { nome: { simular: 'emitir_nota_servico', consultar: 'consultar_nota_servico', cancelar: 'cancelar_nota_servico', excluir: 'excluir_nota_servico' }[op] } })),
    ...(['validar', 'pdf', 'xml'] as const).map(op => ({ id: `nfse.${op}`, grupo: 'Notas de serviço', titulo: { validar: 'Validar NFS-e antes de emitir', pdf: 'PDF da NFS-e', xml: 'XML da NFS-e' }[op],
      metodo: 'GET' as const, caminho: `/notas-servico/{id}/${op}`, escopo: 'leitura' as const, capacidade: 'erp.vendas.visualizar' as const, arquivo: op !== 'validar',
      descricao: { validar: 'Lista o que impede a emissão (dados do prestador, do tomador, valores).', pdf: 'O PDF demonstrativo (simulação).', xml: 'O XML da DPS (simulação).' }[op],
      parametros: () => z.object({ id: id('Nota.'), ...(op === 'pdf' ? { versao: z.number().int().positive().optional().describe('Versão arquivada.'), layout: z.number().int().positive().optional().describe('Versão do layout.') } : {}) }).strict(),
      destino: { modulo: h('notas-servico/operation'), params: (p: Record<string, string>) => ({ id: p.id, operation: op }) } })),
    // Todas as notas, NF-e/NFC-e reais, lote, e-mail e pacote do contador
    { id: 'notas.listar', grupo: 'Notas fiscais', titulo: 'Listar todas as notas fiscais', metodo: 'GET', caminho: '/notas-fiscais', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Todas as notas da empresa numa lista: NFS-e, NF-e e NFC-e emitidas (inclusive devoluções) e notas de compra, reais ou simuladas, com contraparte, valor e situação. summary traz emitidas, com erro, em andamento, rascunhos e o total emitido no período.',
      parametros: () => z.object({ tipo: z.enum(['nfse', 'nfe', 'nfce']).optional().describe('Tipo da nota.'), direcao: z.enum(['saida', 'entrada']).optional().describe('saida = emitida pela empresa; entrada = recebida/compra.'),
        status: z.string().max(40).optional().describe('Situação (rascunho, aguardando_retorno, emitida, falha, cancelada).'), modo: z.enum(['real', 'simulacao']).optional().describe('Real (com validade fiscal) ou simulação.'),
        busca: z.string().max(200).optional().describe('Número, chave de acesso ou nome da contraparte.'), inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Data inicial (AAAA-MM-DD).'),
        fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Data final (AAAA-MM-DD).'), pagina: z.number().int().min(1).optional().describe('Página.'),
        por_pagina: z.number().int().min(1).max(100).optional().describe('Itens por página.') }).strict(),
      destino: { modulo: h('documentos-fiscais/index'), params: sem }, ferramenta: { nome: 'listar_notas_fiscais', nova: true } },
    { id: 'notas.pacote', grupo: 'Notas fiscais', titulo: 'Pacote do mês para o contador', metodo: 'GET', caminho: '/notas-fiscais/pacote-contador', escopo: 'leitura', capacidade: 'erp.vendas.visualizar', arquivo: true,
      descricao: 'Zip com os XML oficiais do mês (autorizações, cancelamentos, cartas de correção, inutilizações) e notas.csv com todas as notas emitidas ou canceladas.',
      parametros: () => z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe('Mês (AAAA-MM).') }).strict(), destino: { modulo: h('documentos-fiscais/pacote-contador'), params: sem } },
    { id: 'notas.email', grupo: 'Notas fiscais', titulo: 'Enviar nota por e-mail', metodo: 'POST', caminho: '/notas-fiscais/{id}/email', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Envia o PDF (DANFE) e o XML de uma nota real emitida para o e-mail do destinatário ou o informado.', parametros: pid('Nota.'),
      corpo: () => z.object({ para: z.string().email().max(254).optional().describe('E-mail de destino; sem ele, vai para o do cadastro do destinatário.'), mensagem: z.string().max(2000).optional().describe('Texto do e-mail.') }).strict(),
      destino: { modulo: h('documentos-fiscais/email'), params: comId }, ferramenta: { nome: 'enviar_nota_email', nova: true } },
    { id: 'nfe.lote.elegiveis', grupo: 'Notas fiscais', titulo: 'Vendas prontas para NF-e em lote', metodo: 'GET', caminho: '/notas-produto/lote', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Vendas confirmadas que ainda não têm NF-e/NFC-e real emitida ou em andamento.', destino: { modulo: h('notas-produto/lote'), params: sem } },
    { id: 'nfe.lote', grupo: 'Notas fiscais', titulo: 'Emitir NF-e em lote', metodo: 'POST', caminho: '/notas-produto/lote', escopo: 'escrita', capacidade: 'erp.vendas.gerenciar',
      descricao: 'Cria e emite a NF-e (55) ou NFC-e (65) de até 50 vendas confirmadas, uma por vez, pelo provedor fiscal real. Repetir com a mesma chave não emite duas vezes.',
      corpo: () => z.object({ chave_operacao: z.string().uuid().describe('UUID do lote.'), modelo: z.union([z.literal(55), z.literal(65)]).optional().describe('55 (NF-e) ou 65 (NFC-e).'),
        venda_ids: z.array(z.number().int().positive()).min(1).max(50).describe('IDs das vendas.') }).strict(), destino: { modulo: h('notas-produto/lote'), params: sem } },
    { id: 'nfe.ler', grupo: 'Notas fiscais', titulo: 'Ler NF-e/NFC-e', metodo: 'GET', caminho: '/notas-produto/{id}', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Uma NF-e ou NFC-e real com itens, situação na SEFAZ, chave de acesso, protocolo e eventos.', parametros: pid('Nota.'), destino: { modulo: h('notas-produto/detail'), params: comId },
      ferramenta: { nome: 'obter_nota_produto', nova: true } },
    { id: 'nfse.configuracao', grupo: 'Notas de serviço', titulo: 'Dados fiscais do prestador', metodo: 'GET', caminho: '/notas-servico/configuracao', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'CNPJ, inscrição municipal, regime e endereço usados nas NFS-e.', destino: { modulo: h('notas-servico/configuracao'), params: sem } },
    { id: 'nfse.configurar', grupo: 'Notas de serviço', titulo: 'Salvar dados fiscais do prestador', metodo: 'PUT', caminho: '/notas-servico/configuracao', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Salva os dados fiscais do prestador.', corpo: () => fiscal_fiscalSettings_fiscalSettingsSchema, destino: { modulo: h('notas-servico/configuracao'), params: sem } },
    // Compras
    { id: 'compras.listar', grupo: 'Compras', titulo: 'Listar compras', metodo: 'GET', caminho: '/compras', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'Cotações, pedidos e compras com busca e paginação.', parametros: () => lista(), destino: { modulo: h('compras/index'), params: sem }, ferramenta: { nome: 'listar_compras' } },
    { id: 'compras.criar', grupo: 'Compras', titulo: 'Criar compra', metodo: 'POST', caminho: '/compras', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Cria uma compra em rascunho (fornecedor, itens, parcelas, local de estoque). Envie Idempotency-Key.',
      corpo: () => envelope(z.record(z.unknown()), 'Campos da compra: fornecedor_id, data_compra, categoria_id, conta_financeira_id, local_estoque_id, tipo_movimento, gera_financeiro, itens [{ produto_id, quantidade, valor_unitario }], parcelas [{ data_vencimento, valor }].'),
      destino: { modulo: h('compras/index'), params: sem }, ferramenta: { nome: 'criar_compra' } },
    { id: 'compras.ler', grupo: 'Compras', titulo: 'Ler compra', metodo: 'GET', caminho: '/compras/{id}', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'Uma compra com itens, recebimentos, parcelas e versao.', parametros: pid('Compra.'), destino: { modulo: h('compras/registro'), params: comId }, ferramenta: { nome: 'obter_compra' } },
    { id: 'compras.alterar', grupo: 'Compras', titulo: 'Alterar compra', metodo: 'PATCH', caminho: '/compras/{id}', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Altera uma compra com a versao lida.', parametros: pid('Compra.'), corpo: () => z.object({ values: z.record(z.unknown()).describe('Campos a alterar.'), expectedVersion: versao() }).strict(),
      destino: { modulo: h('compras/registro'), params: comId }, ferramenta: { nome: 'editar_compra' } },
    { id: 'compras.excluir', grupo: 'Compras', titulo: 'Excluir rascunho de compra', metodo: 'DELETE', caminho: '/compras/{id}', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Exclui uma compra em rascunho.', parametros: pid('Compra.'), corpo: () => commercialDeleteBody, destino: { modulo: h('compras/registro'), params: comId }, ferramenta: { nome: 'excluir_compra' } },
    { id: 'compras.confirmar', grupo: 'Compras', titulo: 'Confirmar compra', metodo: 'POST', caminho: '/compras/{id}/confirmar', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Confirma: gera as contas a pagar (o estoque entra no recebimento).', parametros: pid('Compra.'), corpo: () => z.object({ values: z.object({}).passthrough().describe('Sem campos.') }).passthrough(),
      destino: { modulo: h('compras/confirmar'), params: comId }, ferramenta: { nome: 'confirmar_compra' } },
    { id: 'compras.cancelar', grupo: 'Compras', titulo: 'Cancelar compra', metodo: 'POST', caminho: '/compras/{id}/cancelar', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Cancela a compra e as contas em aberto. Com mercadoria recebida (regra CP-31) ou pagamento, use a devolução. Recebida em parte: somenteRestante cancela só o que falta chegar.', parametros: pid('Compra.'),
      corpo: () => compras_cancelar_corpoCancelar, destino: { modulo: h('compras/cancelar'), params: comId }, ferramenta: { nome: 'cancelar_compra' } },
    { id: 'compras.receber', grupo: 'Compras', titulo: 'Receber mercadoria', metodo: 'POST', caminho: '/compras/{id}/receber', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Dá entrada no estoque (tudo ou parte dos itens) e atualiza o custo médio. Produto com controle de lote exige lote; com número de série, um por unidade (regra CP-23). Exige Idempotency-Key.', parametros: pid('Compra.'), corpo: () => partialStockActionSchema,
      destino: { modulo: h('compras/receber'), params: comId }, ferramenta: { nome: 'receber_compra' } },
    { id: 'compras.devolver', grupo: 'Compras', titulo: 'Devolver compra ao fornecedor', metodo: 'POST', caminho: '/compras/{id}/devolver', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Devolve a mercadoria recebida, toda ou só as quantidades em itens: saída do estoque e redução da conta a pagar. Exige Idempotency-Key.', parametros: pid('Compra.'),
      corpo: () => compras_devolver_corpoDevolver, destino: { modulo: h('compras/devolver'), params: comId }, ferramenta: { nome: 'devolver_compra' } },
    { id: 'compras.catalogos', grupo: 'Compras', titulo: 'Opções para compras', metodo: 'GET', caminho: '/compras/catalogos', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'Fornecedores, produtos, categorias, contas e locais para montar uma compra.', destino: { modulo: h('compras/catalogos'), params: sem } },
    { id: 'notas_compra.listar', grupo: 'Compras', titulo: 'Notas de compra (NF-e recebidas)', metodo: 'GET', caminho: '/notas-compra', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'As NF-e de entrada importadas e a compra vinculada.', destino: { modulo: h('notas-compra/index'), params: sem } },
    { id: 'notas_compra.importar', grupo: 'Compras', titulo: 'Importar XML de NF-e de compra', metodo: 'POST', caminho: '/notas-compra', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Lê o XML de uma NF-e recebida (fornecedor, itens, valores, impostos) e cria a compra vinculada.', corpo: () => envelope(z.object({ xml: z.string().max(1_000_000).describe('O XML completo da NF-e.') }).passthrough(), 'O XML da nota.'),
      destino: { modulo: h('notas-compra/index'), params: sem }, ferramenta: { nome: 'importar_nota_compra', nova: true } },
  ]
}

function estoque(): OperacaoErp[] {
  const recursos: { r: string; titulo: string; criar?: string; ferramentaListar?: string; ferramentaCriar?: string; cap: [ErpCapability, ErpCapability] }[] = [
    { r: 'posicao-estoque', titulo: 'Situação do estoque', cap: ['erp.estoque.visualizar', 'erp.estoque.movimentar'], ferramentaListar: 'consultar_estoque' },
    { r: 'movimentacoes', titulo: 'Movimentações de estoque', criar: 'Lançar entrada, saída ou ajuste', cap: ['erp.estoque.visualizar', 'erp.estoque.movimentar'], ferramentaListar: 'listar_movimentacoes_estoque', ferramentaCriar: 'movimentar_estoque' },
    { r: 'locais-estoque', titulo: 'Locais de estoque', criar: 'Criar local de estoque', cap: ['erp.estoque.visualizar', 'erp.estoque.ajustar'], ferramentaCriar: 'criar_local_estoque' },
    { r: 'inventarios', titulo: 'Inventários', criar: 'Registrar inventário (contagem)', cap: ['erp.estoque.visualizar', 'erp.estoque.ajustar'], ferramentaListar: 'listar_inventarios', ferramentaCriar: 'registrar_inventario' },
    { r: 'transferencias', titulo: 'Transferências entre locais', criar: 'Transferir entre locais', cap: ['erp.estoque.visualizar', 'erp.estoque.movimentar'], ferramentaCriar: 'transferir_estoque' },
    { r: 'kits', titulo: 'Kits', criar: 'Criar kit', cap: ['erp.estoque.visualizar', 'erp.estoque.ajustar'], ferramentaListar: 'listar_kits', ferramentaCriar: 'criar_kit' },
    { r: 'conversoes-unidades', titulo: 'Conversões de unidade', criar: 'Criar conversão de unidade', cap: ['erp.estoque.visualizar', 'erp.estoque.ajustar'], ferramentaCriar: 'criar_conversao_unidade' },
  ]
  return [
    ...recursos.flatMap(x => {
      const cfg = ERP_OPERATION_CONFIGS[x.r]
      const destino = { modulo: h('operacoes/resource'), params: () => ({ resource: x.r }) }
      const ops: OperacaoErp[] = [{ id: `estoque.${x.r}.listar`, grupo: 'Estoque', titulo: x.titulo, metodo: 'GET', caminho: `/estoque/${x.r}`, escopo: 'leitura', capacidade: x.cap[0],
        descricao: cfg?.description ?? x.titulo, parametros: () => lista(), destino, ferramenta: x.ferramentaListar ? { nome: x.ferramentaListar, nova: x.ferramentaListar !== 'consultar_estoque' } : undefined }]
      if (x.criar) ops.push({ id: `estoque.${x.r}.criar`, grupo: 'Estoque', titulo: x.criar, metodo: 'POST', caminho: `/estoque/${x.r}`, escopo: 'escrita', capacidade: x.cap[1],
        descricao: `${x.criar}. ${cfg?.description ?? ''} Envie Idempotency-Key.`, corpo: () => envelope(camposOperacao(cfg?.fields), 'Campos da operação.'), destino,
        ferramenta: x.ferramentaCriar ? { nome: x.ferramentaCriar, nova: x.ferramentaCriar !== 'movimentar_estoque' } : undefined })
      return ops
    }),
    { id: 'estoque.contagem', grupo: 'Estoque', titulo: 'Planilha de contagem', metodo: 'GET', caminho: '/estoque/contagem', escopo: 'leitura', capacidade: 'erp.estoque.ajustar',
      descricao: 'Os produtos de um local com o saldo do sistema, para contar e lançar o inventário.', parametros: () => z.object({ local: id('Local de estoque.'), produtos: z.string().max(2000).optional().describe('Ids de produtos separados por vírgula.') }).strict(),
      destino: { modulo: h('estoque/contagem'), params: sem } },
  ]
}

function financeiro(): OperacaoErp[] {
  const lado = () => z.enum(['receber', 'pagar']).describe('receber (contas a receber) ou pagar (contas a pagar).')
  const titulos = (p: Record<string, string>) => ({ side: p.lado })
  return [
    { id: 'titulos.listar', grupo: 'Financeiro', titulo: 'Listar contas a receber ou a pagar', metodo: 'GET', caminho: '/titulos/{lado}', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Títulos com parcelas, saldo e situação.', parametros: () => lista({ lado: lado() }), destino: { modulo: h('titulos/side'), params: titulos }, ferramenta: { nome: 'consultar_financeiro' } },
    { id: 'titulos.criar', grupo: 'Financeiro', titulo: 'Criar conta a receber ou a pagar', metodo: 'POST', caminho: '/titulos/{lado}', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cria um título manual com parcelas que somam o total. Exige Idempotency-Key.', parametros: () => z.object({ lado: lado() }).strict(),
      corpo: () => envelope(z.object({ cliente_id: z.number().int().positive().optional().describe('Cliente (receber).'), fornecedor_id: z.number().int().positive().optional().describe('Fornecedor (pagar).'),
        descricao: z.string().max(500).describe('Descrição.'), valor_total: z.number().positive().describe('Total em reais.'), data_competencia: z.string().date().describe('Competência (DRE).'), data_emissao: z.string().date().describe('Emissão.'),
        categoria_id: z.number().int().positive().describe('Categoria financeira (receita ou despesa).'), conta_financeira_id: z.number().int().positive().optional().describe('Conta prevista.'),
        parcelas: z.array(z.object({ data_vencimento: z.string().date().describe('Vencimento.'), valor: z.number().positive().describe('Valor.') }).passthrough()).min(1).max(48).describe('Parcelas (somam o total).') }).passthrough(), 'Campos do título.'),
      destino: { modulo: h('titulos/side'), params: titulos }, ferramenta: { nome: 'criar_titulo' } },
    { id: 'titulos.ler', grupo: 'Financeiro', titulo: 'Ler título', metodo: 'GET', caminho: '/titulos/{lado}/{id}', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Um título com parcelas, pagamentos e o ETag (para alterar com If-Match).', parametros: () => z.object({ lado: lado(), id: id('Título.') }).strict(),
      destino: { modulo: h('titulos/registro'), params: p => ({ side: p.lado, id: p.id }) }, ferramenta: { nome: 'obter_titulo_financeiro' } },
    { id: 'titulos.alterar', grupo: 'Financeiro', titulo: 'Alterar título', metodo: 'PATCH', caminho: '/titulos/{lado}/{id}', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Altera o título. Envie o cabeçalho If-Match com o ETag da leitura.', parametros: () => z.object({ lado: lado(), id: id('Título.') }).strict(),
      corpo: () => envelope(z.record(z.unknown()), 'Campos a alterar (os mesmos da criação).'), destino: { modulo: h('titulos/registro'), params: p => ({ side: p.lado, id: p.id }) }, ferramenta: { nome: 'editar_titulo' } },
    { id: 'titulos.excluir', grupo: 'Financeiro', titulo: 'Excluir título', metodo: 'DELETE', caminho: '/titulos/{lado}/{id}', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Exclui um título sem pagamentos (com If-Match).', parametros: () => z.object({ lado: lado(), id: id('Título.') }).strict(), corpo: () => financialTitleDeleteBody,
      destino: { modulo: h('titulos/registro'), params: p => ({ side: p.lado, id: p.id }) }, ferramenta: { nome: 'excluir_titulo' } },
    ...(['receber', 'pagar'] as const).map(l => ({ id: `parcelas.${l}.baixar`, grupo: 'Financeiro', titulo: l === 'receber' ? 'Registrar recebimento' : 'Registrar pagamento', metodo: 'POST' as const,
      caminho: `/parcelas/${l}/{id}/baixar`, escopo: 'escrita' as const, capacidade: 'erp.financeiro.baixar' as const,
      descricao: `Baixa (total ou parcial) de uma parcela a ${l}. Exige Idempotency-Key: repetir o mesmo pedido não paga duas vezes.`, parametros: pid('Parcela.'),
      corpo: () => envelope(z.object({ valor: z.number().positive().describe('Valor pago em reais (até o saldo).'), conta_financeira_id: z.number().int().positive().describe('Conta que recebeu ou pagou.'),
        data_pagamento: z.string().date().describe('Data do pagamento.'), metodo_pagamento_id: z.number().int().positive().optional().describe('Forma de pagamento.'), juros: z.number().min(0).optional().describe('Juros.'),
        multa: z.number().min(0).optional().describe('Multa.'), desconto: z.number().min(0).optional().describe('Desconto.') }).passthrough(), 'Dados da baixa.'),
      destino: { modulo: h(l === 'receber' ? 'contas-receber-parcelas/baixar' : 'contas-pagar-parcelas/baixar'), params: comId }, ferramenta: { nome: 'registrar_baixa' } })),
    { id: 'pagamentos.listar', grupo: 'Financeiro', titulo: 'Listar pagamentos', metodo: 'GET', caminho: '/pagamentos', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Pagamentos e recebimentos registrados (de um título ou todos).', parametros: () => z.object({ conta_id: id('Título.').optional(), tipo: z.enum(['receber', 'pagar']).optional().describe('Lado.') }).strict(),
      destino: { modulo: h('pagamentos/index'), params: sem }, ferramenta: { nome: 'listar_pagamentos' } },
    { id: 'pagamentos.estornar', grupo: 'Financeiro', titulo: 'Estornar pagamento', metodo: 'POST', caminho: '/pagamentos/{id}/estornar', escopo: 'escrita', capacidade: 'erp.financeiro.estornar',
      descricao: 'Estorna um pagamento (a parcela volta a ter saldo). Exige Idempotency-Key.', parametros: pid('Pagamento.'), corpo: () => reversePaymentBody,
      destino: { modulo: h('pagamentos/estornar'), params: comId }, ferramenta: { nome: 'estornar_pagamento' } },
    ...(['composicao', 'adiantamentos', 'aplicacoes', 'renegociacoes'] as const).map(op => ({ id: `financeiro.${op}`, grupo: 'Financeiro', metodo: 'GET' as const, caminho: `/financeiro/${op}`, escopo: 'leitura' as const, capacidade: 'erp.financeiro.visualizar' as const,
      titulo: { composicao: 'Composição de uma parcela', adiantamentos: 'Adiantamentos', aplicacoes: 'Adiantamentos aplicados numa parcela', renegociacoes: 'Renegociações de uma parcela' }[op],
      descricao: { composicao: 'Valor original, juros, multas, descontos, abatimentos e pagamentos de uma parcela.', adiantamentos: 'Adiantamentos de clientes e a fornecedores, com saldo.', aplicacoes: 'Os adiantamentos usados numa parcela.', renegociacoes: 'As renegociações de uma parcela.' }[op],
      parametros: () => z.object({ lado: z.enum(['receber', 'pagar']).optional().describe('Lado.'), parcela_id: id('Parcela.').optional(), entidade_id: id('Cliente ou fornecedor.').optional() }).strict(),
      destino: { modulo: h('financeiro/operation'), params: () => ({ operation: op }) } })),
    ...(['adiantamentos', 'aplicar-adiantamento', 'efetivar-previsao', 'rateios', 'renegociar', 'reverter-aplicacao', 'reverter-renegociacao'] as const).map(op => ({ id: op === 'adiantamentos' ? 'financeiro.registrar_adiantamento' : `financeiro.${op.replace(/-/g, '_')}`, grupo: 'Financeiro',
      metodo: 'POST' as const, caminho: `/financeiro/${op}`, escopo: 'escrita' as const, capacidade: 'erp.financeiro.gerenciar' as const,
      titulo: { adiantamentos: 'Registrar adiantamento', 'aplicar-adiantamento': 'Aplicar adiantamento numa parcela', 'efetivar-previsao': 'Efetivar previsão', rateios: 'Ratear título em categorias e centros de custo', renegociar: 'Renegociar parcelas', 'reverter-aplicacao': 'Desfazer aplicação de adiantamento', 'reverter-renegociacao': 'Desfazer renegociação' }[op],
      descricao: { adiantamentos: 'Registra um adiantamento de cliente ou a fornecedor (entra ou sai do caixa).', 'aplicar-adiantamento': 'Usa o saldo de um adiantamento para quitar uma parcela.', 'efetivar-previsao': 'Transforma uma previsão (receita ou despesa esperada) em título de verdade.',
        rateios: 'Divide o valor do título entre categorias e centros de custo.', renegociar: 'Junta parcelas em aberto do mesmo cliente ou fornecedor e cria novas, com desconto ou encargos. As novas parcelas precisam somar o saldo das origens, menos o desconto, mais os encargos.', 'reverter-aplicacao': 'Desfaz o uso de um adiantamento.', 'reverter-renegociacao': 'Desfaz uma renegociação sem pagamentos.' }[op] + ' Exige Idempotency-Key.',
      corpo: () => op === 'renegociar' ? envelope(camposRenegociacao(), 'O acordo: parcelas de origem e as novas parcelas.') : envelope(z.record(z.unknown()), 'Campos da operação (ex.: lado, conta_id, parcela_id, valor, parcelas).'), destino: { modulo: h('financeiro/operation'), params: () => ({ operation: op }) },
      ferramenta: op === 'efetivar-previsao' ? { nome: 'efetivar_previsao' } : op === 'renegociar' ? { nome: 'renegociar_parcelas', nova: true } : undefined })),
    { id: 'formas_pagamento.listar', grupo: 'Financeiro', titulo: 'Formas de pagamento', metodo: 'GET', caminho: '/formas-pagamento', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Pix, boleto, cartão e as maquininhas (taxa e prazo de repasse).', destino: { modulo: h('financeiro/formas-pagamento'), params: sem }, ferramenta: { nome: 'buscar_apoio' } },
    { id: 'formas_pagamento.salvar', grupo: 'Financeiro', titulo: 'Salvar forma de pagamento', metodo: 'POST', caminho: '/formas-pagamento', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cria ou altera uma forma de pagamento (cartão: taxa, prazo e conta do repasse).', corpo: () => financeiro_formas_pagamento_bodySchema,
      destino: { modulo: h('financeiro/formas-pagamento'), params: sem }, ferramenta: { nome: 'salvar_forma_pagamento', nova: true } },
    { id: 'transferencias.listar', grupo: 'Financeiro', titulo: 'Transferências entre contas', metodo: 'GET', caminho: '/transferencias', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Transferências entre caixas, bancos e carteiras.', parametros: () => lista(), destino: { modulo: h('operacoes/resource'), params: () => ({ resource: 'transferencias-financeiras' }) } },
    { id: 'transferencias.criar', grupo: 'Financeiro', titulo: 'Transferir entre contas', metodo: 'POST', caminho: '/transferencias', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Move dinheiro de uma conta para outra (não entra na DRE). Exige Idempotency-Key.', corpo: () => envelope(camposOperacao(ERP_OPERATION_CONFIGS['transferencias-financeiras'].fields), 'Campos da transferência.'),
      destino: { modulo: h('operacoes/resource'), params: () => ({ resource: 'transferencias-financeiras' }) }, ferramenta: { nome: 'transferir_entre_contas' } },
    { id: 'transferencias.cancelar', grupo: 'Financeiro', titulo: 'Cancelar transferência entre contas', metodo: 'POST', caminho: '/transferencias/{id}/cancelar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cancela uma transferência lançada errada: o valor volta para a conta de origem. Se já foi conciliada, desfaça antes. Repasse do cartão não se cancela por aqui.', parametros: pid('Transferência.'), corpo: () => corpoCancelarTransferencia,
      destino: { modulo: h('transferencias-financeiras/cancelar'), params: comId } },
    { id: 'orcamento_anual.ler', grupo: 'Planejamento', titulo: 'Orçamento anual', metodo: 'GET', caminho: '/orcamento-anual', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Os orçamentos anuais (por categoria e mês) e, com comparar, o realizado ao lado.', parametros: () => z.object({ id: id('Orçamento.').optional(), comparar: z.enum(['1', 'true']).optional().describe('Trazer o realizado.'),
        ate_mes: z.number().int().min(1).max(12).optional().describe('Comparar até este mês.') }).strict(), destino: { modulo: h('orcamentos-financeiros/index'), params: sem }, ferramenta: { nome: 'consultar_orcamento_anual', nova: true } },
    { id: 'orcamento_anual.salvar', grupo: 'Planejamento', titulo: 'Salvar orçamento anual', metodo: 'POST', caminho: '/orcamento-anual', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cria ou substitui o orçamento de um ano (valores por categoria e mês; devoluções, CMV e juros usam linha no lugar da categoria). copiar_realizado_de traz o resultado do ano como na DRE por competência.', corpo: () => orcamentos_financeiros_index_bodySchema,
      destino: { modulo: h('orcamentos-financeiros/index'), params: sem }, ferramenta: { nome: 'salvar_orcamento_anual', nova: true } },
    { id: 'fechamentos.listar', grupo: 'Planejamento', titulo: 'Períodos fechados', metodo: 'GET', caminho: '/fechamentos', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Os períodos fechados por módulo (nada pode ser lançado ou alterado neles).', destino: { modulo: h('fechamentos/index'), params: sem }, ferramenta: { nome: 'listar_fechamentos', nova: true } },
    { id: 'fechamentos.fechar', grupo: 'Planejamento', titulo: 'Fechar período', metodo: 'POST', caminho: '/fechamentos', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Fecha um período já terminado de um módulo: a data final precisa ser anterior a hoje (avisa se há extrato não conciliado).', corpo: () => periodCloseSchema, destino: { modulo: h('fechamentos/index'), params: sem }, ferramenta: { nome: 'fechar_periodo', nova: true } },
    { id: 'fechamentos.reabrir', grupo: 'Planejamento', titulo: 'Reabrir período', metodo: 'PATCH', caminho: '/fechamentos', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Reabre um período fechado (com motivo, fica no histórico).', corpo: () => periodReopenSchema, destino: { modulo: h('fechamentos/index'), params: sem }, ferramenta: { nome: 'reabrir_periodo', nova: true } },
    { id: 'recorrencias.listar', grupo: 'Planejamento', titulo: 'Recorrências e rotinas', metodo: 'GET', caminho: '/recorrencias', escopo: 'leitura', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Despesas e receitas recorrentes, próximas ocorrências e as execuções das rotinas.', parametros: () => z.object({ page: z.number().int().min(1).optional().describe('Página.'), scope: z.string().max(40).optional().describe('Quais (ex.: ativas).') }).strict(),
      destino: { modulo: h('recorrencias/index'), params: sem }, ferramenta: { nome: 'listar_recorrencias', nova: true } },
    { id: 'recorrencias.alterar', grupo: 'Planejamento', titulo: 'Editar, pausar, retomar ou encerrar recorrência', metodo: 'PATCH', caminho: '/recorrencias', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Muda uma recorrência (descrição e término) ou a situação.', corpo: () => recorrencias_index_corpoAlterar,
      destino: { modulo: h('recorrencias/index'), params: sem }, ferramenta: { nome: 'alterar_recorrencia', nova: true } },
    { id: 'recorrencias.processar', grupo: 'Planejamento', titulo: 'Gerar as recorrências agora', metodo: 'POST', caminho: '/recorrencias/processar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Gera os títulos das recorrências vencidas (o ERP também roda sozinho todo dia).', corpo: () => recurrenceExecutionBody, destino: { modulo: h('recorrencias/processar'), params: sem } },
    { id: 'rotinas.listar', grupo: 'Planejamento', titulo: 'Execuções das rotinas', metodo: 'GET', caminho: '/rotinas', escopo: 'leitura', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'As execuções automáticas (contratos, recorrências) e o resultado de cada uma.', parametros: () => z.object({ page: z.number().int().min(1).optional().describe('Página.') }).strict(), destino: { modulo: h('automacoes/index'), params: sem } },
    { id: 'rotinas.rodar', grupo: 'Planejamento', titulo: 'Rodar uma rotina agora', metodo: 'POST', caminho: '/rotinas', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Roda uma rotina automática agora.', corpo: () => automationRunSchema, destino: { modulo: h('automacoes/index'), params: sem } },
    // Conciliação
    { id: 'conciliacao.lancamentos', grupo: 'Conciliação', titulo: 'Extrato e lançamentos', metodo: 'GET', caminho: '/conciliacao/lancamentos', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Transações do extrato importado, pendentes de conciliação, e o saldo do extrato contra o do ERP.', parametros: () => z.object({ conta: id('Conta financeira.').optional(), saldo_conta: id('Conta para o saldo.').optional(),
        id: id('Transação.').optional(), aplicar: z.string().max(10).optional().describe('Aplicar as regras.') }).strict(), destino: { modulo: h('conciliacao/lancamentos'), params: sem }, ferramenta: { nome: 'consultar_conciliacoes' } },
    { id: 'conciliacao.regra_extrato', grupo: 'Conciliação', titulo: 'Criar regra para o extrato', metodo: 'POST', caminho: '/conciliacao/lancamentos', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Regra que classifica sozinho as próximas transações parecidas (texto, valor, categoria).', corpo: () => conciliacao_lancamentos_ruleSchema,
      destino: { modulo: h('conciliacao/lancamentos'), params: sem } },
    { id: 'conciliacao.sugestoes', grupo: 'Conciliação', titulo: 'Sugestões de conciliação', metodo: 'GET', caminho: '/conciliacao/sugestoes', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Para cada transação do extrato, os lançamentos do ERP que combinam (valor e data).', destino: { modulo: h('conciliacao/sugestoes'), params: sem } },
    { id: 'conciliacao.concluidas', grupo: 'Conciliação', titulo: 'Conciliações feitas', metodo: 'GET', caminho: '/conciliacao/concluidas', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'As transações já conciliadas e com o quê, 50 por página.', parametros: () => z.object({ page: z.number().int().min(1).optional().describe('Página.'), query: z.string().max(120).optional().describe('Texto ou valor do extrato.') }).strict(), destino: { modulo: h('conciliacao/concluidas'), params: sem } },
    { id: 'conciliacao.conciliar', grupo: 'Conciliação', titulo: 'Conciliar transação', metodo: 'POST', caminho: '/conciliacao/conciliar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Liga uma transação do extrato a um ou mais lançamentos do ERP já registrados (não cria lançamento). Exige Idempotency-Key.', corpo: () => envelope(z.record(z.unknown()), 'transacao_bancaria_id e um destes: pagamento_id, adiantamento_id, transferencia_financeira_id ou movimentos (lista, ex.: ["12", "transferencia:34"]). diferenca_em (juros, multa, desconto ou taxa) lança na baixa a diferença para o valor do banco.'),
      destino: { modulo: h('operacoes/resource'), params: () => ({ resource: 'conciliar-transacao' }) }, ferramenta: { nome: 'conciliar_movimentacao' } },
    { id: 'conciliacao.desfazer', grupo: 'Conciliação', titulo: 'Desfazer conciliação', metodo: 'POST', caminho: '/conciliacao/transacoes/{id}/desfazer', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'A transação volta a ficar pendente.', parametros: pid('Transação do extrato.'), destino: { modulo: h('conciliacao/transacoes-desfazer'), params: comId } },
    { id: 'conciliacao.ignorar', grupo: 'Conciliação', titulo: 'Ignorar transação do extrato', metodo: 'POST', caminho: '/conciliacao/transacoes/{id}/ignorar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Marca (ou desmarca) uma transação como ignorada (ex.: tarifa já lançada).', parametros: pid('Transação do extrato.'), corpo: () => conciliacao_transacoes_ignorar_corpoIgnorar,
      destino: { modulo: h('conciliacao/transacoes-ignorar'), params: comId } },
    { id: 'conciliacao.regras', grupo: 'Conciliação', titulo: 'Regras de conciliação', metodo: 'GET', caminho: '/conciliacao/regras', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'As regras automáticas de conciliação.', destino: { modulo: h('conciliacao/regras'), params: sem } },
    { id: 'conciliacao.criar_regra', grupo: 'Conciliação', titulo: 'Criar regra de conciliação', metodo: 'POST', caminho: '/conciliacao/regras', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cria uma regra automática de conciliação.', corpo: () => reconciliationRuleSchema, destino: { modulo: h('conciliacao/regras'), params: sem } },
    { id: 'bancos.importar_ofx', grupo: 'Conciliação', titulo: 'Importar extrato (OFX ou CSV)', metodo: 'POST', caminho: '/bancos/importar-extrato', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Importa o extrato de uma conta (arquivo OFX ou CSV, até 4 MiB). Transações repetidas são ignoradas. Se a conta do arquivo não é a do cadastro, responde BANK_ACCOUNT_MISMATCH (confirme com confirmAccount); se as linhas parecem já importadas, STATEMENT_OVERLAP (escolha em lookalikes: skip ou import).', corpo: () => bankImportBody, destino: { modulo: h('bancos/importar-ofx'), params: sem } },
    { id: 'bancos.importacoes', grupo: 'Conciliação', titulo: 'Extratos importados', metodo: 'GET', caminho: '/bancos/importacoes', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Os arquivos de extrato já importados, com quantas linhas ainda existem e quantas estão conciliadas.', parametros: () => z.object({ conta: id('Conta financeira.').optional() }).strict(), destino: { modulo: h('bancos/importacoes'), params: sem } },
    { id: 'bancos.desfazer_importacao', grupo: 'Conciliação', titulo: 'Desfazer importação de extrato', metodo: 'POST', caminho: '/bancos/importacoes/{id}/desfazer', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Retira as linhas ainda não conciliadas do arquivo, que pode ser importado de novo. As conciliadas ficam.', parametros: pid('Importação.'), destino: { modulo: h('bancos/importacoes-desfazer'), params: comId } },
  ]
}

function geral(): OperacaoErp[] {
  return [
    { id: 'relatorios.dre', grupo: 'Relatórios', titulo: 'DRE', metodo: 'GET', caminho: '/relatorios/dre', escopo: 'leitura', capacidade: 'erp.relatorios.visualizar',
      descricao: 'DRE estruturada (grupos, categorias, subtotais e mês a mês), por competência ou caixa; com categoria_id, os lançamentos dela.', parametros: () => z.object({ ...periodo('inicio', 'fim'),
        visao: z.enum(['competencia', 'caixa']).optional().describe('Competência (padrão) ou caixa.'), categoria_id: id('Ver os lançamentos de uma categoria.').optional(), sem_categoria: z.enum(['1', 'true']).optional().describe('Lançamentos sem categoria.'),
        devolucoes: z.enum(['1', 'true']).optional().describe('As devoluções do período.'),
        baixas: z.enum(['receber', 'pagar']).optional().describe('Juros, multas, descontos e taxas das baixas do período (por competência).') }).strict(), destino: { modulo: h('relatorios/dre'), params: sem }, ferramenta: { nome: 'consultar_relatorio' } },
    { id: 'relatorios.ler', grupo: 'Relatórios', titulo: 'Relatório', metodo: 'GET', caminho: '/relatorios/{nome}', escopo: 'leitura', capacidade: 'erp.relatorios.visualizar',
      descricao: 'Os relatórios do ERP: dre-caixa, dre-competencia, fluxo-de-caixa, aging-receber, aging-pagar, posicao-financeira, vendas-clientes, vendas-vendedores, comissoes, vendas-produtos, compras-fornecedores, compras-categorias, giro-estoque, valor-estoque, margem-vendas, margem-itens, margem-clientes, orcado-realizado.',
      parametros: () => z.object({ nome: z.string().regex(/^[a-z-]{2,40}$/).describe('Qual relatório.'), ...periodo() }).strict(), destino: { modulo: h('relatorios/report'), params: p => ({ report: p.nome }) }, ferramenta: { nome: 'consultar_relatorio' } },
    { id: 'dashboards.ler', grupo: 'Relatórios', titulo: 'Dashboard', metodo: 'GET', caminho: '/dashboards/{painel}', escopo: 'leitura',
      descricao: 'Os indicadores de um dashboard (visao-geral, financeiro, vendas, compras, estoque, servicos, contabil) no período, com comparação.', parametros: () => z.object({ painel: z.string().regex(/^[a-z-]{2,40}$/).describe('Qual dashboard.'), ...periodo(),
        compare: z.enum(['1', 'true']).optional().describe('Comparar com o período anterior.'), includeForecast: z.enum(['1', 'true']).optional().describe('Incluir previsões.') }).strict(),
      destino: { modulo: h('dashboards/index'), params: p => ({ dashboardId: p.painel }) }, ferramenta: { nome: 'consultar_dashboard' } },
    { id: 'dashboards.registros', grupo: 'Relatórios', titulo: 'Registros por trás de um indicador', metodo: 'GET', caminho: '/dashboards/{painel}/registros', escopo: 'leitura',
      descricao: 'Os registros que formam um indicador do dashboard.', parametros: () => z.object({ painel: z.string().regex(/^[a-z-]{2,40}$/).describe('Qual dashboard.'), includeForecast: z.enum(['1', 'true']).optional().describe('Incluir previsões.') }).passthrough(),
      destino: { modulo: h('dashboards/records'), params: p => ({ dashboardId: p.painel }) } },
    { id: 'resumo.ler', grupo: 'Relatórios', titulo: 'Resumo do ERP', metodo: 'GET', caminho: '/resumo', escopo: 'leitura', capacidade: 'erp.relatorios.visualizar',
      descricao: 'Resumo rápido: a receber, a pagar, vencidos, vendas e estoque.', destino: { modulo: h('resumo/index'), params: sem }, ferramenta: { nome: 'resumo_erp' } },
    { id: 'resumo.profissional', grupo: 'Relatórios', titulo: 'Resumo da gestão', metodo: 'GET', caminho: '/resumo/gestao', escopo: 'leitura', capacidade: 'erp.relatorios.visualizar',
      descricao: 'O painel de gestão: caixa, margens, atrasos e alertas.', destino: { modulo: h('resumo/profissional'), params: sem } },
    { id: 'historicos.ler', grupo: 'Relatórios', titulo: 'Histórico de um documento', metodo: 'GET', caminho: '/historicos/{tipo}/{id}', escopo: 'leitura',
      descricao: 'Quem fez o quê e quando num documento (compras, contas-pagar, contas-receber, notas-compra, cobrancas).', parametros: () => z.object({ tipo: z.enum(['compras', 'contas-pagar', 'contas-receber', 'notas-compra', 'cobrancas']).describe('Tipo do documento.'),
        id: id('Documento.'), page: z.number().int().min(1).optional().describe('Página.') }).strict(), destino: { modulo: h('historicos/kind'), params: p => ({ kind: p.tipo, id: p.id }) }, ferramenta: { nome: 'consultar_historico', nova: true } },
    // Catálogos e acesso
    { id: 'catalogos.busca', grupo: 'Catálogos', titulo: 'Buscar para preencher campos', metodo: 'GET', caminho: '/catalogos/busca', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'Busca rápida de clientes, fornecedores, produtos, serviços, categorias e contas por texto (o que a tela usa nos campos de escolha).', parametros: () => z.object({ tipo: z.string().max(40).describe('O que buscar.'),
        q: z.string().max(200).optional().describe('Texto.'), limite: z.number().int().min(1).max(50).optional().describe('Quantos.'), categoria_tipo: z.enum(['receita', 'despesa']).optional().describe('Categorias: receita ou despesa.') }).strict(),
      destino: { modulo: h('catalogos/busca'), params: sem }, ferramenta: { nome: 'buscar_cadastros' } },
    { id: 'catalogos.categorias', grupo: 'Catálogos', titulo: 'Categorias financeiras e grupos da DRE', metodo: 'GET', caminho: '/catalogos/categorias', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'As categorias em árvore e os grupos da DRE.', parametros: () => z.object({ estrutura: z.enum(['1', 'true']).optional().describe('Com os grupos da DRE.'), tipo: z.enum(['receita', 'despesa']).optional().describe('Só receitas ou despesas.'),
        identificador: z.string().max(80).optional().describe('Uma categoria.') }).strict(), destino: { modulo: h('catalogos/categorias'), params: sem } },
    { id: 'catalogos.plano_de_contas', grupo: 'Catálogos', titulo: 'Plano de contas', metodo: 'GET', caminho: '/catalogos/plano-de-contas', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'O plano de contas contábil da empresa (grupos e contas).', destino: { modulo: h('catalogos/contas-contabeis'), params: sem }, ferramenta: { nome: 'consultar_plano_de_contas', nova: true } },
    { id: 'catalogos.credito_cliente', grupo: 'Catálogos', titulo: 'Crédito do cliente', metodo: 'GET', caminho: '/catalogos/credito-cliente', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'Limite, em aberto, disponível e bloqueio de um cliente.', parametros: () => z.object({ cliente_id: id('Cliente.') }).strict(), destino: { modulo: h('catalogos/creditoCliente'), params: sem } },
    { id: 'acesso.ler', grupo: 'Catálogos', titulo: 'Meu acesso', metodo: 'GET', caminho: '/acesso', escopo: 'leitura',
      descricao: 'Empresa, perfil e capacidades de quem pede (com chave: de quem criou a chave).', destino: { modulo: h('acesso/index'), params: sem }, ferramenta: { nome: 'meu_acesso' } },
    // Dados: importar, exportar, anexos
    { id: 'dados.exportar', grupo: 'Dados', titulo: 'Exportar cadastros (CSV)', metodo: 'GET', caminho: '/dados/{tipo}', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar', arquivo: true,
      descricao: 'Exporta um tipo de cadastro em CSV (separado por ;).', parametros: () => z.object({ tipo: z.string().regex(/^[a-z-]{2,40}$/).describe('clientes, fornecedores, produtos, servicos, categorias, contas-financeiras…') }).strict(),
      destino: { modulo: h('importacoes/type'), params: p => ({ type: p.tipo }) } },
    { id: 'dados.importar', grupo: 'Dados', titulo: 'Importar cadastros', metodo: 'POST', caminho: '/dados/{tipo}', escopo: 'escrita', capacidade: 'erp.cadastros.gerenciar',
      descricao: 'Importa até 5000 linhas (cada linha com as colunas do CSV exportado). Linhas com erro voltam na resposta; as boas entram.', parametros: () => z.object({ tipo: z.string().regex(/^[a-z-]{2,40}$/).describe('Tipo de cadastro.') }).strict(),
      corpo: () => importacoes_type_corpoImportar, destino: { modulo: h('importacoes/type'), params: p => ({ type: p.tipo }) }, ferramenta: { nome: 'importar_cadastros', nova: true } },
    { id: 'dados.lote', grupo: 'Dados', titulo: 'Resultado de uma importação', metodo: 'GET', caminho: '/dados/lotes/{id}', escopo: 'leitura', capacidade: 'erp.cadastros.visualizar',
      descricao: 'As linhas de uma importação, com o erro de cada uma.', parametros: () => z.object({ id: z.string().max(60).describe('Lote.'), page: z.number().int().min(1).optional().describe('Página.'), format: z.enum(['csv', 'json']).optional().describe('Formato.') }).strict(),
      destino: { modulo: h('importacoes/lotes'), params: comId } },
    { id: 'anexos.listar', grupo: 'Dados', titulo: 'Anexos de um documento', metodo: 'GET', caminho: '/anexos', escopo: 'leitura',
      descricao: 'Os arquivos anexados a um documento (venda, compra, título, pagamento…).', parametros: () => z.object({ documento: z.string().max(40).describe('Tipo do documento.'), registro_id: id('Documento.') }).strict(),
      destino: { modulo: h('anexos/index'), params: sem }, ferramenta: { nome: 'listar_anexos' } },
    { id: 'anexos.preparar', grupo: 'Dados', titulo: 'Preparar envio de anexo', metodo: 'POST', caminho: '/anexos', escopo: 'escrita',
      descricao: 'Reserva o anexo e devolve um link de envio: envie o arquivo nele (PUT) e depois confirme em /anexos/{id}/confirmar.', corpo: () => anexos_index_prepareSchema,
      destino: { modulo: h('anexos/index'), params: sem }, ferramenta: { nome: 'anexar_arquivo', nova: true } },
    { id: 'anexos.confirmar', grupo: 'Dados', titulo: 'Confirmar anexo enviado', metodo: 'POST', caminho: '/anexos/{id}/confirmar', escopo: 'escrita',
      descricao: 'Confere que o arquivo chegou (tamanho e, se enviado, o hash) e libera o anexo.', parametros: () => z.object({ id: z.string().max(60).describe('Anexo.') }).strict(),
      corpo: () => anexos_confirmar_corpoConfirmar, destino: { modulo: h('anexos/confirmar'), params: comId } },
    { id: 'anexos.ler', grupo: 'Dados', titulo: 'Link de um anexo', metodo: 'GET', caminho: '/anexos/{id}', escopo: 'leitura',
      descricao: 'Um link temporário para baixar o anexo.', parametros: () => z.object({ id: z.string().max(60).describe('Anexo.') }).strict(), destino: { modulo: h('anexos/registro'), params: comId } },
    { id: 'anexos.excluir', grupo: 'Dados', titulo: 'Excluir anexo', metodo: 'DELETE', caminho: '/anexos/{id}', escopo: 'escrita',
      descricao: 'Exclui um anexo.', parametros: () => z.object({ id: z.string().max(60).describe('Anexo.') }).strict(), destino: { modulo: h('anexos/registro'), params: comId } },
  ]
}

// ---------------------------------------------------------------- aprovações, caixa, cartões, cobrança, entregas, estoque

/** Põe a descrição em cada campo de um objeto (os esquemas das rotas não têm texto para agentes). */
function descrito<T extends z.AnyZodObject>(esquema: T, textos: Record<string, string>): z.AnyZodObject {
  const forma = Object.fromEntries(Object.entries(esquema.shape as z.ZodRawShape).map(([k, v]) => [k, textos[k] ? (v as z.ZodTypeAny).describe(textos[k]) : v]))
  return (esquema._def.unknownKeys === 'strict' ? z.object(forma).strict() : z.object(forma)) as z.AnyZodObject
}
const mes = (d = 'Mês (AAAA-MM).') => z.string().regex(/^\d{4}-\d{2}$/).describe(d)

function gestao(): OperacaoErp[] {
  return [
    // Aprovações
    { id: 'aprovacoes.listar', grupo: 'Aprovações', titulo: 'Pedidos de aprovação', metodo: 'GET', caminho: '/aprovacoes', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Pagamentos, compras e descontos que esperam (ou já tiveram) a decisão de um gestor, com os limites atuais da empresa. Uma baixa ou confirmação recusada por limite de aprovação aparece aqui como pendente.',
      parametros: () => z.object({ status: z.enum(['pendente', 'aprovada', 'recusada', 'cancelada', 'todas']).optional().describe('Situação (padrão: pendente).'),
        tipo: z.enum(['pagamento', 'compra', 'desconto']).optional().describe('pagamento (conta a pagar acima do limite), compra (pedido acima do limite) ou desconto (venda com desconto acima do permitido).') }).strict(),
      destino: { modulo: h('aprovacoes/index'), params: sem }, ferramenta: { nome: 'consultar_aprovacoes', nova: true } },
    { id: 'aprovacoes.decidir', grupo: 'Aprovações', titulo: 'Aprovar ou recusar pedido', metodo: 'POST', caminho: '/aprovacoes/{id}', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Aprova ou recusa um pedido de aprovação pendente. Quem pediu não pode decidir o próprio pedido. Depois de aprovado, a baixa, a confirmação da compra ou da venda pode ser feita.',
      parametros: pid('Pedido de aprovação (id de consultar_aprovacoes).'),
      corpo: () => descrito(approvalDecisionSchema, { decisao: 'aprovar ou recusar.', observacao: 'Motivo ou comentário (opcional; recomendado ao recusar).' }),
      destino: { modulo: h('aprovacoes/detail'), params: comId }, ferramenta: { nome: 'decidir_aprovacao', nova: true } },
    { id: 'aprovacoes.configurar', grupo: 'Aprovações', titulo: 'Limites de aprovação', metodo: 'PUT', caminho: '/aprovacoes', escopo: 'escrita', capacidade: 'erp.configuracoes.gerenciar',
      descricao: 'Define a partir de que valor um pagamento ou uma compra precisa da aprovação de outra pessoa. null desliga o limite.',
      corpo: () => descrito(approvalConfigSchema, { pagamento_limite: 'Valor (R$) a partir do qual a baixa de uma conta a pagar exige aprovação; null desliga.', compra_limite: 'Valor (R$) a partir do qual confirmar uma compra exige aprovação; null desliga.' }),
      destino: { modulo: h('aprovacoes/index'), params: sem }, ferramenta: { nome: 'configurar_aprovacoes', nova: true } },
    // Caixa projetado
    { id: 'financeiro.fluxo_projetado', grupo: 'Financeiro', titulo: 'Fluxo de caixa projetado', metodo: 'GET', caminho: '/financeiro/fluxo-projetado', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Saldo de hoje nas contas mais o que vence a receber e a pagar (inclusive vencidos e previsões), dia a dia, com cenário ajustável e o primeiro dia em que o saldo fica negativo ou abaixo do mínimo.',
      parametros: () => z.object({ dias: z.number().int().optional().describe('Horizonte: 30, 60, 90 (padrão), 120 ou 180 dias.'),
        atraso_pct: z.number().min(0).max(100).optional().describe('Percentual dos recebimentos que chega atrasado (cenário).'),
        atraso_dias: z.number().int().min(1).max(120).optional().describe('Quantos dias de atraso nesses recebimentos (padrão 30).'),
        inadimplencia_pct: z.number().min(0).max(100).optional().describe('Percentual dos recebimentos que não entra.'),
        despesas_extra_pct: z.number().min(0).max(200).optional().describe('Despesas acima do previsto, em percentual.'),
        saldo_minimo: z.number().min(0).optional().describe('Saldo mínimo desejado (R$) para o aviso.') }).strict(),
      destino: { modulo: h('fluxo-projetado/index'), params: sem }, ferramenta: { nome: 'consultar_fluxo_projetado', nova: true } },
    // Fatura do cartão de crédito da empresa (o cartão do banco; o ERP não emite cartão)
    { id: 'cartoes.listar', grupo: 'Cartão de crédito', titulo: 'Cartões de crédito e faturas', metodo: 'GET', caminho: '/cartoes-corporativos', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'Os cartões com limite usado e a fatura do mês: lançamentos, total e situação (aberta ou fechada, com a conta a pagar gerada).',
      parametros: () => z.object({ mes: mes('Mês da fatura (AAAA-MM); padrão: o atual.').optional() }).strict(),
      destino: { modulo: h('cartoes-corporativos/index'), params: sem }, ferramenta: { nome: 'listar_cartoes_corporativos', nova: true } },
    { id: 'cartoes.criar', grupo: 'Cartão de crédito', titulo: 'Cadastrar cartão de crédito', metodo: 'POST', caminho: '/cartoes-corporativos', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Cadastra o cartão de crédito da empresa (já emitido pelo banco): emissor (fornecedor que recebe a fatura), dias de fechamento e vencimento, limite e categoria padrão.',
      corpo: () => descrito(cardSchema, { nome: 'Nome do cartão (ex.: Visa da diretoria).', final: 'Os 4 últimos dígitos (opcional).', emissor_id: 'Fornecedor emissor do cartão (buscar_cadastros tipo fornecedores): a fatura vira conta a pagar para ele.',
        dia_fechamento: 'Dia do fechamento (1 a 28): compras depois dele vão para a fatura seguinte.', dia_vencimento: 'Dia do vencimento da fatura (1 a 28).', limite: 'Limite do cartão (R$).',
        conta_financeira_id: 'Conta que paga a fatura (buscar_cadastros tipo contas-financeiras).', categoria_padrao_id: 'Categoria usada nos lançamentos sem categoria.', ativo: 'Ativo.' }),
      destino: { modulo: h('cartoes-corporativos/index'), params: sem }, ferramenta: { nome: 'salvar_cartao_corporativo', nova: true } },
    { id: 'cartoes.lancar', grupo: 'Cartão de crédito', titulo: 'Lançar compra no cartão', metodo: 'POST', caminho: '/cartoes-corporativos/lancamentos', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Lança uma compra (ou estorno, com valor negativo) no cartão. Parcelada, cai uma parte em cada fatura a partir da do mês da compra.',
      corpo: () => descrito(cardEntrySchema, { cartao_id: 'Cartão (listar_cartoes_corporativos).', data: 'Data da compra (AAAA-MM-DD).', descricao: 'O que foi comprado.', valor: 'Valor total (R$); negativo para estorno.',
        categoria_id: 'Categoria de despesa (buscar_cadastros tipo categorias).', centro_custo_id: 'Centro de custo (buscar_apoio tipo centros-custo).', parcelas: 'Número de parcelas (1 a 48, padrão 1).' }),
      destino: { modulo: h('cartoes-corporativos/entries'), params: sem }, ferramenta: { nome: 'lancar_cartao_corporativo', nova: true } },
    { id: 'cartoes.fechar_fatura', grupo: 'Cartão de crédito', titulo: 'Fechar fatura do cartão', metodo: 'POST', caminho: '/cartoes-corporativos/faturas', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Fecha a fatura do mês: gera uma conta a pagar ao emissor com o total, rateada pelas categorias dos lançamentos. Fatura fechada não aceita novos lançamentos.',
      corpo: () => descrito(cardInvoiceCloseSchema, { cartao_id: 'Cartão.', competencia: 'Mês da fatura (AAAA-MM).', total_banco: 'Total da fatura no banco, para conferir (opcional).' }),
      destino: { modulo: h('cartoes-corporativos/invoices'), params: sem }, ferramenta: { nome: 'fechar_fatura_cartao', nova: true } },
    { id: 'cartoes.reabrir_fatura', grupo: 'Cartão de crédito', titulo: 'Reabrir fatura do cartão', metodo: 'POST', caminho: '/cartoes-corporativos/faturas/{id}/reabrir', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Reabre uma fatura fechada e ainda não paga: exclui a conta a pagar dela e solta os lançamentos para corrigir e fechar de novo.', parametros: pid('Fatura.'), destino: { modulo: h('cartoes-corporativos/reopen'), params: comId } },
    { id: 'cartoes.importar_fatura', grupo: 'Cartão de crédito', titulo: 'Importar fatura do cartão (OFX/CSV)', metodo: 'POST', caminho: '/cartoes-corporativos/importar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Importa o arquivo da fatura do banco (OFX ou CSV) na fatura aberta do mês: cada linha vira um lançamento, o pagamento da fatura anterior fica de fora e o mesmo arquivo de novo não duplica. simular:true só mostra o que entraria.',
      corpo: () => descrito(cardImportSchema, { cartao_id: 'Cartão.', competencia: 'Mês da fatura (AAAA-MM), ainda aberta.', formato: 'ofx ou csv.', conteudo: 'Conteúdo do arquivo (texto).',
        mapeamento: 'No CSV: colunas de data, descrição e valor (ou crédito/débito), separador, formato da data e decimal.', compras_negativas: 'Se as compras vêm com valor negativo (padrão: sim no OFX, não no CSV).', simular: 'Só mostra o que entraria, sem gravar.' }),
      destino: { modulo: h('cartoes-corporativos/import'), params: sem } },
    // Lembretes de cobrança
    { id: 'lembretes.listar', grupo: 'Cobrança', titulo: 'Lembretes de cobrança', metodo: 'GET', caminho: '/financeiro/lembretes', escopo: 'leitura', capacidade: 'erp.financeiro.visualizar',
      descricao: 'A configuração dos lembretes, se o e-mail está ligado, as parcelas a receber em aberto com o lembrete de hoje (e o link do WhatsApp pronto) e o histórico de envios.',
      destino: { modulo: h('lembretes-cobranca/index'), params: sem }, ferramenta: { nome: 'consultar_lembretes_cobranca', nova: true } },
    { id: 'lembretes.configurar', grupo: 'Cobrança', titulo: 'Configurar lembretes de cobrança', metodo: 'PUT', caminho: '/financeiro/lembretes', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Liga ou desliga o envio automático diário e define quando avisar (antes, no dia, depois) e o texto. Variáveis do texto: {cliente}, {valor}, {vencimento}, {situacao}, {descricao}, {empresa}.',
      corpo: () => descrito(reminderConfigSchema, { ativo: 'Envio automático diário ligado.', dias_antes: 'Dias antes do vencimento para avisar (1, 2, 3, 4, 5, 6, 7, 10, 15 ou 30).', no_vencimento: 'Avisar no dia do vencimento.',
        dias_depois: 'Dias depois do vencimento (1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60 ou 90).', enviar_email: 'Enviar por e-mail.', preparar_whatsapp: 'Preparar a mensagem de WhatsApp (link para enviar).',
        assunto: 'Assunto do e-mail.', mensagem: 'Texto da mensagem, com as variáveis.', responder_para: 'E-mail para onde vão as respostas.' }),
      destino: { modulo: h('lembretes-cobranca/index'), params: sem }, ferramenta: { nome: 'configurar_lembretes_cobranca', nova: true } },
    { id: 'lembretes.enviar', grupo: 'Cobrança', titulo: 'Enviar lembrete de cobrança agora', metodo: 'POST', caminho: '/financeiro/lembretes/enviar', escopo: 'escrita', capacidade: 'erp.financeiro.gerenciar',
      descricao: 'Envia o lembrete de uma parcela agora. E-mail sai pelo ERP (precisa estar ligado); WhatsApp devolve o link wa.me com a mensagem para a pessoa abrir e enviar.',
      corpo: () => descrito(reminderSendSchema, { parcela_id: 'Parcela a receber (consultar_lembretes_cobranca ou consultar_financeiro).', canal: 'email ou whatsapp.' }),
      destino: { modulo: h('lembretes-cobranca/send'), params: sem }, ferramenta: { nome: 'enviar_lembrete_cobranca', nova: true } },
    // Vendedor
    { id: 'vendas.painel_vendedor', grupo: 'Vendas', titulo: 'Painel do vendedor', metodo: 'GET', caminho: '/vendas/painel-vendedor', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Do vendedor (o da pessoa conectada, pelo e-mail, ou o escolhido): vendido no mês, meta, quanto falta, previsão do mês, comissão prevista, orçamentos abertos e o ranking da equipe.',
      parametros: () => z.object({ mes: mes('Mês (AAAA-MM); padrão: o atual.').optional(), vendedor_id: z.number().int().positive().optional().describe('Vendedor (buscar_cadastros tipo vendedores).') }).strict(),
      destino: { modulo: h('painel-vendedor/index'), params: sem }, ferramenta: { nome: 'crm_painel_vendedor' } },
    // Compras
    { id: 'compras.sugestao', grupo: 'Compras', titulo: 'Sugestão de compra', metodo: 'GET', caminho: '/compras/sugestao', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'Produtos abaixo do estoque mínimo (descontando o que já está em compra), com a quantidade sugerida e o último custo, agrupados por fornecedor.',
      destino: { modulo: h('compras-sugestao/index'), params: sem }, ferramenta: { nome: 'consultar_sugestao_compra', nova: true } },
    { id: 'compras.sugestao_gerar', chaveNoCorpo: true, grupo: 'Compras', titulo: 'Gerar cotações da sugestão', metodo: 'POST', caminho: '/compras/sugestao', escopo: 'escrita', capacidade: 'erp.compras.gerenciar',
      descricao: 'Cria uma cotação (compra em rascunho) por fornecedor com os itens escolhidos da sugestão. Repetir a mesma chave não duplica. Exige Idempotency-Key.',
      corpo: () => descrito(purchaseSuggestionOrderSchema.omit({ chave_operacao: true }), { grupos: 'Um grupo por fornecedor, com produto_id e quantidade de cada item (de consultar_sugestao_compra).' }),
      destino: { modulo: h('compras-sugestao/index'), params: sem }, ferramenta: { nome: 'gerar_cotacoes_sugestao', nova: true } },
    { id: 'notas_recebidas.listar', grupo: 'Compras', titulo: 'Notas recebidas (contra o CNPJ)', metodo: 'GET', caminho: '/notas-recebidas', escopo: 'leitura', capacidade: 'erp.compras.visualizar',
      descricao: 'NF-e emitidas contra o CNPJ da empresa, sincronizadas do provedor fiscal todo dia: emitente, valor, manifestação e se já viraram compra. A manifestação e a importação são feitas na tela do ERP.',
      parametros: () => z.object({ situacao: z.enum(['pendentes', 'importadas', 'nao_importadas']).optional().describe('pendentes (sem manifestação), importadas (já viraram compra) ou nao_importadas.'), pagina: z.number().int().min(1).optional().describe('Página.') }).strict(),
      destino: { modulo: h('notas-recebidas/index'), params: sem }, ferramenta: { nome: 'listar_notas_recebidas', nova: true } },
    // Fiscal (só leitura: emissão real de NF-e/NFC-e é feita na tela do ERP)
    { id: 'fiscal.situacao', grupo: 'Notas fiscais', titulo: 'Dados fiscais e provedor', metodo: 'GET', caminho: '/fiscal/situacao', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Dados fiscais da empresa (CNPJ, inscrições, regime, município, séries, alíquotas, IBS/CBS padrão, NF-e automática) e o provedor: simulado ou real, ambiente e se a chave está salva. modo diz se as notas saem simuladas, reais de teste (homologação) ou reais de produção.',
      destino: { modulo: h('fiscal-situacao/index'), params: sem }, ferramenta: { nome: 'consultar_dados_fiscais', nova: true } },
    { id: 'fiscal.pendencias', grupo: 'Notas fiscais', titulo: 'O que falta para emitir', metodo: 'GET', caminho: '/fiscal/pendencias', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Lista o que bloqueia ou deve ser conferido para emitir NFS-e e NF-e reais: dados da empresa, provedor e chave, serviços sem código de tributação nacional, produtos sem NCM/CFOP, clientes sem CPF/CNPJ e, com venda_id, os problemas daquela venda. pode_emitir resume por tipo de nota.',
      parametros: () => z.object({ venda_id: z.number().int().positive().optional().describe('Conferir também esta venda.') }).strict(),
      destino: { modulo: h('fiscal-situacao/pendencias'), params: sem }, ferramenta: { nome: 'conferir_pendencias_fiscais', nova: true } },
    { id: 'fiscal.regras', grupo: 'Notas fiscais', titulo: 'Regras fiscais', metodo: 'GET', caminho: '/regras-fiscais', escopo: 'leitura', capacidade: 'erp.vendas.visualizar',
      descricao: 'Os cenários fiscais da empresa (por operação, UF, NCM ou produto): CFOP, CST/CSOSN, ICMS, ST, DIFAL, IPI, PIS/COFINS, com a prioridade (a mais específica vale).',
      destino: { modulo: h('regras-fiscais/index'), params: sem }, ferramenta: { nome: 'listar_regras_fiscais', nova: true } },
    // Estoque
    { id: 'estoque.analise', grupo: 'Estoque', titulo: 'Curva ABC, giro e cobertura', metodo: 'GET', caminho: '/estoque/analise', escopo: 'leitura', capacidade: 'erp.estoque.visualizar',
      descricao: 'Por produto no período: faturamento, classe ABC, giro, dias de cobertura do estoque atual e os parados.',
      parametros: () => z.object({ dias: z.number().int().optional().describe('Período: 30, 60, 90 (padrão), 180 ou 365 dias.') }).strict(),
      destino: { modulo: h('estoque-analise/index'), params: sem }, ferramenta: { nome: 'analisar_estoque', nova: true } },
    { id: 'estoque.lotes', grupo: 'Estoque', titulo: 'Lotes e validade', metodo: 'GET', caminho: '/estoque/lotes', escopo: 'leitura', capacidade: 'erp.estoque.visualizar',
      descricao: 'Saldo por lote e local dos produtos que controlam lote, com validade; filtra vencidos e vencendo. A saída consome o lote que vence primeiro (FEFO), a não ser que um lote seja informado.',
      parametros: () => z.object({ produto_id: z.number().int().positive().optional().describe('Produto.'), situacao: z.enum(['todos', 'vencidos', 'vencendo', 'sem_lote']).optional().describe('Filtro (padrão: todos).'), q: z.string().max(100).optional().describe('Busca por produto ou lote.') }).strict(),
      destino: { modulo: h('estoque-lotes/index'), params: sem }, ferramenta: { nome: 'listar_lotes', nova: true } },
    { id: 'estoque.series', grupo: 'Estoque', titulo: 'Números de série', metodo: 'GET', caminho: '/estoque/series', escopo: 'leitura', capacidade: 'erp.estoque.visualizar',
      descricao: 'Números de série dos produtos que controlam série: em estoque, vendidos (com a venda) ou baixados.',
      parametros: () => z.object({ produto_id: z.number().int().positive().optional().describe('Produto.'), status: z.enum(['em_estoque', 'vendido', 'baixado', 'todos']).optional().describe('Situação (padrão: em_estoque).'), q: z.string().max(100).optional().describe('Busca pelo número ou produto.') }).strict(),
      destino: { modulo: h('estoque-series/index'), params: sem }, ferramenta: { nome: 'listar_series', nova: true } },
  ]
}

export const OPERACOES_ERP: OperacaoErp[] = [...cadastros(), ...comerciais(), ...estoque(), ...financeiro(), ...gestao(), ...geral()]

/** Esquemas de corpo que vêm de um módulo carregado na hora (evita carregar todas as rotas para montar a lista). */
export async function corpoDe(op: OperacaoErp): Promise<z.ZodTypeAny | undefined> {
  return op.corpo ? await op.corpo() : undefined
}
