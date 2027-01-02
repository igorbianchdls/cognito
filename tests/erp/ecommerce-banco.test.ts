// O Ecommerce inteiro contra um Postgres de verdade, pela mesma rotina do relógio, com lojas simuladas: conexão, anúncios,
// pedido que vira venda, estoque, nota, rastreio, cancelamento, repasse e isolamento entre empresas.
//   PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run erp:ecommerce-banco
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, test } from 'node:test'
import { runQuery } from '../../src/lib/postgres'
import { runWithErpDatabaseContext } from '../../src/lib/erpDatabaseContext'
import { unseal } from '../../src/products/crm/server/core/crypto'
import { appDb } from '../../src/products/crm/server/core/db'
import { getPool } from '../../src/products/plataforma/server/pg'
import { criarVariacoes } from '../../src/products/erp/server/cadastros/variacoes'
import { limparNotaFalhou } from '../../src/products/erp/server/ecommerce/avisoNota'
import { alterarAnuncio, listarAnuncios, publicarProduto } from '../../src/products/erp/server/ecommerce/anuncios'
import { receberAviso } from '../../src/products/erp/server/ecommerce/avisos'
import { alterarCanal, concluirConexao, criarEstado, desconectarCanal, lerCanal, listarCanais } from '../../src/products/erp/server/ecommerce/canais'
import { listarExpedicao, mudarEntrega } from '../../src/products/erp/server/ecommerce/expedicao'
import { agirNoPedido, etiquetaDoPedido, listarPedidos } from '../../src/products/erp/server/ecommerce/pedidos'
import { linkDaNota, xmlDoLink } from '../../src/products/erp/server/ecommerce/linkNota'
import { listarRepasses, receberRepasses } from '../../src/products/erp/server/ecommerce/repasses'
import { createStockOperation } from '../../src/products/erp/server/estoque/stockRepository'
import { LOJAS_NA_HORA_SQL, PROBLEMAS_LOJAS_SQL, problemasDasLojas, rodarLojas } from '../../src/products/erp/server/ecommerce/rotina'

type J = any // eslint-disable-line @typescript-eslint/no-explicit-any
Object.assign(process.env, { NEXT_PUBLIC_APP_URL: 'https://otto.test', INBOX_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64'), NUVEMSHOP_APP_ID: '77', NUVEMSHOP_APP_SECRET: 'seg', MERCADOLIVRE_APP_ID: '88', MERCADOLIVRE_APP_SECRET: 'seg' })
const em = <T>(fn: () => Promise<T>, empresa = 1, pessoa = 1) => runWithErpDatabaseContext({ tenantId: empresa, userId: pessoa, timeZone: 'America/Sao_Paulo' }, fn)
const sql = async (t: string, p: unknown[] = []) => (await getPool().query(t, p)).rows as J[]
const um = async (t: string, p: unknown[] = []) => (await sql(t, p))[0]
/** Adianta o relógio de tudo que espera e roda a rotina como o relógio da produção. */
async function relogio() {
  await sql(`UPDATE erp.canais_venda SET proxima_rotina_em = now(), pedidos_lidos_ate = pedidos_lidos_ate - interval '20 minutes'`)
  await sql('UPDATE erp.canais_pedidos SET proxima_tentativa_em = now()'); await sql('UPDATE erp.canais_anuncios SET proxima_tentativa_em = now()'); await sql('UPDATE erp.canais_avisos SET proxima_tentativa_em = now()')
  return rodarLojas(await sql(LOJAS_NA_HORA_SQL), 60_000)
}

// As duas lojas simuladas: o estado delas muda durante os testes.
const agora = new Date().toISOString()
const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const nuvem = { pedidos: new Map<string, J>(), produtos: [{ id: 7, name: { pt: 'Camiseta' }, published: true, variants: [{ id: 71, sku: 'CAM-AZUL', price: '50.00', stock: 0, values: [{ pt: 'Azul' }] }, { id: 72, sku: 'NAO-EXISTE', price: '50.00', stock: 0, values: [{ pt: 'Verde' }] }] }] as J[], envios: [] as J[], metafields: [] as J[], falha: 0 }
const meli = { ordem: { id: 1, pack_id: 900, status: 'paid', date_created: agora, tags: [], buyer: { billing_info: { id: 'b' } }, order_items: [{ item: { id: 'MLB1', title: 'Caneca', seller_sku: 'CANECA' }, quantity: 1, unit_price: 100, sale_fee: 12 }],
  payments: [{ status: 'approved', transaction_amount: 100, total_paid_amount: 125, shipping_cost: 15, coupon_amount: 0 }] } as J, envio: { id: 4, status: 'pending', logistic: { mode: 'me2', type: 'cross_docking' }, destination: { receiver_name: 'Beto', shipping_address: { street_name: 'Rua C', street_number: '5', neighborhood: { name: 'Lapa' }, city: { name: 'São Paulo' }, state: { id: 'BR-SP' }, zip_code: '05000000' } } } as J, notas: [] as string[], estoque: [] as J[], renovacoes: 0, tokenVelho: '' }
const pedidoNuvem = (id: number, extra = {}) => ({ id, number: 100 + id, status: 'open', payment_status: 'paid', shipping_status: 'unpacked', discount: '10.00', total: '105.00', created_at: agora, contact_name: 'Ana Souza', contact_email: 'ana@x.test', contact_identification: '52998224725',
  shipping_address: { address: 'Rua B', number: '20', locality: 'Sé', city: 'São Paulo', province: 'São Paulo', zipcode: '01002000' }, products: [{ product_id: 7, variant_id: 71, name: 'Camiseta', price: '50.00', quantity: 2, sku: 'CAM-AZUL' }], ...extra })
const responder = (json: J, status = 200) => new Response(json === undefined ? '' : JSON.stringify(json), { status })
const real = globalThis.fetch
globalThis.fetch = (async (entrada: string, init: RequestInit = {}) => {
  const u = new URL(entrada), m = init.method ?? 'GET', c = u.pathname, corpo = typeof init.body === 'string' && /^[[{]/.test(init.body) ? JSON.parse(init.body) : init.body, token = new Headers(init.headers).get('authorization')
  if (u.host === 'www.tiendanube.com') return responder({ access_token: 'token-da-nuvemshop', user_id: 123 })
  if (u.host === 'api.nuvemshop.com.br') {
    if (nuvem.falha) return responder({ message: 'recusado' }, nuvem.falha)
    if (/\/store$/.test(c)) return responder({ name: { pt: 'Loja da Ana' } })
    if (/webhooks/.test(c)) return responder([])
    if (/\/products$/.test(c) && m === 'POST') { const p = { ...corpo, id: 8, variants: corpo.variants.map((v: J, i: number) => ({ ...v, id: 80 + i })) }; nuvem.produtos.push(p); return responder(p) }
    if (/\/products$/.test(c)) return responder(nuvem.produtos)
    if (/\/variants$/.test(c)) { nuvem.envios.push({ produto: c.split('/').at(-2), ...corpo[0] }); return responder([]) }
    if (/\/metafields\/orders/.test(c)) return responder([])
    if (/\/metafields/.test(c)) { nuvem.metafields.push(corpo); return responder({}) }
    if (/fulfillment-orders$/.test(c)) return responder([{ id: 'fo', status: 'UNPACKED', shipping: { type: 'ship' } }])
    if (/fulfillment-orders\/fo$/.test(c)) { nuvem.envios.push({ rastreio: corpo.tracking_info?.code }); return responder({}) }
    if (/\/orders$/.test(c)) return responder([])
    const p = nuvem.pedidos.get(c.split('/').at(-1)!); return p ? responder(p) : responder({ message: 'não existe' }, 404)
  }
  if (u.host === 'api.mercadolibre.com') {
    if (c === '/oauth/token') { meli.renovacoes++; return responder({ access_token: `t${meli.renovacoes}`, refresh_token: `r${meli.renovacoes}`, expires_in: 21600, user_id: 5005 }) }
    if (token === `Bearer ${meli.tokenVelho}`) return responder({ message: 'invalid token' }, 401)
    if (c === '/users/me') return responder({ id: 5005, nickname: 'LOJAML', tags: [] })
    if (/items\/search/.test(c)) return responder({ results: u.searchParams.get('scroll_id') ? [] : ['MLB1'], scroll_id: u.searchParams.get('scroll_id') ? null : 's' })
    if (c === '/items/bulk') return responder([{ status_code: 200, body: { id: 'MLB1', title: 'Caneca', status: 'active', price: 100, available_quantity: 0, seller_custom_field: 'CANECA' } }])
    if (c === '/items/MLB1') { meli.estoque.push(corpo); return responder({}) }
    if (c === '/orders/search') return responder({ results: [{ id: 1, pack_id: 900 }], paging: { total: 1 } })
    if (c === '/orders/1') return responder(meli.ordem)
    if (c === '/packs/900') return responder({ orders: [{ id: 1 }], shipment: { id: 4 } })
    if (/billing-info/.test(c)) return responder({ buyer: { billing_info: { name: 'Beto Lima', identification: { number: '11144477735' } } } })
    if (/costs/.test(c)) return responder({ senders: [{ cost: 8 }] })
    if (/invoice_data/.test(c)) { meli.notas.push(String(corpo ?? init.body)); return responder({ value_coverage: { status: 'PENDING_COMPLEMENT', pending_amount: 5 } }) }
    if (c === '/shipments/4') return responder(meli.envio)
    if (c === '/shipment_labels') return new Response('%PDF-etiqueta')
  }
  throw new Error(`chamada não esperada: ${m} ${entrada}`)
}) as typeof fetch

const estoque = (sku: string) => um('SELECT s.quantidade_fisica::float AS fisica, s.quantidade_reservada::float AS reservada FROM erp.saldos_estoque s JOIN erp.produtos p ON p.id = s.produto_id WHERE p.sku = $1 AND p.empresa_id = 1', [sku])
const pedido = (numero: string) => um('SELECT p.*, v.status AS venda_status, v.total::float AS venda_total, v.entrega_status FROM erp.canais_pedidos p LEFT JOIN erp.vendas v ON v.id = p.venda_id WHERE p.numero = $1', [numero])
const avisar = (event: string, id: number, segredo = 'seg') => { const corpo = JSON.stringify({ store_id: 123, event, id }); return receberAviso('nuvemshop', { corpo, cabecalhos: new Headers({ 'x-linkedstore-hmac-sha256': createHmac('sha256', segredo).update(corpo).digest('hex') }) }) }
const falha = (p: Promise<unknown>, texto: RegExp) => assert.rejects(p, (e: Error) => { assert.match(e.message, texto, e.stack); return true })
const XML = `<nfeProc>${'x'.repeat(200)}<CFOP>6108</CFOP></nfeProc>`
let camiseta: number, loja: number, lojaMl: number

before(async () => {
  assert.match(process.env.SUPABASE_DB_URL ?? '', /\/ecommerce_[a-z0-9_]+$/, 'só roda no banco de teste')
  await sql(`INSERT INTO erp.locais_estoque (id, empresa_id, nome, codigo, padrao) VALUES (21, 1, 'Depósito', 'DEP', true)`)
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, unidade_medida, preco_venda, custo, ativo, controla_estoque) VALUES (301, 1, 'Camiseta', 'CAM', 'UN', 50, 20, true, true), (302, 1, 'Caneca', 'CANECA', 'UN', 100, 30, true, true)`)
  camiseta = 301
  const { records } = await em(() => criarVariacoes(1, 1, camiseta, { atributos: [{ nome: 'Cor', opcoes: ['Azul', 'Preto'] }] }))
  assert.deepEqual(records.map(r => r.sku), ['CAM-AZUL', 'CAM-PRETO'])
  for (const [sku, q] of [['CAM-AZUL', 10], ['CANECA', 4]] as const) {
    const { id } = await um('SELECT id FROM erp.produtos WHERE sku = $1', [sku])
    await em(() => createStockOperation({ tenantId: 1, actorId: 1, resource: 'movimentacoes', values: { tipo: 'entrada', produto_id: Number(id), local_estoque_id: 21, quantidade: q, custo_unitario: 20, motivo: 'Saldo inicial' }, idempotencyKey: crypto.randomUUID() }))
  }
})
after(async () => { globalThis.fetch = real; await getPool().end().catch(() => undefined) })

test('conectar: só a mesma empresa e pessoa, credencial cifrada e invisível, uma conta por empresa', async () => {
  const p = (estado: string) => new URLSearchParams({ code: 'c', state: estado })
  await falha(em(() => concluirConexao(1, 1, 'nuvemshop', p(criarEstado(2, 1, 'nuvemshop')))), /outra empresa/); await falha(em(() => concluirConexao(1, 1, 'nuvemshop', p('x.y'))), /venceu/)
  loja = (await em(() => concluirConexao(1, 1, 'nuvemshop', p(criarEstado(1, 1, 'nuvemshop'))))).id; lojaMl = (await em(() => concluirConexao(1, 1, 'mercado_livre', p(criarEstado(1, 1, 'mercado_livre'))))).id
  assert.equal((await em(() => lerCanal(1, loja))).nome, 'Loja da Ana')
  assert.equal((await em(() => lerCanal(1, loja))).configuracao.importar_desde, new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), 'o dia do Brasil, também à noite')
  await falha(em(() => concluirConexao(2, 4, 'nuvemshop', p(criarEstado(2, 4, 'nuvemshop'))), 2, 4), /já está ligada a outra empresa/)
  const { segredo } = await um('SELECT segredo FROM erp.canais_credenciais WHERE canal_id = $1', [loja]); assert.match(segredo, /^v1\./); assert.ok(!segredo.includes('token-da-nuvemshop')); assert.equal(JSON.parse(unseal(segredo)).access_token, 'token-da-nuvemshop')
  await assert.rejects(em(() => runQuery('SELECT segredo FROM erp.canais_credenciais WHERE empresa_id = $1', [1])), /permission denied/)
  const lista = await em(() => listarCanais(1)); assert.equal(lista.records.length, 2); assert.equal(lista.plataformas.find(x => x.id === 'amazon')!.pronta, false); assert.equal((await em(() => listarCanais(2), 2, 4)).records.length, 0)
  await falha(em(() => lerCanal(2, loja), 2, 4), /não encontrada/)
})

test('anúncios: ligados pelo SKU e com o estoque do ERP', async () => {
  await relogio(); await relogio()
  const { records, resumo } = await em(() => listarAnuncios(1, {})); assert.deepEqual([resumo.todos, resumo.ligados, resumo.sem_produto, resumo.erro], [3, 2, 1, 0], JSON.stringify(records))
  assert.deepEqual(nuvem.envios.at(-1), { produto: '7', id: 71, inventory_levels: [{ stock: 10 }] }); assert.deepEqual(meli.estoque.at(-1), { available_quantity: 3 }, 'o pedido que acabou de chegar já desconta')
  const verde = records.find(r => r.sku === 'NAO-EXISTE')!; await falha(em(() => alterarAnuncio(1, Number(verde.id), { produto_id: camiseta })), /variação/)
})

test('pedido do Mercado Livre: valor pago pelo comprador, sem duplicar, nota pedida pelo canal e aviso de complemento', async () => {
  const p = await pedido('900'); assert.equal(p.erro, null, p.erro); assert.deepEqual([p.situacao, p.venda_status, p.venda_total, Number(p.total)], ['importado', 'confirmada', 125, 125])
  assert.deepEqual(await estoque('CANECA'), { fisica: 4, reservada: 1 }); await relogio(); await relogio(); assert.equal((await um('SELECT count(*)::int AS n FROM erp.vendas')).n, 1); assert.deepEqual(meli.estoque.at(-1), { available_quantity: 3 })
  const v = await um('SELECT * FROM erp.vendas WHERE id = $1', [p.venda_id]); assert.deepEqual([v.intermediador_id, v.presenca_comprador, v.modalidade_frete, Number(v.frete), v.entrega_endereco.logradouro], ['5005', 2, 'terceiros', 25, 'Rua C']); assert.equal(p.dados.acrescimo, 10)
  // A nota autorizada na SEFAZ (aqui, direto no banco) só vai quando o envio pede.
  const chave = '35270111222333000181550010000000011000000017'
  const c = await getPool().connect()
  try { // Sem os gatilhos: a emissão de verdade tem os seus próprios testes.
    await c.query("SET session_replication_role = replica")
    const n = (await c.query(`INSERT INTO erp.notas_fiscais (empresa_id, venda_id, entidade_id, referencia_externa, tipo, direcao, status, numero, serie, chave_acesso, valor_total, valor_produtos, ambiente, emitida_em) VALUES (1, $1, $3, 'ref-1', 'nfe', 'saida', 'emitida', '1', '1', $2, 125, 100, 'producao', now()) RETURNING id`, [p.venda_id, chave, v.cliente_id])).rows[0]
    await c.query(`INSERT INTO erp.notas_fiscais_xml (empresa_id, nota_fiscal_id, tipo, sequencial, chave_acesso, xml, criado_por) VALUES (1, $1, 'nfe_autorizada', 1, $2, $3, 1)`, [n.id, chave, XML])
  } finally { await c.query('RESET session_replication_role'); c.release() }
  await relogio(); assert.equal(meli.notas.length, 0); assert.equal((await pedido('900')).nota_enviada_em, null)
  meli.envio = { ...meli.envio, status: 'ready_to_ship', substatus: 'invoice_pending' }; await falha(em(() => etiquetaDoPedido(1, Number(p.id))), /espera a nota/)
  await relogio(); await relogio(); assert.deepEqual(meli.notas, [XML], 'a nota vai uma vez só'); const d = await pedido('900'); assert.match(d.aviso, /R\$ 5,00/); assert.equal(d.erro, null)
  assert.equal((await em(() => listarPedidos(1, { situacao: 'erro' }))).records.length, 1)
  const [linha] = problemasDasLojas(await sql(PROBLEMAS_LOJAS_SQL)); assert.match(linha.texto, /1 pedido.*precisa de atenção/)
  await em(() => agirNoPedido(1, 1, Number(p.id), 'conferido')); assert.equal((await pedido('900')).aviso, null); await relogio(); assert.equal((await pedido('900')).aviso, null, 'conferido não volta')
  meli.envio = { ...meli.envio, substatus: 'ready_to_print' }; assert.match(new TextDecoder().decode(await em(() => etiquetaDoPedido(1, Number(p.id)))), /^%PDF/)
})

test('link do XML da nota: abre só com o token certo e deixa de valer com nota cancelada ou dados apagados', async () => {
  const p = await pedido('900'), n = await um('SELECT id FROM erp.notas_fiscais WHERE venda_id = $1', [p.venda_id]), id = Number(n.id), token = (empresa = 1, nota = id, agora?: number) => linkDaNota(empresa, nota, agora).split('/').at(-1)!
  assert.match(linkDaNota(1, id), /^https:\/\/otto\.test\/api\/public\/canais\/nota-xml\/1-\d+-\d+\.[\w-]{43}$/); assert.equal((await xmlDoLink(token()))?.xml, XML)
  const [dados, assinatura] = token().split('.'); for (const ruim of ['', 'x', dados, `${dados}.${'a'.repeat(43)}`, `${dados.replace(/^1-/, '2-')}.${assinatura}`, `${token()}.x`, token(2), token(1, id + 1), token(1, id, Date.now() - 366 * 86400_000)]) assert.equal(await xmlDoLink(ruim), null, ruim)
  const { GET } = await import('../../src/app/api/public/canais/nota-xml/[token]/route'), abrir = (t: string) => GET(new Request('https://otto.test'), { params: Promise.resolve({ token: t }) })
  const r = await abrir(token()); assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), await r.text()], [200, 'application/xml; charset=utf-8', 'private, no-store', XML]); assert.equal((await abrir('x')).status, 404)
  const c = await getPool().connect()
  try {
    await c.query('BEGIN'); await c.query('SET LOCAL session_replication_role = replica'); await c.query("UPDATE erp.notas_fiscais SET status = 'cancelada' WHERE id = $1", [id]); await c.query('COMMIT'); assert.equal(await xmlDoLink(token()), null, 'nota cancelada')
    await c.query('BEGIN'); await c.query('SET LOCAL session_replication_role = replica'); await c.query("UPDATE erp.notas_fiscais SET status = 'emitida' WHERE id = $1", [id]); await c.query('COMMIT')
  } finally { c.release() }
  await sql(`UPDATE erp.canais_pedidos SET dados = dados || '{"dados_apagados": true}' WHERE id = $1`, [p.id]); assert.equal(await xmlDoLink(token()), null, 'dados apagados'); await sql(`UPDATE erp.canais_pedidos SET dados = dados - 'dados_apagados' WHERE id = $1`, [p.id])
})

test('despacho no canal vira entrega e baixa o estoque; o repasse fecha a conta a receber com a tarifa', async () => {
  meli.envio = { ...meli.envio, status: 'shipped', tracking_number: 'ML9' }; await relogio(); let p = await pedido('900'); assert.deepEqual([p.entrega_status, p.erro], ['despachado', null]); assert.deepEqual(await estoque('CANECA'), { fisica: 3, reservada: 0 })
  meli.envio = { ...meli.envio, status: 'delivered' }; await relogio(); p = await pedido('900'); assert.equal(p.entrega_status, 'entregue')
  const { records } = await em(() => listarRepasses(1, {})); assert.deepEqual([records[0].bruto, records[0].comissao, records[0].frete, records[0].outros, records[0].liquido], [125, 12, 23, 10, 80])
  const r = await em(() => receberRepasses(1, 1, { pedidos: [Number(p.id)], conta_financeira_id: 101, data: hoje })); assert.equal(r.recebidos, 1, JSON.stringify(r))
  const c = await um(`SELECT x.status, x.valor::float, x.valor_pago::float FROM erp.contas_receber_parcelas x JOIN erp.contas_receber c ON c.id = x.conta_receber_id WHERE c.venda_id = $1`, [p.venda_id]); assert.deepEqual([c.valor, c.valor_pago], [125, 125])
  const saldo = await um(`SELECT coalesce(sum(CASE WHEN tipo IN ('entrada', 'credito', 'receita') THEN valor ELSE -valor END), 0)::float AS s FROM erp.movimentacoes_financeiras WHERE conta_financeira_id = 101`).catch(() => null); if (saldo) assert.equal(saldo.s, 80, 'na conta entra o líquido')
  assert.equal((await em(() => receberRepasses(1, 1, { pedidos: [Number(p.id)], conta_financeira_id: 101, data: hoje }))).recebidos, 1, 'repetir não baixa de novo')
})

test('pedido da loja própria pelo aviso: cliente, venda, falta de ligação, rastreio e valor que mudou', async () => {
  nuvem.pedidos.set('1', pedidoNuvem(1)); assert.equal(await avisar('order/paid', 1, 'errado'), 401); assert.equal(await avisar('order/paid', 1), 200); for (const semChave of ['amazon', 'shopee']) assert.equal(await receberAviso(semChave, { corpo: '{}', cabecalhos: new Headers() }), 404)
  await relogio(); let p = await pedido('101'); assert.equal(p.erro, null, p.erro); assert.deepEqual([p.situacao, p.venda_total, p.venda_status], ['importado', 105, 'confirmada']); assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 10, reservada: 2 }); assert.deepEqual(nuvem.envios.at(-1), { produto: '7', id: 71, inventory_levels: [{ stock: 8 }] })
  const c = await um('SELECT e.* FROM erp.entidades e JOIN erp.vendas v ON v.cliente_id = e.id WHERE v.id = $1', [p.venda_id]); assert.deepEqual([c.nome, c.documento?.replace(/\D/g, ''), c.cidade], ['Ana Souza', '52998224725', 'São Paulo'])
  // Segundo pedido: item sem produto fica parado com o motivo, segura estoque de ninguém e segue depois de ligar.
  nuvem.pedidos.set('2', pedidoNuvem(2, { total: '50.00', discount: '0', products: [{ product_id: 7, variant_id: 72, name: 'Camiseta Verde', price: '50.00', quantity: 1, sku: 'NAO-EXISTE' }] })); await avisar('order/paid', 2); await relogio()
  let q = await pedido('102'); assert.match(q.erro, /Ligue o item "Camiseta Verde"/); assert.equal(q.venda_id, null)
  const verde = (await em(() => listarAnuncios(1, { situacao: 'sem_produto' }))).records[0], preto = await um(`SELECT id FROM erp.produtos WHERE sku = 'CAM-PRETO'`); await em(() => alterarAnuncio(1, Number(verde.id), { produto_id: Number(preto.id) })); await relogio()
  q = await pedido('102'); assert.ok(q.venda_id, 'mesmo sem estoque, a venda fica registrada'); assert.equal((await um('SELECT count(DISTINCT cliente_id)::int AS n FROM erp.vendas v JOIN erp.canais_pedidos p ON p.venda_id = v.id WHERE p.canal_id = $1', [loja])).n, 1, 'o mesmo CPF é o mesmo cliente')
  // Despacho no ERP com rastreio vai para a loja.
  const lista = await em(() => listarExpedicao(1, { situacao: 'pendente' })); assert.ok(lista.records.some(r => r.pedido_numero === '101' && r.envio_pelo_canal === false))
  await em(() => mudarEntrega(1, 1, Number(p.venda_id), { situacao: 'despachado', codigo_rastreio: 'BR1' })); await relogio(); assert.ok(nuvem.envios.some(e => e.rastreio === 'BR1')); assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 8, reservada: 0 })
  nuvem.pedidos.set('1', pedidoNuvem(1, { total: '95.00' })); await avisar('order/edited', 1); await relogio(); p = await pedido('101'); assert.match(p.aviso, /mudou na loja \(agora R\$\s95,00\)/); assert.equal(p.venda_total, 105)
})

test('cancelado na loja cancela a venda e devolve a reserva; aguardando pagamento não vira venda', async () => {
  nuvem.pedidos.set('3', pedidoNuvem(3, { payment_status: 'pending' })); await avisar('order/created', 3); await relogio(); let p = await pedido('103'); assert.deepEqual([p.situacao, p.venda_id], ['aguardando', null]); assert.deepEqual(nuvem.envios.findLast(e => e.id === 71)?.inventory_levels, [{ stock: 6 }], 'o pedido que espera já segura o estoque')
  nuvem.pedidos.set('3', pedidoNuvem(3)); await avisar('order/paid', 3); await relogio(); p = await pedido('103'); assert.equal(p.venda_status, 'confirmada'); assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 8, reservada: 2 })
  nuvem.pedidos.set('3', pedidoNuvem(3, { status: 'cancelled' })); await avisar('order/cancelled', 3); await relogio(); p = await pedido('103'); assert.deepEqual([p.situacao, p.venda_status, p.erro], ['cancelado', 'cancelada', null]); assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 8, reservada: 0 }); assert.deepEqual(nuvem.envios.findLast(e => e.id === 71)?.inventory_levels, [{ stock: 8 }])
  // Devolvido depois de entregue: avisa uma vez, sem mexer na venda; devolvido antes de virar venda não vira venda.
  nuvem.pedidos.set('1', pedidoNuvem(1, { total: '95.00', payment_status: 'refunded' })); await avisar('order/updated', 1); await relogio(); p = await pedido('101'); assert.match(p.aviso, /devolvido na loja/); assert.deepEqual([p.erro, p.venda_status, p.entrega_status], [null, 'confirmada', 'entregue'])
  await em(() => agirNoPedido(1, 1, Number(p.id), 'conferido')); await avisar('order/updated', 1); await relogio(); assert.equal((await pedido('101')).aviso, null)
  nuvem.pedidos.set('5', pedidoNuvem(5, { payment_status: 'refunded' })); await avisar('order/updated', 5); await relogio(); p = await pedido('105'); assert.deepEqual([p.situacao, p.venda_id], ['cancelado', null])
  nuvem.pedidos.set('4', pedidoNuvem(4, { created_at: '2020-01-01T00:00:00+0000' })); await avisar('order/updated', 4); await relogio(); assert.equal((await pedido('104')).situacao, 'ignorado', 'pedido antigo não entra')
})

test('pedido que fica como rascunho segura o estoque na loja, mesmo depois de reler os anúncios', async () => {
  const naLoja = () => nuvem.envios.findLast(e => e.id === 71)?.inventory_levels[0].stock
  await em(() => alterarCanal(1, 1, loja, { configuracao: { confirmar_venda: false } })); nuvem.pedidos.set('50', pedidoNuvem(50)); await avisar('order/paid', 50); await relogio()
  nuvem.produtos[0].variants[0].stock = 9; await sql('UPDATE erp.canais_venda SET anuncios_lidos_em = NULL WHERE id = $1', [loja]); await relogio(); await relogio()
  assert.equal((await pedido('150')).venda_status, 'rascunho'); assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 8, reservada: 0 }); assert.equal(naLoja(), 6)
  // Kit vendido na loja (2 camisetas cada) desconta da camiseta avulsa.
  const azul = Number((await um(`SELECT id FROM erp.produtos WHERE sku = 'CAM-AZUL'`)).id)
  await sql(`INSERT INTO erp.produtos (id, empresa_id, nome, sku, unidade_medida, preco_venda, ativo, controla_estoque) VALUES (303, 1, 'Dupla', 'DUPLA', 'UN', 90, true, false)`)
  const kit = await um('INSERT INTO erp.kits_produtos (empresa_id, produto_id, criado_por, atualizado_por) VALUES (1, 303, 1, 1) RETURNING id'); await sql('INSERT INTO erp.kits_produtos_itens (empresa_id, kit_id, produto_componente_id, quantidade, criado_por, atualizado_por) VALUES (1, $1, $2, 2, 1, 1)', [kit.id, azul])
  nuvem.pedidos.set('52', pedidoNuvem(52, { total: '90.00', discount: '0', products: [{ product_id: 9, variant_id: 91, name: 'Dupla', price: '90.00', quantity: 1, sku: 'DUPLA' }] })); await avisar('order/paid', 52); await relogio(); await relogio()
  assert.equal((await pedido('152')).venda_status, 'rascunho'); assert.equal(naLoja(), 4)
  await em(() => alterarCanal(1, 1, loja, { configuracao: { confirmar_venda: true } })); await relogio(); await sql('UPDATE erp.canais_pedidos SET situacao = \'novo\' WHERE numero IN (\'150\', \'152\')'); await relogio(); await relogio()
  assert.deepEqual(await estoque('CAM-AZUL'), { fisica: 8, reservada: 4 }); assert.equal(naLoja(), 4, 'confirmar troca a espera pela reserva, sem descontar duas vezes')
  for (const id of [50, 52]) { nuvem.pedidos.set(String(id), { ...nuvem.pedidos.get(String(id)), status: 'cancelled' }); await avisar('order/cancelled', id) }
  await relogio(); await relogio(); assert.equal(naLoja(), 8)
})

test('nota automática que não sai aparece no pedido com o motivo', async () => {
  await sql(`INSERT INTO erp.configuracoes_fiscais (empresa_id, provedor, ambiente, emitir_nota_ao_confirmar, ativo, padrao, cnpj, razao_social) VALUES (1, 'governo_nacional', 'homologacao', true, true, true, '11222333000181', 'Teste')`)
  nuvem.pedidos.set('51', pedidoNuvem(51)); await avisar('order/paid', 51); await relogio(); const p = await pedido('151')
  assert.deepEqual([p.venda_status, p.erro], ['confirmada', null]); assert.match(p.aviso, /^A nota fiscal não saiu: .*NCM.*Notas fiscais › Produto \(NF-e\)\.$/)
  await relogio(); assert.equal((await pedido('151')).aviso, p.aviso, 'não repete'); await em(() => limparNotaFalhou(1, Number(p.venda_id))); assert.equal((await pedido('151')).aviso, null)
  await sql('DELETE FROM erp.configuracoes_fiscais WHERE empresa_id = 1'); nuvem.pedidos.set('51', pedidoNuvem(51, { status: 'cancelled' })); await avisar('order/cancelled', 51); await relogio()
})

test('LGPD: apaga a cópia do comprador, não volta ao reler, e ao remover o aplicativo apaga tudo', async () => {
  const pedir = (corpo: J) => { const c = JSON.stringify(corpo); return receberAviso('nuvemshop', { corpo: c, cabecalhos: new Headers({ 'x-linkedstore-hmac-sha256': createHmac('sha256', 'seg').update(c).digest('hex') }) }) }
  assert.equal(await pedir({ store_id: 123, customer: { id: 1 }, orders_requested: [1] }), 200); assert.match((await pedido('101')).aviso, /cópia dos dados/)
  assert.equal(await pedir({ store_id: 123, customer: { id: 1 }, orders_to_redact: [1, 2] }), 200); const limpo = async (n: string) => { const p = await pedido(n); assert.equal(p.comprador, 'Dados apagados'); assert.ok(!/Ana Souza|ana@x|Rua B|52998224725/.test(JSON.stringify(p.dados)), JSON.stringify(p.dados)); return p }
  assert.match((await limpo('101')).aviso, /pediu para apagar/); assert.ok((await limpo('102')).venda_id); assert.equal((await pedido('103')).comprador, 'Ana Souza')
  await avisar('order/updated', 1); await relogio(); await limpo('101'); assert.ok((await pedido('101')).dados.itens.length)
  nuvem.pedidos.set('60', pedidoNuvem(60, { payment_status: 'pending' })); await avisar('order/created', 60); await relogio(); assert.equal((await pedido('160')).situacao, 'aguardando')
  assert.equal(await pedir({ store_id: 123 }), 200); assert.equal((await limpo('103')).aviso, null); const novo = await limpo('160'); assert.equal(novo.situacao, 'ignorado'); await falha(em(() => agirNoPedido(1, 1, Number(novo.id), 'tentar')), /foram apagados/)
  assert.equal((await em(() => lerCanal(1, loja))).situacao, 'reconectar'); assert.equal((await sql('SELECT 1 FROM erp.canais_credenciais WHERE canal_id = $1', [loja])).length, 0); assert.equal((await pedido('900')).comprador, 'Beto Lima', 'outra loja não muda')
  await em(() => concluirConexao(1, 1, 'nuvemshop', new URLSearchParams({ code: 'c', state: criarEstado(1, 1, 'nuvemshop') }))); await relogio()
})

test('publicar na Nuvemshop: variações juntas, já ligadas e com estoque', async () => {
  await falha(em(() => publicarProduto(1, { canal_id: loja, produto_id: camiseta })), /já tem anúncio/); await falha(em(() => publicarProduto(1, { canal_id: lojaMl, produto_id: 302 })), /painel/)
  await sql('UPDATE erp.canais_anuncios SET produto_id = NULL WHERE canal_id = $1', [loja]); await sql(`UPDATE erp.canais_anuncios SET situacao = 'encerrado' WHERE canal_id = $1`, [loja])
  assert.equal((await em(() => publicarProduto(1, { canal_id: loja, produto_id: camiseta }))).anuncios, 2); await relogio(); assert.deepEqual(nuvem.envios.findLast(e => e.produto === '8' && e.id === 80)?.inventory_levels, [{ stock: 8 }])
})

test('token vencido renova uma vez; acesso revogado pede para conectar de novo; desconectar apaga a credencial', async () => {
  meli.tokenVelho = `t${meli.renovacoes}`; await sql(`UPDATE erp.canais_credenciais SET atualizado_em = now() - interval '1 hour'`); const antes = meli.renovacoes; await relogio(); assert.equal(meli.renovacoes, antes + 1); assert.equal((await em(() => lerCanal(1, lojaMl))).situacao, 'conectado')
  nuvem.falha = 401; await avisar('order/updated', 1); await relogio(); const c = await em(() => lerCanal(1, loja)); assert.equal(c.situacao, 'reconectar'); assert.match(problemasDasLojas(await sql(PROBLEMAS_LOJAS_SQL)).map(x => x.texto).join(), /parou de sincronizar/); nuvem.falha = 0
  assert.equal((await em(() => concluirConexao(1, 1, 'nuvemshop', new URLSearchParams({ code: 'c', state: criarEstado(1, 1, 'nuvemshop') })))).id, loja, 'reconectar usa a mesma loja')
  await em(() => alterarCanal(1, 1, loja, { configuracao: { estoque_seguranca: 5 } })); await relogio(); assert.deepEqual(nuvem.envios.findLast(e => e.id === 80)?.inventory_levels, [{ stock: 3 }])
  await em(() => desconectarCanal(1, 1, loja)); assert.equal((await sql('SELECT 1 FROM erp.canais_credenciais WHERE canal_id = $1', [loja])).length, 0); await avisar('order/paid', 1); assert.equal((await appDb.service<{ n: number }>("SELECT count(*)::int AS n FROM erp.canais_avisos WHERE canal_id = $1 AND processado_em IS NULL", [loja]))[0].n, 0)
})

test('nada de uma empresa aparece na outra', async () => {
  for (const t of ['canais_venda', 'canais_anuncios', 'canais_pedidos', 'canais_repasses', 'produtos_fotos']) assert.equal((await em(() => runQuery<{ n: number }>(`SELECT count(*)::int AS n FROM erp.${t} WHERE empresa_id = $1`, [1]), 2, 4).catch(() => [{ n: 0 }]))[0].n, 0, t)
  await falha(em(() => agirNoPedido(2, 4, 1, 'ignorar'), 2, 4), /não encontrado/)
})
