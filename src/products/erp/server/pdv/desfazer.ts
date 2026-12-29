import type { SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { sumMoney } from '../../shared/erpMoney'
import type { CancelarVenda, DevolverVenda } from '../../shared/pdv'
import { confirmarEstornoExterno } from '../vendas/estornoExterno'
import { desfazerVenda, type PagamentoDesfeito } from '../vendas/desfazerVenda'
import { createSaleReturn } from '../vendas/returnsRepository'
import { n, noPdv, numaTransacao, travarTurno, TURNO, vendaVisivel, type Linha, type Pdv } from './acesso'
import { assinaturaCancelamento, assinaturaDevolucao, conferirAutorizacao, usarAutorizacao } from './eventos'
import { conta } from './finalizar'
import { exigirDinheiro, transferir } from './turnos'

// O que o PDV acrescenta às funções gerais de vendas/: a autorização do supervisor e o turno de onde o dinheiro sai.
const saida = (client: SQLClient, ctx: Pdv, turno: unknown, venda: number, t: { tipo: unknown; valor: number; metodo?: unknown; pagamento?: number | null; devolucao?: number | null }) => client.query(
  `INSERT INTO erp.pdv_transacoes (empresa_id, turno_id, pdv_venda_id, pagamento_id, devolucao_id, metodo_pagamento_id, sentido, tipo, valor, criado_por) VALUES ($1, $2, $3, $4, $5, $6, 'saida', $7, $8, $9)`,
  [ctx.empresa, turno, venda, t.pagamento ?? null, t.devolucao ?? null, t.metodo ?? null, t.tipo, t.valor, ctx.pessoa])

/** Cancela a venda inteira. Se a nota demorar a responder, repetir continua de onde parou, sem nova autorização. */
export async function cancelarVendaPdv(ctx: Pdv, id: number, dados: CancelarVenda) {
  const assinatura = assinaturaCancelamento(id)
  return noPdv(ctx, async () => {
    const venda = await numaTransacao(async client => {
      const venda = await vendaVisivel(client, ctx, id), turno = await travarTurno(client, ctx, false, dados.turno_id)
      if (!venda.desfazer_etapa) await conferirAutorizacao(client, ctx, dados.autorizacao_id, assinatura)
      return { ...venda, turno: n(turno.id) } as Linha
    })
    return desfazerVenda({ empresa: ctx.empresa, pessoa: ctx.pessoa, venda: n(venda.venda_id), motivo: dados.motivo,
      aoIniciar: client => usarAutorizacao(client, ctx, dados.autorizacao_id, assinatura, { tipo: 'cancelamento', turno: n(venda.turno), venda: id, dados: { motivo: dados.motivo, numero: venda.numero, total: n(venda.total) } }),
      aoConcluir: async (client, desfeitos) => {
        const turno = await travarTurno(client, ctx, true, dados.turno_id)
        const { rows } = await client.query(`SELECT id, tipo, valor, metodo_pagamento_id, pagamento_id FROM erp.pdv_transacoes WHERE empresa_id = $1 AND pdv_venda_id = $2 AND sentido = 'entrada' AND situacao = 'aprovada' ORDER BY id`, [ctx.empresa, id])
        const dinheiro = sumMoney(rows.filter(t => t.tipo === 'dinheiro').map(t => n(t.valor)))
        if (dinheiro > 0) await exigirDinheiro(client, ctx.empresa, turno, dinheiro)
        for (const t of rows) await saida(client, ctx, turno.id, id, { tipo: t.tipo, valor: n(t.valor), metodo: t.metodo_pagamento_id, pagamento: desfeitos.find(d => d.pagamento_id === n(t.pagamento_id))?.estorno_id })
        await client.query(`UPDATE erp.pdv_transacoes SET situacao = 'estornada' WHERE empresa_id = $1 AND pdv_venda_id = $2 AND sentido = 'entrada'`, [ctx.empresa, id])
        // O estorno sai da conta que recebeu. Se o dinheiro saiu da gaveta de outro caixa, uma transferência acerta as duas.
        for (const t of rows.filter(t => t.tipo === 'dinheiro')) {
          const origem = desfeitos.find(d => d.pagamento_id === n(t.pagamento_id))?.conta_id
          if (origem && origem !== n(turno.conta_dinheiro_id)) await transferir(client, ctx, n(turno.conta_dinheiro_id), origem, n(t.valor), `Venda ${venda.numero} cancelada e devolvida pelo ${turno.caixa}`, `pdv:venda:${id}:cancelamento:${t.id}`)
        }
      } })
  })
}

/**
 * A venda do PDV desfeita pela lista de vendas também sai do fechamento do caixa. Se o turno dela já fechou, só o dinheiro
 * conta: ele sai da gaveta do mesmo caixa, no turno que estiver aberto. Roda dentro da transação do desfazer.
 */
export async function desfazerNoTurnoAberto(client: SQLClient, empresa: number, pessoa: number, venda: number, desfeitos: PagamentoDesfeito[]) {
  const { rows: [pdv] } = await client.query(`SELECT p.id, p.turno_id, t.caixa_id FROM erp.pdv_vendas p JOIN erp.pdv_turnos t ON t.empresa_id = p.empresa_id AND t.id = p.turno_id WHERE p.empresa_id = $1 AND p.venda_id = $2`, [empresa, venda])
  if (!pdv) return
  const { rows: [turno] } = await client.query(`${TURNO} WHERE t.empresa_id = $1 AND t.caixa_id = $2 AND t.situacao = 'aberto' FOR UPDATE OF t`, [empresa, pdv.caixa_id])
  const { rows } = await client.query(`SELECT tipo, valor, metodo_pagamento_id, pagamento_id FROM erp.pdv_transacoes WHERE empresa_id = $1 AND pdv_venda_id = $2 AND sentido = 'entrada' AND situacao = 'aprovada' ORDER BY id`, [empresa, pdv.id])
  const contam = turno ? rows.filter(t => t.tipo === 'dinheiro' || n(turno.id) === n(pdv.turno_id)) : []
  const dinheiro = sumMoney(contam.filter(t => t.tipo === 'dinheiro').map(t => n(t.valor)))
  if (dinheiro > 0) await exigirDinheiro(client, empresa, turno, dinheiro)
  for (const t of contam) await saida(client, { empresa, pessoa, supervisor: true }, turno.id, n(pdv.id), { tipo: t.tipo, valor: n(t.valor), metodo: t.metodo_pagamento_id, pagamento: desfeitos.find(d => d.pagamento_id === n(t.pagamento_id))?.estorno_id })
  await client.query(`UPDATE erp.pdv_transacoes SET situacao = 'estornada' WHERE empresa_id = $1 AND pdv_venda_id = $2 AND sentido = 'entrada'`, [empresa, pdv.id])
}

/** Devolve alguns itens. O dinheiro sai do turno aberto; cartão e Pix ficam com o estorno pendente até alguém confirmar. */
export async function devolverVendaPdv(ctx: Pdv, id: number, chave: string, dados: DevolverVenda) {
  const assinatura = assinaturaDevolucao(id, dados.forma, dados.itens), noDinheiro = !['credito', 'abater'].includes(dados.forma)
  return noPdv(ctx, () => numaTransacao(async client => {
    const venda = await vendaVisivel(client, ctx, id, true), turno = await travarTurno(client, ctx, true, dados.turno_id), autor = { tenantId: ctx.empresa, actorId: ctx.pessoa }
    const { rows: [repetida] } = await client.query('SELECT id FROM erp.devolucoes WHERE empresa_id = $1 AND chave_idempotencia = $2', [ctx.empresa, `pdv:${chave}`])
    if (!repetida) await usarAutorizacao(client, ctx, dados.autorizacao_id, assinatura, { tipo: 'devolucao', turno: n(turno.id), venda: id, dados: { motivo: dados.motivo, forma: dados.forma, numero: venda.numero } })
    if (dados.forma === 'credito' && n(venda.cliente_id) === n(turno.cliente_padrao_id)) throw new ErpDomainError('VALIDATION_ERROR', 'O crédito precisa de um cliente identificado na venda. Devolva em dinheiro ou no meio de pagamento original.')
    if (noDinheiro && !turno.categoria_saida_id) throw new ErpDomainError('VALIDATION_ERROR', 'Escolha a categoria de despesa das devoluções no cadastro do caixa.')
    const devolucao = await createSaleReturn({ ...autor, saleId: n(venda.venda_id), idempotencyKey: `pdv:${chave}`, values: { tratamento: noDinheiro ? 'reembolso' : dados.forma as 'credito' | 'abater', motivo: dados.motivo, itens: dados.itens,
      ...(noDinheiro ? { pagar_agora: true, categoria_id: n(turno.categoria_saida_id), conta_financeira_id: conta(turno, dados.forma) } : {}) } })
    const registro = devolucao.record as Linha, valor = n(registro.valor_total)
    if (!repetida && noDinheiro) {
      if (dados.forma === 'dinheiro') await exigirDinheiro(client, ctx.empresa, turno, valor)
      const { rows } = await client.query('SELECT id FROM erp.pagamentos WHERE empresa_id = $1 AND chave_idempotencia = $2', [ctx.empresa, `devolucao:pdv:${chave}:pagamento`])
      await saida(client, ctx, turno.id, id, { tipo: dados.forma, valor, pagamento: n(rows[0].id), devolucao: n(registro.id) })
    } else if (!repetida && dados.forma === 'abater') await saida(client, ctx, turno.id, id, { tipo: 'crediario', valor, devolucao: n(registro.id) })
    const { rows: notas } = await client.query(`SELECT id FROM erp.notas_fiscais WHERE empresa_id = $1 AND venda_id = $2 AND tipo IN ('nfe', 'nfce') AND finalidade = 'normal' AND status = 'emitida' AND excluido_em IS NULL LIMIT 1`, [ctx.empresa, venda.venda_id])
    return { id: String(registro.id), numero: String(registro.numero), valor, nota_de_devolucao: notas.length > 0 }
  }))
}

export async function confirmarEstornoPdv(ctx: Pdv, id: number, pagamento: number) {
  return noPdv(ctx, () => numaTransacao(async client => {
    const venda = await vendaVisivel(client, ctx, id)
    const { rows } = await client.query(`SELECT g.id FROM erp.pagamentos g LEFT JOIN erp.contas_receber_parcelas x ON x.empresa_id = g.empresa_id AND x.id = g.conta_receber_parcela_id LEFT JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
      LEFT JOIN erp.contas_pagar_parcelas y ON y.empresa_id = g.empresa_id AND y.id = g.conta_pagar_parcela_id LEFT JOIN erp.devolucoes d ON d.empresa_id = y.empresa_id AND d.conta_pagar_id = y.conta_pagar_id
      WHERE g.empresa_id = $1 AND g.id = $2 AND coalesce(c.venda_id, d.venda_id) = $3`, [ctx.empresa, pagamento, venda.venda_id])
    if (!rows[0]) throw new ErpDomainError('NOT_FOUND', 'Estorno não encontrado nesta venda.', 404)
    return confirmarEstornoExterno(ctx.empresa, ctx.pessoa, pagamento)
  }))
}
