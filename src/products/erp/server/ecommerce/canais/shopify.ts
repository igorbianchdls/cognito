// Shopify: loja própria do cliente. GraphQL Admin API 2026-10 (shopify.dev). O acesso vence em 1 hora e é renovado.
import { createHmac, randomUUID } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { chamarCanal, digitos, esperar, fecharTotal, lerRua, mesmaAssinatura, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type Conector, type EnderecoCanal, type Renovacao } from './tipos'

const NOME = 'Shopify', VERSAO = '2026-10', DOMINIO = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/
const ESCOPOS = ['read_orders', 'write_orders', 'read_products', 'write_products', 'read_inventory', 'write_inventory', 'read_locations', 'read_merchant_managed_fulfillment_orders', 'write_merchant_managed_fulfillment_orders']
const AVISOS = ['ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED', 'PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE', 'APP_UNINSTALLED']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any

const gid = (tipo: string, id: string) => `gid://shopify/${tipo}/${id}`
const doGid = (v: unknown) => String(v ?? '').split('/').pop()!.split('?')[0]
const dinheiro = (v: J) => reais(v?.shopMoney?.amount)

/** Consulta ou alteração. A Shopify responde 200 mesmo quando recusa: o motivo vem em errors ou em userErrors. */
async function consultar(a: Acesso, query: string, variables: Record<string, unknown> = {}): Promise<J> {
  for (let vez = 1; ; vez++) {
    const { dados } = await chamarCanal({ canal: NOME, url: `https://${a.conta}/admin/api/${VERSAO}/graphql.json`, metodo: 'POST', cabecalhos: { 'x-shopify-access-token': a.credenciais.access_token }, json: { query, variables } })
    const e = dados?.errors?.[0]
    if (e) {
      const codigo = String(e.extensions?.code ?? '')
      if (codigo === 'THROTTLED') { if (vez < 4) { await esperar(vez * 1000); continue } throw new ErroCanal('A Shopify pediu para esperar (muitas chamadas).', 'temporario', undefined, 429) }
      if (codigo === 'INTERNAL_SERVER_ERROR') throw new ErroCanal('A Shopify está com problema no momento.', 'temporario')
      throw new ErroCanal(`A Shopify recusou: ${codigo === 'ACCESS_DENIED' ? 'o aplicativo não tem permissão para isto. ' : ''}${String(e.message ?? e).slice(0, 300)}`)
    }
    const recusa = Object.values(dados?.data ?? {}).flatMap(x => (x as J)?.userErrors ?? [])[0]
    if (recusa) throw new ErroCanal(`A Shopify recusou: ${String(recusa.message).slice(0, 300)}`)
    return dados?.data
  }
}

function lerToken(d: J): Renovacao {
  if (!d?.access_token) throw new ErroCanal('A Shopify não autorizou. Tente conectar de novo.')
  return { credenciais: { access_token: String(d.access_token), refresh_token: d.refresh_token ? String(d.refresh_token) : undefined }, expiraEm: d.expires_in ? venceEm(d.expires_in, 3600) : null }
}

// O checkout brasileiro guarda rua e número em address1, e complemento e bairro em address2, separados por este caractere
// invisível (pacote oficial @shopify/worldwide). Loja sem os campos separados manda o texto livre.
const SEPARADOR = '\u2060'
const separar = (v: unknown) => { const [a, ...b] = String(v ?? '').split(SEPARADOR); return b.length ? [a.trim().replace(/,$/, ''), b.join('').trim()] : null }
export function lerEndereco(e: J, documento?: string | null): EnderecoCanal | null {
  if (!e?.address1) return null
  const um = separar(e.address1), rua = um ? { logradouro: um[0], numero: um[1] || 'SN', complemento: '' } : lerRua(e.address1), dois = separar(e.address2)
  return { destinatario: e.name || '', documento: digitos(documento), telefone: digitos(e.phone), cep: digitos(e.zip), ...rua,
    complemento: [rua.complemento, dois ? dois[0] : e.address2].filter(Boolean).join(', '), bairro: dois?.[1] ?? '', cidade: e.city || '', uf: uf(e.provinceCode || e.province) }
}

function situacao(p: J): SituacaoPedidoCanal {
  if (p.cancelledAt || ['VOIDED', 'EXPIRED'].includes(p.displayFinancialStatus)) return 'cancelado'
  if (p.displayFinancialStatus === 'REFUNDED') return 'devolvido'
  if (!['PAID', 'PARTIALLY_REFUNDED'].includes(p.displayFinancialStatus)) return 'aguardando_pagamento'
  if (p.displayFulfillmentStatus !== 'FULFILLED') return 'pago'
  const envios = (p.fulfillments as J[]).filter(f => f.status === 'SUCCESS')
  return envios.length && envios.every(f => f.displayStatus === 'DELIVERED') ? 'entregue' : 'enviado'
}

const ENDERECO = '{ name company address1 address2 city provinceCode province zip phone }', VALOR = '{ shopMoney { amount } }'
const PEDIDO = `query($id: ID!, $cursor: String) { order(id: $id) { id name createdAt cancelledAt test email phone displayFinancialStatus displayFulfillmentStatus
  originalTotalPriceSet ${VALOR} currentTotalPriceSet ${VALOR} subtotalPriceSet ${VALOR} currentSubtotalPriceSet ${VALOR} totalShippingPriceSet ${VALOR} currentShippingPriceSet ${VALOR}
  billingAddress ${ENDERECO} shippingAddress ${ENDERECO} shippingLine { title } customAttributes { key value } localizedFields(first: 10, countryCodes: [BR]) { nodes { key value } }
  fulfillments(first: 20) { status displayStatus trackingInfo(first: 1) { company number url } }
  lineItems(first: 100, after: $cursor) { nodes { name sku quantity currentQuantity originalUnitPriceSet ${VALOR} product { id } variant { id } } pageInfo { hasNextPage endCursor } } } }`

const VARIACAO = 'id title sku price inventoryQuantity inventoryItem { id tracked } product { id title status onlineStoreUrl }'
const anuncioDe = (v: J): AnuncioCanal => ({ externo_id: doGid(v.product.id), variacao_id: doGid(v.id), titulo: `${v.product.title}${v.title && v.title !== 'Default Title' ? ` - ${v.title}` : ''}`, sku: textoOuNulo(v.sku),
  situacao: ['ACTIVE', 'UNLISTED'].includes(v.product.status) ? 'ativo' : 'pausado', link: textoOuNulo(v.product.onlineStoreUrl), estoque: v.inventoryItem?.tracked ? Number(v.inventoryQuantity ?? 0) : null, preco: reais(v.price), estoque_do_canal: false,
  dados: { item: doGid(v.inventoryItem?.id) } })

export const shopify: Conector = {
  plataforma: 'shopify',
  variaveis: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'],
  autorizacao({ estado, retorno, dados }) {
    const digitado = (dados?.loja ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), loja = digitado.includes('.') ? digitado : `${digitado}.myshopify.com`
    // O endereço vira parte do site para onde a pessoa é levada: só vale o domínio da própria Shopify.
    if (!DOMINIO.test(loja)) throw new ErroCanal('Informe o endereço da loja que termina em .myshopify.com.')
    return `https://${loja}/admin/oauth/authorize?${new URLSearchParams({ client_id: variavel('SHOPIFY_CLIENT_ID'), scope: ESCOPOS.join(','), redirect_uri: retorno, state: estado })}`
  },
  async autorizar({ parametros }) {
    const loja = parametros.get('shop') ?? '', segredo = variavel('SHOPIFY_CLIENT_SECRET')
    const mensagem = [...parametros].filter(([k]) => k !== 'hmac').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&')
    if (!DOMINIO.test(loja) || !mesmaAssinatura(createHmac('sha256', segredo).update(mensagem).digest('hex'), parametros.get('hmac'))) throw new ErroCanal('A volta da Shopify não confere. Comece de novo em Lojas.')
    const { dados } = await chamarCanal({ canal: NOME, url: `https://${loja}/admin/oauth/access_token`, metodo: 'POST', json: { client_id: variavel('SHOPIFY_CLIENT_ID'), client_secret: segredo, code: parametros.get('code') ?? '', expiring: '1' } })
    const novo = lerToken(dados), dadas = String(dados.scope ?? '').split(',')
    // Quem pode alterar também pode ler: a Shopify devolve só a permissão maior.
    const falta = ESCOPOS.filter(e => !dadas.includes(e) && !dadas.includes(e.replace(/^read_/, 'write_')))
    if (falta.length) throw new ErroCanal(`Faltou autorizar na Shopify: ${falta.join(', ')}. Conecte de novo e aceite todas as permissões.`)
    const { shop } = await consultar({ conta: loja, credenciais: novo.credenciais }, '{ shop { name currencyCode } }')
    if (shop?.currencyCode !== 'BRL') throw new ErroCanal(`Esta loja vende em ${shop?.currencyCode}. O Otto só recebe pedidos em reais.`)
    return { ...novo, conta: loja, nome: String(shop.name || NOME) }
  },
  renovar: a => renovando(NOME, async () => lerToken((await chamarCanal({ canal: NOME, url: `https://${a.conta}/admin/oauth/access_token`, metodo: 'POST', cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' },
    corpo: String(new URLSearchParams({ client_id: variavel('SHOPIFY_CLIENT_ID'), client_secret: variavel('SHOPIFY_CLIENT_SECRET'), grant_type: 'refresh_token', refresh_token: a.credenciais.refresh_token ?? '' })) })).dados)),
  async aoConectar(a, uri) {
    const { webhookSubscriptions: atuais } = await consultar(a, '{ webhookSubscriptions(first: 100) { nodes { topic uri } } }')
    // Só o número do pedido ou do produto: o resto é buscado depois, e os dados do comprador não passam pelo aviso.
    for (const topic of AVISOS) if (!(atuais.nodes as J[]).some(w => w.topic === topic && w.uri === uri)) await consultar(a, 'mutation($topic: WebhookSubscriptionTopic!, $w: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $w) { userErrors { message } } }', { topic, w: { uri, format: 'JSON', includeFields: ['id'] } })
  },
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = [], query = `updated_at:>='${de.toISOString()}' updated_at:<='${ate.toISOString()}'`
    let cursor: string | null = null
    for (let i = 0; i < 20; i++) {
      const { orders }: J = await consultar(a, 'query($query: String!, $cursor: String) { orders(first: 250, after: $cursor, query: $query, sortKey: UPDATED_AT) { nodes { id } pageInfo { hasNextPage endCursor } } }', { query, cursor })
      ids.push(...(orders.nodes as J[]).map(o => doGid(o.id)))
      if (!orders.pageInfo.hasNextPage) return { ids, truncado: false }
      cursor = orders.pageInfo.endCursor
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = (await consultar(a, PEDIDO, { id: gid('Order', id) }))?.order
    if (!p) return null
    const linhas = [...p.lineItems.nodes] as J[]
    for (let pagina = p.lineItems.pageInfo; pagina.hasNextPage;) { const r = (await consultar(a, PEDIDO, { id: p.id, cursor: pagina.endCursor })).order.lineItems; linhas.push(...r.nodes); pagina = r.pageInfo }
    const sit = situacao(p), encerrado = sit === 'cancelado' || sit === 'devolvido'
    // O que vale é o pedido como está agora (item trocado ou retirado antes do envio); desfeito, mostra como era.
    const itens = linhas.map(i => ({ externo_id: doGid(i.product?.id), variacao_id: doGid(i.variant?.id), sku: textoOuNulo(i.sku), titulo: String(i.name || 'Item'), quantidade: Number(encerrado ? i.quantity : i.currentQuantity), valor_unitario: dinheiro(i.originalUnitPriceSet), desconto: 0 })).filter(i => i.quantidade > 0)
    const soma = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0)), total = dinheiro(encerrado ? p.originalTotalPriceSet : p.currentTotalPriceSet)
    const valores = fecharTotal(soma, Math.max(0, reais(soma - dinheiro(encerrado ? p.subtotalPriceSet : p.currentSubtotalPriceSet))), dinheiro(encerrado ? p.totalShippingPriceSet : p.currentShippingPriceSet), total)
    const campos = [...(p.localizedFields?.nodes ?? []), ...(p.customAttributes ?? [])] as J[]
    const documento = textoOuNulo(digitos((campos.find(c => /^TAX_CREDENTIAL_BR$/.test(c.key)) ?? campos.find(c => /^SHIPPING_CREDENTIAL_BR$/.test(c.key)) ?? campos.find(c => /cpf|cnpj/i.test(c.key)))?.value))
    const entrega = lerEndereco(p.shippingAddress), cobranca = lerEndereco(p.billingAddress), rastreio = (p.fulfillments as J[]).filter(f => f.status === 'SUCCESS').map(f => f.trackingInfo?.[0]).find(Boolean), casa = entrega ?? cobranca
    return { externo_id: doGid(p.id), numero: String(p.name).replace(/^#/, ''), situacao: sit, pedido_em: new Date(p.createdAt).toISOString(),
      comprador: { nome: p.billingAddress?.company || p.billingAddress?.name || p.shippingAddress?.name || p.email || 'Comprador da loja', documento, email: textoOuNulo(p.email), telefone: textoOuNulo(digitos(p.phone || p.shippingAddress?.phone || p.billingAddress?.phone)), endereco: cobranca?.cidade && cobranca.uf ? cobranca : entrega },
      entrega, itens, ...valores, total,
      aviso: [p.test ? 'Este é um pedido de teste da Shopify.' : '', p.displayFinancialStatus === 'PARTIALLY_REFUNDED' ? 'Parte do pagamento foi devolvida ao comprador na Shopify. Confira a venda.' : '',
        casa && (!casa.bairro || casa.numero === 'SN') ? 'Confira o endereço: a Shopify não informou o bairro ou o número em separado.' : ''].filter(Boolean).join(' ') || null,
      envio: { id: null, transportadora: textoOuNulo(rastreio?.company ?? p.shippingLine?.title), rastreio: textoOuNulo(rastreio?.number), link: textoOuNulo(rastreio?.url), pelo_canal: false, estoque_do_canal: false }, taxas: null }
  },
  async listarAnuncios(a, cursor) {
    const { productVariants: r } = await consultar(a, `query($cursor: String) { productVariants(first: 100, after: $cursor) { nodes { ${VARIACAO} } pageInfo { hasNextPage endCursor } } }`, { cursor })
    return { anuncios: (r.nodes as J[]).map(anuncioDe), proximo: r.pageInfo.hasNextPage ? String(r.pageInfo.endCursor) : null }
  },
  async lerAnuncio(a, id) {
    const variacoes: J[] = []
    for (let cursor: string | null = null; ;) {
      const p: J = (await consultar(a, `query($id: ID!, $cursor: String) { product(id: $id) { variants(first: 100, after: $cursor) { nodes { ${VARIACAO} } pageInfo { hasNextPage endCursor } } } }`, { id: gid('Product', id), cursor }))?.product
      variacoes.push(...(p?.variants.nodes ?? []))
      if (!p?.variants.pageInfo.hasNextPage) return variacoes.map(anuncioDe)
      cursor = p.variants.pageInfo.endCursor
    }
  },
  async enviarEstoque(a, ref, quantidade) {
    const id = gid('InventoryItem', ref.dados.item)
    const { inventoryItem: item } = await consultar(a, 'query($id: ID!) { inventoryItem(id: $id) { tracked inventoryLevels(first: 50) { nodes { location { id isActive isFulfillmentService fulfillsOnlineOrders } } } } }', { id })
    if (!item) throw new ErroCanal('Este produto não existe mais na Shopify.')
    if (!item.tracked) await consultar(a, 'mutation($id: ID!) { inventoryItemUpdate(id: $id, input: { tracked: true }) { userErrors { message } } }', { id })
    // O estoque do ERP é um só: vai todo para o primeiro local que atende a loja virtual e zera nos outros que também atendem.
    // Local que só atende loja física ou é de um serviço de terceiros não é alterado.
    const locais = ((item.inventoryLevels.nodes as J[]).map(n => n.location)).filter(l => l.isActive && l.fulfillsOnlineOrders && !l.isFulfillmentService)
    if (!locais.length) throw new ErroCanal('Este produto não está em nenhum local que atende a loja virtual. Na Shopify, marque um local de estoque no produto.')
    const quantities = locais.map((l, i) => ({ inventoryItemId: id, locationId: l.id, quantity: i === 0 ? quantidade : 0, changeFromQuantity: null }))
    await consultar(a, 'mutation($input: InventorySetQuantitiesInput!, $chave: String!) { inventorySetQuantities(input: $input) @idempotent(key: $chave) { userErrors { message } } }', { input: { name: 'available', reason: 'correction', quantities }, chave: randomUUID() })
  },
  async enviarPreco(a, ref, preco) {
    await consultar(a, 'mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { message } } }',
      { productId: gid('Product', ref.externo_id), variants: [{ id: gid('ProductVariant', ref.variacao_id), price: preco.toFixed(2) }] })
  },
  async enviarNota(a, pedido, nota) {
    // A Shopify não tem campo próprio de nota fiscal: os dados ficam nos metacampos do pedido, que a loja e outros aplicativos leem.
    const metafields = [['chave', nota.chave], ['numero', nota.numero], ['serie', nota.serie], ['emitida_em', nota.emitida_em]].map(([key, value]) => ({ ownerId: gid('Order', pedido.externo_id), namespace: 'nota_fiscal', key, type: 'single_line_text_field', value }))
    await consultar(a, 'mutation($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { userErrors { message } } }', { metafields })
    return 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    const { order } = await consultar(a, 'query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 50) { nodes { id status supportedActions { action } } } } }', { id: gid('Order', pedido.externo_id) })
    const ordens = (order?.fulfillmentOrders.nodes ?? []) as J[], abertas = ordens.filter(o => (o.supportedActions as J[]).some(x => x.action === 'CREATE_FULFILLMENT'))
    if (!abertas.length) return ordens.some(o => ['ON_HOLD', 'SCHEDULED'].includes(o.status)) ? 'aguardar' : 'dispensado'
    // Uma remessa por local de saída: a Shopify não aceita locais diferentes na mesma.
    for (const o of abertas) await consultar(a, 'mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { userErrors { message } } }', { f: { notifyCustomer: true, lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: o.id }],
      ...(envio.rastreio ? { trackingInfo: { number: envio.rastreio, ...(envio.transportadora ? { company: envio.transportadora } : {}), ...(envio.link ? { url: envio.link } : {}) } } : {}) } })
    return 'enviado'
  },
  lerAviso({ cabecalhos, corpo }) {
    if (!mesmaAssinatura(createHmac('sha256', variavel('SHOPIFY_CLIENT_SECRET')).update(corpo).digest('base64'), cabecalhos.get('x-shopify-hmac-sha256'))) return null
    const d = JSON.parse(corpo) as { id?: number; shop_domain?: string; orders_to_redact?: unknown[]; orders_requested?: unknown[] }, conta = cabecalhos.get('x-shopify-shop-domain') || String(d.shop_domain ?? ''), topico = cabecalhos.get('x-shopify-topic') ?? ''
    if (topico === 'app/uninstalled') return [{ conta, assunto: 'desconectado', recurso: 'app' }]
    if (topico === 'shop/redact') return [{ conta, assunto: 'apagar_loja', pedidos: [] }]
    if (topico === 'customers/redact') return [{ conta, assunto: 'apagar_comprador', pedidos: (d.orders_to_redact ?? []).map(String) }]
    if (topico === 'customers/data_request') return [{ conta, assunto: 'copia_comprador', pedidos: (d.orders_requested ?? []).map(String) }]
    const assunto: 'pedido' | 'anuncio' | null = topico.startsWith('orders/') ? 'pedido' : topico.startsWith('products/') ? 'anuncio' : null
    return assunto && d.id ? [{ conta, assunto, recurso: String(d.id) }] : []
  },
}
