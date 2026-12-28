// Nuvemshop: loja própria do cliente. API 2025-03 (dev.nuvemshop.com.br). O token não vence.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { chamarCanal, digitos, reais, textoOuNulo, uf, variavel } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type Conector, type EnderecoCanal } from './tipos'

const NOME = 'Nuvemshop', API = 'https://api.nuvemshop.com.br/2025-03'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any

const chamar = async (a: Acesso, caminho: string, extra: { metodo?: string; json?: unknown; vazioEm404?: boolean } = {}) =>
  (await chamarCanal({ canal: NOME, url: `${API}/${a.conta}${caminho}`, cabecalhos: { authorization: `Bearer ${a.credenciais.access_token}` }, ...extra })).dados as J
const EVENTOS = ['order/created', 'order/updated', 'order/paid', 'order/cancelled', 'order/fulfilled', 'order/edited', 'product/created', 'product/updated', 'product/deleted', 'app/uninstalled']
const texto = (v: J) => (v && typeof v === 'object' ? v.pt ?? v['pt-BR'] ?? Object.values(v)[0] : v) as string | undefined

function endereco(e: J, nome?: string | null, documento?: string | null): EnderecoCanal | null {
  if (!e?.address) return null
  return { destinatario: e.name || nome || '', documento: digitos(documento), telefone: digitos(e.phone), cep: digitos(e.zipcode), logradouro: e.address, numero: String(e.number || 'SN'),
    complemento: e.floor || '', bairro: e.locality || '', cidade: e.city || '', uf: uf(e.province) }
}
function situacao(p: J, envios: J[]): SituacaoPedidoCanal {
  if (p.status === 'cancelled' || p.payment_status === 'voided') return 'cancelado'
  if (p.payment_status === 'refunded') return 'devolvido'
  if (!['paid', 'partially_refunded'].includes(p.payment_status)) return 'aguardando_pagamento'
  const todos = (s: string[]) => envios.length > 0 && envios.every(f => s.includes(String(f.status).toUpperCase()))
  if (p.shipping_status === 'delivered' || todos(['DELIVERED'])) return 'entregue'
  if (p.shipping_status === 'shipped' || todos(['DISPATCHED', 'DELIVERED'])) return 'enviado'
  return 'pago'
}
const enviosDo = async (a: Acesso, id: string): Promise<J[]> => (await chamar(a, `/orders/${id}/fulfillment-orders`, { vazioEm404: true })) ?? []

const vazio = (v: J) => v === null || v === undefined || v === ''
/** O estoque de uma variação: soma dos centros de distribuição; vazio em algum deles é estoque infinito. */
function estoqueDe(v: J): number | null {
  const niveis = v.inventory_levels as J[] | undefined
  if (!niveis?.length) return vazio(v.stock) ? null : Number(v.stock)
  return niveis.some(n => vazio(n.stock)) ? null : niveis.reduce((s, n) => s + Number(n.stock), 0)
}
const anunciosDo = (p: J): AnuncioCanal[] => (p.variants ?? []).map((v: J) => {
  const valores = (v.values ?? []).map(texto).filter(Boolean).join(' / ')
  return { externo_id: String(p.id), variacao_id: String(v.id), titulo: `${texto(p.name) ?? 'Produto'}${valores ? ` - ${valores}` : ''}`, sku: textoOuNulo(v.sku), situacao: p.published === false || p.visibility === 'hidden' ? 'pausado' : 'ativo',
    link: textoOuNulo(p.canonical_url), estoque: estoqueDe(v), preco: v.promotional_price ? reais(v.promotional_price) : v.price ? reais(v.price) : null, estoque_do_canal: false,
    dados: { locais: (v.inventory_levels ?? []).map((n: J) => n.location_id).filter(Boolean).join(','), ...(Number(v.promotional_price) ? { promocao: '1' } : {}) } }
})

export const nuvemshop: Conector = {
  plataforma: 'nuvemshop',
  variaveis: ['NUVEMSHOP_APP_ID', 'NUVEMSHOP_APP_SECRET'],
  autorizacao: ({ estado }) => `https://www.nuvemshop.com.br/apps/${variavel('NUVEMSHOP_APP_ID')}/authorize?state=${encodeURIComponent(estado)}`,
  async autorizar({ parametros }) {
    const { dados } = await chamarCanal({ canal: NOME, url: 'https://www.tiendanube.com/apps/authorize/token', metodo: 'POST',
      json: { client_id: variavel('NUVEMSHOP_APP_ID'), client_secret: variavel('NUVEMSHOP_APP_SECRET'), grant_type: 'authorization_code', code: parametros.get('code') ?? '' } })
    if (!dados?.access_token || !dados.user_id) throw new ErroCanal(`A Nuvemshop não autorizou: ${dados?.error_description ?? 'tente conectar de novo'}.`)
    const acesso = { conta: String(dados.user_id), credenciais: { access_token: String(dados.access_token) } }
    const loja = await chamar(acesso, '/store')
    return { ...acesso, expiraEm: null, nome: texto(loja?.name) ?? NOME }
  },
  async aoConectar(a, enderecoAvisos) {
    const atuais = ((await chamar(a, '/webhooks?per_page=200', { vazioEm404: true })) ?? []) as J[]
    for (const event of EVENTOS) if (!atuais.some(w => w.event === event && w.url === enderecoAvisos)) await chamar(a, '/webhooks', { metodo: 'POST', json: { event, url: enderecoAvisos } })
  },
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    // Até 20 páginas de 200 por vez; a API não passa de 10.000 resultados.
    for (let page = 1; page <= 20; page++) {
      const q = new URLSearchParams({ updated_at_min: de.toISOString(), updated_at_max: ate.toISOString(), per_page: '200', page: String(page), fields: 'id' })
      const pagina = ((await chamar(a, `/orders?${q}`, { vazioEm404: true })) ?? []) as J[]
      ids.push(...pagina.map(p => String(p.id)))
      if (pagina.length < 200) return { ids, truncado: false }
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = await chamar(a, `/orders/${encodeURIComponent(id)}?aggregates=fulfillment_orders`, { vazioEm404: true })
    if (!p) return null
    const envios = ([p.fulfillment_orders, p.fulfillments].find(x => Array.isArray(x) && x.length && typeof x[0] === 'object') ?? []) as J[], envio = envios[0]
    const itens = (p.products as J[]).map(i => ({ externo_id: String(i.product_id), variacao_id: String(i.variant_id ?? ''), sku: textoOuNulo(i.sku), titulo: String(texto(i.name) ?? 'Item'), quantidade: Number(i.quantity), valor_unitario: reais(i.price), desconto: 0 }))
    const soma = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0)), total = reais(p.total)
    let desconto = reais(p.discount), frete = reais(total + desconto - soma)
    // Total menor que itens menos desconto: houve outro abatimento (ex.: desconto do meio de pagamento).
    if (frete < 0) { desconto = reais(desconto - frete); frete = 0 }
    const nome = p.contact_name || p.billing_name || p.customer?.name || '', documento = textoOuNulo(digitos(p.contact_identification || p.customer?.identification))
    const cobranca = endereco({ name: p.billing_name, phone: p.billing_phone, zipcode: p.billing_zipcode, address: p.billing_address, number: p.billing_number, floor: p.billing_floor, locality: p.billing_locality, city: p.billing_city, province: p.billing_province }, nome, documento)
    const entrega = p.shipping_address?.address ? endereco(p.shipping_address, nome, null) : null
    return { externo_id: String(p.id), numero: String(p.number ?? p.id), situacao: situacao(p, envios), pedido_em: new Date(p.created_at).toISOString(),
      comprador: { nome: p.billing_business_name || nome, documento, email: textoOuNulo(p.contact_email), telefone: textoOuNulo(digitos(p.contact_phone)), inscricao_estadual: textoOuNulo(p.billing_state_registration), endereco: cobranca?.cidade && cobranca.uf ? cobranca : entrega },
      entrega, itens, frete, desconto, total,
      aviso: p.payment_status === 'partially_refunded' ? 'Parte do pagamento foi devolvida ao comprador na Nuvemshop. Confira a venda.' : null,
      envio: { id: envio ? String(envio.id) : null, transportadora: textoOuNulo(envio?.shipping?.carrier?.name ?? texto(p.shipping_option)), rastreio: textoOuNulo(envio?.tracking_info?.code ?? p.shipping_tracking_number), link: textoOuNulo(envio?.tracking_info?.url ?? p.shipping_tracking_url), pelo_canal: false, estoque_do_canal: false },
      taxas: null }
  },
  async listarAnuncios(a, cursor) {
    const page = Number(cursor ?? 1), produtos = ((await chamar(a, `/products?page=${page}&per_page=100`, { vazioEm404: true })) ?? []) as J[]
    return { anuncios: produtos.flatMap(anunciosDo), proximo: produtos.length === 100 ? String(page + 1) : null }
  },
  async lerAnuncio(a, id) {
    const p = await chamar(a, `/products/${encodeURIComponent(id)}`, { vazioEm404: true })
    return p ? anunciosDo(p) : []
  },
  async enviarEstoque(a, ref, quantidade) {
    // O estoque do ERP é um só: vai todo para o primeiro centro de distribuição e zera nos outros.
    const locais = (ref.dados.locais ?? '').split(',').filter(Boolean)
    const inventory_levels = locais.length > 1 ? locais.map((location_id, i) => ({ location_id, stock: i === 0 ? quantidade : 0 })) : [{ stock: quantidade }]
    await chamar(a, `/products/${ref.externo_id}/variants`, { metodo: 'PATCH', json: [{ id: Number(ref.variacao_id), inventory_levels }] })
  },
  async enviarPreco(a, ref, preco) {
    // Com preço promocional, é ele que o comprador paga; o preço cheio fica como está.
    await chamar(a, `/products/${ref.externo_id}/variants`, { metodo: 'PATCH', json: [{ id: Number(ref.variacao_id), ...(ref.dados.promocao ? { promotional_price: preco.toFixed(2) } : { price: preco.toFixed(2) }) }] })
  },
  async enviarNota(a, pedido, nota) {
    const link = `https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&nfe=${nota.chave}`
    const [atual] = ((await chamar(a, `/metafields/orders?per_page=1&owner_id=${pedido.externo_id}&namespace=nfe&key=list&fields=id,value`, { vazioEm404: true })) ?? []) as J[]
    let lista: J[] = []
    try { const v = typeof atual?.value === 'string' ? JSON.parse(atual.value) : atual?.value; if (Array.isArray(v)) lista = v } catch { /* valor antigo ilegível: a lista recomeça */ }
    if (lista.some(n => n.key === nota.chave)) return 'enviada'
    const value = JSON.stringify([...lista, { key: nota.chave, link, ...(pedido.envio.id ? { fulfillment_order_id: pedido.envio.id } : {}) }])
    if (atual) await chamar(a, `/metafields/${atual.id}`, { metodo: 'PUT', json: { value } })
    else await chamar(a, '/metafields', { metodo: 'POST', json: { namespace: 'nfe', key: 'list', value, description: 'Lista de NFes', owner_resource: 'Order', owner_id: Number(pedido.externo_id) } })
    return 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    const abertos = (await enviosDo(a, pedido.externo_id)).filter(f => !['DISPATCHED', 'DELIVERED', 'CANCELLED'].includes(String(f.status).toUpperCase()) && f.shipping?.type !== 'pickup')
    if (!abertos.length) return 'dispensado'
    for (const f of abertos) await chamar(a, `/orders/${pedido.externo_id}/fulfillment-orders/${f.id}`, { metodo: 'PATCH', json: { status: 'DISPATCHED',
      ...(envio.rastreio ? { tracking_info: { code: envio.rastreio, ...(envio.link ? { url: envio.link } : {}), notify_customer: true } } : {}) } })
    return 'enviado'
  },
  async publicar(a, produto) {
    const nomes = produto.variacoes[0].atributos.map(x => x.nome).slice(0, 3)
    const medida = (v: number | null) => (v ? String(v) : undefined)
    const criado = await chamar(a, '/products', { metodo: 'POST', json: { name: { pt: produto.nome }, description: { pt: produto.descricao }, published: true, images: produto.fotos.slice(0, 9).map(src => ({ src })), attributes: nomes.map(pt => ({ pt })),
      variants: produto.variacoes.map(v => ({ price: v.preco.toFixed(2), ...(v.estoque !== null ? { stock: v.estoque } : {}), sku: v.sku || undefined, barcode: v.codigo_barras ?? undefined, weight: medida(v.peso), width: medida(v.largura), height: medida(v.altura), depth: medida(v.profundidade),
        values: nomes.map(n => ({ pt: v.atributos.find(x => x.nome === n)?.valor ?? '-' })) })) } })
    return anunciosDo(criado)
  },
  lerAviso({ cabecalhos, corpo }) {
    const certa = Buffer.from(createHmac('sha256', variavel('NUVEMSHOP_APP_SECRET')).update(corpo).digest('hex')), veio = Buffer.from(cabecalhos.get('x-linkedstore-hmac-sha256') ?? '')
    if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return null
    const d = JSON.parse(corpo) as { store_id?: number; event?: string; id?: number; orders_to_redact?: unknown[]; orders_requested?: unknown[] }, conta = String(d.store_id ?? ''), evento = String(d.event ?? '')
    if (evento === 'app/uninstalled') return [{ conta, assunto: 'desconectado', recurso: 'app' }]
    // Avisos de privacidade: chegam sem o nome do evento, e o conteúdo diz qual é.
    const ids = (v: unknown[]) => v.map(String)
    if (evento === 'customers/redact' || Array.isArray(d.orders_to_redact)) return [{ conta, assunto: 'apagar_comprador', pedidos: ids(d.orders_to_redact ?? []) }]
    if (evento === 'customers/data_request' || Array.isArray(d.orders_requested)) return [{ conta, assunto: 'copia_comprador', pedidos: ids(d.orders_requested ?? []) }]
    if (evento === 'store/redact' || (!evento && Object.keys(d).join() === 'store_id')) return [{ conta, assunto: 'apagar_loja', pedidos: [] }]
    if (!d.id) return []
    const assunto: 'pedido' | 'anuncio' | null = evento.startsWith('order/') ? 'pedido' : evento.startsWith('product/') ? 'anuncio' : null
    return assunto ? [{ conta, assunto, recurso: String(d.id) }] : []
  },
}
