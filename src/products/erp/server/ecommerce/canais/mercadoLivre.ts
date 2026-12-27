// Mercado Livre (developers.mercadolivre.com.br). Uma compra é um "pacote": vários pedidos com um envio e uma nota só.
// Por isso o pedido do Otto é o pacote, e os valores seguem a regra de 01/01/2027: a nota vale o que o comprador pagou.
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { baixarDoCanal, chamarCanal, digitos, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type AvisoCanal, type Conector, type Credenciais, type EnderecoCanal, type Renovacao } from './tipos'

const NOME = 'Mercado Livre', API = 'https://api.mercadolibre.com', EM_LOTE = 20
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any
type Opcoes = { metodo?: string; json?: unknown; corpo?: BodyInit; cabecalhos?: Record<string, string>; vazioEm404?: boolean }

const pedir = (a: Acesso, caminho: string, { cabecalhos, ...extra }: Opcoes = {}) => chamarCanal({ canal: NOME, url: `${API}${caminho}`, cabecalhos: { authorization: `Bearer ${a.credenciais.access_token}`, ...cabecalhos }, ...extra })
const chamar = async (a: Acesso, caminho: string, extra: Opcoes = {}) => (await pedir(a, caminho, extra)).dados as J
const NOVO = { 'x-format-new': 'true' }, DOMINIO = { 'X-New-Domain': 'true' }

async function token(campos: Record<string, string>): Promise<Renovacao & { conta: string }> {
  const { dados } = await chamarCanal({ canal: NOME, url: `${API}/oauth/token`, metodo: 'POST', cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' },
    corpo: new URLSearchParams({ client_id: variavel('MERCADOLIVRE_APP_ID'), client_secret: variavel('MERCADOLIVRE_APP_SECRET'), ...campos }).toString() })
  if (!dados?.access_token || !dados.refresh_token) throw new ErroCanal('O Mercado Livre não devolveu o acesso completo. No aplicativo, ative o acesso offline.')
  return { credenciais: { access_token: String(dados.access_token), refresh_token: String(dados.refresh_token) }, expiraEm: venceEm(dados.expires_in, 21600), conta: String(dados.user_id ?? '') }
}
/** Vendedor com vários depósitos atualiza o estoque por outro caminho. */
const comPerfil = (c: Credenciais, eu: J): Credenciais => ({ ...c, depositos: (eu?.tags ?? []).includes('warehouse_management') ? '1' : '' })

// ---------------------------------------------------------------- pedidos

/** Os pedidos do pacote. Aceita o id do pedido, "pack-<id>" (como guardamos) ou "envio-<id>" (aviso de envio). */
async function pacoteDe(a: Acesso, id: string): Promise<{ pack: string | null; pedidos: J[]; envio: string | null } | null> {
  let pack: string | null = null
  if (id.startsWith('envio-')) {
    const r = await chamar(a, `/shipments/${id.slice(6)}/orders`, { cabecalhos: DOMINIO, vazioEm404: true })
    const primeiro = (Array.isArray(r) ? r : r?.orders ?? r?.results ?? [])[0], achado = primeiro?.order_id ?? primeiro?.id
    if (!achado) return null
    return pacoteDe(a, String(achado))
  }
  if (id.startsWith('pack-')) pack = id.slice(5)
  else {
    const p = await chamar(a, `/orders/${encodeURIComponent(id)}`, { vazioEm404: true })
    if (!p) return null
    if (!p.pack_id) return { pack: null, pedidos: [p], envio: p.shipping?.id ? String(p.shipping.id) : null }
    pack = String(p.pack_id)
  }
  const d = await chamar(a, `/packs/${pack}`, { vazioEm404: true })
  if (!d) return null
  const ids = ((d.orders ?? []) as J[]).map(o => String(o.id))
  const envio = d.shipment?.id ? String(d.shipment.id) : null
  const pedidos = await Promise.all(ids.map(x => chamar(a, `/orders/${x}`)))
  return { pack, pedidos, envio: envio ?? (pedidos.find(p => p.shipping?.id) ? String(pedidos.find(p => p.shipping?.id).shipping.id) : null) }
}
const envioNovo = (a: Acesso, id: string) => chamar(a, `/shipments/${id}`, { cabecalhos: NOVO, vazioEm404: true })

const emRisco = (p: J) => Boolean(p.tags?.includes('fraud_risk_detected'))
function situacao(pedidos: J[], envio: J): SituacaoPedidoCanal {
  if (!pedidos.length) return 'cancelado'
  if (envio?.status === 'delivered') return 'entregue'
  if (envio?.status === 'not_delivered') return 'devolvido'
  if (envio?.status === 'shipped') return 'enviado'
  // Com risco de fraude ou cancelamento em andamento, o pedido não vira venda enquanto o Mercado Livre não resolver.
  return pedidos.every(p => ['paid', 'partially_refunded'].includes(p.status) && !emRisco(p)) ? 'pago' : 'aguardando_pagamento'
}
async function comprador(a: Acesso, p: J) {
  const id = p.buyer?.billing_info?.id
  const d = id ? await chamar(a, `/orders/billing-info/MLB/${id}?order.id=${p.id}`, { vazioEm404: true }) : null
  const b = d?.buyer?.billing_info ?? {}, e = b.address ?? {}
  const nome = [b.name, b.last_name].filter(Boolean).join(' ') || [p.buyer?.first_name, p.buyer?.last_name].filter(Boolean).join(' ') || p.buyer?.nickname || 'Comprador do Mercado Livre'
  const endereco: EnderecoCanal | null = e.street_name && e.city_name ? { cep: digitos(e.zip_code), logradouro: e.street_name, numero: String(e.street_number || 'SN'), complemento: e.comment ?? '', bairro: e.neighborhood ?? '', cidade: e.city_name, uf: uf(e.state?.name ?? e.state?.id) } : null
  return { nome, documento: textoOuNulo(b.identification?.number), email: null, telefone: null, inscricao_estadual: textoOuNulo(b.taxes?.inscriptions?.state_registration), endereco }
}

// ---------------------------------------------------------------- anúncios

const skuDe = (x: J) => textoOuNulo((x.attributes ?? []).find((y: J) => y.id === 'SELLER_SKU')?.value_name ?? x.seller_custom_field ?? x.seller_sku)
function anunciosDo(i: J): AnuncioCanal[] {
  if (!i?.id || i.status === 'closed') return []
  const base = { externo_id: String(i.id), situacao: i.status === 'active' ? 'ativo' as const : 'pausado' as const, link: textoOuNulo(i.permalink), estoque_do_canal: i.shipping?.logistic_type === 'fulfillment' }
  if (!i.variations?.length) return [{ ...base, variacao_id: '', titulo: i.title, sku: skuDe(i), estoque: Number(i.available_quantity ?? 0), preco: reais(i.price), dados: i.user_product_id ? { up: String(i.user_product_id) } : {} }]
  return i.variations.map((v: J) => ({ ...base, variacao_id: String(v.id), titulo: `${i.title} - ${(v.attribute_combinations ?? []).map((c: J) => c.value_name).filter(Boolean).join(' / ')}`, sku: skuDe(v), estoque: Number(v.available_quantity ?? 0), preco: reais(v.price ?? i.price),
    dados: v.user_product_id ? { up: String(v.user_product_id) } : {} }))
}
/** Alterar variações exige mandar todas: a que faltar é apagada do anúncio. */
async function alterarVariacoes(a: Acesso, item: string, mudar: (id: string) => J) {
  const atual = await chamar(a, `/items/${item}?attributes=variations`), ids = (atual?.variations ?? []).map((v: J) => String(v.id)) as string[]
  if (!ids.length) throw new ErroCanal('As variações deste anúncio mudaram no Mercado Livre. Sincronize a loja.')
  await chamar(a, `/items/${item}`, { metodo: 'PUT', json: { variations: ids.map(id => ({ id: Number(id), ...mudar(id) })) } })
}

/** Nestes tipos, a nota só entra depois que o envio pede (ready_to_ship + invoice_pending). */
const ESPERAM_PEDIDO_DA_NOTA = ['drop_off', 'xd_drop_off', 'cross_docking', 'xd_same_day']

export const mercadoLivre: Conector = {
  plataforma: 'mercado_livre',
  variaveis: ['MERCADOLIVRE_APP_ID', 'MERCADOLIVRE_APP_SECRET'],
  autorizacao: ({ estado, retorno }) => `https://auth.mercadolivre.com.br/authorization?${new URLSearchParams({ response_type: 'code', client_id: variavel('MERCADOLIVRE_APP_ID'), redirect_uri: retorno, state: estado })}`,
  async autorizar({ parametros, retorno }) {
    if (parametros.get('error')) throw new ErroCanal('O Mercado Livre não autorizou. Entre com a conta principal da loja (não a de colaborador) e tente de novo.')
    const r = await token({ grant_type: 'authorization_code', code: parametros.get('code') ?? '', redirect_uri: retorno })
    const eu = await chamar(r, '/users/me')
    return { ...r, credenciais: comPerfil(r.credenciais, eu), conta: String(eu.id), nome: eu.nickname ?? NOME }
  },
  renovar: a => renovando(NOME, async () => {
    const r = await token({ grant_type: 'refresh_token', refresh_token: a.credenciais.refresh_token ?? '' })
    // O token de renovação só serve uma vez: uma falha ao ler o perfil não pode perder o novo.
    const eu = await chamar(r, '/users/me').catch(() => null)
    return { expiraEm: r.expiraEm, credenciais: eu ? comPerfil(r.credenciais, eu) : { ...r.credenciais, depositos: a.credenciais.depositos } }
  }),
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    for (let offset = 0; offset < 1000; offset += 50) {
      const q = new URLSearchParams({ seller: a.conta, 'order.date_last_updated.from': de.toISOString(), 'order.date_last_updated.to': ate.toISOString(), sort: 'date_asc', limit: '50', offset: String(offset) })
      const r = await chamar(a, `/orders/search?${q}`), pagina = (r?.results ?? []) as J[]
      // Pedidos do mesmo pacote viram um só aviso.
      ids.push(...pagina.map(p => (p.pack_id ? `pack-${p.pack_id}` : String(p.id))))
      if (offset + pagina.length >= Number(r?.paging?.total ?? 0) || !pagina.length) return { ids: [...new Set(ids)], truncado: false }
    }
    return { ids: [...new Set(ids)], truncado: true }
  },
  async lerPedido(a, id) {
    const d = await pacoteDe(a, id)
    if (!d?.pedidos.length) return null
    const vivos = d.pedidos.filter(p => !['cancelled', 'invalid'].includes(p.status)), pedidos = vivos.length ? vivos : d.pedidos, primeiro = pedidos[0]
    const [envio, custos, cliente] = await Promise.all([d.envio ? envioNovo(a, d.envio) : null, d.envio ? chamar(a, `/shipments/${d.envio}/costs`, { vazioEm404: true }) : null, comprador(a, primeiro)])
    const itens = pedidos.flatMap(p => (p.order_items as J[]).map(i => ({ externo_id: String(i.item.id), variacao_id: String(i.item.variation_id ?? ''), sku: textoOuNulo(i.item.seller_sku ?? i.item.seller_custom_field), titulo: String(i.item.title ?? 'Item'), quantidade: Number(i.quantity), valor_unitario: reais(i.unit_price), desconto: 0 })))
    const soma = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0))
    const pagos = pedidos.flatMap(p => ((p.payments ?? []) as J[]).filter(x => x.status === 'approved')), somar = (campo: string) => reais(pagos.reduce((s, x) => s + (Number(x[campo]) || 0), 0))
    // Pago pelo comprador = itens + frete + juros do parcelamento - cupom.
    const total = pagos.length ? somar('total_paid_amount') : soma, frete = reais(somar('shipping_cost') + somar('taxes_amount')), cupom = somar('coupon_amount')
    let acrescimo = reais(total - soma - frete + cupom), desconto = cupom
    if (acrescimo < 0) { desconto = reais(desconto - acrescimo); acrescimo = 0 }
    const destino = envio?.destination ?? {}, e = destino.shipping_address
    const entrega: EnderecoCanal | null = e?.street_name ? { destinatario: destino.receiver_name ?? cliente.nome, telefone: digitos(destino.receiver_phone), cep: digitos(e.zip_code), logradouro: e.street_name, numero: String(e.street_number || 'SN'), complemento: e.comment ?? '', bairro: e.neighborhood?.name ?? '', cidade: e.city?.name ?? '', uf: uf(e.state?.id ?? e.state?.name) } : null
    const comissao = reais(pedidos.reduce((s, p) => s + (p.order_items as J[]).reduce((t, i) => t + (Number(i.sale_fee) || 0) * Number(i.quantity), 0), 0))
    const doVendedor = reais(((custos?.senders ?? []) as J[]).reduce((s, x) => s + (Number(x.cost) || 0), 0)), modo = String(envio?.logistic?.mode ?? '')
    const s = vivos.length ? situacao(vivos, envio) : 'cancelado'
    return { externo_id: d.pack ? `pack-${d.pack}` : String(primeiro.id), numero: d.pack ?? String(primeiro.id), situacao: s, pedido_em: new Date(primeiro.date_created).toISOString(),
      comprador: { ...cliente, telefone: textoOuNulo(digitos(destino.receiver_phone)) }, entrega, itens, frete: reais(frete + acrescimo), acrescimo, desconto, total,
      aviso: s === 'aguardando_pagamento' && vivos.some(emRisco) ? 'O Mercado Livre viu risco de fraude nesta compra. Não envie: cancele a venda no painel do Mercado Livre.'
        : vivos.some(p => p.status === 'pending_cancel') ? 'O cancelamento desta compra está em andamento no Mercado Livre. Não envie até ele terminar.' : null,
      envio: { id: d.envio, transportadora: textoOuNulo(envio?.tracking_method), rastreio: textoOuNulo(envio?.tracking_number), link: null, pelo_canal: modo === 'me2', estoque_do_canal: envio?.logistic?.type === 'fulfillment' },
      // O frete do comprador e os juros passam pela venda, mas ficam com o Mercado Livre; o cupom é ele quem paga.
      taxas: s === 'cancelado' || !pagos.length ? null : { comissao, frete: reais(doVendedor + (modo === 'me2' ? frete : 0)), outros: reais(acrescimo - desconto), liberado_em: null } }
  },
  async listarAnuncios(a, cursor) {
    const q = new URLSearchParams({ search_type: 'scan', limit: '100', ...(cursor ? { scroll_id: cursor } : {}) })
    const r = await chamar(a, `/users/${a.conta}/items/search?${q}`), ids = (r?.results ?? []) as string[], anuncios: AnuncioCanal[] = []
    for (let i = 0; i < ids.length; i += EM_LOTE) {
      const lote = (await chamar(a, `/items/bulk?ids=${ids.slice(i, i + EM_LOTE).join(',')}&include_attributes=all`)) as J[]
      anuncios.push(...lote.filter(x => (x.status_code ?? x.code) === 200).flatMap(x => anunciosDo(x.body)))
    }
    return { anuncios, proximo: ids.length && r.scroll_id ? String(r.scroll_id) : null }
  },
  async lerAnuncio(a, id) {
    return anunciosDo(await chamar(a, `/items/${encodeURIComponent(id)}?include_attributes=all`, { vazioEm404: true }))
  },
  async enviarEstoque(a, ref, quantidade) {
    if (a.credenciais.depositos && ref.dados.up) {
      const caminho = `/user-products/${ref.dados.up}/stock`, { dados, cabecalhos } = await pedir(a, caminho), locais = ((dados?.locations ?? []) as J[]).filter(l => l.type === 'seller_warehouse')
      if (locais.length) {
        // O estoque do ERP é um só: vai todo para o primeiro depósito. 409 (mudou no meio) é tentado de novo depois.
        await chamar(a, `${caminho}/type/seller_warehouse`, { metodo: 'PUT', cabecalhos: { 'x-version': cabecalhos.get('x-version') ?? '1' }, json: { locations: locais.map((l, i) => ({ store_id: l.store_id, network_node_id: l.network_node_id, quantity: i === 0 ? quantidade : 0 })) } })
        return
      }
    }
    if (!ref.variacao_id) { await chamar(a, `/items/${ref.externo_id}`, { metodo: 'PUT', json: { available_quantity: quantidade } }); return }
    await alterarVariacoes(a, ref.externo_id, id => (id === ref.variacao_id ? { available_quantity: quantidade } : {}))
  },
  async enviarPreco(a, ref, preco) {
    if (!ref.variacao_id) await chamar(a, `/items/${ref.externo_id}`, { metodo: 'PUT', json: { price: preco } })
    // O Mercado Livre só aceita um preço para todas as variações do anúncio.
    else await alterarVariacoes(a, ref.externo_id, () => ({ price: preco }))
  },
  async enviarNota(a, pedido, nota) {
    if (!pedido.envio.id) return 'dispensada'
    const envio = await envioNovo(a, pedido.envio.id), tipo = String(envio?.logistic?.type ?? '')
    if (!envio || tipo === 'fulfillment') return 'dispensada'
    if (ESPERAM_PEDIDO_DA_NOTA.includes(tipo) && !(envio.status === 'ready_to_ship' && envio.substatus === 'invoice_pending')) {
      // Já passou desta fase (nota enviada por outro caminho) ou ainda não chegou nela.
      return ['pending', 'handling'].includes(envio.status) || (envio.status === 'ready_to_ship' && envio.substatus === 'buffered') ? 'aguardar' : 'dispensada'
    }
    let r: J
    try { r = await chamar(a, `/shipments/${pedido.envio.id}/invoice_data/?siteId=MLB`, { metodo: 'POST', cabecalhos: { 'content-type': 'application/xml; charset=UTF-8' }, corpo: nota.xml }) }
    catch (e) {
      if (e instanceof ErroCanal && /shipment_invoice_already_saved|duplicated_fiscal_key/.test(e.message)) return 'enviada'
      if (e instanceof ErroCanal && /nfe_order_value_divergence/.test(e.message)) throw new ErroCanal(`O Mercado Livre recusou a nota: o valor dela (R$ ${nota.valor.toFixed(2).replace('.', ',')}) é diferente do que o comprador pagou (R$ ${pedido.total.toFixed(2).replace('.', ',')}). Confira frete e acréscimos, cancele a nota e emita de novo.`)
      throw e
    }
    const falta = Number(r?.value_coverage?.pending_amount) || 0
    return r?.value_coverage?.status === 'PENDING_COMPLEMENT'
      ? { aviso: `O Mercado Livre aceitou a nota, mas faltam R$ ${falta.toFixed(2).replace('.', ',')} em relação ao que o comprador pagou. Emita uma NF-e complementar neste valor até o fim do mês e envie no painel do Mercado Livre.` } : 'enviada'
  },
  informarEnvio: async (a, pedido) => (pedido.envio.pelo_canal ? 'dispensado' : { aviso: 'O frete desta venda é por sua conta: informe o envio também no painel do Mercado Livre.' }),
  async etiqueta(a, pedido) {
    if (!pedido.envio.id) throw new ErroCanal('Esta compra não tem envio pelo Mercado Livre.')
    const envio = await envioNovo(a, pedido.envio.id)
    if (envio?.substatus === 'invoice_pending') throw new ErroCanal('O Mercado Livre espera a nota fiscal para liberar a etiqueta. Emita a NF-e da venda e tente de novo.')
    if (envio?.status !== 'ready_to_ship') throw new ErroCanal(envio?.status === 'shipped' || envio?.status === 'delivered' ? 'Este pacote já foi enviado.' : 'O Mercado Livre ainda não liberou a etiqueta desta compra.')
    return baixarDoCanal({ canal: NOME, url: `${API}/shipment_labels?shipment_ids=${pedido.envio.id}&response_type=pdf`, cabecalhos: { authorization: `Bearer ${a.credenciais.access_token}`, accept: '*/*' } })
  },
  /** O Mercado Livre não assina os avisos; como só dizem o que buscar de novo, um aviso falso não muda nada. */
  lerAviso({ corpo }) {
    const d = JSON.parse(corpo) as { resource?: string; user_id?: number; topic?: string }, conta = String(d.user_id ?? '')
    const [, tipo, id] = /^\/(orders|items|shipments)\/([A-Za-z0-9]+)/.exec(String(d.resource ?? '')) ?? []
    if (!conta || !id) return []
    const assunto: AvisoCanal['assunto'] = tipo === 'items' ? 'anuncio' : 'pedido'
    return [{ conta, assunto, recurso: tipo === 'shipments' ? `envio-${id}` : id }]
  },
}
