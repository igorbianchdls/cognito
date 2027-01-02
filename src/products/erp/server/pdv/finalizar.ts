import type { SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { discountAmount, lineTotal, sumMoney } from '../../shared/erpMoney'
import type { ConfiguracaoCaixa, VendaPdv } from '../../shared/pdv'
import { NOME_PAGAMENTO_PDV, trocoDaVenda, validarCrediarioPdv, validarDescontoPdv, validarPagamentosPdv, validarPrecosDaTela } from '../../regras/pdv'
import { erpToday } from '../core/businessDate'
import { exigirRegra } from '../core/exigirRegra'
import { attendStockForSale } from '../estoque/stockRepository'
import { settleReceivableInstallment } from '../financeiro/receivablesPayablesRepository'
import { commercialRequest } from '../vendas/commercialIdempotency'
import { sellerRules } from '../vendas/commercialRules'
import { confirmErpSale, createSaleRecord } from '../vendas/salesRepository'
import { n, noPdv, numaTransacao, travarTurno, type Linha, type Pdv } from './acesso'
import { caixaPublico } from './caixas'
import { precos } from './catalogo'
import { assinaturaDesconto, usarAutorizacao } from './eventos'

const maisMeses = (data: string, meses: number) => {
  const [ano, mes, dia] = data.split('-').map(Number), ultimo = new Date(Date.UTC(ano, mes - 1 + meses + 1, 0)).getUTCDate()
  return new Date(Date.UTC(ano, mes - 1 + meses, Math.min(dia, ultimo))).toISOString().slice(0, 10)
}
/** Divide em centavos; a sobra vai na primeira parcela. */
const dividir = (valor: number, partes: number) => { const c = Math.round(valor * 100), base = Math.floor(c / partes); return Array.from({ length: partes }, (_, i) => (base + (i ? 0 : c - base * partes)) / 100) }

/**
 * PDV-12: assinatura de tudo o que a tela enviou, para saber se um reenvio é a mesma venda. Compara o pedido, e não a venda
 * gravada, porque o servidor completa campos (o vendedor ligado ao usuário, o vencimento padrão). A ordem não importa, e a
 * autorização do supervisor fica de fora: ela não muda a venda.
 */
function assinaturaDaVenda(client: SQLClient, ctx: Pdv, chave: string, clientePadrao: number, dados: VendaPdv) {
  const ordenar = (linhas: unknown[][]) => linhas.map(x => JSON.stringify(x)).sort()
  return commercialRequest(client, ctx.empresa, 'pdv_venda', chave, {
    pessoa: ctx.pessoa, cliente: dados.cliente_id || clientePadrao, vendedor: dados.vendedor_id ?? null, desconto: dados.desconto, documento: dados.documento_nota ?? null,
    itens: ordenar(dados.itens.map(i => [i.produto_id, i.quantidade, i.preco, i.desconto])),
    pagamentos: ordenar(dados.pagamentos.map(p => [p.tipo, p.valor, p.recebido ?? p.valor, p.parcelas, p.primeiro_vencimento ?? null, p.autorizacao ?? null, p.bandeira ?? null])),
  })
}

/**
 * Venda do caixa numa transação só: confere preço e pagamento, cria e confirma a venda, baixa o estoque e recebe. A nota
 * sai depois, fora dela (nota.ts). Repetir com a mesma chave devolve a venda já feita.
 */
export async function finalizarVenda(ctx: Pdv, dados: VendaPdv): Promise<{ id: number; repetida: boolean }> {
  return noPdv(ctx, () => numaTransacao(async client => {
    const turno = await travarTurno(client, ctx, false), chave = `pdv:${dados.chave}`
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`erp:${chave}:${ctx.empresa}`])
    const pedido = await assinaturaDaVenda(client, ctx, chave, n(turno.cliente_padrao_id), dados)
    const feita = (await client.query(`SELECT p.id, v.metadata->>'pdv_pedido' AS pedido FROM erp.pdv_vendas p JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id
      WHERE p.empresa_id = $1 AND v.chave_idempotencia = $2`, [ctx.empresa, chave])).rows[0]
    if (feita) {
      if (feita.pedido !== pedido) throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta venda já foi finalizada com outros dados, e a mudança feita agora não foi registrada. Confira nas últimas vendas do caixa e descarte esta venda.', 409)
      return { id: n(feita.id), repetida: true }
    }

    const cliente = dados.cliente_id && dados.cliente_id !== n(turno.cliente_padrao_id) ? dados.cliente_id : null, configuracao = caixaPublico(turno).configuracao
    const atual = await precos(client, ctx.empresa, turno, cliente, dados.itens)
    exigirRegra(validarPrecosDaTela(dados.itens.map((item, i) => ({ produtoId: item.produto_id, nome: atual.itens[i].nome, precoTela: item.preco, precoAtual: atual.itens[i].preco }))))
    const brutos = dados.itens.map(item => lineTotal(item.quantidade, item.preco)), bruto = sumMoney(brutos)
    const subtotal = sumMoney(dados.itens.map((item, i) => sumMoney([brutos[i], -item.desconto])))
    if (dados.itens.some((item, i) => item.desconto > brutos[i]) || dados.desconto > subtotal) throw new ErpDomainError('VALIDATION_ERROR', 'O desconto é maior que o valor dos produtos.')
    const total = sumMoney([subtotal, -discountAmount(subtotal, dados.desconto, 'valor')]), desconto = sumMoney([bruto, -total])
    exigirRegra(validarPagamentosPdv({ total, pagamentos: dados.pagamentos }))
    exigirRegra(validarCrediarioPdv({ temCrediario: dados.pagamentos.some(p => p.tipo === 'crediario'), clienteIdentificado: Boolean(cliente) }))

    const limite = (await sellerRules(client))?.descontoMaximo ?? null, percentual = bruto > 0 ? desconto / bruto * 100 : 0
    const excede = !validarDescontoPdv({ percentual, limite, autorizado: false }).ok
    if (excede) {
      if (!dados.autorizacao_id && !ctx.supervisor) exigirRegra(validarDescontoPdv({ percentual, limite, autorizado: false }))
      await usarAutorizacao(client, ctx, dados.autorizacao_id, assinaturaDesconto(dados.chave, bruto, desconto), { tipo: 'desconto', turno: n(turno.id), dados: { bruto, desconto, percentual: Math.round(percentual * 100) / 100 } })
    }

    // Uma parcela por forma de pagamento; o crediário vira as parcelas do cliente.
    const hoje = erpToday(), parcelas: { pagamento: number; valor: number; vencimento: string; metodo: number | null }[] = []
    for (const [i, p] of dados.pagamentos.entries()) {
      const forma = configuracao.formas.find(f => f.tipo === p.tipo)
      if (!forma) throw new ErpDomainError('VALIDATION_ERROR', `Este caixa não aceita ${NOME_PAGAMENTO_PDV[p.tipo]}.`)
      if (p.tipo !== 'crediario') { parcelas.push({ pagamento: i, valor: p.valor, vencimento: hoje, metodo: forma.metodo_pagamento_id }); continue }
      const primeiro = p.primeiro_vencimento ?? maisMeses(hoje, 1)
      if (primeiro < hoje) throw new ErpDomainError('VALIDATION_ERROR', 'O vencimento do crediário não pode ser no passado.')
      dividir(p.valor, p.parcelas).forEach((valor, mes) => parcelas.push({ pagamento: i, valor, vencimento: maisMeses(primeiro, mes), metodo: forma.metodo_pagamento_id }))
    }
    if (parcelas.some(p => p.valor <= 0)) throw new ErpDomainError('VALIDATION_ERROR', 'O valor é pequeno demais para esse número de parcelas.')

    const autor = { tenantId: ctx.empresa, actorId: ctx.pessoa }
    const venda = Number((await createSaleRecord(client, { ...autor, entityId: 'pedidos', idempotencyKey: chave, descontoAutorizado: excede, values: {
      cliente_id: cliente ?? n(turno.cliente_padrao_id), tipo_documento: 'venda', data_venda: hoje, tabela_preco_id: atual.tabela, categoria_id: turno.categoria_id, vendedor_id: dados.vendedor_id ?? null, local_estoque_id: turno.local_estoque_id,
      desconto: dados.desconto, tipo_desconto: 'valor',
      itens: dados.itens.map(i => ({ tipo: 'produto', item_id: i.produto_id, quantidade: i.quantidade, valor_unitario: i.preco, desconto: i.desconto })),
      parcelas: parcelas.map((p, i) => ({ numero_parcela: i + 1, descricao: NOME_PAGAMENTO_PDV[dados.pagamentos[p.pagamento].tipo], data_vencimento: p.vencimento, valor: p.valor, conta_financeira_id: conta(turno, dados.pagamentos[p.pagamento].tipo), metodo_pagamento_id: p.metodo })),
    } })).id)
    await client.query(`UPDATE erp.vendas SET origem = 'pdv', presenca_comprador = 1, metadata = metadata || jsonb_build_object('pdv_pedido', $3::text) WHERE empresa_id = $1 AND id = $2`, [ctx.empresa, venda, pedido])
    await confirmErpSale({ ...autor, saleId: venda, entregarDepois: true, valorNoCredito: sumMoney(dados.pagamentos.filter(p => p.tipo === 'crediario').map(p => p.valor)) })
    if ((await client.query('SELECT atendimento_status FROM erp.vendas WHERE empresa_id = $1 AND id = $2', [ctx.empresa, venda])).rows[0]?.atendimento_status !== 'nao_aplicavel') await attendStockForSale({ ...autor, saleId: venda })

    const abertas = (await client.query(`SELECT x.id, x.numero_parcela FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
      WHERE x.empresa_id = $1 AND c.venda_id = $2 AND x.excluido_em IS NULL`, [ctx.empresa, venda])).rows
    const troco = trocoDaVenda(dados.pagamentos)
    const pdv = n((await client.query('INSERT INTO erp.pdv_vendas (empresa_id, turno_id, venda_id, documento_nota, total, recebido, troco, criado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
      [ctx.empresa, turno.id, venda, dados.documento_nota ?? null, total, sumMoney([total, troco]), troco, ctx.pessoa])).rows[0].id)
    for (const [i, p] of dados.pagamentos.entries()) {
      let pagamento: number | null = null
      if (p.tipo !== 'crediario') {
        const parcela = abertas.find(a => n(a.numero_parcela) === parcelas.findIndex(x => x.pagamento === i) + 1)!
        const { payment } = await settleReceivableInstallment({ ...autor, id: n(parcela.id), idempotencyKey: `${chave}:${i}`, values: { valor: p.valor, data_pagamento: hoje, conta_financeira_id: conta(turno, p.tipo),
          metodo_pagamento_id: parcelas.find(x => x.pagamento === i)!.metodo, ...(p.tipo === 'cartao_credito' ? { parcelas_cartao: p.parcelas } : {}) } })
        pagamento = n((payment as Linha).id)
      }
      await client.query(`INSERT INTO erp.pdv_transacoes (empresa_id, turno_id, pdv_venda_id, pagamento_id, metodo_pagamento_id, sentido, tipo, valor, parcelas, codigo_fiscal, autorizacao, bandeira, criado_por)
        VALUES ($1, $2, $3, $4, $5, 'entrada', $6, $7, $8, $9, $10, $11, $12)`,
        [ctx.empresa, turno.id, pdv, pagamento, configuracao.formas.find(f => f.tipo === p.tipo)!.metodo_pagamento_id, p.tipo, p.valor, p.parcelas, codigoFiscal(configuracao, p.tipo), p.autorizacao ?? null, p.bandeira ?? null, ctx.pessoa])
    }
    return { id: pdv, repetida: false }
  }))
}
/** Dinheiro cai na conta da gaveta; o resto, na de cartão e Pix (ou na da maquininha, se a forma de pagamento tiver uma). */
export const conta = (turno: Linha, tipo: string) => n(tipo === 'dinheiro' ? turno.conta_dinheiro_id : turno.conta_recebimentos_id)
const codigoFiscal = (c: ConfiguracaoCaixa, tipo: string) => tipo === 'pix' && c.pix_codigo !== '17' ? c.pix_codigo : null
