import { test } from 'node:test'
import assert from 'node:assert/strict'
import { excessoDeCredito, validarClienteLiberado, validarCredito, validarDescontoVendedor, validarEntrega, validarPrecoTabela, tipoDaVenda, validarEstoqueNaVenda, validarDataConfirmacao, validarReembolso, validarVencimentosDaVenda, liquidosDosItens, valorDevolvidoCentavos } from './vendas'

test('VD-30: venda confirmada com entrega pendente ou parcial pode ser atendida', () => {
  assert.equal(validarEntrega({ situacao: 'confirmada', entrega: 'pendente' }).ok, true)
  assert.equal(validarEntrega({ situacao: 'confirmada', entrega: 'parcial' }).ok, true)
})

test('VD-30: rascunho, cancelada ou já atendida não pode ser atendida, com uma mensagem só', () => {
  for (const venda of [{ situacao: 'rascunho', entrega: 'pendente' }, { situacao: 'cancelada', entrega: 'pendente' }, { situacao: 'confirmada', entrega: 'atendido' }]) {
    const resultado = validarEntrega(venda)
    assert.equal(resultado.ok, false)
    if (!resultado.ok) {
      assert.equal(resultado.regra, 'VD-30')
      assert.equal(resultado.codigo, 'INVALID_STATE')
      assert.equal(resultado.mensagem, 'Venda precisa estar confirmada e com entrega pendente para atender.')
    }
  }
})


test('VD-21: cliente bloqueado não compra, com o motivo na mensagem', () => {
  assert.equal(validarClienteLiberado({ bloqueado: false }).ok, true)
  const bloqueado = validarClienteLiberado({ bloqueado: true, motivo: 'Inadimplente' })
  assert.equal(!bloqueado.ok && bloqueado.codigo, 'CUSTOMER_BLOCKED')
  assert.equal(!bloqueado.ok && bloqueado.mensagem, 'Cliente bloqueado para vendas: Inadimplente.')
  const semMotivo = validarClienteLiberado({ bloqueado: true, motivo: null })
  assert.equal(!semMotivo.ok && semMotivo.mensagem, 'Cliente bloqueado para vendas: sem motivo informado.')
})

test('VD-22: sem limite cadastrado não há trava; dentro do limite passa', () => {
  assert.equal(validarCredito({ limite: null, emAberto: 1e9, valorVenda: 1e9 }).ok, true)
  assert.equal(validarCredito({ limite: 5000, emAberto: 349, valorVenda: 4651 }).ok, true)
  assert.equal(excessoDeCredito({ limite: 5000, emAberto: 349, valorVenda: 4651 }), null)
})

test('VD-22: acima do limite é recusado com os números (caso de 2026-11-25)', () => {
  const resultado = validarCredito({ limite: 5000, emAberto: 349, valorVenda: 174500 })
  assert.equal(resultado.ok, false)
  if (!resultado.ok) {
    assert.equal(resultado.regra, 'VD-22')
    assert.equal(resultado.codigo, 'CREDIT_LIMIT_EXCEEDED')
    assert.equal(resultado.mensagem, 'Limite de crédito excedido em 169849.00 (limite 5000.00, em aberto 349.00, venda 174500.00). Quem gerencia o financeiro pode liberar informando o motivo.')
    assert.deepEqual(resultado.detalhes, { limite: 5000, em_aberto: 349, venda: 174500, excedente: 169849 })
  }
})

test('VD-23: liberar acima do limite exige motivo e quem gerencia o financeiro', () => {
  const base = { limite: 5000, emAberto: 0, valorVenda: 6000 }
  assert.equal(validarCredito({ ...base, motivoLiberacao: '  ', podeLiberar: true }).ok, false)
  const semPermissao = validarCredito({ ...base, motivoLiberacao: 'Cliente antigo', podeLiberar: false })
  assert.equal(!semPermissao.ok && semPermissao.regra, 'VD-23')
  assert.equal(!semPermissao.ok && semPermissao.status, 403)
  assert.equal(validarCredito({ ...base, motivoLiberacao: 'Cliente antigo', podeLiberar: true }).ok, true)
})

test('VD-15: preço mínimo e desconto máximo da tabela', () => {
  const tabela = { preco: 100, precoMinimo: 80, descontoMaximo: 15 }
  assert.equal(validarPrecoTabela({ posicao: 1, tabela: null, quantidade: 1, bruto: 1, desconto: 1 }).ok, true)
  assert.equal(validarPrecoTabela({ posicao: 1, tabela, quantidade: 2, bruto: 200, desconto: 20 }).ok, true)
  const abaixo = validarPrecoTabela({ posicao: 2, tabela: { ...tabela, descontoMaximo: null }, quantidade: 1, bruto: 100, desconto: 25 })
  assert.equal(!abaixo.ok && abaixo.mensagem, 'Item 2: preço líquido abaixo do mínimo da tabela (80.00).')
  const desconto = validarPrecoTabela({ posicao: 3, tabela: { ...tabela, precoMinimo: null }, quantidade: 1, bruto: 100, desconto: 20 })
  assert.equal(!desconto.ok && desconto.mensagem, 'Item 3: desconto de 20.00% acima do máximo da tabela (15%).')
})

test('VD-16: desconto do vendedor até o máximo dele', () => {
  assert.equal(validarDescontoVendedor({ descontoMaximo: null, bruto: 100, desconto: 99 }).ok, true)
  assert.equal(validarDescontoVendedor({ descontoMaximo: 10, bruto: 100, desconto: 10 }).ok, true)
  const acima = validarDescontoVendedor({ descontoMaximo: 10, bruto: 100, desconto: 10.5 })
  assert.equal(!acima.ok && acima.codigo, 'DISCOUNT_LIMIT_EXCEEDED')
  assert.equal(!acima.ok && acima.mensagem, 'Desconto de 10.50% acima do máximo permitido para você (10.00%).')
})

test('VD-26: a venda aceita produtos e serviços juntos; o tipo gravado resume os itens', () => {
  assert.deepEqual(tipoDaVenda({ itens: ['produto', 'produto'] }), { ok: true, tipo: 'produto' })
  assert.deepEqual(tipoDaVenda({ itens: ['servico'] }), { ok: true, tipo: 'servico' })
  assert.deepEqual(tipoDaVenda({ itens: ['servico', 'produto'] }), { ok: true, tipo: 'produto' })
  assert.deepEqual(tipoDaVenda({ itens: [], informado: 'servico' }), { ok: true, tipo: 'servico' })
  assert.deepEqual(tipoDaVenda({ itens: ['servico'], informado: 'produto' }), { ok: true, tipo: 'servico' })
  assert.equal(tipoDaVenda({ itens: ['produto'], informado: 'outro' }).ok, false)
})

test('VD-27: com a verificação ligada, a venda não pede mais do que o disponível', () => {
  assert.equal(validarEstoqueNaVenda([{ posicao: 1, nome: 'Cadeira', quantidade: 2, disponivel: 2 }]).ok, true)
  const falta = validarEstoqueNaVenda([{ posicao: 1, nome: 'Cadeira', quantidade: 1, disponivel: 5 }, { posicao: 2, nome: 'Mesa', quantidade: 3, disponivel: 1 }])
  assert.equal(!falta.ok && falta.codigo, 'INSUFFICIENT_STOCK')
  assert.equal(!falta.ok && falta.mensagem, 'Item 2: estoque insuficiente de Mesa. Disponível: 1.')
})

test('VD-29: venda com data futura não confirma; a de contrato pode', () => {
  assert.equal(validarDataConfirmacao({ dataVenda: '2026-12-31', hoje: '2026-12-31' }).ok, true)
  const futura = validarDataConfirmacao({ dataVenda: '2030-01-01', hoje: '2026-12-31' })
  assert.equal(!futura.ok && futura.regra, 'VD-29')
  assert.equal(validarDataConfirmacao({ dataVenda: '2030-01-01', hoje: '2026-12-31', deContrato: true }).ok, true)
})

const devolverTudo = (itens: { id: number; total: number; quantidade: number }[], total: number, frete = 0) => {
  const subtotal = Number(itens.reduce((soma, item) => soma + item.total, 0).toFixed(2)), liquidos = liquidosDosItens({ itens, subtotal, total, frete })
  let disponivel = Math.round((total - frete) * 100)
  const porItem = itens.map(item => {
    let devolvido = 0
    for (let jaDevolvida = 0; jaDevolvida < item.quantidade; jaDevolvida++) {
      const valor = valorDevolvidoCentavos({ liquidoCentavos: liquidos.get(item.id)!, disponivelCentavos: disponivel, quantidade: item.quantidade, devolvendo: 1, jaDevolvida, jaDevolvidoCentavos: devolvido })
      devolvido += valor; disponivel -= valor
    }
    return devolvido
  })
  return { porItem, liquidos: [...liquidos.values()], disponivel }
}
test('VD-52: devolver aos poucos soma o mesmo que devolver tudo, e tudo soma o que foi pago', () => {
  for (const [total, pago, quantidade] of [[275.47, 275.47, 3], [100, 90, 3], [10, 10, 7], [0.05, 0.05, 3]]) {
    const r = devolverTudo([{ id: 1, total, quantidade }], pago)
    assert.deepEqual([r.porItem[0], r.disponivel], [Math.round(pago * 100), 0])
  }
  // Três itens de R$ 10 com R$ 10 de desconto: antes, 3 × 6,67 = 20,01.
  assert.deepEqual(devolverTudo([1, 2, 3].map(id => ({ id, total: 10, quantidade: 1 })), 20).porItem, [667, 666, 667])
  const r = devolverTudo([{ id: 1, total: 33.33, quantidade: 3 }, { id: 2, total: 0, quantidade: 1 }, { id: 3, total: 19.99, quantidade: 2 }, { id: 4, total: 0.01, quantidade: 1 }], 62.34, 15)
  assert.deepEqual([r.porItem, r.porItem[1], r.disponivel], [r.liquidos, 0, 0])
})
test('VD-52: devolução antiga com 1 centavo a mais é compensada na última', () => {
  assert.equal(valorDevolvidoCentavos({ liquidoCentavos: 667, disponivelCentavos: 2000 - 1334, quantidade: 1, devolvendo: 1, jaDevolvida: 0, jaDevolvidoCentavos: 0 }), 666)
})

test('VD-58: reembolso não passa do que o cliente pagou', () => {
  assert.equal(validarReembolso({ valorCentavos: 100, recebidoCentavos: 300, reembolsadoCentavos: 200 }).ok, true)
  const semRecebimento = validarReembolso({ valorCentavos: 9182, recebidoCentavos: 0, reembolsadoCentavos: 0 })
  assert.equal(!semRecebimento.ok && semRecebimento.regra, 'VD-58')
})

test('VD-63: parcela não vence antes da data da venda', () => {
  assert.equal(validarVencimentosDaVenda({ dataVenda: '2026-12-31', vencimentos: ['2026-12-31', '2027-01-30'] }).ok, true)
  const antes = validarVencimentosDaVenda({ dataVenda: '2026-12-31', vencimentos: ['2027-01-30', '2026-12-01'] })
  assert.equal(!antes.ok && antes.regra, 'VD-63')
  assert.match(!antes.ok ? antes.mensagem : '', /parcela 2/)
})
