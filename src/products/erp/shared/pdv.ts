import { z } from 'zod'
import { TIPOS_PAGAMENTO_PDV, type TipoPagamentoPdv } from '../regras/pdv'
import { limparDocumento, validCnpj, validCpf } from './cpfCnpj'
import { erpDateSchema, erpIdempotencyKeySchema } from './erpTransport'

// Contratos do PDV: o que a tela envia e o que recebe (docs/plano-pdv.md, server/pdv/README.md).
const id = z.number().int().positive()
const valor = z.number().finite().min(0).max(100_000_000).multipleOf(0.01)
const positivo = valor.refine(v => v > 0, 'Informe um valor maior que zero.')
const texto = (max: number, min = 1) => z.string().trim().min(min).max(max)
const documento = z.string().trim().transform(limparDocumento).refine(d => validCpf(d) || validCnpj(d), 'CPF ou CNPJ inválido.')
export const tipoPagamentoSchema = z.enum(TIPOS_PAGAMENTO_PDV)

export const configuracaoCaixaSchema = z.object({
  /** Formas aceitas e a forma de pagamento do ERP de cada uma (é ela que tem a taxa e a conta da maquininha). */
  formas: z.array(z.object({ tipo: tipoPagamentoSchema, metodo_pagamento_id: id.nullable().default(null) }).strict()).min(1, 'Aceite ao menos uma forma de pagamento.').max(TIPOS_PAGAMENTO_PDV.length)
    .refine(f => new Set(f.map(x => x.tipo)).size === f.length, 'Forma de pagamento repetida.'),
  /** Código fiscal do Pix: 17 é o QR Code gerado para a venda; 20, chave ou placa fixa. Confirmar com o contador. */
  pix_codigo: z.enum(['17', '20']).default('20'),
  /** Acima deste valor em dinheiro, a tela sugere uma sangria. */
  avisar_dinheiro_acima: valor.nullable().default(null),
  emitir_nota: z.enum(['sempre', 'perguntar']).default('sempre'),
}).strict()
export type ConfiguracaoCaixa = z.infer<typeof configuracaoCaixaSchema>
export const CONFIGURACAO_PADRAO: ConfiguracaoCaixa = { formas: (['dinheiro', 'pix', 'cartao_debito', 'cartao_credito'] as const).map(tipo => ({ tipo, metodo_pagamento_id: null })), pix_codigo: '20', avisar_dinheiro_acima: null, emitir_nota: 'sempre' }

const caixaCampos = {
  nome: texto(60), local_estoque_id: id.nullable().optional(),
  // Sem escolha, o ERP cria a conta do caixa, a do cofre e o cliente "Consumidor final".
  conta_dinheiro_id: id.nullable().optional(), conta_cofre_id: id.nullable().optional(), conta_recebimentos_id: id, cliente_padrao_id: id.nullable().optional(),
  tabela_preco_id: id.nullable().optional(), categoria_id: id.nullable().optional(), categoria_saida_id: id.nullable().optional(), configuracao: configuracaoCaixaSchema,
}
export const caixaCriarSchema = z.object(caixaCampos).strict()
export type CaixaCriar = z.infer<typeof caixaCriarSchema>
export const caixaAlterarSchema = z.object({ ...caixaCampos, ativo: z.boolean(), versao: id }).partial().required({ versao: true }).strict()
export type CaixaAlterar = z.infer<typeof caixaAlterarSchema>
export const ativarSchema = z.object({ uf: z.string().regex(/^[A-Z]{2}$/), confirmo: z.literal(true) }).strict()

export const abrirTurnoSchema = z.object({ caixa_id: id, valor_abertura: valor, justificativa: texto(500).optional() }).strict()
export const fecharTurnoSchema = z.object({
  informados: z.array(z.object({ tipo: tipoPagamentoSchema, valor, justificativa: texto(500).optional() }).strict()).min(1).max(TIPOS_PAGAMENTO_PDV.length)
    .refine(i => new Set(i.map(x => x.tipo)).size === i.length, 'Forma repetida na conferência.'),
  observacao: texto(1000).optional(),
}).strict()
export type FecharTurno = z.infer<typeof fecharTurnoSchema>
export const movimentoSchema = z.object({ tipo: z.enum(['sangria', 'suprimento']), valor: positivo, motivo: texto(500, 3) }).strict()
export type Movimento = z.infer<typeof movimentoSchema>
export const ajusteSchema = z.object({ categoria_id: id }).strict()

export const precosSchema = z.object({ cliente_id: id.nullable().optional(), itens: z.array(z.object({ produto_id: id, quantidade: z.number().positive().max(1e6) }).strict()).min(1).max(100) }).strict()
export const clienteRapidoSchema = z.object({ nome: texto(200, 2), documento: documento.optional(), celular: texto(30).optional() }).strict()

const pagamento = z.object({
  tipo: tipoPagamentoSchema, valor: positivo,
  /** Só no dinheiro: o que o cliente entregou. A diferença é o troco. */
  recebido: valor.optional(), parcelas: z.number().int().min(1).max(24).default(1),
  /** Só no crediário: vencimento da primeira parcela; as outras vencem mês a mês. */
  primeiro_vencimento: erpDateSchema.optional(),
  autorizacao: texto(20).optional(), bandeira: z.string().regex(/^\d{2}$/).optional(),
}).strict()
export const vendaPdvSchema = z.object({
  chave: erpIdempotencyKeySchema.refine(c => c.length >= 16, 'Identificação da venda muito curta.'),
  cliente_id: id.nullable().optional(), vendedor_id: id.nullable().optional(), documento_nota: documento.nullable().optional(),
  itens: z.array(z.object({ produto_id: id, quantidade: z.number().positive().max(1e6), preco: positivo, desconto: valor.default(0) }).strict()).min(1, 'Inclua ao menos um produto.').max(100, 'A venda aceita no máximo 100 itens.'),
  desconto: valor.default(0), pagamentos: z.array(pagamento).min(1).max(10), autorizacao_id: id.optional(),
}).strict()
export type VendaPdv = z.infer<typeof vendaPdvSchema>
export type VendaPdvEnvio = z.input<typeof vendaPdvSchema>

export const cancelarVendaSchema = z.object({ motivo: texto(255, 15), autorizacao_id: id.optional(), turno_id: id.optional() }).strict()
export type CancelarVenda = z.infer<typeof cancelarVendaSchema>
export const devolverVendaSchema = z.object({
  motivo: texto(500, 3), forma: z.enum(['dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'credito', 'abater']),
  itens: z.array(z.object({ venda_item_id: id, quantidade: z.number().positive().max(1e6) }).strict()).min(1).max(100), autorizacao_id: id.optional(), turno_id: id.optional(),
}).strict()
export type DevolverVenda = z.infer<typeof devolverVendaSchema>

export const TIPOS_AUTORIZACAO = ['desconto', 'cancelamento', 'devolucao'] as const
export const pedirAutorizacaoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('desconto'), chave: erpIdempotencyKeySchema, bruto: positivo, desconto: positivo }).strict(),
  z.object({ tipo: z.literal('cancelamento'), venda_id: id, motivo: texto(255, 15) }).strict(),
  z.object({ tipo: z.literal('devolucao'), venda_id: id, motivo: texto(500, 3), forma: devolverVendaSchema.shape.forma, itens: devolverVendaSchema.shape.itens }).strict(),
])
export type PedirAutorizacao = z.infer<typeof pedirAutorizacaoSchema>
/** Ações que a tela conta depois de feitas, para o histórico. */
export const registrarEventoSchema = z.object({
  tipo: z.enum(['item_removido', 'carrinho_descartado', 'reimpressao']), venda_id: id.optional(),
  dados: z.object({ itens: z.number().int().min(0).max(1000).optional(), total: valor.optional(), produto: texto(200).optional(), quantidade: z.number().min(0).max(1e6).optional() }).strict().default({}),
}).strict()
export const decidirSchema = z.object({ autorizar: z.boolean() }).strict()

export type SituacaoNotaPdv = 'emitida' | 'contingencia' | 'aguardando' | 'falha' | 'cancelada' | 'sem_nota'
export type NotaPdv = { id: string | null; situacao: SituacaoNotaPdv; numero: string | null; mensagem: string | null; tem_cupom: boolean }
export type VendaDoPdv = {
  id: string; venda_id: string; turno_id: string; numero: string; criado_em: string; total: number; recebido: number; troco: number; status: string; desfazer_etapa: string | null
  cliente: string; documento_nota: string | null; operador: string; caixa: string; nota: NotaPdv; formas: { tipo: TipoPagamentoPdv; valor: number; parcelas: number }[]; devolvido: number; estornos_pendentes: number
}
export type ProdutoPdv = { id: string; nome: string; sku: string | null; codigo_barras: string | null; unidade: string; preco: number; controla_estoque: boolean; disponivel: number | null }
export type CaixaPdv = {
  id: string; nome: string; ativo: boolean; versao: number; local_estoque_id: string | null; conta_dinheiro_id: string; conta_cofre_id: string; conta_recebimentos_id: string; cliente_padrao_id: string
  tabela_preco_id: string | null; categoria_id: string | null; categoria_saida_id: string | null; configuracao: ConfiguracaoCaixa; turno_id: string | null; operador: string | null
}
export type TurnoPdv = {
  id: string; caixa_id: string; caixa: string; operador_id: string; operador: string; situacao: 'aberto' | 'fechado'; valor_abertura: number; valor_anterior: number | null; justificativa_abertura: string | null
  aberto_em: string; fechado_em: string | null; fechado_por: string | null; observacao: string | null; vendas: number; total: number; diferenca: number | null
}
export type EventoPdv = {
  id: string; tipo: string; situacao: string; dados: Record<string, unknown>; criado_em: string; expira_em: string | null; pessoa: string | null; decidido_por: string | null; caixa: string | null; venda: string | null
}
