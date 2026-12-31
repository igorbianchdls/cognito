// WooCommerce: loja em WordPress, no servidor do próprio lojista. REST API wc/v3 (woocommerce.github.io/woocommerce-rest-api-docs).
// Não há aplicativo do Otto: a pessoa cria a chave na loja dela e informa aqui.
import { createHmac } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { chamarCanal, digitos, dividir, fecharTotal, lerRua, mesmaAssinatura, reais, segredoDaLoja, textoOuNulo, uf } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type AnuncioRef, type Conector, type EnderecoCanal } from './tipos'

const NOME = 'WooCommerce', AVISOS = ['order.created', 'order.updated', 'order.deleted', 'product.created', 'product.updated', 'product.deleted']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any
type Extra = { metodo?: string; json?: unknown; vazioEm404?: boolean }

/** O endereço que a pessoa digitou, como conta: site (e pasta) sem https. O servidor do Otto chama este endereço, então
 *  só vale um site público com https; nome interno, IP e porta são recusados. O certificado impede que o nome aponte para outra máquina. */
export function lerLoja(digitado: string) {
  let u: URL
  try { u = new URL(/^[a-z]+:\/\//i.test(digitado) ? digitado : `https://${digitado}`) } catch { throw new ErroCanal('Informe o endereço da loja, como https://www.minhaloja.com.br.') }
  const site = u.hostname.toLowerCase()
  if (u.protocol !== 'https:') throw new ErroCanal('A loja precisa usar https. Confira o endereço ou ative o certificado do site.')
  if (u.port || u.username || u.password || !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(site) || /\.(local|localhost|internal|lan|home|corp|test|invalid|onion)$/.test(site)) throw new ErroCanal('Informe o endereço público da loja, como https://www.minhaloja.com.br.')
  return site + u.pathname.replace(/\/(wp-admin|wp-json|wp-login\.php)(\/.*)?$/, '').replace(/\/+$/, '')
}

async function chamar(a: Acesso, caminho: string, extra: Extra = {}) {
  const url = new URL(`https://${a.conta}/wp-json/wc/v3${caminho}`), { access_token: chave, segredo = '' } = a.credenciais, naUrl = a.credenciais.modo === 'url'
  // Alguns servidores não repassam o cabeçalho de autorização: a documentação manda, então, pôr a chave no endereço.
  if (naUrl) { url.searchParams.set('consumer_key', chave); url.searchParams.set('consumer_secret', segredo) }
  return chamarCanal({ canal: NOME, url: String(url), semDesvio: true, ...(naUrl ? {} : { cabecalhos: { authorization: `Basic ${Buffer.from(`${chave}:${segredo}`).toString('base64')}` } }), ...extra })
}
const ler = async (a: Acesso, caminho: string, extra: Extra = {}) => (await chamar(a, caminho, extra)).dados as J

const meta = (o: J, chave: string) => (o.meta_data as J[] | undefined)?.find(m => m.key === chave)?.value
// CPF, número e bairro não existem no WooCommerce puro: vêm do plugin "Brazilian Market on WooCommerce", que quase toda loja
// brasileira usa. Sem ele, o que der para ler da linha do endereço.
function endereco(p: J, qual: 'billing' | 'shipping'): EnderecoCanal | null {
  const e = p[qual]
  if (!e?.address_1) return null
  const extra = (campo: string) => String(e[campo] || meta(p, `_${qual}_${campo}`) || ''), numero = extra('number'), rua = numero ? { logradouro: String(e.address_1), numero, complemento: '' } : lerRua(e.address_1)
  return { destinatario: [e.first_name, e.last_name].filter(Boolean).join(' '), telefone: digitos(e.phone || p.billing?.phone), cep: digitos(e.postcode), ...rua, complemento: [rua.complemento, e.address_2].filter(Boolean).join(', '), bairro: extra('neighborhood'), cidade: e.city || '', uf: uf(e.state) }
}
function situacao(p: J): SituacaoPedidoCanal {
  if (['cancelled', 'trash'].includes(p.status)) return 'cancelado'
  if (p.status === 'refunded') return 'devolvido'
  if (p.status === 'completed') return 'enviado'
  if (p.status === 'processing') return 'pago'
  // Situação criada pela loja ("em separação"): vale se o pedido já foi pago.
  return !['pending', 'on-hold', 'failed', 'checkout-draft'].includes(p.status) && p.date_paid_gmt ? 'pago' : 'aguardando_pagamento'
}

const anuncioDe = (p: J, v?: J): AnuncioCanal => {
  const x = v ?? p, opcoes = (v?.attributes ?? []).map((o: J) => o.option).filter(Boolean).join(' / ')
  return { externo_id: String(p.id), variacao_id: v ? String(v.id) : '', titulo: `${p.name || 'Produto'}${opcoes ? ` - ${opcoes}` : ''}`, sku: textoOuNulo(x.sku), situacao: p.status === 'publish' && (!v || v.status === 'publish') ? 'ativo' : 'pausado', link: textoOuNulo(x.permalink),
    // 'parent' (estoque do produto inteiro) conta como sem estoque próprio: o primeiro envio cria o da variação.
    estoque: x.manage_stock === true ? Number(x.stock_quantity ?? 0) : null, preco: x.price ? reais(x.price) : null, estoque_do_canal: false, dados: x.sale_price && x.on_sale ? { promocao: '1' } : {} }
}
async function anunciosDo(a: Acesso, p: J): Promise<AnuncioCanal[]> {
  if (p.type === 'grouped' || p.type === 'external') return []
  if (!(p.variations as J[] | undefined)?.length) return p.type === 'variable' ? [] : [anuncioDe(p)]
  const variacoes: J[] = []
  for (let page = 1; ; page++) {
    const r = (await ler(a, `/products/${p.id}/variations?per_page=100&page=${page}&orderby=id&order=asc`)) as J[]
    variacoes.push(...r)
    if (r.length < 100) return variacoes.map(v => anuncioDe(p, v))
  }
}
const caminhoDe = (ref: AnuncioRef) => `/products/${ref.externo_id}${ref.variacao_id ? `/variations/${ref.variacao_id}` : ''}`

export const woocommerce: Conector = {
  plataforma: 'woocommerce',
  variaveis: [],
  autorizacao: () => '',
  async autorizar({ parametros }) {
    const conta = lerLoja(parametros.get('loja') ?? ''), chave = parametros.get('chave') ?? '', segredo = parametros.get('segredo') ?? ''
    if (!/^ck_\w+$/.test(chave) || !/^cs_\w+$/.test(segredo)) throw new ErroCanal('A chave começa com ck_ e o segredo com cs_. Copie os dois como aparecem no WordPress.')
    let acesso: Acesso = { conta, credenciais: { access_token: chave, segredo } }
    const testar = async () => {
      const r = await ler(acesso, '/data/currencies/current', { vazioEm404: true })
      if (!r) throw new ErroCanal('Não encontramos o WooCommerce neste endereço. Confira o endereço e, no WordPress, se os links permanentes não estão no modo "Padrão".')
      if (r.code !== 'BRL') throw new ErroCanal(`Esta loja vende em ${r.code ?? 'outra moeda'}. O Otto só recebe pedidos em reais.`)
    }
    const recusou = (e: unknown) => e instanceof ErroCanal && e.status === 401
    try { await testar() } catch (e) {
      if (!recusou(e)) throw e
      acesso = { conta, credenciais: { ...acesso.credenciais, modo: 'url' } }
      try { await testar() } catch (e2) { throw recusou(e2) ? new ErroCanal('A loja recusou a chave. Confira a chave, o segredo e se a permissão é de Leitura/Gravação.') : e2 }
    }
    await ler(acesso, '/orders?per_page=1&_fields=id'); await ler(acesso, '/products?per_page=1&_fields=id')
    const site = await chamarCanal({ canal: NOME, url: `https://${conta}/wp-json/?_fields=name`, semDesvio: true }).catch(() => null)
    return { ...acesso, expiraEm: null, nome: textoOuNulo(site?.dados?.name) ?? conta }
  },
  async aoConectar(a, enderecoAvisos) {
    // O endereço diz de que loja é o aviso, e o segredo é só dela.
    const delivery_url = `${enderecoAvisos}?loja=${encodeURIComponent(a.conta)}`, secret = segredoDaLoja(a.conta), atuais = (await ler(a, '/webhooks?per_page=100')) as J[]
    for (const topic of AVISOS) {
      const antes = atuais.find(w => w.topic === topic && w.delivery_url === delivery_url)
      // Depois de 5 falhas seguidas a loja desliga o aviso: ao conectar de novo ele volta.
      await ler(a, antes ? `/webhooks/${antes.id}` : '/webhooks', { metodo: antes ? 'PUT' : 'POST', json: { name: `Otto: ${topic}`, topic, delivery_url, secret, status: 'active' } })
    }
  },
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = [], hora = (d: Date) => d.toISOString().slice(0, 19)
    for (let page = 1; page <= 20; page++) {
      const r = (await ler(a, `/orders?${new URLSearchParams({ modified_after: hora(de), modified_before: hora(new Date(ate.getTime() + 1000)), dates_are_gmt: 'true', orderby: 'modified', order: 'asc', per_page: '100', page: String(page), _fields: 'id' })}`)) as J[]
      ids.push(...r.map(p => String(p.id)))
      if (r.length < 100) return { ids, truncado: false }
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = await ler(a, `/orders/${encodeURIComponent(id)}`, { vazioEm404: true })
    if (!p) return null
    if (p.currency !== 'BRL') throw new ErroCanal(`O pedido ${p.number} foi feito em ${p.currency}. O Otto só recebe pedidos em reais.`)
    const itens = (p.line_items as J[]).filter(i => Number(i.quantity) > 0).map(i => ({ externo_id: String(i.product_id || ''), variacao_id: i.variation_id ? String(i.variation_id) : '', sku: textoOuNulo(i.sku), titulo: String(i.name || 'Item'), quantidade: Number(i.quantity), ...dividir(reais(i.subtotal), Number(i.quantity)) }))
    const total = reais(p.total), valores = fecharTotal(reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario - i.desconto, 0)), reais(p.discount_total), reais(p.shipping_total), total)
    const b = p.billing ?? {}, campo = (c: string) => String(b[c] || meta(p, `_billing_${c}`) || ''), cnpj = digitos(campo('cnpj')), cpf = digitos(campo('cpf')), pj = Boolean(cnpj) && (!cpf || /^(2|j)/i.test(campo('persontype')))
    const cobranca = endereco(p, 'billing'), entrega = endereco(p, 'shipping') ?? cobranca, casa = entrega
    return { externo_id: String(p.id), numero: String(p.number ?? p.id), situacao: situacao(p), pedido_em: new Date(`${p.date_created_gmt}Z`).toISOString(),
      comprador: { nome: (pj && b.company) || [b.first_name, b.last_name].filter(Boolean).join(' ') || b.email || 'Comprador da loja', documento: textoOuNulo(pj ? cnpj : cpf), email: textoOuNulo(b.email), telefone: textoOuNulo(digitos(b.phone || campo('cellphone'))), inscricao_estadual: pj ? textoOuNulo(campo('ie')) : null, endereco: cobranca?.cidade && cobranca.uf ? cobranca : entrega },
      entrega, itens, ...valores, total,
      aviso: [(p.refunds as J[] | undefined)?.length && p.status !== 'refunded' ? 'Parte do pagamento foi devolvida ao comprador no WooCommerce. Confira a venda.' : '', casa && (!casa.bairro || casa.numero === 'SN') ? 'Confira o endereço: a loja não informou o bairro ou o número em separado.' : ''].filter(Boolean).join(' ') || null,
      envio: { id: null, transportadora: textoOuNulo(p.shipping_lines?.[0]?.method_title), rastreio: null, link: null, pelo_canal: false, estoque_do_canal: false }, taxas: null }
  },
  async listarAnuncios(a, cursor) {
    const page = Number(cursor ?? 1), produtos = (await ler(a, `/products?per_page=50&page=${page}&orderby=id&order=asc`)) as J[], anuncios: AnuncioCanal[] = []
    for (const p of produtos) anuncios.push(...await anunciosDo(a, p))
    return { anuncios, proximo: produtos.length === 50 ? String(page + 1) : null }
  },
  async lerAnuncio(a, id) {
    const p = await ler(a, `/products/${encodeURIComponent(id)}`, { vazioEm404: true })
    if (p?.parent_id) return []
    return p && p.status !== 'trash' ? anunciosDo(a, p) : []
  },
  async enviarEstoque(a, ref, quantidade) { await ler(a, caminhoDe(ref), { metodo: 'PUT', json: { manage_stock: true, stock_quantity: quantidade } }) },
  // Em promoção, é o preço promocional que o comprador paga; o preço cheio fica como está.
  async enviarPreco(a, ref, preco) { await ler(a, caminhoDe(ref), { metodo: 'PUT', json: { [ref.dados.promocao ? 'sale_price' : 'regular_price']: preco.toFixed(2) } }) },
  async enviarNota(a, pedido, nota) {
    // O WooCommerce não tem campo próprio de nota fiscal: a chave fica nos dados do pedido e numa anotação que a equipe da loja vê.
    const caminho = `/orders/${pedido.externo_id}`, atual = await ler(a, caminho)
    if (meta(atual, 'nfe_chave') === nota.chave) return 'enviada'
    await ler(a, `${caminho}/notes`, { metodo: 'POST', json: { note: `Nota fiscal ${nota.numero}, série ${nota.serie}. Chave de acesso: ${nota.chave}`, customer_note: false } })
    await ler(a, caminho, { metodo: 'PUT', json: { meta_data: [['nfe_chave', nota.chave], ['nfe_numero', nota.numero], ['nfe_serie', nota.serie]].map(([key, value]) => ({ key, value })) } })
    return 'enviada'
  },
  async informarEnvio(a, pedido, envio) {
    const caminho = `/orders/${pedido.externo_id}`, atual = await ler(a, caminho)
    if (['cancelled', 'refunded', 'trash'].includes(atual.status)) return 'dispensado'
    if (envio.rastreio) {
      const feitas = (await ler(a, `${caminho}/notes?type=customer`)) as J[]
      // Anotação para o comprador: a loja manda por e-mail. A mesma não vai duas vezes.
      if (!feitas.some(n => String(n.note).includes(envio.rastreio!))) await ler(a, `${caminho}/notes`, { metodo: 'POST', json: { note: `Seu pedido foi enviado${envio.transportadora ? ` por ${envio.transportadora}` : ''}. Código de rastreio: ${envio.rastreio}${envio.link ? ` (${envio.link})` : ''}`, customer_note: true } })
    }
    if (atual.status !== 'completed') await ler(a, caminho, { metodo: 'PUT', json: { status: 'completed' } })
    return 'enviado'
  },
  lerAviso({ cabecalhos, corpo, parametros }) {
    // Ao cadastrar o aviso, a loja testa o endereço com um corpo sem assinatura.
    if (/^webhook_id=\d+$/.test(corpo)) return []
    const conta = parametros?.get('loja') ?? ''
    if (!conta || !mesmaAssinatura(createHmac('sha256', segredoDaLoja(conta)).update(corpo).digest('base64'), cabecalhos.get('x-wc-webhook-signature'))) return null
    const { id } = JSON.parse(corpo) as { id?: number }, assunto = ({ order: 'pedido', product: 'anuncio' } as const)[cabecalhos.get('x-wc-webhook-resource') ?? '']
    return id && assunto ? [{ conta, assunto, recurso: String(id) }] : []
  },
}
