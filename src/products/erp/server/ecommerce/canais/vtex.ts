// VTEX: loja própria do cliente. APIs Orders, Logistics, Pricing e Catalog (developers.vtex.com). A chave é criada pelo lojista
// no painel dele e não vence. Mudança de pedido vem do Feed v3: a fila guarda o que mudou até o Otto ler, a cada 2 minutos.
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { chamarCanal, digitos, fecharTotal, reais, textoOuNulo, uf } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type Conector, type EnderecoCanal } from './tipos'

const NOME = 'VTEX', POR_PAGINA = 40
const PRONTOS = ['ready-for-handling', 'start-handling', 'handling', 'invoice', 'invoiced', 'cancellation-requested', 'request-cancel'], CANCELADOS = ['cancel', 'canceled', 'cancelled']
const FEED = { filter: { type: 'FromWorkflow', status: ['payment-approved', 'window-to-cancel', 'ready-for-handling', 'start-handling', 'handling', 'invoiced', 'cancellation-requested', 'cancel', 'canceled'] }, queue: { visibilityTimeoutInSeconds: 240, messageRetentionPeriodInSeconds: 1209600 } }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any
type Extra = { metodo?: string; json?: unknown; vazioEm404?: boolean }

async function chamar(a: Acesso, caminho: string, extra: Extra = {}) {
  // Preços ficam em outro endereço, com a conta no caminho.
  const url = caminho.startsWith('/pricing/') ? `https://api.vtex.com/${a.conta}${caminho}` : `https://${a.conta}.vtexcommercestable.com.br${caminho}`
  return (await chamarCanal({ canal: NOME, url, cabecalhos: { 'x-vtex-api-appkey': a.credenciais.access_token, 'x-vtex-api-apptoken': a.credenciais.segredo ?? '' }, ...extra })).dados as J
}
const centavos = (v: unknown) => reais(Number(v ?? 0) / 100)
const emCentavos = (v: number) => Math.round(v * 100)

const feedAtual = (a: Acesso) => chamar(a, '/api/orders/feed/config', { vazioEm404: true })
const criarFeed = (a: Acesso) => chamar(a, '/api/orders/feed/config', { metodo: 'POST', json: FEED })
const mesmoFeed = (c: J) => c?.filter?.type === FEED.filter.type && [...(c.filter.status ?? [])].sort().join() === [...FEED.filter.status].sort().join()

function endereco(e: J, telefone?: string | null): EnderecoCanal | null {
  if (!e?.street) return null
  return { destinatario: e.receiverName || '', telefone: digitos(telefone), cep: digitos(e.postalCode), logradouro: e.street, numero: String(e.number || 'SN'), complemento: [e.complement, e.reference].filter(Boolean).join(', '), bairro: e.neighborhood || '', cidade: e.city || '', uf: uf(e.state) }
}
/** Pacotes de venda (nota de saída) já informados no pedido. */
const pacotesDe = (p: J) => ((p.packageAttachment?.packages ?? []) as J[]).filter(x => x.type !== 'Input')
function situacao(p: J): SituacaoPedidoCanal {
  if (CANCELADOS.includes(p.status)) return 'cancelado'
  if (!PRONTOS.includes(p.status)) return 'aguardando_pagamento'
  // "invoiced" só diz que a nota chegou: enviado é quando há rastreio, e entregue quando a transportadora encerra.
  const pacotes = pacotesDe(p)
  if (p.status !== 'invoiced' || !pacotes.length) return 'pago'
  return pacotes.every(x => x.courierStatus?.finished === true) ? 'entregue' : pacotes.every(x => x.trackingNumber) ? 'enviado' : 'pago'
}

const livre = (b: J) => Number(b.totalQuantity ?? 0) - Number(b.reservedQuantity ?? 0)
async function anuncioDo(a: Acesso, id: string): Promise<AnuncioCanal | null> {
  const [s, estoque, preco] = await Promise.all([chamar(a, `/api/catalog_system/pvt/sku/stockkeepingunitbyid/${id}`, { vazioEm404: true }), chamar(a, `/api/logistics/pvt/inventory/skus/${id}`, { vazioEm404: true }), chamar(a, `/pricing/prices/${id}`, { vazioEm404: true })])
  if (!s) return null
  const saldos = (estoque?.balance ?? []) as J[]
  return { externo_id: String(s.ProductId), variacao_id: String(s.Id), titulo: s.NameComplete || s.ProductName || 'Produto', sku: textoOuNulo(s.AlternateIds?.RefId) ?? textoOuNulo(s.AlternateIds?.Ean), situacao: s.IsActive && s.IsProductActive !== false ? 'ativo' : 'pausado', link: null,
    estoque: !saldos.length || saldos.some(b => b.hasUnlimitedQuantity) ? null : Math.max(0, saldos.reduce((t, b) => t + livre(b), 0)), preco: preco?.basePrice ? reais(preco.basePrice) : null, estoque_do_canal: false, dados: {} }
}

export const vtex: Conector = {
  plataforma: 'vtex',
  variaveis: [],
  autorizacao: () => '',
  async autorizar({ parametros }) {
    const conta = (parametros.get('loja') ?? '').toLowerCase().replace(/^https?:\/\//, '').split(/[./]/)[0]
    if (!/^[a-z0-9][a-z0-9-]*$/.test(conta)) throw new ErroCanal('Informe só o nome da conta na VTEX, como minhaloja.')
    const acesso = { conta, credenciais: { access_token: parametros.get('chave') ?? '', segredo: parametros.get('segredo') ?? '' } }
    const conferir = async (parte: string, caminho: string, extra?: Extra) => {
      try { return await chamar(acesso, caminho, extra) } catch (e) {
        if (e instanceof ErroCanal && e.status === 401) throw new ErroCanal('A VTEX recusou a chave. Confira o nome da conta, a chave (appKey) e o token (appToken).')
        if (e instanceof ErroCanal && e.status === 403) throw new ErroCanal(`A chave não tem acesso a ${parte}. Na VTEX, em Configurações da conta › Chaves de API, dê esse acesso a ela e tente de novo.`)
        if (e instanceof ErroCanal && e.status === 404) throw new ErroCanal('Não encontramos esta conta na VTEX. Confira o nome da conta.')
        throw e
      }
    }
    await conferir('pedidos (OMS)', '/api/oms/pvt/orders?per_page=1')
    await conferir('logística (estoque)', '/api/logistics/pvt/configuration/warehouses')
    const [sku] = ((await conferir('catálogo', '/api/catalog_system/pvt/sku/stockkeepingunitids?page=1&pagesize=1')) ?? []) as unknown[]
    if (sku) await conferir('preços (Pricing)', `/pricing/prices/${sku}`, { vazioEm404: true })
    const feed = await conferir('Feed v3 (mudanças dos pedidos)', '/api/orders/feed/config', { vazioEm404: true })
    // Cada chave tem um feed só: o que um sistema lê some para o outro.
    if (feed && !mesmoFeed(feed)) throw new ErroCanal('Esta chave já é usada por outro sistema para receber pedidos. Crie na VTEX uma chave só para o Otto.')
    return { ...acesso, expiraEm: null, nome: conta }
  },
  async aoConectar(a) { if (!(await feedAtual(a))) await criarFeed(a) },
  async pedidosAlterados(a, de, ate) {
    const ids = new Set<string>(), periodo = `[${de.toISOString()} TO ${ate.toISOString()}]`
    // A lista mostra pedidos novos e pagos no período, mesmo que o feed tenha ficado desligado; a VTEX só entrega 30 páginas.
    for (const campo of ['creationDate', 'authorizedDate']) {
      for (let page = 1; ; page++) {
        const r = await chamar(a, `/api/oms/pvt/orders?${new URLSearchParams({ [`f_${campo}`]: `${campo}:${periodo}`, orderBy: 'creationDate,asc', per_page: '100', page: String(page) })}`)
        for (const p of (r?.list ?? []) as J[]) ids.add(String(p.orderId))
        if (page >= Number(r?.paging?.pages ?? 0)) break
        // O feed fica para quando o período couber: o que for tirado dele não volta.
        if (page === 30) return { ids: [...ids], truncado: true }
      }
    }
    // Sem novidade por 14 dias, a VTEX apaga o feed.
    if (!(await feedAtual(a))) { await criarFeed(a); return { ids: [...ids], truncado: false } }
    for (let i = 0; i < 50; i++) {
      const itens = ((await chamar(a, '/api/orders/feed?maxlot=10', { vazioEm404: true })) ?? []) as J[]
      if (!itens.length) break
      for (const e of itens) ids.add(String(e.orderId))
      await chamar(a, '/api/orders/feed', { metodo: 'POST', json: { handles: itens.map(e => e.handle) } })
    }
    return { ids: [...ids], truncado: false }
  },
  async lerPedido(a, id) {
    const p = await chamar(a, `/api/oms/pvt/orders/${encodeURIComponent(id)}`, { vazioEm404: true })
    if (!p) return null
    const moeda = p.storePreferencesData?.currencyCode
    if (moeda && moeda !== 'BRL') throw new ErroCanal(`O pedido ${p.orderId} foi feito em ${moeda}. O Otto só recebe pedidos em reais.`)
    const itens = (p.items as J[]).map(i => ({ externo_id: String(i.productId), variacao_id: String(i.id), sku: textoOuNulo(i.refId), titulo: String(i.name || 'Item'), quantidade: Number(i.quantity), valor_unitario: centavos(Number(i.price) * (Number(i.unitMultiplier) || 1)), desconto: 0 }))
    const parte = (nome: string) => centavos(((p.totals ?? []) as J[]).find(t => t.id === nome)?.value), total = centavos(p.value)
    const valores = fecharTotal(reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0)), Math.abs(parte('Discounts')), parte('Shipping'), total)
    const c = p.clientProfileData ?? {}, pj = Boolean(c.isCorporate && c.corporateDocument), telefone = digitos(c.phone || c.corporatePhone).replace(/^55(?=\d{10,11}$)/, '')
    // Retirada na loja: o endereço é o do ponto de retirada, não o do comprador.
    const logistica = (p.shippingData?.logisticsInfo ?? []) as J[], retirada = logistica.length > 0 && logistica.every(l => l.selectedDeliveryChannel === 'pickup-in-point')
    const entrega = endereco(p.shippingData?.address, telefone), cobranca = endereco(p.invoiceData?.address, telefone), pacote = pacotesDe(p).find(x => x.trackingNumber)
    return { externo_id: String(p.orderId), numero: String(p.sequence || p.orderId), situacao: situacao(p), pedido_em: new Date(p.creationDate).toISOString(),
      // O e-mail que a VTEX mostra é um apelido que ela encaminha ao comprador: serve para escrever a ele.
      comprador: { nome: (pj && c.corporateName) || [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Comprador da loja', documento: textoOuNulo(digitos(pj ? c.corporateDocument : c.document)), email: textoOuNulo(c.email), telefone: textoOuNulo(telefone), inscricao_estadual: pj ? textoOuNulo(c.stateInscription) : null, endereco: cobranca ?? (retirada ? null : entrega) },
      entrega, itens, ...valores, total,
      aviso: ['cancellation-requested', 'request-cancel'].includes(p.status) ? 'O comprador pediu o cancelamento na VTEX. Responda lá antes de enviar.' : retirada ? 'O comprador vai retirar este pedido no ponto de retirada escolhido na loja.' : null,
      envio: { id: null, transportadora: textoOuNulo(pacote?.courier ?? logistica[0]?.deliveryCompany ?? logistica[0]?.selectedSla), rastreio: textoOuNulo(pacote?.trackingNumber), link: textoOuNulo(pacote?.trackingUrl), pelo_canal: false, estoque_do_canal: false }, taxas: null }
  },
  async listarAnuncios(a, cursor) {
    const page = Number(cursor ?? 1), ids = ((await chamar(a, `/api/catalog_system/pvt/sku/stockkeepingunitids?page=${page}&pagesize=${POR_PAGINA}`)) ?? []) as number[], anuncios: AnuncioCanal[] = []
    // Três consultas por SKU: de 10 em 10, longe do limite de chamadas da VTEX.
    for (let i = 0; i < ids.length; i += 10) for (const x of await Promise.all(ids.slice(i, i + 10).map(id => anuncioDo(a, String(id))))) if (x) anuncios.push(x)
    return { anuncios, proximo: ids.length === POR_PAGINA ? String(page + 1) : null }
  },
  async enviarEstoque(a, ref, quantidade) {
    const id = ref.variacao_id, [r, todos] = await Promise.all([chamar(a, `/api/logistics/pvt/inventory/skus/${id}`, { vazioEm404: true }), chamar(a, '/api/logistics/pvt/configuration/warehouses')]) as [J, J[]]
    const ativos = (todos ?? []).filter(w => w.isActive), saldos = (r?.balance ?? []) as J[], saldo = (w: J) => saldos.find(b => String(b.warehouseId) === String(w.id))
    if (!ativos.length) throw new ErroCanal('Não há estoque (warehouse) ativo na VTEX.')
    // O estoque do ERP é um só: vai todo para o primeiro estoque da VTEX que já tem o produto e zera nos outros.
    const comProduto = ativos.filter(saldo), alvos = comProduto.length ? comProduto : ativos.slice(0, 1)
    // A VTEX desconta sozinha o que está reservado por pedidos: o total enviado inclui essas unidades.
    for (const [i, w] of alvos.entries()) await chamar(a, `/api/logistics/pvt/inventory/skus/${id}/warehouses/${encodeURIComponent(w.id)}/quantity`, { metodo: 'PATCH', json: { quantity: (i === 0 ? quantidade : 0) + Number(saldo(w)?.reservedQuantity ?? 0), unlimitedQuantity: false } })
  },
  async enviarPreco(a, ref, preco) {
    // Gravar substitui tudo o que há no SKU: os preços fixos das políticas comerciais vão de volta como estavam.
    const caminho = `/pricing/prices/${ref.variacao_id}`, atual = await chamar(a, caminho, { vazioEm404: true })
    await chamar(a, caminho, { metodo: 'PUT', json: { basePrice: preco, ...(Number(atual?.costPrice) > 0 ? { costPrice: atual.costPrice } : {}), ...(Number(atual?.listPrice) >= preco ? { listPrice: atual.listPrice } : {}), ...(atual?.fixedPrices?.length ? { fixedPrices: atual.fixedPrices } : {}) } })
  },
  async enviarNota(a, pedido, nota) {
    const caminho = `/api/oms/pvt/orders/${encodeURIComponent(pedido.externo_id)}`, p = await chamar(a, caminho)
    if (pacotesDe(p).some(x => x.invoiceKey === nota.chave || String(x.invoiceNumber) === nota.numero)) return 'enviada'
    if (CANCELADOS.includes(p.status) || p.status === 'invoiced') return 'dispensada'
    // A nota só entra com o pedido em preparação. O começo da preparação leva um instante: a nota vai na próxima vez.
    if (p.status === 'ready-for-handling') { await chamar(a, `${caminho}/start-handling`, { metodo: 'POST' }); return 'aguardar' }
    if (p.status !== 'handling' && p.status !== 'invoice') return 'aguardar'
    await chamar(a, `${caminho}/invoice`, { metodo: 'POST', json: { type: 'Output', issuanceDate: nota.emitida_em, invoiceNumber: nota.numero, invoiceValue: String(emCentavos(nota.valor)), invoiceKey: nota.chave, embeddedInvoice: nota.xml,
      items: (p.items as J[]).map(i => ({ id: String(i.id), price: Number(i.sellingPrice ?? i.price), quantity: Number(i.quantity) })) } })
    return 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    if (!envio.rastreio) return 'dispensado'
    const caminho = `/api/oms/pvt/orders/${encodeURIComponent(pedido.externo_id)}`, p = await chamar(a, caminho)
    if (CANCELADOS.includes(p.status)) return 'dispensado'
    // O rastreio é gravado na nota: sem ela, espera.
    const pacote = pacotesDe(p).find(x => x.invoiceNumber)
    if (!pacote) return 'aguardar'
    await chamar(a, `${caminho}/invoice/${encodeURIComponent(pacote.invoiceNumber)}`, { metodo: 'PATCH', json: { trackingNumber: envio.rastreio, trackingUrl: envio.link ?? '', dispatchedDate: envio.enviado_em, courier: envio.transportadora ?? 'Transportadora' } })
    return 'enviado'
  },
}
