import {z} from 'zod'

// NF-e (modelo 55) e NFC-e (65) emitidas a partir de uma venda confirmada.
const key=z.string().trim().min(8).max(200)
export const productInvoiceCreateSchema=z.object({
 venda_id:z.coerce.number().int().positive(),
 modelo:z.coerce.number().int().refine(value=>value===55||value===65,'Modelo deve ser 55 (NF-e) ou 65 (NFC-e).').default(55),
 natureza_operacao:z.string().trim().min(1).max(60).optional(),
 observacoes:z.string().trim().max(2000).optional()}).strict()
export type ProductInvoiceCreate=z.input<typeof productInvoiceCreateSchema>
export const productInvoiceActionSchema=z.object({chave_operacao:key,versao:z.number().int().positive(),
 acao:z.enum(['emitir','consultar','cancelar','corrigir','excluir']),
 motivo:z.string().trim().max(255).optional(),
 correcao:z.string().trim().max(1000).optional()}).strict()
export type ProductInvoiceAction=z.input<typeof productInvoiceActionSchema>
export const productInvoiceKeySchema=key

/** NF-e de devolução: de uma devolução de venda (entrada) ou de uma compra devolvida ao fornecedor (saída). */
export const returnInvoiceOriginSchema=z.discriminatedUnion('tipo',[
 z.object({tipo:z.literal('devolucao_venda'),devolucao_id:z.coerce.number().int().positive()}).strict(),
 z.object({tipo:z.literal('devolucao_compra'),compra_id:z.coerce.number().int().positive(),/** Número da devolução, quando só parte da compra voltou. */parcial:z.coerce.number().int().positive().optional()}).strict(),
])
export const returnInvoiceCreateSchema=z.object({origem:returnInvoiceOriginSchema,observacoes:z.string().trim().max(1000).optional()}).strict()
export type ReturnInvoiceOrigin=z.infer<typeof returnInvoiceOriginSchema>
export type ReturnInvoiceCreate=z.infer<typeof returnInvoiceCreateSchema>
