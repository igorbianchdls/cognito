// Os conectores das lojas contra APIs simuladas, com o formato da documentação oficial de cada canal. Nada sai da máquina.
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { afterEach, beforeEach, test } from 'node:test'
import { amazon } from '../../src/products/erp/server/ecommerce/canais/amazon'
import { chamarCanal, dividir, fecharTotal, lerRua, segredoDaLoja, uf } from '../../src/products/erp/server/ecommerce/canais/http'
import { magalu } from '../../src/products/erp/server/ecommerce/canais/magalu'
import { mercadoLivre as ml } from '../../src/products/erp/server/ecommerce/canais/mercadoLivre'
import { nuvemshop } from '../../src/products/erp/server/ecommerce/canais/nuvemshop'
import { lerEndereco, shopee } from '../../src/products/erp/server/ecommerce/canais/shopee'
import { lerEndereco as enderecoShopify, shopify } from '../../src/products/erp/server/ecommerce/canais/shopify'
import { assinar as assinarTikTok, lerEndereco as enderecoTikTok, tiktokShop } from '../../src/products/erp/server/ecommerce/canais/tiktokShop'
import { ErroCanal, type NotaCanal, type PedidoCanal } from '../../src/products/erp/server/ecommerce/canais/tipos'
import { vtex } from '../../src/products/erp/server/ecommerce/canais/vtex'
import { lerLoja, woocommerce as woo } from '../../src/products/erp/server/ecommerce/canais/woocommerce'

type J = any // eslint-disable-line @typescript-eslint/no-explicit-any
type Chamada = { metodo: string; url: URL; cabecalhos: Headers; corpo: J }
type Resposta = { status?: number; json?: J; bytes?: Uint8Array; cabecalhos?: Record<string, string> }
let respostas: [string, RegExp, Resposta | ((c: Chamada) => Resposta)][] = [], chamadas: Chamada[] = []
const real = globalThis.fetch
const quando = (metodo: string, caminho: RegExp, r: J | ((c: Chamada) => Resposta)) => respostas.unshift([metodo, caminho, typeof r === 'function' ? r : { json: r }])
const responder = (metodo: string, caminho: RegExp, r: Resposta) => respostas.unshift([metodo, caminho, r])
const feitas = (metodo: string, caminho: RegExp) => chamadas.filter(c => c.metodo === metodo && caminho.test(c.url.pathname + c.url.search))

beforeEach(() => {
  respostas = []; chamadas = []
  Object.assign(process.env, { INBOX_CREDENTIAL_KEY: 'chave-do-servidor', SHOPIFY_CLIENT_ID: 'shp', SHOPIFY_CLIENT_SECRET: 'segredo-shp', NUVEMSHOP_APP_ID: '77', NUVEMSHOP_APP_SECRET: 'segredo-n', MERCADOLIVRE_APP_ID: '88', MERCADOLIVRE_APP_SECRET: 'segredo-ml', SHOPEE_PARTNER_ID: '99', SHOPEE_PARTNER_KEY: 'chave-s', AMAZON_SP_APP_ID: 'amzn1.app', AMAZON_LWA_CLIENT_ID: 'cli', AMAZON_LWA_CLIENT_SECRET: 'segredo-a', MAGALU_CLIENT_ID: 'mag', MAGALU_CLIENT_SECRET: 'segredo-mag', TIKTOK_SHOP_APP_KEY: 'tk', TIKTOK_SHOP_APP_SECRET: 'segredo-t', TIKTOK_SHOP_SERVICE_ID: '4242' })
  globalThis.fetch = (async (entrada: string, init: RequestInit = {}) => {
    const url = new URL(entrada), corpo = init.body
    const c: Chamada = { metodo: init.method ?? 'GET', url, cabecalhos: new Headers(init.headers), corpo: typeof corpo === 'string' && /^[[{]/.test(corpo) ? JSON.parse(corpo) : corpo }
    chamadas.push(c)
    const achada = respostas.find(([m, r]) => m === c.metodo && r.test(url.pathname + url.search))
    assert.ok(achada, `chamada não esperada: ${c.metodo} ${url.pathname}${url.search}`)
    const r = typeof achada[2] === 'function' ? achada[2](c) : achada[2]
    return new Response((r.bytes as BodyInit) ?? (r.json === undefined ? '' : JSON.stringify(r.json)), { status: r.status ?? 200, headers: r.cabecalhos })
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = real })

const acesso = (conta: string, extra = {}) => ({ conta, credenciais: { access_token: 'tok', refresh_token: 'ren', ...extra } })
const nota: NotaCanal = { chave: '35270111222333000181550010000000011000000017', numero: '1', serie: '1', emitida_em: '2027-01-05T12:00:00Z', valor: 110, valor_produtos: 100, cfop: '6108', xml: '<nfeProc><NFe/></nfeProc>', cnpj: '11222333000181' }
const erro = (p: Promise<unknown>, tipo: ErroCanal['tipo'], texto: RegExp) => assert.rejects(p, (e: unknown) => { assert.ok(e instanceof ErroCanal, String((e as Error).stack)); assert.equal(e.tipo, tipo, e.message); assert.match(e.message, texto); return true })
const fecha = (p: PedidoCanal) => assert.equal(p.total, Math.round((p.itens.reduce((s, i) => s + i.quantidade * i.valor_unitario - i.desconto, 0) + p.frete - p.desconto) * 100) / 100, 'total = itens + frete - desconto')

test('chamadas: erros em português, espera do 429 e token recusado', async () => {
  const chamar = (x = {}) => chamarCanal({ canal: 'Loja', url: 'https://loja.test/a', ...x })
  responder('GET', /a/, { status: 401, json: { message: 'expired' } }); await erro(chamar(), 'reconectar', /expired.*Conecte/)
  responder('GET', /a/, { status: 429, cabecalhos: { 'retry-after': '90' } }); await assert.rejects(chamar(), (e: ErroCanal) => e.tipo === 'temporario' && e.esperarMs === 90_000 && e.status === 429)
  responder('GET', /a/, { status: 503 }); await erro(chamar(), 'temporario', /problema/)
  responder('GET', /a/, { status: 400, json: { message: 'sem estoque.' } }); await erro(chamar(), 'definitivo', /recusou: sem estoque\.$/)
  responder('GET', /a/, { status: 403, json: { error: 'access token expired' } }); await erro(chamar({ tokenInvalido: /token expired/ }), 'reconectar', /Conecte/)
  responder('GET', /a/, { status: 404 }); assert.equal((await chamar({ vazioEm404: true })).dados, null)
  assert.deepEqual(dividir(10, 3), { valor_unitario: 3.34, desconto: 0.02 }); assert.deepEqual(dividir(59.8, 2), { valor_unitario: 29.9, desconto: 0 })
  assert.equal(uf('São Paulo'), 'SP'); assert.equal(uf('BR-MG'), 'MG'); assert.equal(uf('rj'), 'RJ'); assert.equal(uf('Nárnia'), '')
})

// ---------------------------------------------------------------- Nuvemshop
const pedidoNuvem = { id: 555, number: 101, status: 'open', payment_status: 'paid', shipping_status: 'unpacked', subtotal: '100.00', discount: '5.00', total: '110.00', created_at: '2027-01-05T10:00:00+0000', contact_name: 'Ana Souza', contact_email: 'ana@x.test', contact_phone: '+5511987654321',
  contact_identification: '529.982.247-25', billing_name: 'Ana Souza', billing_address: 'Rua A', billing_number: '10', billing_floor: null, billing_locality: 'Centro', billing_zipcode: '01001-000', billing_city: 'São Paulo', billing_province: 'São Paulo',
  shipping_address: { name: 'Ana', address: 'Rua B', number: '20', floor: 'ap 1', locality: 'Sé', city: 'São Paulo', province: 'São Paulo', zipcode: '01002000', phone: '11987654321' },
  products: [{ product_id: 7, variant_id: 71, name: 'Camiseta (P)', price: '50.00', quantity: '2', sku: 'CAM-P' }], fulfillment_orders: [{ id: 'fo1', status: 'UNPACKED', shipping: { type: 'ship', carrier: { name: 'Correios' } }, tracking_info: { code: null, url: null } }] }

test('Nuvemshop: autorização, avisos, pedido, estoque, nota e envio', async () => {
  const a = acesso('123')
  assert.match(nuvemshop.autorizacao({ estado: 'x.y', retorno: 'https://otto.test/r' }), /apps\/77\/authorize\?state=x\.y$/)
  quando('POST', /\/apps\/authorize\/token/, { access_token: 'novo', user_id: 123 }); quando('GET', /\/store$/, { name: { pt: 'Loja da Ana' } })
  const r = await nuvemshop.autorizar({ parametros: new URLSearchParams({ code: 'c' }), retorno: '' }); assert.deepEqual([r.conta, r.nome, r.expiraEm, r.credenciais.access_token], ['123', 'Loja da Ana', null, 'novo'])
  assert.equal(feitas('GET', /store/)[0].cabecalhos.get('authorization'), 'Bearer novo')
  quando('GET', /webhooks/, [{ event: 'order/paid', url: 'https://otto.test/w' }]); quando('POST', /webhooks/, {}); await nuvemshop.aoConectar!(a, 'https://otto.test/w')
  assert.equal(feitas('POST', /webhooks/).length, 9, 'o que já existia não é repetido')

  quando('GET', /\/orders\/555/, pedidoNuvem); const p = (await nuvemshop.lerPedido(a, '555'))!; fecha(p)
  assert.deepEqual([p.numero, p.situacao, p.frete, p.desconto, p.total, p.comprador.documento, p.comprador.endereco?.logradouro, p.entrega?.logradouro, p.entrega?.uf, p.envio.pelo_canal], ['101', 'pago', 15, 5, 110, '52998224725', 'Rua A', 'Rua B', 'SP', false])
  for (const [mudanca, situacao] of [[{ status: 'cancelled' }, 'cancelado'], [{ payment_status: 'pending' }, 'aguardando_pagamento'], [{ shipping_status: 'shipped' }, 'enviado'], [{ shipping_status: 'delivered' }, 'entregue'], [{ payment_status: 'refunded' }, 'devolvido']] as const) {
    quando('GET', /\/orders\/555/, { ...pedidoNuvem, ...mudanca }); assert.equal((await nuvemshop.lerPedido(a, '555'))!.situacao, situacao)
  }
  // Desconto fora do campo (pagamento à vista): o total continua fechando.
  quando('GET', /\/orders\/555/, { ...pedidoNuvem, total: '90.00' }); const d = (await nuvemshop.lerPedido(a, '555'))!; fecha(d); assert.deepEqual([d.frete, d.desconto], [0, 10])

  quando('GET', /\/orders\?/, (c: Chamada) => ({ json: Array.from({ length: c.url.searchParams.get('page') === '1' ? 200 : 3 }, (_, i) => ({ id: Number(c.url.searchParams.get('page')) * 1000 + i })) }))
  assert.deepEqual(await nuvemshop.pedidosAlterados(a, new Date(0), new Date(1)).then(x => [x.ids.length, x.truncado]), [203, false])
  responder('GET', /\/orders\?/, { status: 404, json: { message: 'Not Found' } }); assert.deepEqual(await nuvemshop.pedidosAlterados(a, new Date(0), new Date(1)), { ids: [], truncado: false })

  quando('GET', /\/products\?/, [{ id: 7, name: { pt: 'Camiseta' }, published: true, canonical_url: 'https://l/x', variants: [{ id: 71, sku: 'CAM-P', price: '50.00', promotional_price: '45.00', values: [{ pt: 'P' }], inventory_levels: [{ location_id: 'L1', stock: 3 }, { location_id: 'L2', stock: 2 }] }, { id: 72, sku: '', price: '50.00', promotional_price: null, values: [{ pt: 'M' }], stock: null, inventory_levels: [{ stock: null }] }] }])
  const { anuncios, proximo } = await nuvemshop.listarAnuncios(a, null); assert.equal(proximo, null)
  assert.deepEqual(anuncios.map(x => [x.titulo, x.sku, x.estoque, x.preco, x.situacao]), [['Camiseta - P', 'CAM-P', 5, 45, 'ativo'], ['Camiseta - M', null, null, 50, 'ativo']])
  quando('PATCH', /variants/, [])
  await nuvemshop.enviarEstoque(a, anuncios[0], 9); assert.deepEqual(feitas('PATCH', /variants/)[0].corpo, [{ id: 71, inventory_levels: [{ location_id: 'L1', stock: 9 }, { location_id: 'L2', stock: 0 }] }])
  await nuvemshop.enviarEstoque(a, anuncios[1], 4); assert.deepEqual(feitas('PATCH', /variants/)[1].corpo, [{ id: 72, inventory_levels: [{ stock: 4 }] }])
  await nuvemshop.enviarPreco(a, anuncios[0], 44); assert.deepEqual(feitas('PATCH', /variants/)[2].corpo, [{ id: 71, promotional_price: '44.00' }])

  quando('GET', /metafields\/orders/, []); quando('POST', /metafields/, {}); assert.equal(await nuvemshop.enviarNota!(a, p, nota), 'enviada')
  const enviada = feitas('POST', /metafields/)[0].corpo; assert.equal(enviada.owner_id, 555); assert.equal(JSON.parse(enviada.value)[0].key, nota.chave)
  quando('GET', /metafields\/orders/, [{ id: 1, value: enviada.value }]); await nuvemshop.enviarNota!(a, p, nota); assert.equal(feitas('PUT', /metafields/).length, 0, 'a mesma nota não entra duas vezes')

  const envio = { rastreio: 'BR1', link: null, transportadora: 'Correios', enviado_em: '2027-01-06T00:00:00Z' }
  quando('GET', /fulfillment-orders$/, [{ id: 'fo1', status: 'PACKED', shipping: { type: 'ship' } }, { id: 'fo2', status: 'PACKED', shipping: { type: 'pickup' } }]); quando('PATCH', /fulfillment-orders/, {})
  assert.equal(await nuvemshop.informarEnvio!(a, p, envio), 'enviado'); assert.deepEqual(feitas('PATCH', /fulfillment-orders\/fo1/)[0].corpo, { status: 'DISPATCHED', tracking_info: { code: 'BR1', notify_customer: true } }); assert.equal(feitas('PATCH', /fo2/).length, 0)
  quando('GET', /fulfillment-orders$/, []); assert.equal(await nuvemshop.informarEnvio!(a, p, envio), 'dispensado')

  quando('POST', /\/products$/, (c: Chamada) => ({ json: { id: 9, name: c.corpo.name, published: true, variants: c.corpo.variants.map((v: J, i: number) => ({ ...v, id: 90 + i })) } }))
  const v = (tam: string) => ({ produto_id: 1, sku: 'S-' + tam, preco: 10, estoque: 0, codigo_barras: null, atributos: [{ nome: 'Tamanho', valor: tam }], peso: 0.2, altura: null, largura: null, profundidade: null })
  const novo = await nuvemshop.publicar!(a, { nome: 'Boné', descricao: 'd', fotos: ['https://f/1.jpg'], variacoes: [v('P'), v('M')] }); assert.deepEqual(novo.map(x => [x.externo_id, x.variacao_id, x.sku, x.titulo]), [['9', '90', 'S-P', 'Boné - P'], ['9', '91', 'S-M', 'Boné - M']])
})

test('Nuvemshop: aviso só com a assinatura certa', () => {
  const ler = (corpo: string, segredo = 'segredo-n') => nuvemshop.lerAviso!({ corpo, endereco: '', cabecalhos: new Headers({ 'x-linkedstore-hmac-sha256': createHmac('sha256', segredo).update(corpo).digest('hex') }) })
  const c = (event: string, id?: number) => JSON.stringify({ store_id: 123, event, id })
  assert.deepEqual(ler(c('order/paid', 5)), [{ conta: '123', assunto: 'pedido', recurso: '5' }]); assert.deepEqual(ler(c('product/updated', 6)), [{ conta: '123', assunto: 'anuncio', recurso: '6' }])
  assert.deepEqual(ler(c('app/uninstalled')), [{ conta: '123', assunto: 'desconectado', recurso: 'app' }]); assert.deepEqual(ler('{"store_id":123}'), [{ conta: '123', assunto: 'apagar_loja', pedidos: [] }]); assert.deepEqual(ler('{"store_id":123,"customer":{"id":1},"orders_to_redact":[213,34]}'), [{ conta: '123', assunto: 'apagar_comprador', pedidos: ['213', '34'] }])
  assert.deepEqual(ler('{"store_id":123,"customer":{"id":1},"orders_requested":[213]}'), [{ conta: '123', assunto: 'copia_comprador', pedidos: ['213'] }]); assert.equal(ler('{"store_id":123}', 'outro'), null); assert.equal(ler(c('order/paid', 5), 'outro'), null)
})

// ---------------------------------------------------------------- Mercado Livre
const ordem = (id: number, extra = {}) => ({ id, pack_id: 900, status: 'paid', date_created: '2027-01-05T10:00:00.000-04:00', shipping: { id: 4000 }, buyer: { nickname: 'COMP', billing_info: { id: 'b1' } }, tags: ['paid'],
  order_items: [{ item: { id: 'MLB1', title: 'Fone', variation_id: 11, seller_sku: 'FONE' }, quantity: 1, unit_price: 100, sale_fee: 12 }],
  payments: [{ status: 'approved', transaction_amount: 100, total_paid_amount: 118, shipping_cost: 15, coupon_amount: 2, taxes_amount: 0 }, { status: 'rejected', total_paid_amount: 118 }], ...extra })
const envioMl = (extra = {}) => ({ id: 4000, status: 'ready_to_ship', substatus: 'invoice_pending', logistic: { mode: 'me2', type: 'cross_docking' }, tracking_number: 'ML1', tracking_method: 'MELI', destination: { receiver_name: 'Beto', receiver_phone: '11999990000',
  shipping_address: { street_name: 'Rua C', street_number: '5', comment: 'casa', neighborhood: { name: 'Lapa' }, city: { name: 'São Paulo' }, state: { id: 'BR-SP' }, zip_code: '05000000' } }, ...extra })
function cenarioMl(ordens = [ordem(1), ordem(2)], envio: J = envioMl()) {
  quando('GET', /\/packs\/900/, { orders: ordens.map(o => ({ id: o.id })), shipment: { id: 4000 } }); for (const o of ordens) quando('GET', new RegExp(`/orders/${o.id}$`), o)
  quando('GET', /\/shipments\/4000$/, envio); quando('GET', /\/shipments\/4000\/costs/, { senders: [{ cost: 9.5 }], receiver: { cost: 15 } }); quando('GET', /\/shipments\/4000\/orders/, [{ order_id: '1' }])
  quando('GET', /billing-info/, { buyer: { billing_info: { name: 'Beto', last_name: 'Lima', identification: { type: 'CPF', number: '52998224725' }, address: { street_name: 'Rua D', street_number: '6', city_name: 'Campinas', neighborhood: 'Centro', state: { name: 'São Paulo' }, zip_code: '13000000' } } } })
}

test('Mercado Livre: autorização e renovação', async () => {
  const u = new URL(ml.autorizacao({ estado: 's', retorno: 'https://otto.test/r' })); assert.equal(u.searchParams.get('redirect_uri'), 'https://otto.test/r'); assert.equal(u.searchParams.get('state'), 's')
  quando('POST', /oauth\/token/, { access_token: 't2', refresh_token: 'r2', expires_in: 21600, user_id: 5 }); quando('GET', /users\/me/, { id: 5, nickname: 'LOJA', tags: ['warehouse_management'] })
  const r = await ml.autorizar({ parametros: new URLSearchParams({ code: 'c' }), retorno: 'https://otto.test/r' }); assert.deepEqual([r.conta, r.nome, r.credenciais.depositos], ['5', 'LOJA', '1'])
  assert.match(String(feitas('POST', /oauth/)[0].corpo), /grant_type=authorization_code/)
  responder('GET', /users\/me/, { status: 500 }); const n = await ml.renovar!(acesso('5', { depositos: '1' })); assert.deepEqual([n.credenciais.refresh_token, n.credenciais.depositos], ['r2', '1'], 'o token novo nunca se perde')
  responder('POST', /oauth\/token/, { status: 400, json: { error: 'invalid_grant' } }); await erro(ml.renovar!(acesso('5')), 'reconectar', /Conecte a loja de novo/)
})

test('Mercado Livre: o pacote vira um pedido só, pelo valor que o comprador pagou', async () => {
  const a = acesso('5'); cenarioMl()
  for (const id of ['1', 'pack-900', 'envio-4000']) {
    const p = (await ml.lerPedido(a, id))!; fecha(p)
    // Dois pedidos de 100: pagou 236 (frete 30, juros 10, cupom 4).
    assert.deepEqual([p.externo_id, p.numero, p.situacao, p.itens.length, p.total, p.frete, p.acrescimo, p.desconto], ['pack-900', '900', 'pago', 2, 236, 40, 10, 4])
    const t = p.taxas!; assert.equal(Math.round((p.total - t.comissao - t.frete - t.outros) * 100) / 100, 200 - 24 - 9.5, 'líquido = itens - comissão - frete do vendedor')
    assert.deepEqual([p.comprador.nome, p.comprador.documento, p.comprador.endereco?.cidade, p.entrega?.logradouro, p.entrega?.uf], ['Beto Lima', '52998224725', 'Campinas', 'Rua C', 'SP'])
  }
  for (const [ordens, envio, situacao] of [[[ordem(1, { status: 'cancelled' }), ordem(2, { status: 'cancelled' })], envioMl(), 'cancelado'], [[ordem(1)], envioMl({ status: 'shipped' }), 'enviado'], [[ordem(1)], envioMl({ status: 'delivered' }), 'entregue'], [[ordem(1)], envioMl({ status: 'not_delivered' }), 'devolvido'], [[ordem(1, { status: 'payment_in_process', payments: [] })], envioMl(), 'aguardando_pagamento']] as const) {
    cenarioMl([...ordens], envio); assert.equal((await ml.lerPedido(a, 'pack-900'))!.situacao, situacao)
  }
  cenarioMl([ordem(1), ordem(2, { status: 'cancelled' })]); assert.equal((await ml.lerPedido(a, 'pack-900'))!.itens.length, 1, 'o pedido cancelado sai do pacote')
  cenarioMl([ordem(1, { tags: ['fraud_risk_detected'] })]); const f = (await ml.lerPedido(a, 'pack-900'))!; assert.equal(f.situacao, 'aguardando_pagamento'); assert.match(f.aviso!, /fraude/)
  cenarioMl([ordem(1)], envioMl({ logistic: { mode: 'me2', type: 'fulfillment' } })); assert.equal((await ml.lerPedido(a, 'pack-900'))!.envio.estoque_do_canal, true)
  quando('GET', /orders\/search/, { results: [{ id: 1, pack_id: 900 }, { id: 2, pack_id: 900 }, { id: 3 }], paging: { total: 3 } }); assert.deepEqual(await ml.pedidosAlterados(a, new Date(0), new Date(1)), { ids: ['pack-900', '3'], truncado: false })
})

test('Mercado Livre: nota, etiqueta e avisos', async () => {
  const a = acesso('5'); cenarioMl(); const p = (await ml.lerPedido(a, '1'))!
  quando('POST', /invoice_data/, { value_coverage: { status: 'COMPLETED' } }); assert.equal(await ml.enviarNota!(a, p, nota), 'enviada')
  assert.equal(feitas('POST', /invoice_data/)[0].corpo, nota.xml); assert.match(feitas('POST', /invoice_data/)[0].cabecalhos.get('content-type')!, /application\/xml/)
  quando('POST', /invoice_data/, { value_coverage: { status: 'PENDING_COMPLEMENT', pending_amount: 7.5 } }); const r = await ml.enviarNota!(a, p, nota); assert.match((r as { aviso: string }).aviso, /R\$ 7,50/)
  responder('POST', /invoice_data/, { status: 400, json: { message: 'shipment_invoice_already_saved' } }); assert.equal(await ml.enviarNota!(a, p, nota), 'enviada')
  responder('POST', /invoice_data/, { status: 400, json: { message: 'nfe_order_value_divergence' } }); await erro(ml.enviarNota!(a, p, nota), 'definitivo', /110,00.*236,00/)
  const enviadas = feitas('POST', /invoice_data/).length
  quando('GET', /\/shipments\/4000$/, envioMl({ status: 'handling', substatus: null })); assert.equal(await ml.enviarNota!(a, p, nota), 'aguardar')
  quando('GET', /\/shipments\/4000$/, envioMl({ substatus: 'ready_to_print' })); assert.equal(await ml.enviarNota!(a, p, nota), 'dispensada'); assert.equal(feitas('POST', /invoice_data/).length, enviadas)
  quando('GET', /\/shipments\/4000$/, envioMl({ status: 'pending', logistic: { mode: 'me2', type: 'self_service' } })); quando('POST', /invoice_data/, {}); assert.equal(await ml.enviarNota!(a, p, nota), 'enviada', 'Flex não espera')
  quando('GET', /\/shipments\/4000$/, envioMl()); await erro(ml.etiqueta!(a, p), 'definitivo', /espera a nota/)
  quando('GET', /\/shipments\/4000$/, envioMl({ substatus: 'ready_to_print' })); responder('GET', /shipment_labels/, { bytes: new TextEncoder().encode('%PDF-1') }); assert.equal(new TextDecoder().decode(await ml.etiqueta!(a, p)), '%PDF-1')
  const ler = (resource: string) => ml.lerAviso!({ corpo: JSON.stringify({ resource, user_id: 5, topic: 't' }), cabecalhos: new Headers(), endereco: '' })
  assert.deepEqual([ler('/orders/1'), ler('/items/MLB1'), ler('/shipments/4000'), ler('/questions/1')], [[{ conta: '5', assunto: 'pedido', recurso: '1' }], [{ conta: '5', assunto: 'anuncio', recurso: 'MLB1' }], [{ conta: '5', assunto: 'pedido', recurso: 'envio-4000' }], []])
})

test('Mercado Livre: anúncios e estoque sem apagar variações', async () => {
  const a = acesso('5')
  quando('GET', /items\/search/, (c: Chamada) => ({ json: c.url.searchParams.get('scroll_id') ? { results: [], scroll_id: null } : { results: ['MLB1', 'MLB2', 'MLB3'], scroll_id: 's1' } }))
  quando('GET', /items\/bulk/, [{ id: 'MLB1', status_code: 200, body: { id: 'MLB1', title: 'Fone', status: 'active', price: 100, variations: [{ id: 11, price: 100, available_quantity: 3, attributes: [{ id: 'SELLER_SKU', value_name: 'FONE-P' }], attribute_combinations: [{ value_name: 'Preto' }] }, { id: 12, available_quantity: 0, attribute_combinations: [] }] } },
    { id: 'MLB2', status_code: 200, body: { id: 'MLB2', title: 'Capa', status: 'paused', price: 20, available_quantity: 1, seller_custom_field: 'CAPA', user_product_id: 'MLBU9', shipping: { logistic_type: 'fulfillment' } } }, { id: 'MLB3', status_code: 200, body: { id: 'MLB3', status: 'closed' } }])
  const { anuncios, proximo } = await ml.listarAnuncios(a, null); assert.equal(proximo, 's1'); assert.deepEqual(await ml.listarAnuncios(a, 's1'), { anuncios: [], proximo: null })
  assert.deepEqual(anuncios.map(x => [x.externo_id, x.variacao_id, x.sku, x.situacao, x.estoque, x.estoque_do_canal]), [['MLB1', '11', 'FONE-P', 'ativo', 3, false], ['MLB1', '12', null, 'ativo', 0, false], ['MLB2', '', 'CAPA', 'pausado', 1, true]])
  quando('GET', /items\/MLB1\?attributes=variations/, { variations: [{ id: 11 }, { id: 12 }] }); quando('PUT', /items\//, {})
  await ml.enviarEstoque(a, anuncios[0], 8); assert.deepEqual(feitas('PUT', /items\/MLB1/)[0].corpo, { variations: [{ id: 11, available_quantity: 8 }, { id: 12 }] })
  await ml.enviarPreco(a, anuncios[0], 90); assert.deepEqual(feitas('PUT', /items\/MLB1/)[1].corpo, { variations: [{ id: 11, price: 90 }, { id: 12, price: 90 }] })
  await ml.enviarEstoque(a, anuncios[2], 2); assert.deepEqual(feitas('PUT', /items\/MLB2/)[0].corpo, { available_quantity: 2 })
  responder('GET', /user-products\/MLBU9\/stock$/, { json: { locations: [{ type: 'seller_warehouse', store_id: '1', network_node_id: 'n1' }, { type: 'seller_warehouse', store_id: '2', network_node_id: 'n2' }] }, cabecalhos: { 'x-version': '7' } }); quando('PUT', /seller_warehouse/, {})
  await ml.enviarEstoque(acesso('5', { depositos: '1' }), anuncios[2], 6); const c = feitas('PUT', /seller_warehouse/)[0]; assert.equal(c.cabecalhos.get('x-version'), '7'); assert.deepEqual(c.corpo.locations.map((l: J) => l.quantity), [6, 0])
})

// ---------------------------------------------------------------- Shopee
const pedidoShopee = { order_sn: 'S1', order_status: 'READY_TO_SHIP', create_time: 1799150400, update_time: 1799150500, buyer_username: 'carla', buyer_cpf_id: '52998224725', fulfillment_flag: 'fulfilled_by_local_seller', shipping_carrier: 'Shopee Xpress', package_list: [{ package_number: 'P1' }],
  recipient_address: { name: 'Carla Dias', phone: '5511988887777', full_address: 'Rua das Flores, 123, Apto 4, Centro, São Paulo, São Paulo, 01001000', city: 'São Paulo', state: 'São Paulo', zipcode: '01001000', district: '' },
  item_list: [{ item_id: 10, item_name: 'Meia', model_id: 100, model_name: 'P', model_sku: 'MEIA-P', model_quantity_purchased: 2, cancelled_qty: 0, model_discounted_price: 30 }, { item_id: 20, item_name: 'Kit', model_id: 0, item_sku: 'KIT', model_quantity_purchased: 3, model_discounted_price: 0 }] }
const renda = { escrow_amount: 55, voucher_from_seller: 5, commission_fee: 9, service_fee: 3, seller_transaction_fee: 1, items: [{ item_id: 20, model_id: 0, discounted_price: 20, quantity_purchased: 3 }] }

test('Shopee: assinatura, autorização e erros em HTTP 200', async () => {
  const u = new URL(shopee.autorizacao({ estado: 'e.f', retorno: 'https://otto.test/r' })); assert.equal(new URL(u.searchParams.get('redirect')!).searchParams.get('state'), 'e.f')
  assert.equal(u.searchParams.get('sign'), createHmac('sha256', 'chave-s').update('99/api/v2/shop/auth_partner' + u.searchParams.get('timestamp')).digest('hex'))
  quando('POST', /auth\/token\/get/, { access_token: 't', refresh_token: 'r', expire_in: 14400, error: '' }); quando('GET', /get_shop_info/, { shop_name: 'Loja S', error: '' })
  const r = await shopee.autorizar({ parametros: new URLSearchParams({ code: 'c', shop_id: '321' }), retorno: '' }); assert.deepEqual([r.conta, r.nome], ['321', 'Loja S'])
  const c = feitas('GET', /get_shop_info/)[0].url.searchParams; assert.equal(c.get('sign'), createHmac('sha256', 'chave-s').update(`99/api/v2/shop/get_shop_info${c.get('timestamp')}t321`).digest('hex'))
  await erro(shopee.autorizar({ parametros: new URLSearchParams({ code: 'c', main_account_id: '1' }), retorno: '' }), 'definitivo', /conta da loja/)
  const a = acesso('321')
  quando('GET', /get_order_list/, { error: 'error_auth', message: 'Invalid access_token' }); await assert.rejects(shopee.pedidosAlterados(a, new Date(0), new Date(1)), (e: ErroCanal) => e.tipo === 'reconectar' && e.status === 401)
  quando('GET', /get_order_list/, { error: 'error_server', message: 'x' }); await erro(shopee.pedidosAlterados(a, new Date(0), new Date(1)), 'temporario', /recusou/)
  quando('GET', /get_order_list/, (x: Chamada) => ({ json: { error: '', response: x.url.searchParams.get('cursor') ? { more: false, order_list: [{ order_sn: 'B' }] } : { more: true, next_cursor: 'n', order_list: [{ order_sn: 'A' }] } } })); assert.deepEqual(await shopee.pedidosAlterados(a, new Date(0), new Date(1)), { ids: ['A', 'B'], truncado: false })
})

test('Shopee: pedido, repasse, endereço numa linha e dados escondidos', async () => {
  const a = acesso('321'); const com = (x = {}) => quando('GET', /get_order_detail/, { error: '', response: { order_list: [{ ...pedidoShopee, ...x }] } })
  com(); quando('GET', /get_escrow_detail/, { error: '', response: { order_income: renda } }); const p = (await shopee.lerPedido(a, 'S1'))!; fecha(p)
  assert.deepEqual(p.itens.map(i => [i.sku, i.quantidade, i.valor_unitario, i.desconto, i.variacao_id]), [['MEIA-P', 2, 30, 0, '100'], ['KIT', 3, 6.67, 0.01, '']]); assert.deepEqual([p.situacao, p.total, p.desconto, p.frete], ['pago', 75, 5, 0])
  assert.deepEqual(p.taxas, { comissao: 13, frete: 0, outros: 7, liberado_em: null }); assert.deepEqual(p.entrega, { destinatario: 'Carla Dias', telefone: '5511988887777', cep: '01001000', logradouro: 'Rua das Flores', numero: '123', complemento: 'Apto 4', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP' })
  com({ order_status: 'COMPLETED' }); assert.match((await shopee.lerPedido(a, 'S1'))!.taxas!.liberado_em!, /^\d{4}-\d\d-\d\d$/)
  com({ order_status: 'SHIPPED', recipient_address: { name: 'C****s', phone: '****77', full_address: '******', city: '****', state: 'São Paulo' }, buyer_cpf_id: '****' }); const e = (await shopee.lerPedido(a, 'S1'))!; assert.deepEqual([e.situacao, e.entrega, e.comprador.nome, e.comprador.documento], ['enviado', null, 'carla', null])
  com({ order_status: 'IN_CANCEL' }); assert.match((await shopee.lerPedido(a, 'S1'))!.aviso!, /cancelamento/); com({ order_status: 'UNPAID' }); assert.deepEqual([(await shopee.lerPedido(a, 'S1'))!.situacao, (await shopee.lerPedido(a, 'S1'))!.taxas], ['aguardando_pagamento', null])
  assert.equal(lerEndereco({ full_address: 'Av Brasil 900, Jardim, Rio de Janeiro, RJ', city: 'Rio de Janeiro', state: 'RJ', zipcode: '' })?.numero, '900'); assert.equal(lerEndereco({ full_address: 'Sítio Bom, zona rural, Bonito, MS', city: 'Bonito', state: 'MS' })?.numero, 'SN')
})

test('Shopee: anúncios, estoque, nota, etiqueta e aviso', async () => {
  const a = acesso('321'), ok = (response: J) => ({ error: '', response })
  quando('GET', /get_item_list/, ok({ item: [{ item_id: 10 }, { item_id: 20 }], has_next_page: true, next_offset: 50 }))
  quando('GET', /get_item_base_info/, ok({ item_list: [{ item_id: 10, item_name: 'Meia', item_status: 'NORMAL', has_model: true }, { item_id: 20, item_name: 'Kit', item_sku: 'KIT', item_status: 'UNLIST', has_model: false, price_info: [{ original_price: 20 }], stock_info_v2: { seller_stock: [{ location_id: 'BR1', stock: 4 }] } }] }))
  quando('GET', /get_model_list/, ok({ model: [{ model_id: 100, model_name: 'P', model_sku: 'MEIA-P', price_info: [{ original_price: 30 }], stock_info_v2: { seller_stock: [{ stock: 2 }] } }] }))
  const { anuncios, proximo } = await shopee.listarAnuncios(a, null); assert.equal(proximo, '50'); assert.deepEqual(anuncios.map(x => [x.externo_id, x.variacao_id, x.sku, x.situacao, x.estoque, x.preco]), [['10', '100', 'MEIA-P', 'ativo', 2, 30], ['20', '', 'KIT', 'pausado', 4, 20]])
  assert.deepEqual(feitas('GET', /get_item_list/)[0].url.searchParams.getAll('item_status'), ['NORMAL', 'UNLIST'])
  quando('POST', /update_stock/, ok({ failure_list: [], success_list: [{}] })); await shopee.enviarEstoque(a, anuncios[1], 7); assert.deepEqual(feitas('POST', /update_stock/)[0].corpo, { item_id: 20, stock_list: [{ model_id: 0, seller_stock: [{ location_id: 'BR1', stock: 7 }] }] })
  quando('POST', /update_price/, ok({ failure_list: [{ failed_reason: 'em promoção' }] })); await erro(shopee.enviarPreco(a, anuncios[0], 9), 'definitivo', /em promoção/)
  quando('GET', /get_order_detail/, ok({ order_list: [pedidoShopee] })); quando('GET', /get_escrow_detail/, ok({ order_income: renda })); const p = (await shopee.lerPedido(a, 'S1'))!
  quando('POST', /upload_invoice_doc/, ok({})); assert.equal(await shopee.enviarNota!(a, p, nota), 'enviada'); const f = feitas('POST', /upload_invoice_doc/)[0].corpo as FormData; assert.deepEqual([f.get('order_sn'), f.get('file_type'), await (f.get('file') as File).text()], ['S1', '4', nota.xml])
  quando('GET', /get_shipping_parameter/, ok({ info_needed: { pickup: ['address_id', 'pickup_time_id'] }, pickup: { address_list: [{ address_id: 1 }, { address_id: 2, address_flag: ['pickup_address'], time_slot_list: [{ pickup_time_id: 'a' }, { pickup_time_id: 'b', flags: ['recommended'] }] }] } }))
  quando('POST', /ship_order/, ok({})); quando('GET', /get_tracking_number/, ok({ tracking_number: 'SPX1' })); quando('POST', /get_shipping_document_parameter/, ok({ result_list: [{ suggest_shipping_document_type: 'THERMAL_AIR_WAYBILL' }] })); quando('POST', /create_shipping_document/, ok({ result_list: [{}] }))
  quando('POST', /get_shipping_document_result/, ok({ result_list: [{ status: 'READY' }] })); responder('POST', /download_shipping_document/, { bytes: new TextEncoder().encode('%PDF-2') })
  assert.equal(new TextDecoder().decode(await shopee.etiqueta!(a, p)), '%PDF-2'); assert.deepEqual(feitas('POST', /ship_order/)[0].corpo, { order_sn: 'S1', pickup: { address_id: 2, pickup_time_id: 'b' } })
  quando('GET', /get_order_detail/, ok({ order_list: [{ ...pedidoShopee, order_status: 'INVOICE_PENDING' }] })); await erro(shopee.etiqueta!(a, p), 'definitivo', /espera a nota/)
  const endereco = 'https://otto.test/w', ler = (d: J, chave = 'chave-s') => { const corpo = JSON.stringify(d); return shopee.lerAviso!({ corpo, endereco, cabecalhos: new Headers({ authorization: createHmac('sha256', chave).update(`${endereco}|${corpo}`).digest('hex') }) }) }
  assert.deepEqual(ler({ code: 3, shop_id: 321, data: { ordersn: 'S1' } }), [{ conta: '321', assunto: 'pedido', recurso: 'S1' }]); assert.deepEqual(ler({ code: 2, shop_id: 321 })![0].assunto, 'desconectado'); assert.equal(ler({ code: 3 }, 'x'), null)
})

// ---------------------------------------------------------------- Amazon
const dinheiro = (n: number) => ({ currencyCode: 'BRL', amount: String(n) })
const pedidoAmazon = { orderId: '701-1', createdTime: '2027-01-05T10:00:00Z', programs: ['AMAZON_EASY_SHIP'], buyer: { buyerName: 'Davi', buyerEmail: 'x@marketplace.amazon.com.br' }, fulfillment: { fulfillmentStatus: 'UNSHIPPED', fulfilledBy: 'MERCHANT' },
  recipient: { deliveryAddress: { name: 'Davi Reis', city: 'Curitiba', stateOrRegion: 'PR', postalCode: '80000-000', extendedFields: { streetName: 'Rua E', streetNumber: '9', neighborhood: 'Batel' } } },
  tax: { taxRegistrations: [{ entityType: 'BUYER', taxRegistrationType: 'CPF', taxRegistrationNumber: '52998224725', legalName: 'Davi Reis' }], taxInvoicing: { invoiceStatus: 'NOT_FOUND' } },
  orderItems: [{ orderItemId: 'i1', quantityOrdered: 2, product: { sellerSku: 'LIVRO', title: 'Livro', price: { unitPrice: dinheiro(40) } }, proceeds: { breakdowns: [{ type: 'ITEM', subtotal: dinheiro(80) }, { type: 'SHIPPING', subtotal: dinheiro(10) }, { type: 'DISCOUNT', subtotal: dinheiro(-5) }, { type: 'GIFT_WRAP', subtotal: dinheiro(3) }] } }] }

test('Amazon: autorização, busca, pedido e tarifas', async () => {
  const a = acesso('SELLER')
  assert.match(amazon.autorizacao({ estado: 's', retorno: 'r' }), /sellercentral\.amazon\.com\.br\/apps\/authorize\/consent\?application_id=amzn1\.app&state=s$/)
  quando('POST', /auth\/o2\/token/, { access_token: 't', refresh_token: 'r', expires_in: 3600 }); quando('GET', /marketplaceParticipations/, { payload: [{ marketplace: { id: 'A2Q3Y263D00KWC' }, participation: { isParticipating: true }, storeName: 'Loja Z' }] })
  assert.equal((await amazon.autorizar({ parametros: new URLSearchParams({ spapi_oauth_code: 'c', selling_partner_id: 'SELLER' }), retorno: 'r' })).nome, 'Loja Z')
  quando('GET', /marketplaceParticipations/, { payload: [] }); await erro(amazon.autorizar({ parametros: new URLSearchParams({ spapi_oauth_code: 'c', selling_partner_id: 'SELLER' }), retorno: 'r' }), 'definitivo', /Brasil/)
  quando('POST', /auth\/o2\/token/, { access_token: 't3', expires_in: 3600 }); assert.equal((await amazon.renovar!(a)).credenciais.refresh_token, 'ren')
  quando('GET', /2026-01-01\/orders\?/, (c: Chamada) => ({ json: c.url.searchParams.get('paginationToken') ? { orders: [{ orderId: 'b' }] } : { orders: [{ orderId: 'a' }], pagination: { nextToken: 'n' } } })); assert.deepEqual(await amazon.pedidosAlterados(a, new Date(Date.now() - 9e6), new Date()), { ids: ['a', 'b'], truncado: false })
  assert.ok(Date.now() - Date.parse(feitas('GET', /2026-01-01\/orders\?/)[0].url.searchParams.get('lastUpdatedBefore')!) >= 119_000)

  quando('GET', /orders\/701-1/, { order: pedidoAmazon }); const p = (await amazon.lerPedido(a, '701-1'))!; fecha(p)
  assert.deepEqual([p.situacao, p.total, p.frete, p.acrescimo, p.desconto, p.itens[0].externo_id, p.comprador.documento, p.entrega?.bairro, p.entrega?.uf, p.envio.pelo_canal], ['pago', 88, 13, 3, 5, 'LIVRO', '52998224725', 'Batel', 'PR', true])
  for (const [f, s, extra] of [['PENDING', 'aguardando_pagamento', {}], ['CANCELLED', 'cancelado', {}], ['SHIPPED', 'enviado', {}], ['SHIPPED', 'entregue', { packages: [{ packageStatus: { status: 'DELIVERED' } }] }]] as const) { quando('GET', /orders\/701-1/, { order: { ...pedidoAmazon, ...extra, fulfillment: { fulfillmentStatus: f, fulfilledBy: 'AMAZON' } } }); const x = (await amazon.lerPedido(a, '701-1'))!; assert.equal(x.situacao, s); assert.equal(x.envio.estoque_do_canal, true) }
  const t = (transactionStatus: string, valor: number, extra = {}) => ({ transactionStatus, postedDate: '2027-01-20T00:00:00Z', totalAmount: { currencyAmount: valor }, ...extra })
  quando('GET', /finances/, { payload: { transactions: [] } }); assert.equal(await amazon.lerTaxas!(a, p), null)
  quando('GET', /finances/, { payload: { transactions: [t('DEFERRED', 70, { contexts: [{ maturityDate: '2027-01-25T00:00:00Z' }] })] } }); assert.deepEqual(await amazon.lerTaxas!(a, p), { comissao: 18, frete: 0, outros: 0, liberado_em: '2027-01-25' })
  quando('GET', /finances/, { payload: { transactions: [t('DEFERRED_RELEASED', 70), t('RELEASED', 70)] } }); assert.deepEqual(await amazon.lerTaxas!(a, p), { comissao: 18, frete: 0, outros: 0, liberado_em: '2027-01-20' })
})

test('Amazon: anúncios, estoque, nota e envio', async () => {
  const a = acesso('SELLER'), resumo = (x = {}) => [{ asin: 'B0', itemName: 'Livro', status: ['BUYABLE'], productType: 'BOOK', createdDate: '2026-01-01T00:00:00Z', ...x }]
  quando('GET', /listings\/2021-08-01\/items\/SELLER\?/, { items: [{ sku: 'LIVRO', summaries: resumo(), offers: [{ offerType: 'B2C', price: dinheiro(40) }], fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 5 }] }, { sku: 'PAI', summaries: resumo(), relationships: [{ relationships: [{ type: 'VARIATION', childSkus: ['x'] }] }] }, { sku: 'FBA', summaries: resumo({ status: [] }), fulfillmentAvailability: [{ fulfillmentChannelCode: 'AMAZON_NA' }] }], pagination: { nextToken: 'n' } })
  const { anuncios, proximo } = await amazon.listarAnuncios(a, null); assert.deepEqual(anuncios.map(x => [x.externo_id, x.situacao, x.estoque, x.preco, x.estoque_do_canal]), [['LIVRO', 'ativo', 5, 40, false], ['FBA', 'pausado', null, null, true]]); assert.equal(JSON.parse(proximo!).token, 'n')
  quando('GET', /listings\/2021-08-01\/items\/SELLER\?/, { items: [{ sku: 'Z', summaries: resumo({ createdDate: '2026-02-02T00:00:00Z' }) }] }); assert.deepEqual(JSON.parse((await amazon.listarAnuncios(a, JSON.stringify({ token: 'n', n: 999 }))).proximo!), { desde: '2026-02-02T00:00:00Z', n: 0 }); assert.equal((await amazon.listarAnuncios(a, JSON.stringify({ n: 3 }))).proximo, null)
  quando('PATCH', /items\/SELLER\/LIVRO/, { status: 'ACCEPTED' }); await amazon.enviarEstoque(a, anuncios[0], 6); assert.deepEqual(feitas('PATCH', /LIVRO/)[0].corpo, { productType: 'BOOK', patches: [{ op: 'merge', path: '/attributes/fulfillment_availability', value: [{ fulfillment_channel_code: 'DEFAULT', quantity: 6 }] }] })
  quando('PATCH', /items\/SELLER\/LIVRO/, { status: 'INVALID', issues: [{ severity: 'ERROR', message: 'Preço fora da faixa' }] }); await erro(amazon.enviarPreco(a, anuncios[0], 1), 'definitivo', /Preço fora da faixa/)
  quando('GET', /orders\/701-1/, { order: { ...pedidoAmazon, tax: { ...pedidoAmazon.tax, taxInvoicing: { invoiceStatus: 'ERRORED' } } } }); const p = (await amazon.lerPedido(a, '701-1'))!; assert.match(p.aviso!, /recusou a nota/)
  quando('POST', /delivery\/2022-07-01\/invoice/, {}); assert.equal(await amazon.enviarNota!(a, p, nota), 'enviada'); const c = feitas('POST', /invoice/)[0].corpo; assert.deepEqual([c.programType, Buffer.from(c.invoiceContent, 'base64').toString(), c.contentMD5Value], ['EasyShip', nota.xml, createHash('md5').update(nota.xml).digest('base64')])
  const envio = { rastreio: 'BR9', link: null, transportadora: null, enviado_em: '2027-01-06T00:00:00Z' }; assert.equal(await amazon.informarEnvio!(a, p, envio), 'dispensado')
  const proprio = { ...p, envio: { ...p.envio, pelo_canal: false } }; await erro(amazon.informarEnvio!(a, proprio, { ...envio, rastreio: null }), 'definitivo', /rastreio/)
  quando('POST', /shipmentConfirmation/, {}); assert.equal(await amazon.informarEnvio!(a, proprio, envio), 'enviado'); assert.deepEqual(feitas('POST', /shipmentConfirmation/)[0].corpo.packageDetail.orderItems, [{ orderItemId: 'i1', quantity: 2 }])
})

// ---------------------------------------------------------------- Magalu
const cent = (total: number) => ({ total, normalizer: 100, currency: 'BRL' })
const entregaMag = { id: 'e1', code: '777-1', status: 'approved', amounts: { ...cent(11500), freight: cent(2000), discount: cent(500) }, invoices: [], returns: [],
  items: [{ sequencial: 1, quantity: 2, unit_price: { value: 5000, normalizer: 100 }, info: { id: 'uuid', sku: 'CAM-P', name: 'Camiseta P' }, amounts: { discounts: [{ ...cent(500), type: 'cupom' }] } }],
  shipping: { recipient: { name: 'Ana', document_number: '52998224725', phones: [{ area_code: '11', number: '987654321' }], address: { street: 'Rua B', number: '20', complement: 'ap 1', district: 'Sé', city: 'São Paulo', state: 'SP', zipcode: '01002-000' } }, provider: { id: 'mle', name: 'Magalu Entregas' }, tracking_url: 'https://r/1', deadline: { limit_date: '2027-01-20' } } }
const pedidoMag = { code: '777', status: 'approved', purchased_at: '2027-01-05T10:00:00Z', channel: { id: 'canal-1', marketplace: { document: '47.960.950/0001-21' } }, customer: { name: 'Ana Souza', document_number: '529.982.247-25', email: 'ana@x.test', phones: [{ area_code: '11', number: '987654321' }] }, deliveries: [entregaMag] }
const comEntrega = (x: J, resto: J = {}) => ({ ...pedidoMag, ...resto, deliveries: [{ ...entregaMag, ...x }] })

test('Magalu: autorização, renovação e pedido', async () => {
  const a = acesso('t1', { canal: 'canal-1' }), url = new URL(magalu.autorizacao({ estado: 'x.y', retorno: 'https://otto.test/r' }))
  assert.deepEqual([url.host, url.searchParams.get('choose_tenants'), url.searchParams.get('state')], ['id.magalu.com', 'true', 'x.y']); assert.match(url.searchParams.get('scope')!, /open:order-invoice-seller:read/)
  quando('POST', /\/oauth\/token/, { access_token: 'novo', refresh_token: 'r2', expires_in: 7200 }); quando('GET', /portfolios\/me$/, { tenant: { id: 'GENPUB.t1' }, channel: { id: 'canal-1' }, seller: { id: 's', name: 'Loja da Ana' } })
  const r = await magalu.autorizar({ parametros: new URLSearchParams({ code: 'c' }), retorno: 'https://otto.test/r' }); assert.deepEqual([r.conta, r.nome, r.credenciais.canal, r.credenciais.refresh_token], ['t1', 'Loja da Ana', 'canal-1', 'r2'])
  assert.deepEqual([feitas('POST', /token/)[0].corpo.grant_type, feitas('POST', /token/)[0].corpo.redirect_uri], ['authorization_code', 'https://otto.test/r'])
  const n = await magalu.renovar!(a); assert.deepEqual([n.credenciais.canal, n.credenciais.access_token], ['canal-1', 'novo'], 'o canal continua guardado'); assert.match(String(feitas('POST', /token/)[1].corpo), /grant_type=refresh_token/)
  responder('POST', /\/oauth\/token/, { status: 400, json: { message: 'invalid grant' } }); await erro(magalu.renovar!(a), 'reconectar', /venceu/)
  quando('GET', /onboarding\/signup/, [{ topic: 'orders_order', url: 'https://otto.test/w' }]); quando('PUT', /v1\/onboarding\/signup/, {}); await magalu.aoConectar!(a, 'https://otto.test/w'); assert.deepEqual(feitas('PUT', /signup/).map(c => c.corpo.topic_id), ['orders_delivery', 'portfolios_sku'])

  quando('GET', /\/orders\/777/, pedidoMag); const p = (await magalu.lerPedido(a, '777'))!; fecha(p)
  assert.deepEqual([p.situacao, p.frete, p.itens[0].desconto, p.desconto, p.total, p.comprador.documento, p.comprador.telefone, p.entrega?.bairro, p.entrega?.cep, p.intermediador_cnpj, p.envio.pelo_canal, p.taxas], ['pago', 20, 5, 0, 115, '52998224725', '11987654321', 'Sé', '01002000', '47960950000121', true, null])
  quando('GET', /\/deliveries\/e1$/, { id: 'e1', order: { code: '777' } }); assert.equal((await magalu.lerPedido(a, 'entrega-e1'))!.externo_id, '777')
  for (const [x, resto, situacao] of [[{}, { status: 'new' }, 'aguardando_pagamento'], [{ status: 'shipped' }, {}, 'enviado'], [{ status: 'delivered' }, { status: 'finished' }, 'entregue'], [{ status: 'cancelled' }, {}, 'cancelado'], [{ status: 'invoiced' }, {}, 'pago']] as const) { quando('GET', /\/orders\/777/, comEntrega(x, resto)); assert.equal((await magalu.lerPedido(a, '777'))!.situacao, situacao) }
  // Duas entregas: as canceladas saem, e só está enviado quando todas saíram.
  quando('GET', /\/orders\/777/, { ...pedidoMag, deliveries: [{ ...entregaMag, status: 'shipped' }, { ...entregaMag, id: 'e2' }, { ...entregaMag, id: 'e3', status: 'cancelled' }] }); const dois = (await magalu.lerPedido(a, '777'))!; fecha(dois); assert.deepEqual([dois.situacao, dois.total, dois.envio.extra!.entregas], ['pago', 230, 'e1,e2'])
  // Total sem o frete, desconto só na entrega e acréscimo: a conta sempre fecha.
  for (const [amounts, itens, total, frete, desconto] of [[{ ...cent(9500), freight: cent(2000) }, entregaMag.items, 115, 20, 0], [{ ...cent(11500), freight: cent(2000), discount: cent(500) }, [{ ...entregaMag.items[0], amounts: {} }], 115, 20, 5], [{ ...cent(12000), freight: cent(2000) }, entregaMag.items, 120, 25, 0], [{ ...cent(11000), freight: cent(2000) }, entregaMag.items, 110, 20, 5]] as const) { quando('GET', /\/orders\/777/, comEntrega({ amounts, items: itens })); const v = (await magalu.lerPedido(a, '777'))!; fecha(v); assert.deepEqual([v.total, v.frete, v.desconto], [total, frete, desconto]) }
  quando('GET', /\/orders\/777/, comEntrega({ status: 'frozen' })); assert.match((await magalu.lerPedido(a, '777'))!.aviso!, /pausou/)
  responder('GET', /\/orders\/888/, { status: 404 }); assert.equal(await magalu.lerPedido(a, '888'), null)
  quando('GET', /\/orders\?/, (c: Chamada) => ({ json: { results: Array.from({ length: c.url.searchParams.get('_offset') === '0' ? 100 : 2 }, (_, i) => ({ code: String(i) })) } })); assert.deepEqual(await magalu.pedidosAlterados(a, new Date(0), new Date(1)).then(x => [x.ids.length, x.truncado]), [102, false])
})

test('Magalu: nota, envio, etiqueta, tarifas, anúncios e avisos', async () => {
  const a = acesso('t1', { canal: 'canal-1' }); quando('GET', /\/orders\/777/, pedidoMag); const p = (await magalu.lerPedido(a, '777'))!
  quando('POST', /\/invoices$/, { status: 'validating' }); assert.equal(await magalu.enviarNota!(a, p, nota), 'aguardar', 'a conferência na SEFAZ demora'); const c = feitas('POST', /invoices/)[0].corpo; assert.deepEqual([c.key, c.amount, c.channel, c.xml], [nota.chave, 110, { id: 'canal-1' }, nota.xml])
  const com = (id: string, key = nota.chave) => quando('GET', /\/orders\/777/, comEntrega({ invoices: [{ key, status: { id, message: 'CNPJ diferente' } }] }))
  com('validating'); assert.equal(await magalu.enviarNota!(a, p, nota), 'aguardar'); com('approved'); assert.equal(await magalu.enviarNota!(a, p, nota), 'enviada'); assert.equal(feitas('POST', /invoices/).length, 1, 'a nota não vai duas vezes')
  com('invalid'); quando('PUT', /invoices/, {}); await erro(magalu.enviarNota!(a, p, nota), 'temporario', /recusou a nota: CNPJ diferente/); assert.equal(feitas('PUT', /invoices/).length, 1)
  com('invalid', 'outra'); assert.equal(await magalu.enviarNota!(a, p, nota), 'aguardar'); assert.equal(feitas('POST', /invoices/).length, 2, 'nota nova depois da recusada')

  const envio = { rastreio: 'BR1', link: 'https://r/BR1', transportadora: 'Jadlog', enviado_em: '2027-01-06T00:00:00.000Z' }
  assert.equal(await magalu.informarEnvio!(a, p, envio), 'dispensado'); quando('GET', /\/orders\/777/, comEntrega({ shipping: { ...entregaMag.shipping, provider: { name: 'Frete próprio' } } })); const proprio = (await magalu.lerPedido(a, '777'))!; assert.equal(proprio.envio.pelo_canal, false)
  quando('POST', /shippings$/, {}); assert.equal(await magalu.informarEnvio!(a, proprio, envio), 'enviado'); assert.deepEqual([feitas('POST', /shippings/)[0].corpo.carrier.name, feitas('POST', /shippings/)[0].corpo.dates.estimated_delivery_at], ['Jadlog', '2027-01-20T00:00:00.000Z'])
  assert.match(((await magalu.informarEnvio!(a, proprio, { ...envio, link: null })) as { aviso: string }).aviso, /rastreio/)
  quando('POST', /shipping-labels/, { label: { signed_url: 'https://arq.test/etiqueta.pdf' } }); responder('GET', /etiqueta\.pdf/, { bytes: new TextEncoder().encode('%PDF') }); assert.equal(new TextDecoder().decode(await magalu.etiqueta!(a, p)), '%PDF'); assert.equal(feitas('GET', /etiqueta\.pdf/)[0].cabecalhos.get('authorization'), null, 'o token não vai para o endereço do arquivo')

  const t = (type: string, category: string, value: number, subcategory = 'SALES', status = 'concluded') => ({ type, category, value, subcategory, status, normalizer: 100, transaction_at: '2027-01-15T10:00:00Z' })
  quando('GET', /financial-analysis/, { transactions: [t('CREDIT', 'SALE', 11500), t('DEBIT', 'COMMISSION', 1500), t('DEBIT', 'FEES', 300), t('DEBIT', 'SHIPPING_COST', 2000), t('DEBIT', 'PROMOTION', 900, 'ABSOLUTE_DISCOUNT'), t('INFO', 'TAXES', 100)] }); assert.deepEqual(await magalu.lerTaxas!(a, p), { comissao: 15, frete: 20, outros: 3, liberado_em: '2027-01-15' })
  quando('GET', /financial-analysis/, { transactions: [t('CREDIT', 'SALE', 11500), t('DEBIT', 'SHIPPING_COST', 2000), t('CREDIT', 'MARKETPLACE', 500, 'SHIPPING_SUBSIDY')] }); assert.deepEqual(await magalu.lerTaxas!(a, p).then(x => [x!.frete, x!.outros]), [15, 0], 'a parte do frete que a Magalu paga')
  quando('GET', /financial-analysis/, { transactions: [t('CREDIT', 'SALE', 9500), t('CREDIT', 'SHIPPING_COST', 2000), t('DEBIT', 'COMMISSION', 1500)] }); assert.deepEqual(await magalu.lerTaxas!(a, p).then(x => [x!.comissao, x!.frete, x!.outros]), [15, 0, 0], 'frete próprio é da loja')
  quando('GET', /financial-analysis/, { transactions: [] }); assert.equal(await magalu.lerTaxas!(a, p), null)

  quando('GET', /portfolios\/skus\?/, { results: [{ sku: 'CAM-P', title: 'Camiseta', attributes: [{ name: 'Tamanho', value: 'P' }], status: 'PUBLISHED', fulfillment: false, url_marketplace: [{ channel: 'canal-1', url: 'https://m/x' }] }, { sku: 'NOVO', title: 'Novo', status: 'UNPUBLISHED', fulfillment: false }] })
  quando('GET', /prices\/CAM-P/, { results: [{ channel: { id: 'outro' }, price: 1, normalizer: 100 }, { channel: { id: 'canal-1' }, price: 5000, list_price: 6000, normalizer: 100 }] }); quando('GET', /stocks\/CAM-P/, { results: [{ type: 'AVAILABLE', quantity: 3, channel: { id: 'canal-1' }, branch: { id: 'f1' } }, { type: 'AVAILABLE', quantity: 2, channel: { id: 'canal-1' }, branch: { id: 'f2' } }, { type: 'RESERVED', quantity: 9, channel: { id: 'canal-1' } }] }); responder('GET', /(prices|stocks)\/NOVO/, { status: 404 })
  const { anuncios, proximo } = await magalu.listarAnuncios(a, null); assert.equal(proximo, null); assert.deepEqual(anuncios.map(x => [x.externo_id, x.titulo, x.estoque, x.preco, x.situacao]), [['CAM-P', 'Camiseta - P', 5, 50, 'ativo'], ['NOVO', 'Novo', null, null, 'pausado']])
  quando('PATCH', /stocks/, {}); quando('POST', /stocks/, {}); quando('PATCH', /prices/, {})
  await magalu.enviarEstoque(a, anuncios[0], 9); assert.deepEqual(feitas('PATCH', /stocks/).map(x => [x.corpo.branch.id, x.corpo.quantity]), [['f1', 9], ['f2', 0]]); await magalu.enviarEstoque(a, anuncios[1], 4); assert.equal(feitas('POST', /stocks/)[0].corpo.quantity, 4)
  await magalu.enviarPreco(a, anuncios[0], 44.9); await magalu.enviarPreco(a, anuncios[0], 70); assert.deepEqual(feitas('PATCH', /prices/).map(x => [x.corpo.price, x.corpo.list_price]), [[4490, 6000], [7000, 7000]])
  responder('PATCH', /prices/, { status: 422, json: { slug: 'x', message: 'Erro', details: [{ field: 'price', message: 'Preço abaixo do mínimo' }] } }); await erro(magalu.enviarPreco(a, anuncios[0], 1), 'definitivo', /Preço abaixo do mínimo/)

  const ler = (topic: string, params: J) => magalu.lerAviso!({ corpo: JSON.stringify({ topic, tenant_id: 't1', data: { params } }), cabecalhos: new Headers(), endereco: '' })
  assert.deepEqual([ler('orders_order', { id: '777' }), ler('orders_delivery', { id: 'e1' }), ler('portfolios_sku', { sku: 'CAM-P' }), ler('outro', { id: '1' })], [[{ conta: 't1', assunto: 'pedido', recurso: '777' }], [{ conta: 't1', assunto: 'pedido', recurso: 'entrega-e1' }], [{ conta: 't1', assunto: 'anuncio', recurso: 'CAM-P' }], []])
})

// ---------------------------------------------------------------- TikTok Shop
const ok = (data: J) => ({ code: 0, message: 'Success', data })
const linhaTk = { product_id: '100', sku_id: '101', product_name: 'Camiseta', sku_name: 'P', seller_sku: 'CAM-P', original_price: '60', sale_price: '45', platform_discount: '5', seller_discount: '10', display_status: 'AWAITING_SHIPMENT', package_id: 'pk1' }
const pedidoTk = { id: '576461413038785752', status: 'AWAITING_SHIPMENT', create_time: 1799143200, shipping_type: 'TIKTOK', fulfillment_type: 'FULFILLMENT_BY_SELLER', need_upload_invoice: 'NEED_INVOICE', cpf: '529.982.247-25', cpf_name: 'Ana Souza', packages: [{ id: 'pk1' }], payment: { shipping_fee: '7', shipping_fee_platform_discount: '3' }, line_items: [linhaTk, linhaTk, { ...linhaTk, display_status: 'CANCELLED' }], delivery_option_id: 'op1',
  recipient_address: { name: 'A** S***', phone_number: '(+55)11*****4321', postal_code: '01002-000', address_line1: 'Sé', address_line2: 'Rua B', address_line3: '20', address_line4: 'ap 1', district_info: [{ address_level: 'L0', address_name: 'Brasil' }, { address_level: 'L1', address_name: 'São Paulo' }, { address_level: 'L2', address_name: 'São Paulo' }] } }

test('TikTok Shop: assinatura, autorização e pedido', async () => {
  const a = acesso('L1', { cifra: 'CIF' }), verPedido = (x: J = {}) => quando('GET', /\/order\/202507\/orders/, ok({ orders: [{ ...pedidoTk, ...x }] }))
  assert.equal(assinarTikTok('/a/b', { z: '1', app_key: 'k' }, '{"x":1}'), createHmac('sha256', 'segredo-t').update('segredo-t/a/bapp_keykz1{"x":1}segredo-t').digest('hex'))
  assert.equal(tiktokShop.autorizacao({ estado: 'x.y', retorno: '' }), 'https://services.tiktokshop.com/open/authorize?service_id=4242&state=x.y')
  quando('GET', /token\/(get|refresh)/, ok({ access_token: 'novo', refresh_token: 'r2', access_token_expire_in: Math.floor(Date.now() / 1000) + 604800 })); quando('GET', /authorization\/202309\/shops/, ok({ shops: [{ id: 'X', region: 'GB', cipher: 'g' }, { id: 'L1', region: 'BR', name: 'Loja', cipher: 'CIF' }] }))
  const r = await tiktokShop.autorizar({ parametros: new URLSearchParams({ code: 'c' }), retorno: '' }); assert.deepEqual([r.conta, r.nome, r.credenciais.cifra, Math.round((r.expiraEm!.getTime() - Date.now()) / 86_400_000)], ['L1', 'Loja', 'CIF', 7]); assert.equal((await tiktokShop.renovar!(a)).credenciais.cifra, 'CIF')
  await erro(tiktokShop.autorizar({ parametros: new URLSearchParams({ code: 'null' }), retorno: '' }), 'definitivo', /não foi concluída/)
  verPedido(); const p = (await tiktokShop.lerPedido(a, pedidoTk.id))!; fecha(p)
  const c = feitas('GET', /202507/)[0], q = Object.fromEntries(c.url.searchParams), { sign, ...resto } = q; assert.equal(sign, assinarTikTok(c.url.pathname, resto, '')); assert.deepEqual([q.shop_cipher, c.cabecalhos.get('x-tts-access-token'), 'access_token' in q], ['CIF', 'tok', false])
  // 60 - 10 da loja = 50; os 5 da plataforma são pagos à loja. Frete do TikTok fora da venda.
  assert.deepEqual([p.situacao, p.itens.length, p.itens[0].quantidade, p.itens[0].valor_unitario, p.frete, p.total, p.comprador.nome, p.comprador.documento, p.comprador.telefone, p.entrega?.logradouro, p.entrega?.numero, p.entrega?.bairro, p.entrega?.uf, p.entrega?.destinatario, p.envio.id, p.envio.pelo_canal], ['pago', 1, 2, 50, 0, 100, 'Ana Souza', '52998224725', null, 'Rua B', '20', 'Sé', 'SP', '', 'pk1', true])
  verPedido({ shipping_type: 'SELLER' }); const proprio = (await tiktokShop.lerPedido(a, '1'))!; fecha(proprio); assert.deepEqual([proprio.frete, proprio.total, proprio.envio.pelo_canal], [10, 110, false])
  for (const [status, situacao] of [['UNPAID', 'aguardando_pagamento'], ['ON_HOLD', 'aguardando_pagamento'], ['IN_TRANSIT', 'enviado'], ['COMPLETED', 'entregue'], ['CANCELLED', 'cancelado'], ['NOVO_STATUS', 'aguardando_pagamento']]) { verPedido({ status }); assert.equal((await tiktokShop.lerPedido(a, '1'))!.situacao, situacao) }
  const e = pedidoTk.recipient_address; assert.equal(enderecoTikTok({ ...e, address_line3: 's/n' })!.numero, 'SN'); assert.equal(enderecoTikTok({ ...e, address_line3: '' })!.numero, 'SN'); assert.equal(enderecoTikTok({ ...e, address_line3: 'Vila Olímpia' }), null, 'ordem diferente não vira endereço errado')
  verPedido({ recipient_address: {} }); assert.match((await tiktokShop.lerPedido(a, '1'))!.aviso!, /endereço/)
  quando('POST', /orders\/search/, (x: Chamada) => ({ json: ok(x.url.searchParams.get('page_token') ? { orders: [{ id: '2' }] } : { orders: [{ id: '1' }], next_page_token: 'p2==' }) })); assert.deepEqual(await tiktokShop.pedidosAlterados(a, new Date(0), new Date(5000)), { ids: ['1', '2'], truncado: false })
  const busca = feitas('POST', /search/)[1], { sign: s2, ...r2 } = Object.fromEntries(busca.url.searchParams); assert.equal(s2, assinarTikTok(busca.url.pathname, r2, JSON.stringify(busca.corpo)), 'o corpo entra na assinatura')
  for (const [resposta, tipo] of [[{ code: 105002, message: 'Expired credentials' }, 'reconectar'], [{ code: 36009002, message: 'Too many' }, 'temporario'], [{ code: 105005, message: 'Access denied' }, 'definitivo']] as const) { quando('GET', /202507/, resposta); await erro(tiktokShop.lerPedido(a, '1') as Promise<unknown>, tipo, /TikTok/) }
})

test('TikTok Shop: nota, envio, etiqueta, tarifas, anúncios e avisos', async () => {
  const a = acesso('L1', { cifra: 'CIF' }), verPedido = (x: J = {}) => quando('GET', /\/order\/202507\/orders/, ok({ orders: [{ ...pedidoTk, ...x }] })); verPedido(); const p = (await tiktokShop.lerPedido(a, '1'))!
  quando('POST', /invoice\/upload/, ok({})); assert.equal(await tiktokShop.enviarNota!(a, p, nota), 'aguardar', 'enviar não é ser aceita'); const n = feitas('POST', /invoice/)[0].corpo.invoices[0]; assert.deepEqual([n.package_id, n.order_ids, Buffer.from(n.file, 'base64').toString()], ['pk1', [pedidoTk.id], nota.xml])
  for (const [fase, esperado] of [['INVOICE_PROCESSING', 'aguardar'], ['UNKNOWN', 'aguardar'], ['INVOICE_UPLOADED', 'enviada'], ['NO_NEED', 'dispensada']]) { verPedido({ need_upload_invoice: fase }); assert.equal(await tiktokShop.enviarNota!(a, p, nota), esperado) } assert.equal(feitas('POST', /invoice/).length, 1)
  verPedido({ need_upload_invoice: 'INVOICE_UPLOADED', packages: [{ id: 'k1' }, { id: 'k2' }] }); assert.match((await tiktokShop.enviarNota!(a, p, nota) as { aviso: string }).aviso, /mais de um pacote/); verPedido()
  verPedido({ seller_invoice_upload_status: 'INVALID' }); await erro(tiktokShop.enviarNota!(a, p, nota) as Promise<unknown>, 'temporario', /recusou a nota/); verPedido()
  quando('POST', /invoice\/upload/, ok({ errors: [{ code: 10007014, message: 'exists' }] })); assert.equal(await tiktokShop.enviarNota!(a, p, nota), 'aguardar'); quando('POST', /invoice\/upload/, ok({ errors: [{ code: 1, message: 'bad xml' }] })); await erro(tiktokShop.enviarNota!(a, p, nota) as Promise<unknown>, 'definitivo', /bad xml/)

  await erro(tiktokShop.etiqueta!(a, p), 'definitivo', /espera a nota/); verPedido({ need_upload_invoice: 'INVOICE_UPLOADED' }); quando('GET', /packages\/pk1\?/, ok({ package_status: 'TO_FULFILL' })); quando('POST', /pk1\/ship/, ok({}))
  quando('GET', /handover_time_slots/, ok({ can_drop_off: false, can_pickup: true, pickup_slots: [{ start_time: 1, end_time: 2, avaliable: false }, { start_time: 3, end_time: 4, avaliable: true }] }))
  let vez = 0; quando('GET', /shipping_documents/, () => ({ json: vez++ ? ok({ doc_url: 'https://arq.test/e.pdf' }) : { code: 11034037, message: 'still being generated' } })); responder('GET', /e\.pdf/, { bytes: new TextEncoder().encode('%PDF') })
  assert.equal(new TextDecoder().decode(await tiktokShop.etiqueta!(a, p)), '%PDF'); assert.deepEqual(feitas('POST', /ship/)[0].corpo, { handover_method: 'PICKUP', pickup_slot: { start_time: 3, end_time: 4 } })
  quando('GET', /packages\/pk1\?/, ok({ package_status: 'PROCESSING' })); await tiktokShop.etiqueta!(a, p); assert.equal(feitas('POST', /pk1\/ship/).length, 1, 'o envio não é combinado duas vezes')

  const envio = { rastreio: 'BR1', link: null, transportadora: 'JADLOG Logística', enviado_em: '2027-01-06T00:00:00Z' }; assert.equal(await tiktokShop.informarEnvio!(a, p, envio), 'dispensado'); const proprio = { ...p, envio: { ...p.envio, pelo_canal: false } }
  quando('GET', /shipping_providers/, ok({ shipping_providers: [{ id: '9', name: 'Correios' }, { id: '8', name: 'Jadlog' }] })); assert.equal(await tiktokShop.informarEnvio!(a, proprio, envio), 'enviado'); assert.deepEqual(feitas('POST', /pk1\/ship/)[1].corpo, { self_shipment: { tracking_number: 'BR1', shipping_provider_id: '8' } })
  assert.match(((await tiktokShop.informarEnvio!(a, proprio, { ...envio, transportadora: 'Outra' })) as { aviso: string }).aviso, /Correios, Jadlog/); verPedido({ need_upload_invoice: 'INVOICE_PROCESSING' }); assert.equal(await tiktokShop.informarEnvio!(a, proprio, envio), 'aguardar')

  quando('GET', /statement_transactions/, ok({ settlement_amount: '78', fee_and_tax_amount: '-15', shipping_cost_amount: '-7', sku_transactions: [{}] })); assert.deepEqual(await tiktokShop.lerTaxas!(a, p), { comissao: 15, frete: 7, outros: 0, liberado_em: null }); quando('GET', /statement_transactions/, ok({})); assert.equal(await tiktokShop.lerTaxas!(a, p), null)

  const sku = { id: '101', seller_sku: 'CAM-P', price: { currency: 'BRL', tax_exclusive_price: '50.00' }, inventory: [{ warehouse_id: 'd1', quantity: 3 }, { warehouse_id: 'd2', quantity: 1 }] }
  quando('POST', /products\/search/, ok({ products: [{ id: '100', title: 'Camiseta', status: 'ACTIVATE', skus: [sku] }, { id: '200', title: 'Rascunho', status: 'DRAFT', skus: [sku] }], next_page_token: 'n' })); const { anuncios, proximo } = await tiktokShop.listarAnuncios(a, null); assert.equal(proximo, 'n'); assert.deepEqual(anuncios.map(x => [x.externo_id, x.variacao_id, x.estoque, x.preco, x.situacao]), [['100', '101', 4, 50, 'ativo']])
  quando('GET', /products\/100\?/, ok({ id: '100', title: 'Camiseta', status: 'SELLER_DEACTIVATED', skus: [{ ...sku, sales_attributes: [{ name: 'Tamanho', value_name: 'P' }] }] })); assert.deepEqual((await tiktokShop.lerAnuncio!(a, '100')).map(x => [x.titulo, x.situacao]), [['Camiseta - P', 'pausado']])
  quando('POST', /(inventory|prices)\/update/, ok({})); await tiktokShop.enviarEstoque(a, anuncios[0], 9); assert.deepEqual(feitas('POST', /inventory/)[0].corpo, { skus: [{ id: '101', inventory: [{ warehouse_id: 'd1', quantity: 9 }, { warehouse_id: 'd2', quantity: 0 }] }] })
  await tiktokShop.enviarPreco(a, anuncios[0], 44.9); assert.deepEqual(feitas('POST', /prices/)[0].corpo.skus[0].price, { amount: '44.90', currency: 'BRL' })
  quando('POST', /inventory\/update/, ok({ errors: [{ code: 1, message: 'x', detail: { extra_errors: [{ message: 'The warehouse does not exist' }] } }] })); await erro(tiktokShop.enviarEstoque(a, anuncios[0], 1), 'definitivo', /warehouse does not exist/)

  const ler = (corpo: string, segredo = 'segredo-t') => tiktokShop.lerAviso!({ corpo, endereco: '', cabecalhos: new Headers({ authorization: createHmac('sha256', segredo).update('tk' + corpo).digest('hex') }) })
  assert.equal(ler('{"type":1}', 'outro'), null); assert.deepEqual(ler('{"type":1,"shop_id":"L1","data":{"order_id":"576486316948490001"}}'), [{ conta: 'L1', assunto: 'pedido', recurso: '576486316948490001' }])
  assert.deepEqual(ler('{"type":5,"shop_id":"L1","data":{"product_id": 1729592969712207013}}'), [{ conta: 'L1', assunto: 'anuncio', recurso: '1729592969712207013' }], 'id numérico não perde dígitos')
  assert.deepEqual(ler('{"type":36,"shop_id":"L1","data":{"package_id":"1","order_ids":["5","6"]}}')!.map(x => 'recurso' in x && x.recurso), ['5', '6']); assert.deepEqual(ler('{"type":6,"shop_id":"L1","data":{}}'), [{ conta: 'L1', assunto: 'desconectado', recurso: 'app' }])
})

// ---------------------------------------------------------------- Shopify
const m = (amount: string) => ({ shopMoney: { amount } }), LOJA = 'loja-da-ana.myshopify.com'
const casaShp = { name: 'Ana Souza', company: null, address1: 'Rua B, \u206020', address2: 'ap 1, \u2060Sé', city: 'São Paulo', provinceCode: 'SP', province: 'São Paulo', zip: '01002-000', phone: '+5511987654321' }
const pedidoShp = { id: 'gid://shopify/Order/900', name: '#1001', createdAt: '2027-01-05T10:00:00Z', cancelledAt: null, test: false, email: 'ana@x.test', phone: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
  originalTotalPriceSet: m('160.00'), currentTotalPriceSet: m('110.00'), subtotalPriceSet: m('145.00'), currentSubtotalPriceSet: m('95.00'), totalShippingPriceSet: m('15.00'), currentShippingPriceSet: m('15.00'),
  billingAddress: casaShp, shippingAddress: casaShp, shippingLine: { title: 'Sedex' }, customAttributes: [], localizedFields: { nodes: [{ key: 'SHIPPING_CREDENTIAL_BR', value: '529.982.247-25' }] }, fulfillments: [],
  lineItems: { nodes: [{ name: 'Camiseta - P', sku: 'CAM-P', quantity: 3, currentQuantity: 2, originalUnitPriceSet: m('50.00'), product: { id: 'gid://shopify/Product/7' }, variant: { id: 'gid://shopify/ProductVariant/71' } }], pageInfo: { hasNextPage: false } } }
/** A Shopify tem um endereço só: a resposta sai do que a consulta pede. */
const graphql = (respostas: [RegExp, J][]) => quando('POST', /graphql\.json/, (c: Chamada) => { const r = respostas.find(([q]) => q.test(c.corpo.query)); assert.ok(r, `consulta não esperada: ${c.corpo.query}`); return { json: typeof r[1] === 'function' ? r[1](c.corpo.variables) : { data: r[1] } } })
const consultas = (q: RegExp) => feitas('POST', /graphql/).filter(c => q.test(c.corpo.query)).map(c => c.corpo.variables)

test('contas comuns: total que fecha e rua com número', () => {
  assert.deepEqual(fecharTotal(100, 5, 15, 110), { frete: 15, desconto: 5, acrescimo: 0 }); assert.deepEqual(fecharTotal(100, 5, 15, 113), { frete: 18, desconto: 5, acrescimo: 3 }); assert.deepEqual(fecharTotal(100, 0, 15, 105), { frete: 15, desconto: 10, acrescimo: 0 })
  assert.deepEqual(lerRua('Rua 25 de Março, 100 - loja 2'), { logradouro: 'Rua 25 de Março', numero: '100', complemento: 'loja 2' }); assert.deepEqual(lerRua('Rua A nº 10'), { logradouro: 'Rua A', numero: '10', complemento: '' })
  assert.deepEqual(lerRua('Rua A, s/n'), { logradouro: 'Rua A', numero: 'SN', complemento: '' }); assert.deepEqual(lerRua('Praça da Sé'), { logradouro: 'Praça da Sé', numero: 'SN', complemento: '' })
})
test('Shopify: autorização conferida, permissões, moeda e renovação', async () => {
  const url = new URL(shopify.autorizacao({ estado: 'x.y', retorno: 'https://otto.test/r', dados: { loja: 'https://Loja-da-Ana.myshopify.com/admin' } })); assert.equal(url.host, LOJA); assert.deepEqual([url.searchParams.get('client_id'), url.searchParams.get('state'), url.searchParams.get('redirect_uri')], ['shp', 'x.y', 'https://otto.test/r'])
  assert.equal(new URL(shopify.autorizacao({ estado: 'x', retorno: '', dados: { loja: 'loja-da-ana' } })).host, LOJA)
  for (const loja of ['loja.com.br', 'x.myshopify.com.mau.test', 'a@b.myshopify.com', '']) assert.throws(() => shopify.autorizacao({ estado: 'x', retorno: '', dados: { loja } }), /myshopify/)
  const volta = (x: J = {}, chave = 'segredo-shp') => { const d: Record<string, string> = { code: 'c', shop: LOJA, state: 'x.y', timestamp: '1', ...x }, q = new URLSearchParams(d); q.set('hmac', createHmac('sha256', chave).update(Object.keys(d).sort().map(k => `${k}=${d[k]}`).join('&')).digest('hex')); return q }
  const token = { access_token: 'shpat', refresh_token: 'shprt', expires_in: 3600, scope: 'write_orders,write_products,write_inventory,read_locations,write_merchant_managed_fulfillment_orders' }
  quando('POST', /oauth\/access_token/, token); graphql([[/shop \{/, { shop: { name: 'Loja da Ana', currencyCode: 'BRL' } }]])
  const r = await shopify.autorizar({ parametros: volta(), retorno: '' }); assert.deepEqual([r.conta, r.nome, r.credenciais.refresh_token], [LOJA, 'Loja da Ana', 'shprt']); assert.ok(r.expiraEm!.getTime() > Date.now() + 3500_000); assert.equal(feitas('POST', /oauth/)[0].corpo.expiring, '1')
  const antes = chamadas.length; await erro(shopify.autorizar({ parametros: volta({}, 'outra'), retorno: '' }), 'definitivo', /não confere/); await erro(shopify.autorizar({ parametros: volta({ shop: 'mau.test' }), retorno: '' }), 'definitivo', /não confere/); assert.equal(chamadas.length, antes, 'volta falsa não chama ninguém')
  quando('POST', /oauth\/access_token/, { ...token, scope: 'write_orders' }); await erro(shopify.autorizar({ parametros: volta(), retorno: '' }), 'definitivo', /read_products/)
  quando('POST', /oauth\/access_token/, token); graphql([[/shop \{/, { shop: { name: 'X', currencyCode: 'USD' } }]]); await erro(shopify.autorizar({ parametros: volta(), retorno: '' }), 'definitivo', /USD/)
  await shopify.renovar!(acesso(LOJA)); assert.match(String(feitas('POST', /oauth/).at(-1)!.corpo), /grant_type=refresh_token&refresh_token=ren/)
  responder('POST', /oauth\/access_token/, { status: 401, json: { error: 'invalid_grant' } }); await erro(shopify.renovar!(acesso(LOJA)), 'reconectar', /Conecte/)
})
test('Shopify: pedido como está agora, situação, endereço e erros em HTTP 200', async () => {
  const a = acesso(LOJA), ver = (x: J = {}) => graphql([[/order\(id/, { order: { ...pedidoShp, ...x } }]]); ver(); const p = (await shopify.lerPedido(a, '900'))!; fecha(p)
  assert.equal(feitas('POST', /graphql/)[0].cabecalhos.get('x-shopify-access-token'), 'tok'); assert.equal(feitas('POST', /graphql/)[0].corpo.variables.id, 'gid://shopify/Order/900')
  // Três pedidos, um retirado antes do envio: 2 x 50 - 5 + 15 = 110.
  assert.deepEqual([p.externo_id, p.numero, p.situacao, p.itens[0].quantidade, p.itens[0].variacao_id, p.frete, p.desconto, p.total, p.comprador.documento, p.aviso], ['900', '1001', 'pago', 2, '71', 15, 5, 110, '52998224725', null])
  assert.deepEqual([p.entrega?.logradouro, p.entrega?.numero, p.entrega?.complemento, p.entrega?.bairro, p.entrega?.uf], ['Rua B', '20', 'ap 1', 'Sé', 'SP'])
  assert.deepEqual([enderecoShopify({ ...casaShp, address1: 'Rua B, 20', address2: 'ap 1' })!.numero, enderecoShopify({ ...casaShp, address2: '\u2060Sé' })!.bairro, enderecoShopify({ ...casaShp, address2: 'ap 1' })!.bairro], ['20', 'Sé', ''])
  ver({ shippingAddress: { ...casaShp, address1: 'Rua B', address2: null } }); assert.match((await shopify.lerPedido(a, '900'))!.aviso!, /endereço/)
  for (const [x, situacao] of [[{ cancelledAt: '2027-01-06T00:00:00Z', displayFinancialStatus: 'REFUNDED' }, 'cancelado'], [{ displayFinancialStatus: 'PENDING' }, 'aguardando_pagamento'], [{ displayFinancialStatus: 'AUTHORIZED' }, 'aguardando_pagamento'], [{ displayFinancialStatus: 'REFUNDED' }, 'devolvido'], [{ displayFulfillmentStatus: 'PARTIALLY_FULFILLED' }, 'pago'],
    [{ displayFulfillmentStatus: 'FULFILLED', fulfillments: [{ status: 'SUCCESS', displayStatus: 'IN_TRANSIT', trackingInfo: [{ number: 'BR1', company: 'Correios', url: null }] }] }, 'enviado'], [{ displayFulfillmentStatus: 'FULFILLED', fulfillments: [{ status: 'SUCCESS', displayStatus: 'DELIVERED', trackingInfo: [] }] }, 'entregue']] as const) {
    ver(x); const q = (await shopify.lerPedido(a, '900'))!; assert.equal(q.situacao, situacao); fecha(q); if (situacao === 'enviado') assert.equal(q.envio.rastreio, 'BR1'); if (situacao === 'cancelado') assert.equal(q.total, 160, 'desfeito, mostra como era')
  }
  ver({ lineItems: { ...pedidoShp.lineItems, pageInfo: { hasNextPage: true, endCursor: 'c1' } } }); graphql([[/order\(id/, (v: J) => ({ data: { order: { ...pedidoShp, lineItems: { ...pedidoShp.lineItems, pageInfo: { hasNextPage: !v.cursor, endCursor: 'c1' } } } } })]]); assert.equal((await shopify.lerPedido(a, '900'))!.itens.length, 2, 'pedido com mais de 100 itens')
  graphql([[/order\(id/, { order: null }]]); assert.equal(await shopify.lerPedido(a, '1'), null)
  graphql([[/orders\(/, (v: J) => ({ data: { orders: { nodes: [{ id: `gid://shopify/Order/${v.cursor ? 2 : 1}` }], pageInfo: { hasNextPage: !v.cursor, endCursor: 'c' } } } })]]); assert.deepEqual(await shopify.pedidosAlterados(a, new Date(0), new Date(1000)), { ids: ['1', '2'], truncado: false }); assert.match(consultas(/orders\(/)[0].query, /updated_at:>='1970-01-01T00:00:00.000Z' updated_at:<='1970-01-01T00:00:01.000Z'/)
  graphql([[/order\(id/, () => ({ errors: [{ message: 'Access denied for order field.', extensions: { code: 'ACCESS_DENIED' } }] })]]); await erro(shopify.lerPedido(a, '1'), 'definitivo', /não tem permissão/)
  graphql([[/order\(id/, () => ({ errors: [{ message: 'x', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] })]]); await erro(shopify.lerPedido(a, '1'), 'temporario', /problema/)
})
test('Shopify: anúncios, estoque por local, preço, nota, envio e avisos', async () => {
  const a = acesso(LOJA), v = (x: J = {}) => ({ id: 'gid://shopify/ProductVariant/71', title: 'P', sku: 'CAM-P', price: '45.00', inventoryQuantity: 5, inventoryItem: { id: 'gid://shopify/InventoryItem/81', tracked: true }, product: { id: 'gid://shopify/Product/7', title: 'Camiseta', status: 'ACTIVE', onlineStoreUrl: 'https://l/x' }, ...x })
  graphql([[/productVariants\(/, { productVariants: { nodes: [v(), v({ title: 'Default Title', inventoryItem: { id: 'gid://shopify/InventoryItem/82', tracked: false }, product: { ...v().product, status: 'DRAFT' } })], pageInfo: { hasNextPage: true, endCursor: 'c2' } } }], [/product\(id/, { product: null }]])
  const { anuncios, proximo } = await shopify.listarAnuncios(a, null); assert.equal(proximo, 'c2'); assert.deepEqual(anuncios.map(x => [x.externo_id, x.variacao_id, x.titulo, x.estoque, x.preco, x.situacao, x.dados.item]), [['7', '71', 'Camiseta - P', 5, 45, 'ativo', '81'], ['7', '71', 'Camiseta', null, 45, 'pausado', '82']]); assert.deepEqual(await shopify.lerAnuncio!(a, '7'), [])
  const local = (id: string, x = {}) => ({ location: { id, isActive: true, isFulfillmentService: false, fulfillsOnlineOrders: true, ...x } }), ok = { userErrors: [] }
  graphql([[/inventorySetQuantities/, { inventorySetQuantities: ok }], [/inventoryItemUpdate/, { inventoryItemUpdate: ok }], [/inventoryItem\(id/, { inventoryItem: { tracked: false, inventoryLevels: { nodes: [local('balcao', { fulfillsOnlineOrders: false }), local('L1'), local('app', { isFulfillmentService: true }), local('L2')] } } }], [/productVariantsBulkUpdate/, { productVariantsBulkUpdate: ok }]])
  await shopify.enviarEstoque(a, anuncios[0], 9); const [e] = consultas(/inventorySetQuantities/); assert.deepEqual(e.input.quantities.map((q: J) => [q.locationId, q.quantity, q.changeFromQuantity]), [['L1', 9, null], ['L2', 0, null]]); assert.ok(e.chave); assert.equal(consultas(/inventoryItemUpdate/).length, 1, 'liga o controle de estoque do produto')
  await shopify.enviarPreco(a, anuncios[0], 44); assert.deepEqual(consultas(/productVariantsBulkUpdate/)[0], { productId: 'gid://shopify/Product/7', variants: [{ id: 'gid://shopify/ProductVariant/71', price: '44.00' }] })
  graphql([[/productVariantsBulkUpdate/, { productVariantsBulkUpdate: { userErrors: [{ message: 'Price invalid' }] } }]]); await erro(shopify.enviarPreco(a, anuncios[0], 44), 'definitivo', /Price invalid/)
  const p = { externo_id: '900' } as PedidoCanal, envio = { rastreio: 'BR1', link: null, transportadora: 'Correios', enviado_em: '2027-01-06T00:00:00Z' }, ordens = (nodes: J[]) => graphql([[/fulfillmentCreate/, { fulfillmentCreate: ok }], [/fulfillmentOrders/, { order: { fulfillmentOrders: { nodes } } }], [/metafieldsSet/, { metafieldsSet: ok }]])
  ordens([{ id: 'fo1', status: 'OPEN', supportedActions: [{ action: 'CREATE_FULFILLMENT' }] }, { id: 'fo2', status: 'CLOSED', supportedActions: [] }]); assert.equal(await shopify.informarEnvio!(a, p, envio), 'enviado'); assert.deepEqual(consultas(/fulfillmentCreate/), [{ f: { notifyCustomer: true, lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: 'fo1' }], trackingInfo: { number: 'BR1', company: 'Correios' } } }])
  assert.equal(await shopify.enviarNota!(a, p, nota), 'enviada'); assert.deepEqual(consultas(/metafieldsSet/)[0].metafields.map((x: J) => x.key), ['chave', 'numero', 'serie', 'emitida_em'])
  ordens([{ id: 'fo1', status: 'ON_HOLD', supportedActions: [{ action: 'RELEASE_HOLD' }] }]); assert.equal(await shopify.informarEnvio!(a, p, envio), 'aguardar'); ordens([]); assert.equal(await shopify.informarEnvio!(a, p, envio), 'dispensado')
  graphql([[/webhookSubscriptionCreate/, { webhookSubscriptionCreate: ok }], [/webhookSubscriptions/, { webhookSubscriptions: { nodes: [{ topic: 'ORDERS_CREATE', uri: 'https://otto.test/w' }, { topic: 'ORDERS_UPDATED', uri: 'https://outro.test' }] } }]]); await shopify.aoConectar!(a, 'https://otto.test/w'); assert.equal(consultas(/webhookSubscriptionCreate/).length, 6, 'o que já existia não é repetido')
  const aviso = (topico: string, d: J, chave = 'segredo-shp') => { const corpo = JSON.stringify(d); return shopify.lerAviso!({ corpo, endereco: '', cabecalhos: new Headers({ 'x-shopify-topic': topico, 'x-shopify-shop-domain': LOJA, 'x-shopify-hmac-sha256': createHmac('sha256', chave).update(corpo).digest('base64') }) }) }
  assert.equal(aviso('orders/updated', { id: 900 }, 'outra'), null); assert.deepEqual(aviso('orders/updated', { id: 900 }), [{ conta: LOJA, assunto: 'pedido', recurso: '900' }]); assert.deepEqual(aviso('products/update', { id: 7 }), [{ conta: LOJA, assunto: 'anuncio', recurso: '7' }]); assert.deepEqual(aviso('app/uninstalled', { id: 1 }), [{ conta: LOJA, assunto: 'desconectado', recurso: 'app' }])
  assert.deepEqual([aviso('customers/redact', { orders_to_redact: [1, 2] }), aviso('customers/data_request', { orders_requested: [3] }), aviso('shop/redact', {})], [[{ conta: LOJA, assunto: 'apagar_comprador', pedidos: ['1', '2'] }], [{ conta: LOJA, assunto: 'copia_comprador', pedidos: ['3'] }], [{ conta: LOJA, assunto: 'apagar_loja', pedidos: [] }]])
})

// ---------------------------------------------------------------- WooCommerce
const SITE = 'www.lojadaana.com.br', acessoWoo = { conta: SITE, credenciais: { access_token: 'ck_1', segredo: 'cs_1' } }, chavesWoo = (x = {}) => new URLSearchParams({ loja: `https://${SITE}/`, chave: 'ck_1', segredo: 'cs_1', ...x })
const pedidoWoo = { id: 700, number: '700', status: 'processing', currency: 'BRL', date_created_gmt: '2027-01-05T13:00:00', date_paid_gmt: '2027-01-05T13:01:00', discount_total: '10.00', shipping_total: '20.00', total: '105.00', refunds: [], meta_data: [], shipping_lines: [{ method_title: 'PAC' }],
  billing: { first_name: 'Ana', last_name: 'Souza', company: '', address_1: 'Rua A', address_2: 'ap 1', number: '10', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', postcode: '01001-000', phone: '(11) 98765-4321', email: 'ana@x.test', persontype: 'F', cpf: '52998224725', cnpj: '' },
  shipping: { first_name: 'Ana', last_name: 'Souza', address_1: 'Rua B', address_2: '', number: '20', neighborhood: 'Sé', city: 'São Paulo', state: 'SP', postcode: '01002-000' },
  line_items: [{ product_id: 7, variation_id: 71, sku: 'CAM-P', name: 'Camiseta - P', quantity: 3, subtotal: '100.00' }] }

test('WooCommerce: só endereço público com https, chave conferida e moeda', async () => {
  assert.equal(lerLoja('www.LojaDaAna.com.br/'), SITE); assert.equal(lerLoja('https://ana.com.br/loja/wp-admin/admin.php'), 'ana.com.br/loja')
  for (const x of ['http://ana.com.br', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://2130706433', 'https://169.254.169.254', 'https://banco.internal', 'https://ana.com.br:8443', 'https://a:b@ana.com.br', 'ftp://ana.com.br', '']) assert.throws(() => lerLoja(x), ErroCanal, x)
  assert.equal(woo.autorizacao({ estado: '', retorno: '' }), '')
  quando('GET', /currencies\/current/, { code: 'BRL' }); quando('GET', /(orders|products)\?per_page=1/, []); quando('GET', /\/wp-json\/\?/, { name: 'Loja da Ana' })
  const r = await woo.autorizar({ parametros: chavesWoo(), retorno: '' }); assert.deepEqual([r.conta, r.nome, r.expiraEm, r.credenciais.segredo, r.credenciais.modo], [SITE, 'Loja da Ana', null, 'cs_1', undefined]); assert.equal(chamadas[0].cabecalhos.get('authorization'), `Basic ${Buffer.from('ck_1:cs_1').toString('base64')}`)
  // Servidor que não repassa o cabeçalho: a chave vai no endereço, como manda a documentação.
  quando('GET', /currencies\/current/, (c: Chamada) => c.url.searchParams.get('consumer_key') ? { json: { code: 'BRL' } } : { status: 401, json: { message: 'Consumer key is missing' } }); assert.equal((await woo.autorizar({ parametros: chavesWoo(), retorno: '' })).credenciais.modo, 'url')
  responder('GET', /currencies\/current/, { status: 401, json: {} }); await erro(woo.autorizar({ parametros: chavesWoo(), retorno: '' }), 'definitivo', /recusou a chave/)
  responder('GET', /currencies\/current/, { status: 404 }); await erro(woo.autorizar({ parametros: chavesWoo(), retorno: '' }), 'definitivo', /Não encontramos/)
  responder('GET', /currencies\/current/, { status: 301, cabecalhos: { location: 'https://ana.com.br/wp-json/?consumer_key=x' } }); await erro(woo.autorizar({ parametros: chavesWoo(), retorno: '' }), 'definitivo', /leva para outro \(https:\/\/ana\.com\.br\/wp-json\/\)/)
  quando('GET', /currencies\/current/, { code: 'USD' }); await erro(woo.autorizar({ parametros: chavesWoo(), retorno: '' }), 'definitivo', /USD/); await erro(woo.autorizar({ parametros: chavesWoo({ chave: 'abc' }), retorno: '' }), 'definitivo', /ck_/)
})
test('WooCommerce: pedido, anúncios, estoque, nota, envio e avisos', async () => {
  const a = acessoWoo, ver = (x: J = {}) => quando('GET', /\/orders\/700$/, { ...pedidoWoo, ...x }); ver(); const p = (await woo.lerPedido(a, '700'))!; fecha(p)
  // 100 - 10 de cupom - 5 de desconto do Pix (taxa negativa) + 20 de frete.
  assert.deepEqual([p.situacao, p.itens[0].valor_unitario, p.itens[0].desconto, p.desconto, p.frete, p.total, p.comprador.nome, p.comprador.documento, p.comprador.endereco?.numero, p.entrega?.bairro, p.entrega?.numero, p.aviso, p.pedido_em], ['pago', 33.34, 0.02, 15, 20, 105, 'Ana Souza', '52998224725', '10', 'Sé', '20', null, '2027-01-05T13:00:00.000Z'])
  ver({ billing: { ...pedidoWoo.billing, persontype: 'J', company: 'Ana ME', cnpj: '11222333000181', ie: '123' } }); const pj = (await woo.lerPedido(a, '700'))!; assert.deepEqual([pj.comprador.nome, pj.comprador.documento, pj.comprador.inscricao_estadual], ['Ana ME', '11222333000181', '123'])
  // Sem o plugin brasileiro: o CPF pode estar nos dados do pedido, e o número na linha do endereço.
  ver({ meta_data: [{ key: '_billing_cpf', value: '111.444.777-35' }], billing: { ...pedidoWoo.billing, cpf: undefined, persontype: undefined }, shipping: { ...pedidoWoo.shipping, address_1: 'Rua B, 20', number: undefined, neighborhood: undefined } }); const s = (await woo.lerPedido(a, '700'))!; assert.deepEqual([s.comprador.documento, s.entrega?.logradouro, s.entrega?.numero], ['11144477735', 'Rua B', '20']); assert.match(s.aviso!, /bairro/)
  for (const [x, situacao] of [[{ status: 'on-hold' }, 'aguardando_pagamento'], [{ status: 'failed' }, 'aguardando_pagamento'], [{ status: 'em-separacao' }, 'pago'], [{ status: 'em-separacao', date_paid_gmt: null }, 'aguardando_pagamento'], [{ status: 'completed' }, 'enviado'], [{ status: 'cancelled' }, 'cancelado'], [{ status: 'trash' }, 'cancelado'], [{ status: 'refunded' }, 'devolvido']] as const) { ver(x); assert.equal((await woo.lerPedido(a, '700'))!.situacao, situacao) }
  ver({ currency: 'USD' }); await erro(woo.lerPedido(a, '700'), 'definitivo', /USD/)
  quando('GET', /\/orders\?/, (c: Chamada) => ({ json: Array.from({ length: c.url.searchParams.get('page') === '1' ? 100 : 2 }, (_, i) => ({ id: Number(c.url.searchParams.get('page')) * 1000 + i })) })); assert.equal((await woo.pedidosAlterados(a, new Date(0), new Date(1000))).ids.length, 102); assert.equal(feitas('GET', /orders\?/)[0].url.searchParams.get('modified_after'), '1970-01-01T00:00:00')
  const prod = { id: 7, name: 'Camiseta', type: 'variable', status: 'publish', permalink: 'https://l/x', variations: [71, 72], sku: 'CAM' }
  quando('GET', /products\?/, [prod, { id: 8, name: 'Boné', type: 'simple', status: 'draft', variations: [], sku: 'BONE', price: '40.00', sale_price: '40.00', on_sale: true, manage_stock: true, stock_quantity: 3 }, { id: 9, name: 'Kit', type: 'grouped', variations: [] }]); quando('GET', /products\/7\/variations/, [{ id: 71, status: 'publish', sku: 'CAM-P', price: '50.00', manage_stock: true, stock_quantity: 4, attributes: [{ option: 'P' }] }, { id: 72, status: 'publish', sku: 'CAM-M', price: '50.00', manage_stock: 'parent', attributes: [{ option: 'M' }] }])
  const { anuncios, proximo } = await woo.listarAnuncios(a, null); assert.equal(proximo, null); assert.deepEqual(anuncios.map(x => [x.externo_id, x.variacao_id, x.titulo, x.sku, x.estoque, x.preco, x.situacao]), [['7', '71', 'Camiseta - P', 'CAM-P', 4, 50, 'ativo'], ['7', '72', 'Camiseta - M', 'CAM-M', null, 50, 'ativo'], ['8', '', 'Boné', 'BONE', 3, 40, 'pausado']])
  quando('PUT', /products/, {}); await woo.enviarEstoque(a, anuncios[0], 9); await woo.enviarEstoque(a, anuncios[2], 2); await woo.enviarPreco(a, anuncios[0], 44); await woo.enviarPreco(a, anuncios[2], 39); assert.deepEqual(feitas('PUT', /products/).map(c => [c.url.pathname.split('v3')[1], c.corpo]), [['/products/7/variations/71', { manage_stock: true, stock_quantity: 9 }], ['/products/8', { manage_stock: true, stock_quantity: 2 }], ['/products/7/variations/71', { regular_price: '44.00' }], ['/products/8', { sale_price: '39.00' }]])
  ver(); quando('POST', /orders\/700\/notes/, {}); quando('PUT', /orders\/700/, {}); quando('GET', /orders\/700\/notes/, []); assert.equal(await woo.enviarNota!(a, p, nota), 'enviada'); assert.equal(feitas('PUT', /orders\/700/)[0].corpo.meta_data[0].value, nota.chave); assert.equal(feitas('POST', /notes/)[0].corpo.customer_note, false)
  ver({ meta_data: [{ key: 'nfe_chave', value: nota.chave }] }); await woo.enviarNota!(a, p, nota); assert.equal(feitas('POST', /notes/).length, 1, 'a mesma nota não é anotada duas vezes')
  const envio = { rastreio: 'BR1', link: null, transportadora: 'Correios', enviado_em: '2027-01-06T00:00:00Z' }; assert.equal(await woo.informarEnvio!(a, p, envio), 'enviado'); assert.deepEqual([feitas('POST', /notes/)[1].corpo.customer_note, feitas('PUT', /orders\/700/)[1].corpo], [true, { status: 'completed' }])
  quando('GET', /orders\/700\/notes/, [{ note: 'Código de rastreio: BR1' }]); ver({ status: 'completed' }); await woo.informarEnvio!(a, p, envio); assert.deepEqual([feitas('POST', /notes/).length, feitas('PUT', /orders\/700/).length], [2, 2]); ver({ status: 'cancelled' }); assert.equal(await woo.informarEnvio!(a, p, envio), 'dispensado')
  const url = `https://otto.test/w?loja=${encodeURIComponent(SITE)}`; quando('GET', /webhooks/, [{ id: 5, topic: 'order.updated', delivery_url: url, status: 'disabled' }]); quando('POST', /webhooks/, {}); quando('PUT', /webhooks\/5/, {}); await woo.aoConectar!(a, 'https://otto.test/w'); assert.equal(feitas('POST', /webhooks/).length, 5); assert.equal(feitas('PUT', /webhooks\/5/)[0].corpo.status, 'active', 'aviso desligado pela loja volta')
  const segredo = feitas('POST', /webhooks/)[0].corpo.secret; assert.equal(segredo, segredoDaLoja(SITE)); assert.notEqual(segredo, segredoDaLoja('outra.com.br'))
  const aviso = (loja: string, resource = 'order', chave = segredo) => { const corpo = '{"id":700}'; return woo.lerAviso!({ corpo, endereco: '', parametros: new URLSearchParams({ loja }), cabecalhos: new Headers({ 'x-wc-webhook-resource': resource, 'x-wc-webhook-signature': createHmac('sha256', chave).update(corpo).digest('base64') }) }) }
  assert.deepEqual([aviso(SITE), aviso(SITE, 'product'), aviso(SITE, 'coupon'), aviso('outra.com.br'), aviso(''), aviso(SITE, 'order', 'x')], [[{ conta: SITE, assunto: 'pedido', recurso: '700' }], [{ conta: SITE, assunto: 'anuncio', recurso: '700' }], [], null, null, null], 'uma loja não avisa por outra')
  assert.deepEqual(woo.lerAviso!({ corpo: 'webhook_id=5', endereco: '', cabecalhos: new Headers() }), [])
})

// ---------------------------------------------------------------- VTEX
const acessoVtex = { conta: 'lojadaana', credenciais: { access_token: 'vtexappkey', segredo: 'tk' } }, chavesVtex = (x = {}) => new URLSearchParams({ loja: 'lojadaana', chave: 'vtexappkey', segredo: 'tk', ...x })
const casaVtex = { receiverName: 'Ana Souza', street: 'Rua B', number: '20', complement: 'ap 1', neighborhood: 'Sé', city: 'São Paulo', state: 'SP', postalCode: '01002-000', country: 'BRA' }
const pedidoVtex = { orderId: '1268540501456-01', sequence: '501456', status: 'ready-for-handling', value: 11300, creationDate: '2027-01-05T10:00:00.0000000+00:00', storePreferencesData: { currencyCode: 'BRL' }, totals: [{ id: 'Items', value: 10000 }, { id: 'Discounts', value: -500 }, { id: 'Shipping', value: 1500 }, { id: 'Tax', value: 300 }],
  clientProfileData: { email: 'abc@ct.vtex.com.br', firstName: 'Ana', lastName: 'Souza', document: '52998224725', phone: '+5511987654321', isCorporate: false }, items: [{ id: '71', productId: '7', refId: 'CAM-P', name: 'Camiseta P', quantity: 2, price: 5000, sellingPrice: 4750, unitMultiplier: 1 }],
  shippingData: { address: casaVtex, logisticsInfo: [{ deliveryCompany: 'Correios', selectedDeliveryChannel: 'delivery' }] }, invoiceData: null, packageAttachment: { packages: [] } }
const feedOtto = { filter: { type: 'FromWorkflow', status: ['canceled', 'payment-approved', 'window-to-cancel', 'ready-for-handling', 'start-handling', 'handling', 'invoiced', 'cancellation-requested', 'cancel'] } }

test('VTEX: chave conferida parte por parte e feed só do Otto', async () => {
  quando('GET', /oms\/pvt\/orders\?/, { list: [] }); quando('GET', /warehouses/, []); quando('GET', /stockkeepingunitids/, [71]); quando('GET', /pricing\/prices\/71/, {}); responder('GET', /feed\/config/, { status: 404 })
  const r = await vtex.autorizar({ parametros: chavesVtex({ loja: 'https://LojaDaAna.myvtex.com/admin' }), retorno: '' }); assert.deepEqual([r.conta, r.expiraEm, r.credenciais.segredo], ['lojadaana', null, 'tk'])
  assert.deepEqual([chamadas[0].url.host, chamadas[0].cabecalhos.get('x-vtex-api-appkey'), chamadas[0].cabecalhos.get('x-vtex-api-apptoken'), feitas('GET', /pricing/)[0].url.href], ['lojadaana.vtexcommercestable.com.br', 'vtexappkey', 'tk', 'https://api.vtex.com/lojadaana/pricing/prices/71'])
  quando('GET', /feed\/config/, { filter: { type: 'FromWorkflow', status: ['handling'] } }); await erro(vtex.autorizar({ parametros: chavesVtex(), retorno: '' }), 'definitivo', /outro sistema/); quando('GET', /feed\/config/, feedOtto); await vtex.autorizar({ parametros: chavesVtex(), retorno: '' })
  responder('GET', /warehouses/, { status: 403, json: {} }); await erro(vtex.autorizar({ parametros: chavesVtex(), retorno: '' }), 'definitivo', /acesso a logística/); responder('GET', /oms\/pvt\/orders\?/, { status: 401, json: {} }); await erro(vtex.autorizar({ parametros: chavesVtex(), retorno: '' }), 'definitivo', /recusou a chave/)
  await erro(vtex.autorizar({ parametros: chavesVtex({ loja: 'a b' }), retorno: '' }), 'definitivo', /nome da conta/)
})
test('VTEX: pedidos novos e mudanças do feed', async () => {
  const a = acessoVtex; quando('GET', /oms\/pvt\/orders\?/, (c: Chamada) => ({ json: { list: [{ orderId: c.url.searchParams.has('f_creationDate') ? 'A' : 'B' }], paging: { pages: 1 } } })); quando('GET', /feed\/config/, feedOtto); quando('POST', /orders\/feed$/, {})
  let vez = 0; quando('GET', /orders\/feed\?/, () => ({ json: vez++ ? [] : [{ orderId: 'A', handle: 'h1' }, { orderId: 'C', handle: 'h2' }] }))
  assert.deepEqual(await vtex.pedidosAlterados(a, new Date(0), new Date(1000)), { ids: ['A', 'B', 'C'], truncado: false }); assert.deepEqual(feitas('POST', /orders\/feed$/).map(c => c.corpo), [{ handles: ['h1', 'h2'] }]); assert.equal(feitas('GET', /orders\?/)[0].url.searchParams.get('f_creationDate'), 'creationDate:[1970-01-01T00:00:00.000Z TO 1970-01-01T00:00:01.000Z]')
  responder('GET', /feed\/config/, { status: 404 }); quando('POST', /feed\/config/, {}); await vtex.pedidosAlterados(a, new Date(0), new Date(1)); assert.equal(feitas('POST', /feed\/config/).length, 1, 'o feed apagado pela VTEX volta')
  const antes = feitas('GET', /orders\/feed\?/).length; quando('GET', /oms\/pvt\/orders\?/, { list: [{ orderId: 'A' }], paging: { pages: 31 } }); assert.equal((await vtex.pedidosAlterados(a, new Date(0), new Date(1))).truncado, true); assert.equal(feitas('GET', /orders\/feed\?/).length, antes, 'período que não coube não tira nada do feed')
})
test('VTEX: pedido, anúncios, estoque com reserva, preço, nota e envio', async () => {
  const a = acessoVtex, ver = (x: J = {}) => quando('GET', /oms\/pvt\/orders\/1268540501456-01$/, { ...pedidoVtex, ...x }); ver(); const p = (await vtex.lerPedido(a, pedidoVtex.orderId))!; fecha(p)
  assert.deepEqual([p.numero, p.situacao, p.itens[0].valor_unitario, p.desconto, p.frete, p.acrescimo, p.total, p.comprador.documento, p.comprador.telefone, p.entrega?.bairro, p.envio.transportadora], ['501456', 'pago', 50, 5, 18, 3, 113, '52998224725', '11987654321', 'Sé', 'Correios'])
  ver({ clientProfileData: { ...pedidoVtex.clientProfileData, isCorporate: true, corporateName: 'Ana ME', corporateDocument: '11.222.333/0001-81', stateInscription: '123' } }); const pj = (await vtex.lerPedido(a, pedidoVtex.orderId))!; assert.deepEqual([pj.comprador.nome, pj.comprador.documento, pj.comprador.inscricao_estadual], ['Ana ME', '11222333000181', '123'])
  const pacote = (x: J = {}) => ({ packageAttachment: { packages: [{ type: 'Output', invoiceNumber: '1', invoiceKey: nota.chave, ...x }] } })
  for (const [x, situacao] of [[{ status: 'payment-pending' }, 'aguardando_pagamento'], [{ status: 'window-to-cancel' }, 'aguardando_pagamento'], [{ status: 'handling' }, 'pago'], [{ status: 'canceled' }, 'cancelado'], [{ status: 'invoiced', ...pacote() }, 'pago'], [{ status: 'invoiced', ...pacote({ trackingNumber: 'BR1' }) }, 'enviado'], [{ status: 'invoiced', ...pacote({ trackingNumber: 'BR1', courierStatus: { finished: true } }) }, 'entregue']] as const) { ver(x); assert.equal((await vtex.lerPedido(a, pedidoVtex.orderId))!.situacao, situacao, JSON.stringify(x)) }
  ver({ status: 'cancellation-requested' }); assert.match((await vtex.lerPedido(a, pedidoVtex.orderId))!.aviso!, /cancelamento/); ver({ shippingData: { address: casaVtex, logisticsInfo: [{ selectedDeliveryChannel: 'pickup-in-point' }] } }); const ret = (await vtex.lerPedido(a, pedidoVtex.orderId))!; assert.match(ret.aviso!, /retirar/); assert.equal(ret.comprador.endereco, null)
  quando('GET', /stockkeepingunitids/, [71]); quando('GET', /stockkeepingunitbyid\/71/, { Id: 71, ProductId: 7, NameComplete: 'Camiseta P', IsActive: true, AlternateIds: { RefId: 'CAM-P' } }); quando('GET', /inventory\/skus\/71/, { balance: [{ warehouseId: 'w2', totalQuantity: 10, reservedQuantity: 3 }, { warehouseId: 'w3', totalQuantity: 1, reservedQuantity: 1 }] }); quando('GET', /pricing\/prices\/71/, { basePrice: 50, costPrice: 20, markup: 150, listPrice: 60, fixedPrices: [{ tradePolicyId: '1', value: 48, minQuantity: 1 }] })
  const { anuncios: [an], proximo } = await vtex.listarAnuncios(a, null); assert.equal(proximo, null); assert.deepEqual([an.externo_id, an.variacao_id, an.sku, an.estoque, an.preco], ['7', '71', 'CAM-P', 7, 50])
  quando('GET', /configuration\/warehouses/, [{ id: 'w1', isActive: true }, { id: 'w2', isActive: true }, { id: 'w3', isActive: true }]); quando('PATCH', /quantity/, {}); await vtex.enviarEstoque(a, an, 9); assert.deepEqual(feitas('PATCH', /quantity/).map(c => [c.url.pathname.split('/').at(-2), c.corpo]), [['w2', { quantity: 12, unlimitedQuantity: false }], ['w3', { quantity: 1, unlimitedQuantity: false }]], 'o reservado por pedidos da VTEX é somado')
  quando('PUT', /pricing\/prices\/71/, {}); await vtex.enviarPreco(a, an, 55); assert.deepEqual(feitas('PUT', /pricing/)[0].corpo, { basePrice: 55, costPrice: 20, listPrice: 60, fixedPrices: [{ tradePolicyId: '1', value: 48, minQuantity: 1 }] }, 'os preços das políticas comerciais não se perdem')
  const envio = { rastreio: 'BR1', link: 'https://r/BR1', transportadora: 'Correios', enviado_em: '2027-01-06T00:00:00Z' }
  ver(); quando('POST', /start-handling/, {}); assert.equal(await vtex.enviarNota!(a, p, nota), 'aguardar'); assert.equal(feitas('POST', /start-handling/).length, 1); assert.equal(await vtex.informarEnvio!(a, p, envio), 'aguardar', 'o rastreio espera a nota')
  ver({ status: 'handling' }); quando('POST', /\/invoice$/, {}); assert.equal(await vtex.enviarNota!(a, p, nota), 'enviada'); const n = feitas('POST', /\/invoice$/)[0].corpo; assert.deepEqual([n.type, n.invoiceNumber, n.invoiceValue, n.invoiceKey, n.embeddedInvoice, n.items], ['Output', '1', '11000', nota.chave, nota.xml, [{ id: '71', price: 4750, quantity: 2 }]])
  ver({ status: 'invoiced', ...pacote() }); assert.equal(await vtex.enviarNota!(a, p, nota), 'enviada'); assert.equal(feitas('POST', /\/invoice$/).length, 1, 'a mesma nota não vai duas vezes'); quando('PATCH', /invoice\/1$/, {}); assert.equal(await vtex.informarEnvio!(a, p, envio), 'enviado'); assert.deepEqual(feitas('PATCH', /invoice\/1$/)[0].corpo, { trackingNumber: 'BR1', trackingUrl: 'https://r/BR1', dispatchedDate: '2027-01-06T00:00:00Z', courier: 'Correios' })
})
