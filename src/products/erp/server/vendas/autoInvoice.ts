// NF-e automática ao confirmar a venda (opção da empresa nos dados fiscais). Roda depois da confirmação já gravada:
// qualquer erro da nota fica na resposta e na tela de notas, sem desfazer a venda.
import { createHash } from 'node:crypto'
import { readFiscalConfig } from '../fiscal/acesso'
import { emitProductInvoiceBatch } from '../fiscal/nfe/productInvoiceBatch'

/** UUID estável por venda: repetir a confirmação não emite duas notas. */
export function autoInvoiceKey(company: number, saleId: number) {
  const hex = createHash('sha256').update(`nota-automatica:${company}:${saleId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export type AutoInvoiceResult = { status: 'emitida' | 'aguardando' | 'falha'; nota_id: string | null; mensagem: string } | null

export async function emitInvoiceAfterConfirm(company: number, actor: number, saleId: number): Promise<AutoInvoiceResult> {
  const [config] = await readFiscalConfig<{ ligado: boolean; real: boolean; produtos: boolean }>(null, `SELECT c.emitir_nota_ao_confirmar AS ligado, c.provedor <> 'simulador_local' AS real,
      EXISTS (SELECT 1 FROM erp.vendas_itens i WHERE i.empresa_id = c.empresa_id AND i.venda_id = $2 AND i.produto_id IS NOT NULL) AS produtos
    FROM erp.configuracoes_fiscais c WHERE c.empresa_id = $1 AND c.ativo AND c.excluido_em IS NULL ORDER BY c.padrao DESC, c.id LIMIT 1`, [company, saleId])
  if (!config?.ligado || !config.real || !config.produtos) return null
  try {
    const result = await emitProductInvoiceBatch(company, actor, { chave_operacao: autoInvoiceKey(company, saleId), venda_ids: [saleId] })
    const item = result.resultados[0]
    return item ? { status: item.status, nota_id: item.nota_id, mensagem: item.mensagem } : null
  } catch (error) {
    return { status: 'falha', nota_id: null, mensagem: error instanceof Error ? error.message : 'Não foi possível emitir a nota.' }
  }
}
