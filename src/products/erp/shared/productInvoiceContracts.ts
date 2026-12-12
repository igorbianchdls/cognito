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
