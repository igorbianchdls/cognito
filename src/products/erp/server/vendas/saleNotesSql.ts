import { isServiceNote, notesInEnvironment, type SaleContract, type SaleItemKinds, type SaleNote } from '@/products/erp/shared/saleNotes'
import { readFiscalConfig } from '../fiscal/acesso'

/** Colunas da venda com os tipos de item, as notas (da mais nova para a mais antiga, sem as de devolução) e o contrato de origem. */
export const SALE_NOTES_COLUMNS = `
  EXISTS (SELECT 1 FROM erp.vendas_itens kp WHERE kp.empresa_id = vendas.empresa_id AND kp.venda_id = vendas.id AND kp.excluido_em IS NULL AND kp.produto_id IS NOT NULL) AS tem_produto,
  EXISTS (SELECT 1 FROM erp.vendas_itens ks WHERE ks.empresa_id = vendas.empresa_id AND ks.venda_id = vendas.id AND ks.excluido_em IS NULL AND ks.servico_id IS NOT NULL) AS tem_servico,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id::text, 'tipo', n.tipo, 'status', n.status, 'numero', n.numero, 'modo', n.modo_operacao, 'ambiente', n.ambiente,
     'erro', n.erro_mensagem, 'valor', n.valor_total, 'emitida_em', coalesce(n.autorizada_em, n.emitida_em)) ORDER BY n.id DESC), '[]'::jsonb)
   FROM erp.notas_fiscais n WHERE n.empresa_id = vendas.empresa_id AND n.venda_id = vendas.id AND n.direcao = 'saida' AND n.finalidade <> 'devolucao' AND n.excluido_em IS NULL) AS notas,
  (SELECT jsonb_build_object('id', c.id::text, 'numero', c.numero,
     'ciclo', (extract(year FROM age(g.periodo_inicio, c.data_inicio)) * 12 + extract(month FROM age(g.periodo_inicio, c.data_inicio)))::int / m.meses + 1,
     'ciclos', CASE WHEN c.data_fim IS NULL THEN NULL ELSE greatest(1, (extract(year FROM age(c.data_fim + 1, c.data_inicio)) * 12 + extract(month FROM age(c.data_fim + 1, c.data_inicio)))::int / m.meses) END)
   FROM erp.contratos_vendas_geracoes g JOIN erp.contratos_vendas c ON c.empresa_id = g.empresa_id AND c.id = g.contrato_id
     CROSS JOIN LATERAL (SELECT CASE c.periodicidade WHEN 'trimestral' THEN 3 WHEN 'semestral' THEN 6 WHEN 'anual' THEN 12 ELSE 1 END AS meses) m
   WHERE g.empresa_id = vendas.empresa_id AND g.venda_id = vendas.id LIMIT 1) AS contrato`

export function readSaleNotes(row: Record<string, unknown>): SaleItemKinds & { notas: SaleNote[]; contrato: SaleContract | null } {
  const notas = (Array.isArray(row.notas) ? row.notas : []) as SaleNote[]
  // O rascunho simulado leva um código interno no número; o número só vale depois da autorização.
  return { tem_produto: row.tem_produto === true, tem_servico: row.tem_servico === true, contrato: (row.contrato as SaleContract | null) ?? null,
    notas: notas.map(note => ({ ...note, numero: ['emitida', 'cancelada'].includes(note.status) ? note.numero : null, valor: Number(note.valor ?? 0) })) }
}

/** Tira das vendas as notas que não contam no ambiente atual (a de teste, com a empresa em produção). Só lê a configuração quando há nota. */
export async function saleNotesForCompany<T extends { notas: SaleNote[]; fiscal_status?: unknown }>(tenantId: number, sales: T[]): Promise<T[]> {
  if (!sales.some(sale => sale.notas.length)) return sales
  const [config] = await readFiscalConfig<{ provedor: string | null; ambiente: string | null }>(null, 'SELECT provedor, ambiente FROM erp.configuracoes_fiscais WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1', [tenantId])
  const environment = config?.provedor && config.provedor !== 'simulador_local' ? config.ambiente : null
  return sales.map(sale => {
    const notas = notesInEnvironment(sale.notas, environment)
    // A situação gravada veio de uma nota que não conta mais.
    const stale = notas.length < sale.notas.length && !notas.some(note => !isServiceNote(note)) && sale.notas.some(note => !isServiceNote(note))
    return { ...sale, notas, ...(stale ? { fiscal_status: 'nao_emitida' } : {}) }
  })
}
