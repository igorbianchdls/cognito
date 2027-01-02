// O PDV inteiro contra um Postgres de verdade e uma SEFAZ de mentira: caixa, turno, venda, nota, sangria, autorização,
// cancelamento, devolução e fechamento. E o "desfazer" geral, que vale para produtos, serviços e venda mista sem PDV.
//   PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run erp:pdv-banco
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { Client } from 'pg'
import { runWithErpDatabaseContext } from '../../src/lib/erpDatabaseContext'
import { runQuery } from '../../src/lib/postgres'
import { getPool } from '../../src/products/plataforma/server/pg'
import { confirmErpSale, createErpEntityRecord } from '../../src/products/erp/server/core/repository'
import { createServiceOrder, runServiceOrderAction } from '../../src/products/erp/server/servicos/ordensServicoRepository'
import { createStockOperation } from '../../src/products/erp/server/estoque/stockRepository'
import { settleReceivableInstallment } from '../../src/products/erp/server/financeiro/receivablesPayablesRepository'
import { saveFiscalCertificate } from '../../src/products/erp/server/fiscal/certificados'
import { saveFiscalSettings, setFiscalProvider } from '../../src/products/erp/server/fiscal/settings'
import { ativarPdv, estadoDoPdv, type Pdv } from '../../src/products/erp/server/pdv/acesso'
import { alterarCaixa, criarCaixa, listarCaixas, opcoesDoCaixa } from '../../src/products/erp/server/pdv/caixas'
import { buscarClientes, buscarProdutos, cotar, criarCliente } from '../../src/products/erp/server/pdv/catalogo'
import { cancelarVendaPdv, confirmarEstornoPdv, desfazerNoTurnoAberto, devolverVendaPdv } from '../../src/products/erp/server/pdv/desfazer'
import { decidirAutorizacao, listarEventos, pedirAutorizacao } from '../../src/products/erp/server/pdv/eventos'
import { finalizarVenda } from '../../src/products/erp/server/pdv/finalizar'
import { cupomDaVenda, emitirNotaDaVenda } from '../../src/products/erp/server/pdv/nota'
import { sessaoDoPdv } from '../../src/products/erp/server/pdv/sessao'
import { abrirTurno, fecharTurno, lancarDiferenca, lerTurno, listarTurnos, movimentar } from '../../src/products/erp/server/pdv/turnos'
import { lerVenda, listarVendas } from '../../src/products/erp/server/pdv/vendas'
import { desfazerVenda, listarDesfazerAbertos } from '../../src/products/erp/server/vendas/desfazerVenda'
import { confirmarEstornoExterno, listarEstornosPendentes } from '../../src/products/erp/server/vendas/estornoExterno'
import { createSaleReturn, useCustomerCredit as usarCredito } from '../../src/products/erp/server/vendas/returnsRepository'
import { vendaPdvSchema, type VendaPdvEnvio } from '../../src/products/erp/shared/pdv'
import { pfxDeTeste } from './fiscal-certificado-teste'
import { sefazFalsa } from './sefaz-falsa.mjs'

type J = any // eslint-disable-line @typescript-eslint/no-explicit-any
const em = <T>(fn: () => Promise<T>, empresa = 1, pessoa = 1) => runWithErpDatabaseContext({ tenantId: empresa, userId: pessoa, timeZone: 'America/Sao_Paulo' }, fn)
const sql = async (t: string, p: unknown[] = []) => (await getPool().query(t, p)).rows as J[]
const um = async (t: string, p: unknown[] = []) => (await sql(t, p))[0]
const falha = (p: Promise<unknown>, texto: RegExp) => assert.rejects(p, (e: Error) => { assert.match(e.message, texto, e.stack); return true })
const DONO: Pdv = { empresa: 1, pessoa: 1, supervisor: true }, ANA: Pdv = { empresa: 1, pessoa: 2, supervisor: false }, BIA: Pdv = { empresa: 1, pessoa: 3, supervisor: false }, OUTRA: Pdv = { empresa: 2, pessoa: 4, supervisor: true }
const no = <T>(ctx: Pdv, fn: (ctx: Pdv) => Promise<T>) => em(() => fn(ctx), ctx.empresa, ctx.pessoa)
const MOTIVO = 'O cliente desistiu da compra'
const reais = (v: number) => Math.round(v * 100) / 100
const saldo = async (conta: number) => Number((await um(`SELECT (SELECT coalesce(sum(CASE WHEN tipo = 'receber' THEN valor_liquido ELSE -valor_liquido END * CASE WHEN estorno_de_pagamento_id IS NULL THEN 1 ELSE -1 END), 0) FROM erp.pagamentos WHERE conta_financeira_id = $1 AND excluido_em IS NULL)
  + (SELECT coalesce(sum(CASE WHEN conta_destino_id = $1 THEN valor ELSE -valor END), 0) FROM erp.transferencias_financeiras WHERE $1 IN (conta_origem_id, conta_destino_id) AND status = 'concluida') AS s`, [conta])).s)
const estoque = async (id: number) => Number((await um('SELECT quantidade_fisica AS q FROM erp.saldos_estoque WHERE produto_id = $1 AND empresa_id = 1', [id])).q)
const venda = (dados: Partial<VendaPdvEnvio> & Pick<VendaPdvEnvio, 'itens' | 'pagamentos'>) => vendaPdvSchema.parse({ chave: randomUUID(), ...dados })
const simples = (valor = 50, tipo: 'dinheiro' | 'pix' = 'dinheiro') => venda({ itens: [{ produto_id: 301, quantidade: valor / 50, preco: 50 }], pagamentos: [{ tipo, valor, ...(tipo === 'dinheiro' ? { recebido: valor } : {}) }] })
let caixa: J, caixa2: J, turno: J, sefaz: J, cliente: number, vendedor: number, receita: number, despesa: number
const guardados = new Map<string, Buffer>(), real = globalThis.fetch

before(async () => {
  assert.match(process.env.SUPABASE_DB_URL ?? '', /\/pdv_[a-z0-9_]+$/, 'só roda no banco de teste')
  Object.assign(process.env, { ERP_FISCAL_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fixture', ERP_FISCAL_CERT_KEY: randomBytes(32).toString('base64'), ERP_RESPONSAVEL_TECNICO_CNPJ: '11222333000181',
    ERP_RESPONSAVEL_TECNICO_CONTATO: 'Suporte', ERP_RESPONSAVEL_TECNICO_EMAIL: 'suporte@example.invalid', ERP_RESPONSAVEL_TECNICO_TELEFONE: '8133334444' })
  sefaz = await sefazFalsa(); process.env.ERP_SEFAZ_URL = sefaz.url
  globalThis.fetch = (async (entrada: string, init: RequestInit = {}) => {
    const u = new URL(String(entrada))
    if (u.hostname !== 'abcdefghijklmnopqrst.supabase.co') return real(entrada, init)
    const nome = u.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/, '')
    if (init.method === 'POST') { guardados.set(nome, Buffer.from(init.body as Uint8Array)); return Response.json({ Key: nome }) }
    const b = guardados.get(nome); return b ? new Response(new Uint8Array(b)) : new Response(null, { status: 404 })
  }) as typeof fetch
  await sql(`UPDATE shared.usuarios_empresas SET perfil_acesso_id = 'caixa' WHERE usuario_id = 2`)
  await sql(`INSERT INTO erp.locais_estoque (id, empresa_id, nome, codigo, padrao) VALUES (21, 1, 'Loja', 'LOJA', true)`)
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, codigo_barras, unidade_medida, preco_venda, custo, ativo, controla_estoque, ncm, origem, cfop, csosn) VALUES
    (301, 1, 'Camiseta azul', 'CAM', '7891000100103', 'UN', 50, 20, true, true, '61091000', '0', '5102', '102'), (302, 1, 'Caneca', 'CAN', null, 'UN', 33.33, 10, true, true, '69120000', '0', '5102', '102'), (303, 2, 'Da outra empresa', 'B1', null, 'UN', 10, 1, true, false, null, null, null, null)`)
  await sql(`INSERT INTO erp.servicos (id, empresa_id, nome, preco, ativo) VALUES (401, 1, 'Instalação', 200, true)`)
  receita = Number((await um(`INSERT INTO erp.categorias (empresa_id, nome, tipo) VALUES (1, 'Vendas no caixa', 'receita') RETURNING id`)).id)
  despesa = Number((await um(`INSERT INTO erp.categorias (empresa_id, nome, tipo) VALUES (1, 'Devoluções a clientes', 'despesa') RETURNING id`)).id)
  cliente = Number((await um(`INSERT INTO erp.entidades (empresa_id, nome, tipo_pessoa, documento, eh_cliente, ativo, limite_credito) VALUES (1, 'Carlos Lima', 'fisica', '52998224725', true, true, 100) RETURNING id`)).id)
  vendedor = Number((await um(`INSERT INTO erp.entidades (empresa_id, nome, tipo_pessoa, eh_vendedor, ativo) VALUES (1, 'Vera Vendedora', 'fisica', true, true) RETURNING id`)).id)
  for (const [produto_id, custo_unitario] of [[301, 20], [302, 10]]) await em(() => createStockOperation({ tenantId: 1, actorId: 1, resource: 'movimentacoes', idempotencyKey: randomUUID(), values: { tipo: 'entrada', produto_id, local_estoque_id: 21, quantidade: 100, custo_unitario, motivo: 'Saldo inicial' } }))
  // O armazenamento fiscal exige o endereço do mesmo projeto do banco. As conexões já estão abertas, então só o nome muda.
  await em(() => runQuery('SELECT id FROM erp.produtos WHERE empresa_id = $1', [1]))
  process.env.SUPABASE_DB_URL = 'postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
})
after(async () => { globalThis.fetch = real; await sefaz?.fechar?.(); await getPool().end(); setTimeout(() => process.exit(), 500).unref() })

test('só abre para empresa liberada e com o estado confirmado por um administrador', async () => {
  assert.deepEqual({ ...(await no(DONO, c => estadoDoPdv(c.empresa))), aviso: null }, { liberado: false, uf: null, uf_confirmada: null, reembolso_na_hora: true, nota_configurada: false, ativo: false, aviso: null })
  await falha(no(DONO, c => ativarPdv(c, 'PE')), /ainda não está disponível/)
  await sql(`INSERT INTO erp.configuracoes_empresa (empresa_id, pdv_liberado) VALUES (1, true) ON CONFLICT (empresa_id) DO UPDATE SET pdv_liberado = true`)
  await falha(no(ANA, c => ativarPdv({ ...c, supervisor: true }, 'PE')), /permissão|capacidade/)
  assert.equal((await no(DONO, c => ativarPdv(c, 'PE'))).ativo, true)
})

test('caixas: o ERP cria as contas e o consumidor final; o segundo caixa divide o cofre', async () => {
  const opcoes = await no(DONO, opcoesDoCaixa); assert.ok(opcoes.contas.some(c => c.id === '101'))
  const configuracao = { formas: (['dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'crediario'] as const).map(tipo => ({ tipo, metodo_pagamento_id: null })), pix_codigo: '17' as const, avisar_dinheiro_acima: 500, emitir_nota: 'sempre' as const }
  caixa = await no(DONO, c => criarCaixa(c, { nome: 'Caixa 1', conta_recebimentos_id: 101, local_estoque_id: 21, categoria_id: receita, categoria_saida_id: despesa, configuracao }))
  caixa2 = await no(DONO, c => criarCaixa(c, { nome: 'Caixa 2', conta_recebimentos_id: 101, local_estoque_id: 21, categoria_id: receita, categoria_saida_id: despesa, configuracao }))
  assert.equal(caixa.conta_cofre_id, caixa2.conta_cofre_id); assert.equal(caixa.cliente_padrao_id, caixa2.cliente_padrao_id); assert.notEqual(caixa.conta_dinheiro_id, caixa2.conta_dinheiro_id)
  await falha(no(DONO, c => criarCaixa(c, { nome: 'caixa 1', conta_recebimentos_id: 101, configuracao })), /mesmo|este nome/i)
  await falha(no(DONO, c => criarCaixa(c, { nome: 'X', conta_recebimentos_id: 101, conta_dinheiro_id: Number(caixa.conta_dinheiro_id), configuracao })), /outro caixa/)
  await falha(no({ ...ANA, supervisor: true }, c => criarCaixa(c, { nome: 'Y', conta_recebimentos_id: 101, configuracao })), /permissão|capacidade/)
  assert.equal((await no(ANA, listarCaixas)).registros.length, 2)
  assert.equal((await no(OUTRA, listarCaixas)).registros.length, 0)
})

test('turno: um por caixa e por operador; abrir com valor diferente do contado pede justificativa', async () => {
  await falha(no(ANA, c => finalizarVenda(c, simples())), /Abra o caixa/)
  await falha(no(ANA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: 100 })), /diferen|justific/i)
  const [a, b] = await Promise.allSettled([no(ANA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: 0 })), no(BIA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: 0 }))])
  assert.equal([a, b].filter(r => r.status === 'fulfilled').length, 1)
  const dono = a.status === 'fulfilled' ? ANA : BIA
  if (dono === BIA) { await no(BIA, async c => fecharTurno(c, Number((b as J).value.turno.id), { informados: [{ tipo: 'dinheiro', valor: 0 }] })); await no(ANA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: 0 })) }
  turno = (await no(ANA, sessaoDoPdv)).turno; assert.equal(turno.caixa, 'Caixa 1')
  await falha(no(ANA, c => abrirTurno(c, { caixa_id: Number(caixa2.id), valor_abertura: 0 })), /já tem|aberto/i)
  await no(BIA, c => abrirTurno(c, { caixa_id: Number(caixa2.id), valor_abertura: 0 }))
  await no(ANA, c => movimentar(c, 'suprimento-1-chave', { tipo: 'suprimento', valor: 100, motivo: 'Troco do dia' }))
  assert.equal((await no(ANA, c => movimentar(c, 'suprimento-1-chave', { tipo: 'suprimento', valor: 100, motivo: 'Troco do dia' }))).repetido, true)
  assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), 100); assert.equal(await saldo(Number(caixa.conta_cofre_id)), -100)
})

test('busca: leitor de código de barras, nome e cliente, sem custo e só da empresa', async () => {
  const lido = await no(ANA, c => buscarProdutos(c, '7891000100103')); assert.equal(lido.exato, true)
  assert.deepEqual(lido.registros, [{ id: '301', nome: 'Camiseta azul', sku: 'CAM', codigo_barras: '7891000100103', unidade: 'UN', preco: 50, controla_estoque: true, disponivel: 100 }])
  assert.equal((await no(ANA, c => buscarProdutos(c, 'azul cami'))).registros.length, 1); assert.equal((await no(ANA, c => buscarProdutos(c, 'outra'))).registros.length, 0)
  assert.equal((await no(ANA, c => buscarClientes(c, '529982'))).registros[0].nome, 'Carlos Lima')
  assert.equal((await no(ANA, c => criarCliente(c, { nome: 'Carlos de novo', documento: '52998224725' }))).id, String(cliente))
  assert.equal((await no(ANA, c => cotar(c, { itens: [{ produto_id: 302, quantidade: 3 }] }))).itens[0].preco, 33.33)
  await falha(no(ANA, c => cotar(c, { itens: [{ produto_id: 303, quantidade: 1 }] })), /não está mais à venda/)
})

test('busca: o disponível do kit é quantos kits os componentes montam, não o saldo do próprio kit', async () => {
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, unidade_medida, preco_venda, custo, ativo, controla_estoque) VALUES (309, 1, 'Conjunto presente', 'CONJ', 'UN', 90, 30, true, true)`)
  await sql(`WITH k AS (INSERT INTO erp.kits_produtos (empresa_id, produto_id) VALUES (1, 309) RETURNING id) INSERT INTO erp.kits_produtos_itens (empresa_id, kit_id, produto_componente_id, quantidade) SELECT 1, k.id, c.id, c.q FROM k, (VALUES (301, 3), (302, 1)) c(id, q)`)
  assert.equal((await no(ANA, c => buscarProdutos(c, 'CONJ'))).registros[0].disponivel, 33)
})

test('venda com dinheiro, Pix e crédito: baixa o estoque, recebe em cada conta, dá troco e não repete', async () => {
  const dados = venda({ vendedor_id: vendedor, itens: [{ produto_id: 301, quantidade: 2, preco: 50 }, { produto_id: 302, quantidade: 1, preco: 33.33 }], pagamentos: [{ tipo: 'dinheiro', valor: 33.33, recebido: 50 }, { tipo: 'pix', valor: 50 }, { tipo: 'cartao_credito', valor: 50, parcelas: 3, bandeira: '01', autorizacao: 'A1' }] })
  const antes = await saldo(101), rs = await Promise.allSettled([1, 2, 3].map(() => no(ANA, c => finalizarVenda(c, dados))))
  const ok = rs.filter(r => r.status === 'fulfilled') as J[]; assert.equal(ok.length, 3, JSON.stringify(rs.map((r: J) => r.reason?.message)))
  assert.equal(new Set(ok.map(r => r.value.id)).size, 1); assert.equal(ok.filter(r => !r.value.repetida).length, 1)
  await falha(no(ANA, c => finalizarVenda(c, { ...dados, itens: dados.itens.slice(1), pagamentos: [{ tipo: 'pix', valor: 33.33, parcelas: 1 }] })), /outros dados/)
  // Mesma chave, mesma quantidade de itens e mesmo total, mas outra venda: recusa em vez de confirmar a antiga.
  for (const mudanca of [{ itens: [{ ...dados.itens[0], produto_id: 303 }, dados.itens[1]] }, { itens: [{ ...dados.itens[0], quantidade: 1, preco: 100 }, dados.itens[1]] }, { vendedor_id: null }, { cliente_id: cliente },
    { pagamentos: [dados.pagamentos[0], { ...dados.pagamentos[2], parcelas: 2 }, dados.pagamentos[1]] }]) await falha(no(ANA, c => finalizarVenda(c, { ...dados, ...mudanca })), /outros dados/)
  // Troco, bandeira e código de autorização também são da venda.
  for (const [i, mudanca] of [[0, { recebido: 100 }], [2, { bandeira: '02' }], [2, { autorizacao: 'B2' }]] as const)
    await falha(no(ANA, c => finalizarVenda(c, { ...dados, pagamentos: dados.pagamentos.map((p, j) => j === i ? { ...p, ...mudanca } : p) })), /outros dados/)
  assert.equal((await no(ANA, c => finalizarVenda(c, { ...dados, itens: [...dados.itens].reverse() }))).repetida, true)
  const { venda: v, itens } = await no(ANA, c => lerVenda(c, ok[0].value.id))
  assert.deepEqual([v.total, v.recebido, v.troco, v.status, itens.length, v.cliente], [133.33, 150, 16.67, 'confirmada', 2, 'Consumidor final'])
  assert.deepEqual([await estoque(301), await estoque(302)], [98, 99]); assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), 133.33); assert.equal(reais(await saldo(101) - antes), 100)
  const erp = await um('SELECT origem, presenca_comprador, atendimento_status, vendedor_id::int AS vendedor FROM erp.vendas WHERE id = $1', [v.venda_id])
  assert.deepEqual([erp.origem, erp.presenca_comprador, erp.vendedor], ['pdv', 1, vendedor])
  const titulo = await um(`SELECT sum(valor)::float AS valor, count(*) FILTER (WHERE x.status = 'pago')::int AS pagas FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1`, [v.venda_id])
  assert.equal(titulo.valor, 133.33); assert.equal(titulo.pagas, 3)
})

test('recusas: preço mudado, pagamento que não fecha, crediário sem cliente ou acima do limite, desconto sem supervisor', async () => {
  await falha(no(ANA, c => finalizarVenda(c, venda({ itens: [{ produto_id: 301, quantidade: 1, preco: 49 }], pagamentos: [{ tipo: 'pix', valor: 49 }] }))), /preço/i)
  await falha(no(ANA, c => finalizarVenda(c, venda({ itens: [{ produto_id: 301, quantidade: 1, preco: 50 }], pagamentos: [{ tipo: 'pix', valor: 49 }] }))), /R\$|falta|total/i)
  await falha(no(ANA, c => finalizarVenda(c, venda({ itens: [{ produto_id: 301, quantidade: 1, preco: 50 }], pagamentos: [{ tipo: 'crediario', valor: 50 }] }))), /cliente/i)
  const conta = await um('SELECT count(*)::int AS n FROM erp.vendas')
  await falha(no(ANA, c => finalizarVenda(c, venda({ cliente_id: cliente, itens: [{ produto_id: 301, quantidade: 3, preco: 50 }], pagamentos: [{ tipo: 'crediario', valor: 150 }] }))), /limite|crédito/i)
  // Parte à vista: só o que fica em aberto conta no limite.
  const feita = await no(ANA, c => finalizarVenda(c, venda({ cliente_id: cliente, itens: [{ produto_id: 301, quantidade: 3, preco: 50 }], pagamentos: [{ tipo: 'pix', valor: 60 }, { tipo: 'crediario', valor: 90, parcelas: 4 }] })))
  const v = (await no(ANA, c => lerVenda(c, feita.id))).venda
  const p = await sql(`SELECT x.valor::float AS valor, x.status FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1 ORDER BY numero_parcela`, [v.venda_id])
  assert.deepEqual(p.map(x => x.valor), [60, 22.5, 22.5, 22.5, 22.5])
  assert.equal((await um('SELECT count(*)::int AS n FROM erp.vendas')).n, conta.n + 1)
  await sql('UPDATE erp.entidades SET bloqueio_comercial = false WHERE id = $1', [cliente])
})

test('desconto acima do limite: o supervisor autoriza aquele carrinho, uma vez', async () => {
  await sql(`UPDATE shared.usuarios_empresas SET desconto_maximo_percentual = 5 WHERE usuario_id = 2`)
  const dados = venda({ itens: [{ produto_id: 301, quantidade: 2, preco: 50 }], desconto: 10, pagamentos: [{ tipo: 'pix', valor: 90 }] })
  await falha(no(ANA, c => finalizarVenda(c, dados)), /supervisor|autoriza/i)
  const pedido = await no(ANA, c => pedirAutorizacao(c, { tipo: 'desconto', chave: dados.chave, bruto: 100, desconto: 10 }))
  await falha(no(ANA, c => finalizarVenda(c, { ...dados, autorizacao_id: Number(pedido.id) })), /autoriza|respondeu|usad/i)
  await falha(no(ANA, c => decidirAutorizacao(c, Number(pedido.id), true)), /supervisor/)
  await falha(no(BIA, c => decidirAutorizacao({ ...c, supervisor: true }, Number(pedido.id), true)), /permissão|capacidade/)
  assert.equal((await no(DONO, c => listarEventos(c, { aguardando: true }))).registros.length, 1)
  await no(DONO, c => decidirAutorizacao(c, Number(pedido.id), true))
  await falha(no(ANA, c => finalizarVenda(c, { ...dados, desconto: 20, pagamentos: [{ tipo: 'pix', valor: 80, parcelas: 1 }], autorizacao_id: Number(pedido.id) })), /autoriza|mudou|já foi usad/i)
  assert.ok((await no(ANA, c => finalizarVenda(c, { ...dados, autorizacao_id: Number(pedido.id) }))).id)
  await falha(no(ANA, c => finalizarVenda(c, { ...dados, chave: randomUUID(), autorizacao_id: Number(pedido.id) })), /autoriza|respondeu|usad/i)
  assert.equal((await no(ANA, c => listarEventos(c, { id: Number(pedido.id) }))).registros[0].situacao, 'usado')
})

test('operador não vê nem mexe no caixa de outro, nem nas áreas do ERP; empresa não vê a outra', async () => {
  const [v] = (await no(ANA, c => listarVendas(c, {}))).registros
  assert.equal((await no(BIA, c => listarVendas(c, {}))).registros.length, 0)
  await falha(no(BIA, c => lerVenda(c, Number(v.id))), /não encontrada/); await falha(no(BIA, c => emitirNotaDaVenda(c, Number(v.id))), /não encontrada/)
  await falha(no(BIA, c => lerTurno(c, Number(turno.id))), /não encontrado/); await falha(no(BIA, c => fecharTurno(c, Number(turno.id), { informados: [{ tipo: 'dinheiro', valor: 0 }] })), /não encontrado/)
  assert.equal((await no(DONO, c => listarVendas(c, {}))).registros.length >= 3, true)
  assert.equal((await no(OUTRA, c => listarTurnos(c, {}))).registros.length, 0)
  // Fora das funções do PDV, o operador não lê vendas nem pagamentos.
  assert.equal((await em(() => runQuery('SELECT id FROM erp.vendas WHERE empresa_id = $1', [1]), 1, 2)).length, 0)
  assert.equal((await em(() => runQuery('SELECT id FROM erp.pagamentos WHERE empresa_id = $1', [1]), 1, 2)).length, 0)
  // Quem não tem o PDV é recusado pelo banco.
  await falha(em(() => listarVendas({ empresa: 1, pessoa: 5, supervisor: false }, {}), 1, 5), /permissão|capacidade/)
  const aberto = await no(ANA, c => lerTurno(c, Number(turno.id))); assert.equal(aberto.esperado, null); assert.equal(aberto.turno.total, 0)
})

test('sangria: vai para o cofre e nunca passa do que há na gaveta, nem com dois pedidos ao mesmo tempo', async () => {
  const naGaveta = await saldo(Number(caixa.conta_dinheiro_id))
  await falha(no(ANA, c => movimentar(c, 'sangria-demais-1', { tipo: 'sangria', valor: naGaveta + 1, motivo: 'Cofre' })), /dinheiro/i)
  const rs = await Promise.allSettled(['a', 'b'].map(x => no(ANA, c => movimentar(c, `sangria-dupla-${x}`, { tipo: 'sangria', valor: Math.ceil(naGaveta * 0.6), motivo: 'Cofre' }))))
  assert.equal(rs.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), Math.round((naGaveta - Math.ceil(naGaveta * 0.6)) * 100) / 100)
})

test('nota: autoriza a NFC-e com as formas de pagamento, o troco e o CPF; sem configuração, avisa', async () => {
  const semNota = await no(ANA, c => finalizarVenda(c, simples())); const aviso = await no(ANA, c => emitirNotaDaVenda(c, semNota.id)); assert.equal(aviso.situacao, 'sem_nota'); assert.match(aviso.mensagem!, /não está configurada/)
  const fiscal = { cnpj: '11444777000161', razao_social: 'Loja Fictícia Ltda', inscricao_municipal: '12345', regime_tributario: 'simples_nacional', endereco_logradouro: 'Av. B', endereco_numero: '1', endereco_bairro: 'Centro', endereco_codigo_municipio: '2607901',
    endereco_municipio: 'Jaboatão dos Guararapes', endereco_uf: 'PE', endereco_cep: '54000000', serie_dps: '1', aliquota_iss_padrao: 5, inscricao_estadual: '0123456789', serie_nfe: 2, serie_nfce: 3, natureza_operacao_padrao: '' } as J
  await em(() => saveFiscalSettings(1, 1, fiscal)); await em(() => saveFiscalCertificate(1, 1, { arquivo_base64: pfxDeTeste('11444777000161').toString('base64'), senha: 'segredo' })); await em(() => setFiscalProvider(1, 1, { provedor: 'governo_nacional', ambiente: 'homologacao' }))
  const f = await no(ANA, c => finalizarVenda(c, venda({ documento_nota: '529.982.247-25', itens: [{ produto_id: 301, quantidade: 2, preco: 50 }], pagamentos: [{ tipo: 'dinheiro', valor: 40, recebido: 50 }, { tipo: 'cartao_debito', valor: 60 }] })))
  const nota = await no(ANA, c => emitirNotaDaVenda(c, f.id)); assert.equal(nota.situacao, 'emitida', nota.mensagem ?? '')
  const xml = sefaz.pedidos.filter((p: J) => p.servico === 'autorizacao').at(-1).corpo as string
  assert.match(xml, /<mod>65<\/mod>/); assert.match(xml, /<CPF>52998224725<\/CPF>/); assert.match(xml, /<tPag>01<\/tPag><vPag>50\.00<\/vPag>/); assert.match(xml, /<tPag>04<\/tPag><vPag>60\.00<\/vPag>/); assert.match(xml, /<vTroco>10\.00<\/vTroco>/)
  const enviadas = sefaz.pedidos.length; assert.equal((await no(ANA, c => emitirNotaDaVenda(c, f.id))).id, nota.id); assert.equal(sefaz.pedidos.length, enviadas)
  assert.equal(Buffer.from((await no(ANA, c => cupomDaVenda(c, f.id))).bytes).subarray(0, 4).toString(), '%PDF')
  await falha(no(BIA, c => cupomDaVenda(c, f.id)), /não encontrada/)
  assert.deepEqual((await sql('SELECT finalidade FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id = $1 ORDER BY 1', [nota.id])).map(a => a.finalidade), ['documento_auxiliar', 'xml_autorizado'])
  // Recusada: fica para resolver, e tentar de novo não cria outra nota.
  sefaz.proxima.rejeicao = { cStat: '778', xMotivo: 'Rejeição: Informado NCM inexistente' }
  const g = await no(ANA, c => finalizarVenda(c, simples())); const ruim = await no(ANA, c => emitirNotaDaVenda(c, g.id)); assert.equal(ruim.situacao, 'falha'); assert.match(ruim.mensagem!, /NCM/)
  assert.ok((await no(ANA, c => listarVendas(c, { resolver: true }))).registros.some(x => x.id === String(g.id)))
  const boa = await no(ANA, c => emitirNotaDaVenda(c, g.id)); assert.deepEqual([boa.situacao, boa.id], ['emitida', ruim.id])
})

test('cancelar pelo caixa: com autorização, cancela a nota, devolve o dinheiro e o estoque; outra gaveta acerta as contas', async () => {
  await no(BIA, c => movimentar(c, 'suprimento-bia', { tipo: 'suprimento', valor: 200, motivo: 'Troco' }))
  const antes = { q: await estoque(301), a: await saldo(Number(caixa.conta_dinheiro_id)), b: await saldo(Number(caixa2.conta_dinheiro_id)), banco: await saldo(101) }
  const f = await no(ANA, c => finalizarVenda(c, venda({ itens: [{ produto_id: 301, quantidade: 2, preco: 50 }], pagamentos: [{ tipo: 'dinheiro', valor: 60, recebido: 100 }, { tipo: 'pix', valor: 40 }] }))); await no(ANA, c => emitirNotaDaVenda(c, f.id))
  await falha(no(ANA, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO })), /autoriza|supervisor/i)
  const p = await no(ANA, c => pedirAutorizacao(c, { tipo: 'cancelamento', venda_id: f.id, motivo: MOTIVO })); await no(DONO, c => decidirAutorizacao(c, Number(p.id), true))
  const r = await no(ANA, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO, autorizacao_id: Number(p.id) })); assert.deepEqual([r.situacao, r.estornos_pendentes], ['concluido', 1])
  assert.deepEqual({ q: await estoque(301), a: await saldo(Number(caixa.conta_dinheiro_id)), b: await saldo(Number(caixa2.conta_dinheiro_id)), banco: await saldo(101) }, antes)
  const { venda: v, estornos } = await no(ANA, c => lerVenda(c, f.id)); assert.deepEqual([v.status, v.nota.situacao, estornos.length], ['cancelada', 'cancelada', 1])
  await falha(no(BIA, c => confirmarEstornoPdv(c, f.id, Number(estornos[0].id))), /não encontrada/)
  await no(ANA, c => confirmarEstornoPdv(c, f.id, Number(estornos[0].id))); assert.equal((await no(ANA, c => lerVenda(c, f.id))).estornos.length, 0)
  assert.equal((await no(ANA, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO }))).situacao, 'concluido')
  // O supervisor cancela a venda da Ana entregando o dinheiro da gaveta da Bia.
  const g = await no(ANA, c => finalizarVenda(c, simples(100))); const turnoBia = Number((await no(BIA, sessaoDoPdv)).turno!.id)
  await no(DONO, c => cancelarVendaPdv(c, g.id, { motivo: MOTIVO, turno_id: turnoBia }))
  assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), reais(antes.a + 100)); assert.equal(await saldo(Number(caixa2.conta_dinheiro_id)), reais(antes.b - 100))
  assert.equal(Number((await um(`SELECT sum(valor) AS s FROM erp.pdv_transacoes WHERE turno_id = $1 AND sentido = 'saida'`, [turnoBia])).s), 100)
})

test('nota que demora a cancelar: a venda fica pela metade, o caixa não fecha e repetir conclui', async () => {
  const f = await no(ANA, c => finalizarVenda(c, simples())); await no(ANA, c => emitirNotaDaVenda(c, f.id))
  sefaz.proxima.rejeicao = { cStat: '501', xMotivo: 'Rejeição: Prazo de cancelamento superior ao previsto' }
  await falha(no(DONO, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO, turno_id: Number(turno.id) })), /Prazo|cancel/i)
  assert.deepEqual([(await no(ANA, c => lerVenda(c, f.id))).venda.status, (await no(ANA, c => lerVenda(c, f.id))).venda.desfazer_etapa], ['confirmada', null])
  sefaz.proxima.evento = 'queda'
  const r = await no(DONO, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO, turno_id: Number(turno.id) })).catch((e: Error) => e)
  if ((r as J).situacao !== 'concluido') {
    await falha(no(ANA, c => fecharTurno(c, Number(turno.id), { informados: [{ tipo: 'dinheiro', valor: 0 }] })), /pela metade/)
    assert.equal((await em(() => listarDesfazerAbertos(1))).registros.length, 1)
    assert.equal((await no(DONO, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO, turno_id: Number(turno.id) }))).situacao, 'concluido')
  }
  assert.equal((await no(ANA, c => lerVenda(c, f.id))).venda.status, 'cancelada')
})

test('devolver parte pelo caixa: dinheiro sai da gaveta; Pix espera confirmação; crédito exige cliente', async () => {
  const f = await no(ANA, c => finalizarVenda(c, simples(150))); const { itens } = await no(ANA, c => lerVenda(c, f.id)), item = { venda_item_id: Number(itens[0].id), quantidade: 1 }
  const antes = await saldo(Number(caixa.conta_dinheiro_id)), q = await estoque(301), pedido = { motivo: 'Tamanho errado', forma: 'dinheiro' as const, itens: [item] }
  await falha(no(ANA, c => devolverVendaPdv(c, f.id, 'devolucao-1', pedido)), /autoriza|supervisor/i)
  const p = await no(ANA, c => pedirAutorizacao(c, { tipo: 'devolucao', venda_id: f.id, ...pedido })); await no(DONO, c => decidirAutorizacao(c, Number(p.id), true))
  await falha(no(ANA, c => devolverVendaPdv(c, f.id, 'devolucao-1', { ...pedido, itens: [{ ...item, quantidade: 2 }], autorizacao_id: Number(p.id) })), /autoriza|mudou|já foi usad/i)
  const r = await no(ANA, c => devolverVendaPdv(c, f.id, 'devolucao-1', { ...pedido, autorizacao_id: Number(p.id) })); assert.equal(r.valor, 50)
  assert.equal((await no(ANA, c => devolverVendaPdv(c, f.id, 'devolucao-1', { ...pedido, autorizacao_id: Number(p.id) }))).id, r.id)
  assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), reais(antes - 50)); assert.equal(await estoque(301), q + 1)
  await falha(no(DONO, c => devolverVendaPdv(c, f.id, 'devolucao-2', { motivo: 'Trocou', forma: 'credito', itens: [item], turno_id: Number(turno.id) })), /cliente identificado/)
  await no(DONO, c => devolverVendaPdv(c, f.id, 'devolucao-3', { motivo: 'Trocou', forma: 'pix', itens: [item], turno_id: Number(turno.id) }))
  const depois = await no(ANA, c => lerVenda(c, f.id)); assert.equal(depois.venda.devolvido, 100); assert.equal(depois.estornos.length, 1)
  await falha(no(DONO, c => cancelarVendaPdv(c, f.id, { motivo: MOTIVO, turno_id: Number(turno.id) })), /devolu/i)
})

test('venda do PDV desfeita pela lista de vendas sai do fechamento; a gaveta aberta só devolve pelo PDV', async () => {
  const id = Number(turno.id), gaveta = Number(caixa.conta_dinheiro_id), conferir = async () => (await no(DONO, c => lerTurno(c, id))).esperado!.filter(l => l.esperado).map(l => [l.tipo, l.esperado]).sort()
  const antes = await conferir(), pela_lista = (venda: number) => em(() => desfazerVenda({ empresa: 1, pessoa: 1, venda, motivo: MOTIVO, aoConcluir: (client, d) => desfazerNoTurnoAberto(client, 1, 1, venda, d) }))
  const mista = await no(ANA, c => finalizarVenda(c, venda({ itens: [{ produto_id: 301, quantidade: 3, preco: 50 }], pagamentos: [{ tipo: 'dinheiro', valor: 50, recebido: 50 }, { tipo: 'pix', valor: 40 }, { tipo: 'cartao_credito', valor: 60 }] })))
  assert.notDeepEqual(await conferir(), antes)
  const v = Number((await um('SELECT venda_id FROM erp.pdv_vendas WHERE id = $1', [mista.id])).venda_id), item = Number((await um('SELECT id FROM erp.vendas_itens WHERE venda_id = $1', [v])).id)
  await falha(em(() => createSaleReturn({ tenantId: 1, actorId: 1, saleId: v, idempotencyKey: `gaveta-${v}`, values: { tratamento: 'reembolso', motivo: 'Não gostou', itens: [{ venda_item_id: item, quantidade: 1 }], pagar_agora: true, categoria_id: despesa, conta_financeira_id: gaveta } })), /está aberto. Devolva o dinheiro pela tela da frente de caixa/)
  assert.equal((await pela_lista(v)).situacao, 'concluido'); assert.deepEqual(await conferir(), antes)
  assert.equal((await pela_lista(v)).situacao, 'concluido'); assert.deepEqual(await conferir(), antes, 'repetir não tira de novo')
  assert.equal(antes.find(l => l[0] === 'dinheiro')![1], await saldo(gaveta), 'a gaveta bate com a conta')
})

test('fechamento às cegas: diferença pede justificativa, vira lançamento em um clique e o turno fechado não muda', async () => {
  const id = Number(turno.id), real = await saldo(Number(caixa.conta_dinheiro_id)), { esperado } = await no(DONO, c => lerTurno(c, id))
  assert.equal(esperado!.find(l => l.tipo === 'dinheiro')!.esperado, real, 'o esperado bate com o saldo da conta do caixa')
  await falha(no(ANA, c => fecharTurno(c, id, { informados: [{ tipo: 'dinheiro', valor: real }] })), /cada forma/)
  const informados = esperado!.map(l => ({ tipo: l.tipo, valor: Math.max(0, l.tipo === 'dinheiro' ? l.esperado - 5 : l.esperado), ...(l.esperado < 0 ? { justificativa: 'Devolvido no caixa' } : {}) }))
  await falha(no(ANA, c => fecharTurno(c, id, { informados })), /justifi|diferen/i)
  const fechado = await no(ANA, c => fecharTurno(c, id, { informados: informados.map(i => i.tipo === 'dinheiro' ? { ...i, justificativa: 'Troco errado' } : i) })); assert.equal(fechado.turno.situacao, 'fechado'); assert.equal(fechado.conferencia.find(c => c.tipo === 'dinheiro')!.diferenca, -5)
  await falha(no(ANA, c => finalizarVenda(c, simples())), /Abra o caixa/)
  await falha(no(ANA, c => lancarDiferenca({ ...c, supervisor: true }, id, despesa)), /permissão|capacidade/)
  await no(DONO, c => lancarDiferenca(c, id, despesa)); await no(DONO, c => lancarDiferenca(c, id, despesa))
  assert.equal(await saldo(Number(caixa.conta_dinheiro_id)), Math.round((real - 5) * 100) / 100)
  await assert.rejects(sql(`UPDATE erp.pdv_turnos SET situacao = 'aberto' WHERE id = $1`, [id])); await assert.rejects(sql(`DELETE FROM erp.pdv_eventos WHERE turno_id = $1`, [id]))
  await falha(no(BIA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: real - 5 })), /aberto|já tem/i)
  await no(ANA, c => abrirTurno(c, { caixa_id: Number(caixa.id), valor_abertura: Math.round((real - 5) * 100) / 100 }))
  await falha(no(DONO, c => alterarCaixa(c, Number(caixa.id), { ativo: false, versao: caixa.versao })), /Feche o caixa/)
})

test('dois caixas ao mesmo tempo: a última unidade sai uma vez só, e carrinhos com os mesmos produtos em ordem trocada não travam', async () => {
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, unidade_medida, preco_venda, custo, ativo, controla_estoque) SELECT 500 + i, 1, 'Item ' || i, 'I' || i, 'UN', 10, 4, true, true FROM generate_series(0, 100) i`)
  const entrada = (produto_id: number, quantidade: number) => em(() => createStockOperation({ tenantId: 1, actorId: 1, resource: 'movimentacoes', idempotencyKey: randomUUID(), values: { tipo: 'entrada', produto_id, local_estoque_id: 21, quantidade, custo_unitario: 4, motivo: 'Saldo inicial' } }))
  const de = (ids: number[]) => venda({ itens: ids.map(produto_id => ({ produto_id, quantidade: 1, preco: 10 })), pagamentos: [{ tipo: 'pix', valor: ids.length * 10 }] })
  await entrada(500, 1)
  const rs = await Promise.allSettled([ANA, BIA].map(p => no(p, c => finalizarVenda(c, de([500])))))
  assert.equal(rs.filter(r => r.status === 'fulfilled').length, 1); assert.match((rs.find(r => r.status === 'rejected') as J).reason.message, /estoque|saldo/i); assert.equal(await estoque(500), 0)
  assert.equal((await um('SELECT count(*)::int AS n FROM erp.pdv_vendas p JOIN erp.vendas_itens i ON i.venda_id = p.venda_id WHERE i.produto_id = 500')).n, 1, 'a venda recusada não deixa rastro')
  for (let i = 501; i <= 600; i++) await entrada(i, 20)
  const ids = Array.from({ length: 20 }, (_, i) => 501 + i)
  for (let vez = 0; vez < 5; vez++) await Promise.all([no(ANA, c => finalizarVenda(c, de(ids))), no(BIA, c => finalizarVenda(c, de([...ids].reverse())))])
  assert.equal(await estoque(501), 10); assert.equal(await estoque(520), 10)
})

test('venda com 100 itens: grava inteira, e as idas ao banco por item (o que faz o caixa esperar) não aumentam', async t => {
  const original = Client.prototype.query as (...a: unknown[]) => unknown, medida: Record<number, number> = {}; let idas = 0
  Client.prototype.query = function (this: unknown, ...a: unknown[]) { idas++; return original.apply(this, a) } as never
  try {
    for (const quantos of [1, 10, 100]) {
      const itens = Array.from({ length: quantos }, (_, i) => ({ produto_id: 501 + i, quantidade: 1, preco: 10 })), inicio = performance.now(); idas = 0
      const { id } = await no(ANA, c => finalizarVenda(c, venda({ itens, pagamentos: [{ tipo: 'pix', valor: quantos * 10 }] })))
      medida[quantos] = idas; t.diagnostic(`${quantos} item(ns): ${idas} idas ao banco, ${Math.round(performance.now() - inicio)} ms sem distância de rede`)
      const lida = await no(ANA, c => lerVenda(c, id)); assert.deepEqual([lida.itens.length, lida.venda.total], [quantos, quantos * 10])
    }
  } finally { Client.prototype.query = original as never }
  assert.ok((medida[100] - medida[1]) / 99 <= 25, `cada item faz ${(medida[100] - medida[1]) / 99} idas ao banco`)
})

// ---------------------------------------------------------------- sem PDV: comércio, serviço e venda mista
const vender = async (itens: J[], parcelas = 1) => {
  const total = itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0)
  const v = await em(() => createErpEntityRecord({ tenantId: 1, actorId: 1, entityId: 'pedidos', idempotencyKey: randomUUID(), values: { cliente_id: cliente, tipo_documento: 'venda', data_venda: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), local_estoque_id: 21, categoria_id: receita, itens,
    parcelas: Array.from({ length: parcelas }, (_, i) => ({ numero_parcela: i + 1, data_vencimento: '2099-01-0' + (i + 1), valor: total / parcelas, conta_financeira_id: 101 })) } }))
  const id = Number(v.id)
  await em(() => confirmErpSale({ tenantId: 1, actorId: 1, saleId: id }))
  return id
}
const receber = async (id: number, quantas = 1) => { for (const p of (await sql('SELECT x.id, x.valor::float AS valor FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1 ORDER BY x.numero_parcela LIMIT $2', [id, quantas])))
  await em(() => settleReceivableInstallment({ tenantId: 1, actorId: 1, id: Number(p.id), idempotencyKey: randomUUID(), values: { valor: p.valor, data_pagamento: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), conta_financeira_id: 101 } })) }
const desfazer = (id: number, pessoa = 1) => em(() => desfazerVenda({ empresa: 1, pessoa, venda: id, motivo: MOTIVO }), 1, pessoa)

test('desfazer sem PDV: produto entregue, serviço e venda mista, com parte recebida', async () => {
  await sql('UPDATE erp.entidades SET limite_credito = NULL WHERE id = $1', [cliente])
  const produto = { tipo: 'produto', item_id: 301, quantidade: 2, valor_unitario: 50 }, servico = { tipo: 'servico', item_id: 401, quantidade: 1, valor_unitario: 200 }
  for (const [nome, itens] of Object.entries({ comercio: [produto], servico: [servico], mista: [produto, servico] })) {
    const q = await estoque(301), banco = await saldo(101), id = await vender(itens, 2)
    if (itens.includes(produto)) { assert.equal(await estoque(301), q - 2, 'confirmar já deu a baixa') }
    await receber(id)
    const r = await desfazer(id); assert.equal(r.situacao, 'concluido', nome)
    assert.deepEqual([await estoque(301), await saldo(101), (await um('SELECT status FROM erp.vendas WHERE id = $1', [id])).status], [q, banco, 'cancelada'], nome)
    const [pendente] = (await em(() => listarEstornosPendentes(1, id))).registros; assert.ok(pendente, nome); await em(() => confirmarEstornoExterno(1, 1, Number(pendente.id))); assert.equal((await em(() => listarEstornosPendentes(1, id))).registros.length, 0)
    assert.equal((await desfazer(id)).situacao, 'concluido')
  }
})

test('desfazer: sem permissão para estornar é recusado sem mexer em nada; dois pedidos juntos desfazem uma vez', async () => {
  const id = await vender([{ tipo: 'servico', item_id: 401, quantidade: 1, valor_unitario: 200 }]); await receber(id)
  await falha(desfazer(id, 3), /estornar|capacidade/); assert.equal((await um('SELECT desfazer_etapa FROM erp.vendas WHERE id = $1', [id])).desfazer_etapa, null)
  const banco = await saldo(101); await Promise.allSettled([desfazer(id), desfazer(id)]); await desfazer(id)
  assert.equal(await saldo(101), reais(banco - 200))
})

test('reembolso na hora sem PDV: sai da conta, conta como devolvido e não passa do que foi recebido', async () => {
  const id = await vender([{ tipo: 'servico', item_id: 401, quantidade: 1, valor_unitario: 200 }]), item = Number((await um('SELECT id FROM erp.vendas_itens WHERE venda_id = $1', [id])).id), banco = await saldo(101)
  const devolver = () => em(() => createSaleReturn({ tenantId: 1, actorId: 1, saleId: id, idempotencyKey: `reembolso-${id}`, values: { tratamento: 'reembolso', motivo: 'Não gostou', itens: [{ venda_item_id: item, quantidade: 1 }], pagar_agora: true, categoria_id: despesa, conta_financeira_id: 101 } }))
  await falha(devolver(), /receb/i)
  await receber(id); await devolver(); await devolver()
  assert.equal(await saldo(101), banco); assert.equal((await em(() => listarEstornosPendentes(1, id))).registros.length, 1)
})

test('crédito de devolução: seis usos ao mesmo tempo gastam o crédito uma vez só', async () => {
  const servico = [{ tipo: 'servico', item_id: 401, quantidade: 1, valor_unitario: 200 }]
  const origem = await vender(servico), item = Number((await um('SELECT id FROM erp.vendas_itens WHERE venda_id = $1', [origem])).id)
  await receber(origem)
  const credito = await em(() => createSaleReturn({ tenantId: 1, actorId: 1, saleId: origem, idempotencyKey: `credito-${origem}`, values: { tratamento: 'credito', motivo: 'Trocou', itens: [{ venda_item_id: item, quantidade: 1 }] } })) as J
  const parcelas: number[] = []
  for (let i = 0; i < 6; i++) parcelas.push(Number((await um('SELECT x.id FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1', [await vender(servico)])).id))
  const usos = await Promise.allSettled(parcelas.map(parcela_id => em(() => usarCredito({ tenantId: 1, actorId: 1, returnId: Number(credito.record.id), idempotencyKey: randomUUID(), values: { parcela_id, valor: 200 } }))))
  assert.equal(usos.filter(r => r.status === 'fulfilled').length, 1, JSON.stringify(usos.map(r => r.status === 'rejected' ? r.reason.message : 'ok')))
  for (const r of usos) if (r.status === 'rejected') assert.match(r.reason.message, /Crédito disponível: 0\.00/)
  assert.equal(Number((await um(`SELECT sum(valor) AS v FROM erp.pagamentos WHERE devolucao_id = $1 AND origem = 'credito_cliente'`, [credito.record.id])).v), 200)
})

const gravarVenda = async (itens: J[], mais: J = {}) => Number((await em(() => createErpEntityRecord({ tenantId: 1, actorId: 1, entityId: 'pedidos', idempotencyKey: randomUUID(), values: { cliente_id: cliente, categoria_id: receita, tipo_documento: 'venda', conta_financeira_id: 101, itens, ...mais } })) as J).id)
const itensDe = (id: number) => sql('SELECT id::int, quantidade::float AS q, valor_unitario::float AS p FROM erp.vendas_itens WHERE venda_id = $1 ORDER BY id', [id])

test('VD-10/VD-11: quantidade zero ou vazia é recusada; preço zero informado vale zero, e sem preço vale o do cadastro', async () => {
  const servico = { tipo: 'servico', item_id: 401 }
  for (const quantidade of [0, '0', '', -1]) await falha(gravarVenda([{ ...servico, quantidade, valor_unitario: 10 }]), /Quantidade do item 1 inválida/)
  assert.deepEqual((await itensDe(await gravarVenda([{ ...servico, quantidade: 1, valor_unitario: 0 }, { ...servico, quantidade: 2 }]))).map(i => [i.q, i.p]), [[1, 0], [2, 200]])
  await falha(gravarVenda([{ ...servico, quantidade: 1, valor_unitario: '0' }]), /Total da venda/)
  // OS com peça em garantia: a venda sai pelo mesmo total da ordem, direto ou pelo orçamento.
  for (const caminho of [['gerar_venda'], ['gerar_orcamento', 'gerar_venda']]) {
    const os = await em(() => createServiceOrder({ tenantId: 1, actorId: 1, idempotencyKey: randomUUID(), values: { cliente_id: cliente, status: 'aprovada', data_inicio: '2026-01-02', desconto: 0, itens: [
      { tipo: 'produto', item_id: 301, descricao: 'Peça em garantia', quantidade: 1, valor_unitario: 0, desconto: 0 }, { tipo: 'servico', item_id: 401, descricao: 'Conserto', quantidade: 1, valor_unitario: 100, desconto: 0 }] } } as J)) as J
    const ordem = Number(os.record?.id ?? os.id)
    for (const action of caminho) await em(async () => runServiceOrderAction({ tenantId: 1, actorId: 1, orderId: ordem, action, expectedVersion: Number((await um('SELECT versao FROM erp.ordens_servico WHERE id = $1', [ordem])).versao) }))
    const vendas = await sql(`SELECT v.id::int, v.total::float AS total FROM erp.vendas v JOIN erp.ordens_servico o ON v.id IN (o.venda_id, o.venda_produtos_id) WHERE o.id = $1`, [ordem])
    assert.equal(vendas.reduce((soma, v) => soma + v.total, 0), 100)
  }
})

test('VD-52: devolver a venda inteira fecha com o que foi pago, mesmo com desconto que não divide certo', async () => {
  for (const tratamento of ['credito', 'abater', 'reembolso'] as const) {
    const id = await gravarVenda([1, 2, 3].map(() => ({ tipo: 'servico', item_id: 401, quantidade: 1, valor_unitario: 10 })), { desconto: 10 })
    await em(() => confirmErpSale({ tenantId: 1, actorId: 1, saleId: id }))
    if (tratamento !== 'abater') { const p = await um('SELECT x.id FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1', [id])
      await em(() => settleReceivableInstallment({ tenantId: 1, actorId: 1, id: Number(p.id), idempotencyKey: randomUUID(), values: { valor: 20, data_pagamento: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(), conta_financeira_id: 101 } })) }
    const itens = (await itensDe(id)).map(i => ({ venda_item_id: i.id, quantidade: 1 })), valores: number[] = []
    for (const parte of [itens.slice(0, 1), itens.slice(1)]) valores.push(Number((await em(() => createSaleReturn({ tenantId: 1, actorId: 1, saleId: id, idempotencyKey: randomUUID(), values: { tratamento, motivo: 'Desistiu', itens: parte, ...(tratamento === 'reembolso' ? { pagar_agora: true, categoria_id: despesa, conta_financeira_id: 101 } : {}) } })) as J).record.valor_total))
    assert.deepEqual(valores, [6.67, 13.33], tratamento)
  }
})

test('ES-13: produto que aceita negativo também acha a divisão que cabe nos dois depósitos', async () => {
  await sql(`INSERT INTO erp.locais_estoque (id, empresa_id, nome, codigo, padrao) VALUES (22, 1, 'Depósito', 'DEP', false)`)
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, unidade_medida, preco_venda, custo, ativo, controla_estoque, permite_estoque_negativo) VALUES (320, 1, 'Cabo', 'CABO', 'UN', 1, 1, true, true, true)`)
  for (const [local_estoque_id, quantidade] of [[21, 4], [22, 3]]) await em(() => createStockOperation({ tenantId: 1, actorId: 1, resource: 'movimentacoes', idempotencyKey: randomUUID(), values: { tipo: 'entrada', produto_id: 320, local_estoque_id, quantidade, custo_unitario: 1, motivo: 'Saldo inicial' } }))
  const id = await gravarVenda([3, 2, 2].map(quantidade => ({ tipo: 'produto', item_id: 320, quantidade, valor_unitario: 1 })))
  await em(() => confirmErpSale({ tenantId: 1, actorId: 1, saleId: id }))
  assert.deepEqual((await sql('SELECT local_estoque_id::int AS l, quantidade::float AS q FROM erp.reservas_estoque WHERE venda_id = $1 ORDER BY venda_item_id', [id])).map(r => [r.l, r.q]), [[22, 3], [21, 2], [21, 2]])
  assert.equal((await um('SELECT min(quantidade_fisica - quantidade_reservada)::float AS m FROM erp.saldos_estoque WHERE produto_id = 320')).m, 0)
})

test('reenvio: o vencimento do crediário conta como mudança, e o vendedor preenchido pelo sistema não', async () => {
  await sql('UPDATE erp.entidades SET limite_credito = NULL WHERE id = $1', [cliente])
  const itens = [{ produto_id: 302, quantidade: 1, preco: 33.33 }]
  const fiado = venda({ cliente_id: cliente, itens, pagamentos: [{ tipo: 'crediario', valor: 33.33 }] }), feita = await no(ANA, c => finalizarVenda(c, fiado))
  assert.deepEqual(await no(ANA, c => finalizarVenda(c, fiado)), { id: feita.id, repetida: true })
  await falha(no(ANA, c => finalizarVenda(c, { ...fiado, pagamentos: [{ ...fiado.pagamentos[0], primeiro_vencimento: '2099-06-01' }] })), /outros dados/)
  await sql('UPDATE shared.usuarios_empresas SET vendedor_id = $1 WHERE usuario_id = $2', [vendedor, ANA.pessoa])
  try {
    const dados = venda({ itens, pagamentos: [{ tipo: 'pix', valor: 33.33 }] }), uma = await no(ANA, c => finalizarVenda(c, dados))
    assert.equal(Number((await sql('SELECT v.vendedor_id FROM erp.pdv_vendas p JOIN erp.vendas v ON v.id = p.venda_id WHERE p.id = $1', [uma.id]))[0].vendedor_id), vendedor)
    assert.deepEqual(await no(ANA, c => finalizarVenda(c, dados)), { id: uma.id, repetida: true })
  } finally { await sql('UPDATE shared.usuarios_empresas SET vendedor_id = NULL WHERE usuario_id = $1', [ANA.pessoa]) }
})
