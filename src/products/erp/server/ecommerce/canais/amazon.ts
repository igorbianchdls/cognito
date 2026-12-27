// Amazon (Selling Partner API, loja do Brasil). Não manda avisos: os pedidos são buscados de tempos em tempos.
import { createHash } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { chamarCanal, digitos, dividir, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type AnuncioRef, type Conector, type EnderecoCanal, type Renovacao } from './tipos'

const NOME = 'Amazon', API = 'https://sellingpartnerapi-na.amazon.com', BRASIL = 'A2Q3Y263D00KWC', LOJA = `marketplaceIds=${BRASIL}`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any

const chamar = async (a: Acesso, caminho: string, extra: { metodo?: string; json?: unknown; vazioEm404?: boolean } = {}) =>
  (await chamarCanal({ canal: NOME, url: `${API}${caminho}`, cabecalhos: { 'x-amz-access-token': a.credenciais.access_token }, tokenInvalido: /access token.*(expired|invalid)|token.*(expired|revoked)/i, ...extra })).dados as J
async function token(campos: Record<string, string>, atual?: string): Promise<Renovacao> {
  const { dados } = await chamarCanal({ canal: NOME, url: 'https://api.amazon.com/auth/o2/token', metodo: 'POST', cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' },
    corpo: new URLSearchParams({ client_id: variavel('AMAZON_LWA_CLIENT_ID'), client_secret: variavel('AMAZON_LWA_CLIENT_SECRET'), ...campos }).toString() })
  if (!dados?.access_token) throw new ErroCanal('A Amazon não autorizou. Tente conectar de novo.')
  return { credenciais: { access_token: String(dados.access_token), refresh_token: String(dados.refresh_token ?? atual ?? '') }, expiraEm: venceEm(dados.expires_in, 3600) }
}

// ---------------------------------------------------------------- pedidos

const valor = (m: J) => Number(m?.amount ?? m?.currencyAmount) || 0
const parte = (i: J, ...tipos: string[]) => ((i.proceeds?.breakdowns ?? []) as J[]).filter(b => tipos.includes(b.type)).reduce((s, b) => s + valor(b.subtotal), 0)
function endereco(e: J): EnderecoCanal | null {
  const x = e?.extendedFields ?? {}, logradouro = x.streetName || e?.addressLine1
  if (!logradouro || !e.city) return null
  // Sem os campos separados, a Amazon manda "Rua, número" e o bairro nas linhas seguintes.
  const [rua, numero] = x.streetName ? [x.streetName, x.streetNumber] : String(e.addressLine1).split(/,\s*(?=\d|s\/?n)/i)
  return { destinatario: e.name ?? '', telefone: digitos(e.phone), cep: digitos(e.postalCode), logradouro: rua, numero: String(numero || 'SN'), complemento: x.complement ?? (x.streetName ? '' : e.addressLine2 ?? ''), bairro: x.neighborhood ?? e.districtOrCounty ?? e.addressLine3 ?? '', cidade: e.city, uf: uf(e.stateOrRegion) }
}
function situacao(p: J): SituacaoPedidoCanal {
  const s = p.fulfillment?.fulfillmentStatus, pacotes = (p.packages ?? []) as J[]
  if (s === 'CANCELLED' || s === 'UNFULFILLABLE') return 'cancelado'
  if (s === 'SHIPPED') return pacotes.length && pacotes.every(x => x.packageStatus?.status === 'DELIVERED') ? 'entregue' : 'enviado'
  return s === 'UNSHIPPED' || s === 'PARTIALLY_SHIPPED' ? 'pago' : 'aguardando_pagamento'
}
/** Entrega feita pela Amazon a partir do endereço do vendedor (DBA, também chamada Easy Ship). */
const pelaAmazon = (p: J) => (p.programs ?? []).some((x: string) => ['DELIVERY_BY_AMAZON', 'AMAZON_EASY_SHIP'].includes(x))

// ---------------------------------------------------------------- anúncios

function anuncioDo(i: J): AnuncioCanal[] {
  const r = (i.summaries ?? [])[0], ligacoes = (i.relationships ?? []).flatMap((x: J) => x.relationships ?? []) as J[]
  // Produto "pai" só agrupa variações: não é vendido.
  if (!r || ligacoes.some(x => x.type === 'VARIATION' && x.childSkus?.length)) return []
  const estoques = (i.fulfillmentAvailability ?? []) as J[], proprio = estoques.find(x => x.fulfillmentChannelCode === 'DEFAULT'), oferta = (i.offers ?? []).find((o: J) => o.offerType === 'B2C')
  return [{ externo_id: String(i.sku), variacao_id: '', titulo: r.itemName ?? i.sku, sku: String(i.sku), situacao: (r.status ?? []).includes('BUYABLE') ? 'ativo' : 'pausado', link: r.asin ? `https://www.amazon.com.br/dp/${r.asin}` : null,
    estoque: proprio ? Number(proprio.quantity ?? 0) : null, preco: oferta ? reais(oferta.price?.amount) : null, estoque_do_canal: estoques.length > 0 && !proprio, dados: { tipo: String(r.productType ?? 'PRODUCT') } }]
}
const DADOS = 'summaries,offers,fulfillmentAvailability,relationships'
async function alterar(a: Acesso, ref: AnuncioRef, path: string, value: J) {
  const r = await chamar(a, `/listings/2021-08-01/items/${a.conta}/${encodeURIComponent(ref.externo_id)}?${LOJA}&issueLocale=pt_BR`, { metodo: 'PATCH', json: { productType: ref.dados.tipo || 'PRODUCT', patches: [{ op: 'merge', path, value: [value] }] } })
  if (r?.status === 'INVALID') throw new ErroCanal(`A Amazon recusou: ${(r.issues ?? []).filter((x: J) => x.severity === 'ERROR').map((x: J) => x.message).join(' ').slice(0, 400) || 'motivo não informado'}`)
}

export const amazon: Conector = {
  plataforma: 'amazon',
  variaveis: ['AMAZON_SP_APP_ID', 'AMAZON_LWA_CLIENT_ID', 'AMAZON_LWA_CLIENT_SECRET'],
  // AMAZON_SP_RASCUNHO=1 enquanto o aplicativo ainda não foi publicado na Amazon.
  autorizacao: ({ estado }) => `https://sellercentral.amazon.com.br/apps/authorize/consent?${new URLSearchParams({ application_id: variavel('AMAZON_SP_APP_ID'), state: estado, ...(process.env.AMAZON_SP_RASCUNHO === '1' ? { version: 'beta' } : {}) })}`,
  async autorizar({ parametros, retorno }) {
    const conta = parametros.get('selling_partner_id') ?? ''
    if (!conta) throw new ErroCanal('A Amazon não informou qual é a loja. Comece de novo em Lojas.')
    const r = await token({ grant_type: 'authorization_code', code: parametros.get('spapi_oauth_code') ?? '', redirect_uri: retorno })
    const lojas = ((await chamar({ conta, credenciais: r.credenciais }, '/sellers/v1/marketplaceParticipations'))?.payload ?? []) as J[], brasil = lojas.find(l => l.marketplace?.id === BRASIL)
    if (!brasil?.participation?.isParticipating) throw new ErroCanal('Esta conta não vende na Amazon do Brasil.')
    return { ...r, conta, nome: brasil.storeName || NOME }
  },
  renovar: a => renovando(NOME, () => token({ grant_type: 'refresh_token', refresh_token: a.credenciais.refresh_token ?? '' }, a.credenciais.refresh_token)),
  // A busca de pedidos da Amazon aceita cerca de uma chamada a cada 3 minutos.
  buscaMin: 5,
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    // A Amazon não aceita os últimos 2 minutos; a próxima busca volta 5 minutos e pega o que faltou.
    const fim = new Date(Math.min(ate.getTime(), Date.now() - 2 * 60_000)), base = { marketplaceIds: BRASIL, lastUpdatedAfter: de.toISOString(), lastUpdatedBefore: fim.toISOString(), maxResultsPerPage: '100' }
    let proximo: string | undefined
    for (let i = 0; i < 5; i++) {
      const r = await chamar(a, `/orders/2026-01-01/orders?${new URLSearchParams({ ...base, ...(proximo ? { paginationToken: proximo } : {}) })}`)
      ids.push(...((r?.orders ?? []) as J[]).map(o => String(o.orderId)))
      proximo = r?.pagination?.nextToken
      if (!proximo) return { ids, truncado: false }
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = (await chamar(a, `/orders/2026-01-01/orders/${encodeURIComponent(id)}?includedData=BUYER,RECIPIENT,PROCEEDS,FULFILLMENT,PACKAGES,TAX`, { vazioEm404: true }))?.order as J
    if (!p) return null
    const s = situacao(p), vendidos = (p.orderItems as J[]).filter(i => Number(i.quantityOrdered) > 0)
    const itens = vendidos.map(i => {
      const quantidade = Number(i.quantityOrdered), subtotal = parte(i, 'ITEM') || valor(i.product?.price?.unitPrice) * quantidade, sku = String(i.product?.sellerSku ?? i.product?.asin ?? i.orderItemId)
      return { externo_id: sku, variacao_id: '', sku, titulo: String(i.product?.title ?? sku), quantidade, ...dividir(subtotal, quantidade) }
    })
    const somar = (...t: string[]) => reais(vendidos.reduce((x, i) => x + parte(i, ...t), 0)), acrescimo = somar('GIFT_WRAP', 'COD_FEE', 'OTHER'), frete = reais(somar('SHIPPING') + acrescimo), desconto = reais(Math.abs(somar('DISCOUNT')))
    const total = reais(itens.reduce((x, i) => x + i.quantidade * i.valor_unitario - i.desconto, 0) + frete - desconto)
    const fiscal = ((p.tax?.taxRegistrations ?? []) as J[]).find(x => x.entityType === 'BUYER' && ['CPF', 'CNPJ'].includes(x.taxRegistrationType)), entrega = endereco(p.recipient?.deliveryAddress), pacote = p.packages?.[0], nota = p.tax?.taxInvoicing?.invoiceStatus
    return { externo_id: String(p.orderId), numero: String(p.orderId), situacao: s, pedido_em: new Date(p.createdTime).toISOString(),
      comprador: { nome: fiscal?.legalName || p.buyer?.buyerCompanyName || p.buyer?.buyerName || entrega?.destinatario || 'Comprador da Amazon', documento: textoOuNulo(fiscal?.taxRegistrationNumber), email: textoOuNulo(p.buyer?.buyerEmail), telefone: textoOuNulo(entrega?.telefone), endereco: endereco(fiscal?.taxRegistrationAddress) ?? entrega },
      entrega, itens, frete, acrescimo, desconto, total,
      aviso: nota === 'ERRORED' ? 'A Amazon recusou a nota fiscal deste pedido. Confira a nota e use Enviar nota de novo.' : null,
      envio: { id: pacote?.packageReferenceId ?? null, transportadora: textoOuNulo(pacote?.carrier), rastreio: textoOuNulo(pacote?.trackingNumber), link: null, pelo_canal: pelaAmazon(p), estoque_do_canal: p.fulfillment?.fulfilledBy === 'AMAZON',
        extra: { itens: JSON.stringify(vendidos.map(i => ({ orderItemId: i.orderItemId, quantity: Number(i.quantityOrdered) }))) } },
      taxas: null }
  },
  async lerTaxas(a, pedido) {
    const linhas: J[] = []
    let proximo: string | undefined
    for (let i = 0; i < 5; i++) {
      const r = await chamar(a, `/finances/2024-06-19/transactions?${new URLSearchParams({ relatedIdentifierName: 'ORDER_ID', relatedIdentifierValue: pedido.externo_id, ...(proximo ? { nextToken: proximo } : {}) })}`), d = r?.payload ?? r
      linhas.push(...(d?.transactions ?? []))
      proximo = d?.nextToken
      if (!proximo) break
    }
    // O lançamento adiado e depois liberado aparece duas vezes: vale só o liberado.
    const validas = linhas.filter(t => t.transactionStatus !== 'DEFERRED_RELEASED')
    if (!validas.length) return null
    const liquido = reais(validas.reduce((s, t) => s + valor(t.totalAmount), 0)), liberadas = validas.every(t => t.transactionStatus === 'RELEASED')
    const maturidade = validas.flatMap(t => t.contexts ?? []).map((c: J) => c.maturityDate).find(Boolean) as string | undefined, dia = liberadas ? validas.map(t => String(t.postedDate)).sort().at(-1) : maturidade
    return { comissao: reais(pedido.total - liquido), frete: 0, outros: 0, liberado_em: dia ? dia.slice(0, 10) : null }
  },
  async listarAnuncios(a, cursor) {
    // A busca para em 1.000 produtos: depois disso, recomeça a partir da data do último.
    const c = (cursor ? JSON.parse(cursor) : { n: 0 }) as { token?: string; desde?: string; ultimo?: string; n: number }
    const q = new URLSearchParams({ marketplaceIds: BRASIL, includedData: DADOS, pageSize: '20', sortBy: 'createdDate', sortOrder: 'ASC', issueLocale: 'pt_BR', ...(c.desde ? { createdAfter: c.desde } : {}), ...(c.token ? { pageToken: c.token } : {}) })
    const r = await chamar(a, `/listings/2021-08-01/items/${a.conta}?${q}`), itens = (r?.items ?? []) as J[], n = c.n + itens.length, ultimo = itens.at(-1)?.summaries?.[0]?.createdDate ?? c.ultimo, seguinte = r?.pagination?.nextToken as string | undefined
    const proximo = seguinte && n < 1000 ? { token: seguinte, desde: c.desde, ultimo, n } : n >= 1000 && ultimo && ultimo !== c.desde ? { desde: ultimo, n: 0 } : null
    return { anuncios: itens.flatMap(anuncioDo), proximo: proximo && JSON.stringify(proximo) }
  },
  enviarEstoque: (a, ref, quantidade) => alterar(a, ref, '/attributes/fulfillment_availability', { fulfillment_channel_code: 'DEFAULT', quantity: quantidade }),
  enviarPreco: (a, ref, preco) => alterar(a, ref, '/attributes/purchasable_offer', { currency: 'BRL', audience: 'ALL', marketplace_id: BRASIL, our_price: [{ schedule: [{ value_with_tax: preco }] }] }),
  async enviarNota(a, pedido, nota) {
    const xml = Buffer.from(nota.xml, 'utf8')
    await chamar(a, `/delivery/2022-07-01/invoice?orderId=${encodeURIComponent(pedido.externo_id)}`, { metodo: 'POST', json: { invoiceContent: xml.toString('base64'), contentMD5Value: createHash('md5').update(xml).digest('base64'), invoiceType: 'Outbound', programType: pedido.envio.pelo_canal ? 'EasyShip' : 'SelfShip', marketplaceId: BRASIL } })
    // O resultado sai depois: se a Amazon recusar, a próxima leitura do pedido avisa.
    return 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    if (pedido.envio.pelo_canal) return 'dispensado'
    if (!envio.rastreio) throw new ErroCanal('A Amazon exige o código de rastreio. Informe em Expedição.')
    await chamar(a, `/orders/v0/orders/${encodeURIComponent(pedido.externo_id)}/shipmentConfirmation`, { metodo: 'POST', json: { marketplaceId: BRASIL, packageDetail: { packageReferenceId: '1', carrierCode: 'Other', carrierName: envio.transportadora || 'Correios', shippingMethod: 'Padrão', trackingNumber: envio.rastreio, shipDate: envio.enviado_em, orderItems: JSON.parse(pedido.envio.extra?.itens ?? '[]') } } })
    return 'enviado'
  },
}
