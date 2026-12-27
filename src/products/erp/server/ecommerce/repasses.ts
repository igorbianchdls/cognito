// Repasses: quanto cada loja cobrou por pedido e quando o dinheiro cai. "Receber" baixa a conta a receber da venda pelo
// valor cheio, com a tarifa da loja como taxa: o saldo da conta fica igual ao que caiu de verdade.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { settleReceivableInstallment } from '../financeiro/receivablesPayablesRepository'

export const receberBody = z.object({ pedidos: z.array(z.number().int().positive()).min(1).max(100), conta_financeira_id: z.number().int().positive(), data: z.string().date() }).strict()

export async function listarRepasses(empresa: number, f: { canal?: number; situacao?: string; de?: string; ate?: string; pagina?: number }) {
  const params: unknown[] = [empresa], pagina = Math.max(1, f.pagina ?? 1)
  let filtro = ''
  if (f.canal) { params.push(f.canal); filtro += ` AND p.canal_id = $${params.length}` }
  if (f.de) { params.push(f.de); filtro += ` AND (p.pedido_em AT TIME ZONE 'America/Sao_Paulo')::date >= $${params.length}::date` }
  if (f.ate) { params.push(f.ate); filtro += ` AND (p.pedido_em AT TIME ZONE 'America/Sao_Paulo')::date <= $${params.length}::date` }
  const de = `FROM erp.canais_repasses r JOIN erp.canais_pedidos p ON p.empresa_id = r.empresa_id AND p.id = r.pedido_id AND p.situacao_canal <> 'cancelado' JOIN erp.canais_venda c ON c.empresa_id = p.empresa_id AND c.id = p.canal_id
    LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id WHERE r.empresa_id = $1${filtro}`
  const recorte = f.situacao === 'recebido' ? ' AND r.recebido_em IS NOT NULL' : f.situacao === 'todos' ? '' : ' AND r.recebido_em IS NULL'
  const [[resumo], linhas] = await Promise.all([
    runQuery(`SELECT count(*)::int AS todos, count(*) FILTER (WHERE r.recebido_em IS NULL)::int AS a_receber, count(*) FILTER (WHERE r.recebido_em IS NOT NULL)::int AS recebido,
        coalesce(sum(r.liquido) FILTER (WHERE r.recebido_em IS NULL), 0)::float AS valor_a_receber, coalesce(sum(r.liquido) FILTER (WHERE r.recebido_em IS NOT NULL), 0)::float AS valor_recebido,
        coalesce(sum(r.bruto), 0)::float AS bruto, coalesce(sum(r.bruto - r.liquido), 0)::float AS tarifas ${de}`, params),
    runQuery(`SELECT p.id::text AS pedido_id, p.numero, p.comprador, p.pedido_em, c.nome AS canal, c.plataforma, r.bruto::float, r.comissao::float, r.frete::float, r.outros::float, r.liquido::float, r.liberado_em::text, r.recebido_em::text,
        p.venda_id::text, v.numero AS venda_numero, v.status AS venda_status ${de}${recorte} ORDER BY coalesce(r.liberado_em, p.pedido_em::date) DESC, p.id DESC LIMIT 51 OFFSET ${(pagina - 1) * 50}`, params),
  ])
  return { records: linhas.slice(0, 50), hasMore: linhas.length > 50, resumo }
}

/** Baixa as contas a receber dos pedidos escolhidos. Cada pedido é independente: o que falhar volta com o motivo. */
export async function receberRepasses(empresa: number, pessoa: number, v: z.infer<typeof receberBody>) {
  const resultados: { pedido_id: string; numero: string; ok: boolean; mensagem: string }[] = []
  for (const id of [...new Set(v.pedidos)]) {
    const [r] = await runQuery<{ numero: string; venda_id: string | null; status: string | null; bruto: number; liquido: number; recebido_em: string | null }>(`SELECT p.numero, p.venda_id::text, v.status, r.bruto::float, r.liquido::float, r.recebido_em::text FROM erp.canais_repasses r
      JOIN erp.canais_pedidos p ON p.empresa_id = r.empresa_id AND p.id = r.pedido_id LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id WHERE r.empresa_id = $1 AND r.pedido_id = $2`, [empresa, id])
    if (!r) { resultados.push({ pedido_id: String(id), numero: '', ok: false, mensagem: 'Repasse não encontrado.' }); continue }
    try {
      if (!r.recebido_em) {
        if (!r.venda_id || r.status !== 'confirmada') throw new ErpDomainError('INVALID_STATE', 'O pedido ainda não virou uma venda confirmada.', 409)
        const parcelas = await runQuery<{ id: string; saldo: number }>(`SELECT x.id::text, (x.valor - x.valor_pago)::float AS saldo FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
          WHERE x.empresa_id = $1 AND c.venda_id = $2 AND x.excluido_em IS NULL AND c.excluido_em IS NULL AND x.status <> 'cancelado' ORDER BY x.numero_parcela`, [empresa, r.venda_id])
        if (parcelas.length !== 1) throw new ErpDomainError('INVALID_STATE', 'A venda tem mais de uma parcela. Baixe por Contas a receber.', 409)
        const [p] = parcelas, taxa = Math.round((p.saldo - r.liquido) * 100) / 100
        // Já baixada pelo Financeiro: só marca o repasse.
        if (p.saldo > 0.004) {
          if (taxa < 0) throw new ErpDomainError('INVALID_STATE', 'O repasse é maior que o saldo da conta a receber. Baixe por Contas a receber.', 409)
          if (taxa >= p.saldo) throw new ErpDomainError('INVALID_STATE', 'As tarifas são maiores que a venda. Baixe por Contas a receber.', 409)
          await settleReceivableInstallment({ tenantId: empresa, actorId: pessoa, id: Number(p.id), idempotencyKey: `repasse:${id}`, values: { valor: p.saldo, taxa, conta_financeira_id: v.conta_financeira_id, data_pagamento: v.data, observacoes: `Repasse do pedido ${r.numero}` } })
        }
        await runQuery('UPDATE erp.canais_repasses SET recebido_em = $3, conta_financeira_id = $4 WHERE empresa_id = $1 AND pedido_id = $2', [empresa, id, v.data, v.conta_financeira_id])
      }
      resultados.push({ pedido_id: String(id), numero: r.numero, ok: true, mensagem: 'Recebido' })
    } catch (e) {
      if (!(e instanceof ErpDomainError)) throw e
      resultados.push({ pedido_id: String(id), numero: r.numero, ok: false, mensagem: e.message })
    }
  }
  return { recebidos: resultados.filter(r => r.ok).length, resultados }
}
