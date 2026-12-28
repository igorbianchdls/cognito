// Nota que não saiu numa venda de loja: ninguém estava olhando a tela, então o motivo aparece no pedido e no sino.
import { runQuery } from '@/lib/postgres'

const INICIO = 'A nota fiscal não saiu: '
export const avisarNotaFalhou = (empresa: number, venda: number, motivo: string) =>
  runQuery("UPDATE erp.canais_pedidos SET aviso = left(CASE WHEN aviso IS NULL OR starts_with(aviso, $3) THEN $4 ELSE aviso || ' ' || $4 END, 1000) WHERE empresa_id = $1 AND venda_id = $2",
    [empresa, venda, INICIO, `${INICIO}${motivo.slice(0, 700)}${/[.!?]$/.test(motivo.slice(0, 700)) ? '' : '.'} Corrija e emita em Vendas › Notas fiscais de produto.`])
/** A nota recusada depois, quando o governo demorou a responder. */
export async function avisarNotaRecusada(empresa: number, nota: number) {
  const [n] = await runQuery<{ venda_id: string | null; erro: string | null }>('SELECT venda_id::text, erro_mensagem AS erro FROM erp.notas_fiscais WHERE empresa_id = $1 AND id = $2', [empresa, nota])
  if (n?.venda_id) await avisarNotaFalhou(empresa, Number(n.venda_id), n.erro || 'recusada pela SEFAZ')
}
/** A nota saiu: o aviso da falha deixa de valer. */
export const limparNotaFalhou = (empresa: number, venda: number) =>
  runQuery('UPDATE erp.canais_pedidos SET aviso = NULL WHERE empresa_id = $1 AND venda_id = $2 AND starts_with(aviso, $3)', [empresa, venda, INICIO])
