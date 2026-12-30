// Magalu (developers.magalu.com, Open API). Valores em centavos (inteiro ÷ normalizer). O pedido vem dividido em entregas
// (pacotes): nota, envio e etiqueta são por entrega. Anúncio, preço e estoque são pelo SKU da loja.
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { baixarDoCanal, chamarCanal, digitos, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type AnuncioRef, type AvisoCanal, type Conector, type EnderecoCanal, type Renovacao } from './tipos'

const NOME = 'Magalu', ID = 'https://id.magalu.com', TOPICOS = ['orders_order', 'orders_delivery', 'portfolios_sku']
const ESCOPOS = ['order-order-seller:read', 'order-delivery-seller:read', 'order-delivery-seller:write', 'order-invoice-seller:read', 'order-logistics-seller:read', 'order-logistics-seller:write', 'portfolio-skus-seller:read',
  'portfolio-prices-seller:read', 'portfolio-prices-seller:write', 'portfolio-stocks-seller:read', 'portfolio-stocks-seller:write', 'order-financial-report-seller:read'].map(e => `open:${e}`).join(' ')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any

const api = () => process.env.MAGALU_API_URL?.trim().replace(/\/+$/, '') || 'https://api.magalu.com'
const chamar = async (a: Acesso, caminho: string, p: { metodo?: string; json?: unknown; vazioEm404?: boolean } = {}): Promise<J> =>
  (await chamarCanal({ canal: NOME, url: `${api()}${caminho}`, cabecalhos: { authorization: `Bearer ${a.credenciais.access_token}` }, ...p })).dados
/** Toda escrita diz em qual canal de vendas (Magazine Luiza, Netshoes...) vale. */
const canalDe = (a: Acesso, id?: string) => ({ id: id || a.credenciais.canal || '' })
const lerToken = (d: J): Renovacao => {
  if (!d?.access_token) throw new ErroCanal('A Magalu não autorizou. Tente conectar de novo.')
  return { credenciais: { access_token: String(d.access_token), refresh_token: String(d.refresh_token ?? '') }, expiraEm: venceEm(d.expires_in, 7200) }
}
const contaDe = (tenant: unknown) => String(tenant ?? '').replace(/^GENPUB\./, '')
const dinheiro = (v: J, campo = 'total') => (Number(v?.[campo]) || 0) / (Number(v?.normalizer) || 100)
const somar = (v: J[], fn: (x: J) => number) => reais(v.reduce((s, x) => s + fn(x), 0))

// ---------------------------------------------------------------- pedidos

const entregasVivas = (p: J) => { const todas = (p.deliveries ?? []) as J[], vivas = todas.filter(d => d.status !== 'cancelled'); return vivas.length ? vivas : todas }
function situacaoDe(p: J): SituacaoPedidoCanal {
  const s = entregasVivas(p).map(d => String(d.status))
  if (p.status === 'cancelled' || (s.length && s.every(x => x === 'cancelled'))) return 'cancelado'
  if (p.status === 'new' || (s.length && s.every(x => x === 'new'))) return 'aguardando_pagamento'
  return s.length && s.every(x => x === 'delivered') ? 'entregue' : s.length && s.every(x => ['shipped', 'delivered'].includes(x)) ? 'enviado' : 'pago'
}
const telefoneDe = (v: J[] | undefined) => { const t = v?.[0]; return t ? digitos(`${t.area_code ?? ''}${t.number ?? ''}`) : '' }
function enderecoDe(r: J): EnderecoCanal | null {
  const e = r?.address
  return e?.street ? { destinatario: r.name ?? '', documento: digitos(r.document_number), telefone: telefoneDe(r.phones), cep: digitos(e.zipcode), logradouro: e.street, numero: String(e.number || 'SN'), complemento: e.complement ?? '', bairro: e.district ?? '', cidade: e.city ?? '', uf: uf(e.state) } : null
}
/** Itens, frete e descontos que somam exatamente o total do pedido. */
function valores(entregas: J[]) {
  const itens = entregas.flatMap(d => (d.items as J[]).map(i => {
    const sku = String(i.info?.sku ?? i.info?.id), quantidade = Number(i.quantity)
    return { externo_id: sku, variacao_id: '', sku: textoOuNulo(i.info?.sku), titulo: String(i.info?.name ?? 'Item'), quantidade, valor_unitario: reais(dinheiro(i.unit_price, 'value')), desconto: somar(i.amounts?.discounts ?? [], x => dinheiro(x)) }
  }))
  const bruto = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0)), nosItens = reais(itens.reduce((s, i) => s + i.desconto, 0))
  const frete = somar(entregas, d => dinheiro(d.amounts?.freight)), informado = somar(entregas, d => dinheiro(d.amounts))
  let desconto = nosItens ? 0 : Math.min(somar(entregas, d => dinheiro(d.amounts?.discount)), bruto), acrescimo = 0
  const semFrete = reais(bruto - nosItens - desconto), diferenca = reais(informado - semFrete - frete)
  // Total informado só dos produtos (sem o frete ou sem o desconto): vale a soma das partes. Outra diferença é acréscimo ou desconto.
  if (informado && diferenca && informado !== semFrete && informado !== bruto) { if (diferenca > 0) acrescimo = diferenca; else desconto = reais(desconto - diferenca) }
  return { itens, frete: reais(frete + acrescimo), acrescimo, desconto, total: reais(bruto - nosItens - desconto + frete + acrescimo) }
}
const dadosDoEnvio = (d: J) => { const x = d?.shipping ?? {}; return [x.provider?.id, x.provider?.name, x.provider?.description, x.logistic_network?.id, x.logistic_network?.description].filter(Boolean).join(' ') }
const entregasDe = (extra: Record<string, string> | undefined) => (extra?.entregas ?? '').split(',').filter(Boolean)

/** Código do pedido; o aviso de entrega traz só o id da entrega ("entrega-<id>"). */
async function codigoDe(a: Acesso, id: string) {
  if (!id.startsWith('entrega-')) return id
  return textoOuNulo((await chamar(a, `/seller/v1/deliveries/${encodeURIComponent(id.slice(8))}`, { vazioEm404: true }))?.order?.code)
}

// ---------------------------------------------------------------- anúncios

const SITUACOES: Record<string, AnuncioCanal['situacao']> = { PUBLISHED: 'ativo', DELETING: 'encerrado', DELETED: 'encerrado' }
async function anuncioDe(a: Acesso, s: J): Promise<AnuncioCanal> {
  const sku = encodeURIComponent(s.sku), canal = a.credenciais.canal, [precos, estoques] = await Promise.all([chamar(a, `/seller/v1/portfolios/prices/${sku}`, { vazioEm404: true }), chamar(a, `/seller/v1/portfolios/stocks/${sku}`, { vazioEm404: true })])
  const doCanal = (r: J) => ((r?.results ?? []) as J[]).filter(x => !x.channel?.id || !canal || x.channel.id === canal), preco = doCanal(precos)[0], livres = doCanal(estoques).filter(x => x.type === 'AVAILABLE')
  const atributos = ((s.attributes ?? []) as J[]).map(x => x.value).filter(Boolean).join(' / ')
  return { externo_id: String(s.sku), variacao_id: '', titulo: [s.title, atributos].filter(Boolean).join(' - '), sku: String(s.sku), situacao: SITUACOES[s.status] ?? 'pausado', link: textoOuNulo(((s.url_marketplace ?? []) as J[]).find(x => !canal || x.channel === canal)?.url ?? s.url_marketplace?.[0]?.url),
    estoque: livres.length ? livres.reduce((t, x) => t + (Number(x.quantity) || 0), 0) : null, preco: preco ? reais(dinheiro(preco, 'price')) : null, estoque_do_canal: Boolean(s.fulfillment),
    dados: { filiais: livres.map(x => x.branch?.id).filter(Boolean).join(','), preco_de: preco?.list_price ? String(reais(dinheiro(preco, 'list_price'))) : '', tem_estoque: livres.length ? '1' : '' } }
}
const gravarEstoque = (a: Acesso, ref: AnuncioRef, quantity: number, filial?: string) =>
  chamar(a, `/seller/v1/portfolios/stocks/${encodeURIComponent(ref.externo_id)}`, { metodo: ref.dados.tem_estoque ? 'PATCH' : 'POST', json: { type: 'AVAILABLE', quantity, channel: canalDe(a), ...(filial ? { branch: { id: filial } } : {}) } })

export const magalu: Conector = {
  plataforma: 'magalu',
  variaveis: ['MAGALU_CLIENT_ID', 'MAGALU_CLIENT_SECRET'],
  autorizacao: ({ estado, retorno }) => `${ID}/login?${new URLSearchParams({ client_id: variavel('MAGALU_CLIENT_ID'), redirect_uri: retorno, scope: ESCOPOS, response_type: 'code', choose_tenants: 'true', state: estado })}`,
  async autorizar({ parametros, retorno }) {
    const r = lerToken((await chamarCanal({ canal: NOME, url: `${ID}/oauth/token`, metodo: 'POST', json: { client_id: variavel('MAGALU_CLIENT_ID'), client_secret: variavel('MAGALU_CLIENT_SECRET'), redirect_uri: retorno, code: parametros.get('code') ?? '', grant_type: 'authorization_code' } })).dados)
    const eu = await chamar({ conta: '', credenciais: r.credenciais }, '/seller/v1/portfolios/me'), conta = contaDe(eu?.tenant?.id)
    if (!conta || !eu?.channel?.id) throw new ErroCanal('Entre com a conta da empresa que vende na Magalu (não a conta pessoal).')
    return { ...r, credenciais: { ...r.credenciais, canal: String(eu.channel.id) }, conta, nome: String(eu.seller?.name || NOME) }
  },
  renovar: a => renovando(NOME, async () => {
    const r = lerToken((await chamarCanal({ canal: NOME, url: `${ID}/oauth/token`, metodo: 'POST', cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' },
      corpo: String(new URLSearchParams({ client_id: variavel('MAGALU_CLIENT_ID'), client_secret: variavel('MAGALU_CLIENT_SECRET'), refresh_token: a.credenciais.refresh_token ?? '', grant_type: 'refresh_token' })) })).dados)
    return { ...r, credenciais: { ...a.credenciais, ...r.credenciais, refresh_token: r.credenciais.refresh_token || a.credenciais.refresh_token } }
  }),
  async aoConectar(a, webhook) {
    const lista = await chamar(a, '/v0/onboarding/signup?_limit=100'), ja = (Array.isArray(lista) ? lista : lista?.results ?? []) as J[]
    for (const topic_id of TOPICOS) if (!ja.some(x => x.topic === topic_id && x.url === webhook)) await chamar(a, '/v1/onboarding/signup', { metodo: 'PUT', json: { topic_id, webhook } })
  },
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    for (let i = 0; i < 20; i++) {
      const r = await chamar(a, `/seller/v1/orders?${new URLSearchParams({ updated_at__gte: de.toISOString(), updated_at__lte: ate.toISOString(), _limit: '100', _offset: String(i * 100), _sort: 'purchased_at:asc' })}`), lista = (r?.results ?? []) as J[]
      ids.push(...lista.map(p => String(p.code)))
      if (lista.length < 100) return { ids, truncado: false }
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const codigo = await codigoDe(a, id), p = codigo ? await chamar(a, `/seller/v1/orders/${encodeURIComponent(codigo)}`, { vazioEm404: true }) : null
    if (!p?.code) return null
    const entregas = entregasVivas(p), primeira = entregas[0], c = p.customer ?? {}, situacao = situacaoDe(p), entrega = enderecoDe(primeira?.shipping?.recipient), transporte = dadosDoEnvio(primeira)
    const recusada = entregas.flatMap(d => (d.invoices ?? []) as J[]).find(n => n.status?.id === 'invalid')
    return { externo_id: String(p.code), numero: String(p.code), situacao, pedido_em: new Date(p.purchased_at ?? p.created_at).toISOString(),
      comprador: { nome: String(c.name || 'Comprador da Magalu'), documento: textoOuNulo(digitos(c.document_number)), email: textoOuNulo(c.email), telefone: textoOuNulo(telefoneDe(c.phones)), endereco: entrega }, entrega, ...valores(entregas),
      aviso: entregas.some(d => d.status === 'frozen') ? 'A Magalu pausou esta entrega. Confira no painel dela antes de enviar.'
        : entregas.some(d => (d.returns ?? []).some((r: J) => ['open', 'waiting'].includes(r.status))) ? 'Há um pedido de troca ou cancelamento aberto na Magalu. Confira no painel dela.'
        : recusada ? `A Magalu recusou a nota fiscal: ${recusada.status.message || 'motivo não informado'}.` : null,
      intermediador_cnpj: textoOuNulo(digitos(p.channel?.marketplace?.document)),
      envio: { id: textoOuNulo(primeira?.id), transportadora: textoOuNulo(primeira?.shipping?.provider?.name), rastreio: null, link: textoOuNulo(primeira?.shipping?.tracking_url),
        pelo_canal: !/pr[oó]pri|seller|parceir/i.test(transporte), estoque_do_canal: /fulfillment|full\b/i.test(transporte),
        extra: { entregas: entregas.map(d => d.id).join(','), canal: String(p.channel?.id ?? ''), previsao: String(primeira?.shipping?.deadline?.limit_date ?? ''), magalu_entregas: /magalu/i.test(transporte) ? '1' : '' } },
      // As tarifas certas vêm da análise financeira: ver lerTaxas.
      taxas: null }
  },
  async lerTaxas(a, pedido) {
    const r = await chamar(a, `/seller/v1/financial-analysis/orders/${encodeURIComponent(pedido.externo_id)}`, { vazioEm404: true })
    // Preço promocional já saiu do preço do item antes da venda: a Magalu manda não descontar de novo. INFO é só informação.
    const linhas = ((r?.transactions ?? []) as J[]).filter(t => ['CREDIT', 'DEBIT'].includes(t.type) && !(t.type === 'DEBIT' && t.subcategory === 'ABSOLUTE_DISCOUNT'))
    if (!linhas.length) return null
    const liquido = (v: J[]) => somar(v, t => (t.type === 'CREDIT' ? 1 : -1) * dinheiro(t, 'value')), de = (...c: string[]) => linhas.filter(t => c.includes(t.category))
    const doFrete = linhas.filter(t => [t.category, t.subcategory].some(x => ['SHIPPING_COST', 'SHIPPING_SHARE', 'SHIPPING_SUBSIDY'].includes(x)))
    // Frete próprio vem como crédito: é o que o comprador pagou, já está na venda e não é tarifa.
    const comissao = reais(-liquido(de('COMMISSION'))), frete = Math.max(0, reais(-liquido(doFrete)))
    const pago = linhas.every(t => t.status === 'concluded') ? linhas.map(t => String(t.transaction_at ?? '')).sort().at(-1) : ''
    return { comissao, frete, outros: reais(pedido.total - comissao - frete - liquido(linhas)), liberado_em: pago ? pago.slice(0, 10) : null }
  },
  async listarAnuncios(a, cursor) {
    const inicio = Number(cursor ?? 0), r = await chamar(a, `/seller/v1/portfolios/skus?_limit=50&_offset=${inicio}&_sort=created_at:asc`), lista = (r?.results ?? []) as J[], anuncios: AnuncioCanal[] = []
    // Preço e estoque são uma chamada cada: cinco SKUs por vez, dentro do limite de uso.
    for (let i = 0; i < lista.length; i += 5) anuncios.push(...await Promise.all(lista.slice(i, i + 5).map(s => anuncioDe(a, s))))
    return { anuncios, proximo: lista.length === 50 ? String(inicio + 50) : null }
  },
  async lerAnuncio(a, id) {
    const s = await chamar(a, `/seller/v1/portfolios/skus/${encodeURIComponent(id)}`, { vazioEm404: true })
    return s?.sku ? [await anuncioDe(a, s)] : []
  },
  async enviarEstoque(a, ref, quantidade) {
    const filiais = (ref.dados.filiais ?? '').split(',').filter(Boolean)
    if (!filiais.length) { await gravarEstoque(a, ref, quantidade); return }
    // O estoque do ERP é um só: vai todo para o primeiro centro de distribuição e zera nos outros.
    for (const [i, f] of filiais.entries()) await gravarEstoque(a, ref, i === 0 ? quantidade : 0, f)
  },
  async enviarPreco(a, ref, preco) {
    const centavos = Math.round(preco * 100)
    // O preço "de" não pode ser menor que o preço "por".
    await chamar(a, `/seller/v1/portfolios/prices/${encodeURIComponent(ref.externo_id)}`, { metodo: 'PATCH', json: { channel: canalDe(a), currency: 'BRL', normalizer: 100, price: centavos, list_price: Math.max(centavos, Math.round(Number(ref.dados.preco_de || 0) * 100)) } })
  },
  async enviarNota(a, pedido, nota) {
    const p = await chamar(a, `/seller/v1/orders/${encodeURIComponent(pedido.externo_id)}`), vivas = entregasVivas(p).filter(d => !['cancelled', 'delivered'].includes(d.status)), channel = canalDe(a, pedido.envio.extra?.canal)
    if (!vivas.length) return 'dispensada'
    let esperando = false
    for (const d of vivas) {
      const notas = (d.invoices ?? []) as J[], minha = notas.find(n => n.key === nota.chave), dados = { amount: nota.valor, channel, issued_at: nota.emitida_em, xml: nota.xml }, caminho = `/seller/v1/deliveries/${encodeURIComponent(d.id)}/invoices`
      if (minha?.status?.id === 'approved' || (!minha && notas.some(n => n.status?.id === 'approved'))) continue
      if (['new', 'frozen'].includes(d.status) || minha?.status?.id === 'validating') { esperando = true; continue }
      if (minha) {
        // Recusada: pode ter sido demora da SEFAZ, então vai de novo, e a pessoa vê o motivo enquanto isso.
        await chamar(a, `${caminho}/${nota.chave}`, { metodo: 'PUT', json: dados })
        throw new ErroCanal(`A Magalu recusou a nota: ${minha.status?.message || 'motivo não informado'}. Enviamos de novo; se continuar, confira a nota no painel da Magalu.`, 'temporario', 600_000)
      }
      const r = await chamar(a, caminho, { metodo: 'POST', json: { ...dados, issuer: nota.cnpj, key: nota.chave } })
      if (r?.status !== 'approved') esperando = true
    }
    return esperando ? 'aguardar' : 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    const { extra } = pedido.envio
    // Magalu Entregas: a própria Magalu marca o envio quando coleta o pacote.
    if (extra?.magalu_entregas) return 'dispensado'
    if (!envio.rastreio || !envio.link || !envio.transportadora) return pedido.envio.pelo_canal ? 'dispensado' : { aviso: 'A Magalu só aceita o envio com transportadora, código e link de rastreio. Informe o envio no painel dela.' }
    const previsao = extra?.previsao && Date.parse(extra.previsao) > Date.parse(envio.enviado_em) ? new Date(extra.previsao) : new Date(Date.parse(envio.enviado_em) + 7 * 86_400_000)
    for (const id of entregasDe(extra)) await chamar(a, `/seller/v1/deliveries/${encodeURIComponent(id)}/shippings`, { metodo: 'POST', json: { carrier: { name: envio.transportadora }, channel: canalDe(a, extra?.canal), dates: { shipped_at: envio.enviado_em, estimated_delivery_at: previsao.toISOString() }, labels: [{ id: envio.rastreio, value: envio.rastreio }], protocol: envio.rastreio, tracking_url: envio.link } })
    return 'enviado'
  },
  async etiqueta(a, pedido) {
    const ids = entregasDe(pedido.envio.extra)
    if (!ids.length) throw new ErroCanal('Este pedido não tem entrega para etiquetar na Magalu.')
    const r = await chamar(a, '/seller/v1/logistics/shipping-labels', { metodo: 'POST', json: { channel: canalDe(a, pedido.envio.extra?.canal), deliveries: ids.map(id => ({ id })), label: { format: 'pdf', type: 'full' } } })
    if (!r?.label?.signed_url) throw new ErroCanal('A Magalu ainda não gerou a etiqueta. Ela só sai depois que a nota fiscal é aprovada.', 'temporario')
    return baixarDoCanal({ canal: NOME, url: String(r.label.signed_url), cabecalhos: { accept: '*/*' } })
  },
  // A assinatura do aviso usa um segredo por loja, entregue só ao cadastrar. Como no Mercado Livre, o aviso é só um sinal: o dado é sempre lido na Magalu.
  lerAviso({ corpo }) {
    const d = JSON.parse(corpo) as { tenant_id?: string; topic?: string; data?: { params?: { id?: string | number; sku?: string } } }, conta = contaDe(d.tenant_id), { id, sku } = d.data?.params ?? {}
    const aviso = (assunto: 'pedido' | 'anuncio', recurso: string): AvisoCanal[] => [{ conta, assunto, recurso }]
    if (!conta) return []
    return d.topic === 'orders_order' && id ? aviso('pedido', String(id)) : d.topic === 'orders_delivery' && id ? aviso('pedido', `entrega-${id}`) : d.topic === 'portfolios_sku' && sku ? aviso('anuncio', String(sku)) : []
  },
}
