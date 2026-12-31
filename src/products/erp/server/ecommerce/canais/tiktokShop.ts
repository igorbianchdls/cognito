// TikTok Shop (partner.tiktokshop.com, Open API 202309+). Toda chamada é assinada e o erro pode vir com HTTP 200 e "code" diferente de 0.
// No Brasil o pedido só é despachado depois que o TikTok confere a NF-e: enviar o arquivo não basta, é preciso esperar o resultado.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { baixarDoCanal, chamarCanal, digitos, esperar, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type AvisoCanal, type Conector, type EnderecoCanal, type ItemPedidoCanal, type Renovacao } from './tipos'

const NOME = 'TikTok Shop', TOKEN_RUIM = /expired credentials|(access_token|access-token|access token)[^.]*(invalid|expired)/i
const AVISOS = ['ORDER_STATUS_CHANGE', 'PACKAGE_UPDATE', 'RECIPIENT_ADDRESS_UPDATE', 'CANCELLATION_STATUS_CHANGE', 'RETURN_STATUS_CHANGE', 'INVOICE_STATUS_CHANGE', 'PRODUCT_STATUS_CHANGE', 'PRODUCT_INFORMATION_CHANGE', 'PRODUCT_CREATION', 'SELLER_DEAUTHORIZATION']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any

const api = () => process.env.TIKTOK_SHOP_API_URL?.trim().replace(/\/+$/, '') || 'https://open-api.tiktokglobalshop.com'
const hmac = (texto: string) => createHmac('sha256', variavel('TIKTOK_SHOP_APP_SECRET')).update(texto).digest('hex')
/** Assinatura: segredo + caminho + parâmetros em ordem alfabética + corpo + segredo. O token vai no cabeçalho e não entra. */
export function assinar(caminho: string, parametros: Record<string, string>, corpo: string) {
  const segredo = variavel('TIKTOK_SHOP_APP_SECRET')
  return hmac(segredo + caminho + Object.keys(parametros).sort().map(k => k + parametros[k]).join('') + corpo + segredo)
}
class ErroTikTok extends ErroCanal { constructor(m: string, tipo: ErroCanal['tipo'], readonly codigo: number, espera?: number, status?: number) { super(m, tipo, espera, status) } }
function conferir(d: J) {
  const codigo = Number(d?.code)
  if (!codigo) return
  const motivo = String(d.message || codigo).slice(0, 300).replace(/\.$/, '')
  if (codigo === 105002 || TOKEN_RUIM.test(motivo)) throw new ErroTikTok(`O TikTok Shop recusou o acesso: ${motivo}. Conecte a loja de novo.`, 'reconectar', codigo, undefined, 401)
  if (codigo === 36009002) throw new ErroTikTok('O TikTok Shop pediu para esperar (muitas chamadas).', 'temporario', codigo, 60_000, 429)
  throw new ErroTikTok(`O TikTok Shop recusou: ${motivo}.`, codigo === 36009003 || /try again later|timeout|system process error/i.test(motivo) ? 'temporario' : 'definitivo', codigo)
}
async function chamar(a: Acesso, caminho: string, p: { metodo?: string; parametros?: Record<string, string>; json?: unknown } = {}): Promise<J> {
  const corpo = p.json === undefined ? '' : JSON.stringify(p.json), q: Record<string, string> = { ...p.parametros, app_key: variavel('TIKTOK_SHOP_APP_KEY'), timestamp: String(Math.floor(Date.now() / 1000)), ...(a.credenciais.cifra ? { shop_cipher: a.credenciais.cifra } : {}) }
  const { dados } = await chamarCanal({ canal: NOME, url: `${api()}${caminho}?${new URLSearchParams({ ...q, sign: assinar(caminho, q, corpo) })}`, metodo: p.metodo ?? (corpo ? 'POST' : 'GET'), tokenInvalido: TOKEN_RUIM,
    cabecalhos: { 'content-type': 'application/json', 'x-tts-access-token': a.credenciais.access_token }, ...(corpo ? { corpo } : {}) })
  conferir(dados)
  return dados?.data
}
/** Alterações em lote respondem "code 0" mesmo quando um item falhou. */
const semFalha = (r: J) => { const e = r?.errors?.[0]; if (e) throw new ErroTikTok(`O TikTok Shop recusou: ${String(e.detail?.extra_errors?.[0]?.message || e.message || 'motivo não informado').replace(/\.$/, '')}.`, 'definitivo', Number(e.code)) }
async function token(caminho: string, campos: Record<string, string>): Promise<Renovacao> {
  const { dados } = await chamarCanal({ canal: NOME, url: `https://auth.tiktok-shops.com/api/v2/token/${caminho}?${new URLSearchParams({ app_key: variavel('TIKTOK_SHOP_APP_KEY'), app_secret: variavel('TIKTOK_SHOP_APP_SECRET'), ...campos })}` }), d = dados?.data
  if (dados?.code || !d?.access_token) throw new ErroCanal(`O TikTok Shop não autorizou: ${dados?.message || 'tente conectar de novo'}.`)
  // O vencimento vem como data (segundos desde 1970), não como duração.
  const vence = Number(d.access_token_expire_in) * 1000
  return { credenciais: { access_token: String(d.access_token), refresh_token: String(d.refresh_token) }, expiraEm: vence > Date.now() ? new Date(vence) : venceEm(0, 86400) }
}

// ---------------------------------------------------------------- pedidos

const SITUACOES: Record<string, SituacaoPedidoCanal> = { UNPAID: 'aguardando_pagamento', ON_HOLD: 'aguardando_pagamento', AWAITING_SHIPMENT: 'pago', PARTIALLY_SHIPPING: 'pago', AWAITING_COLLECTION: 'pago', IN_TRANSIT: 'enviado', DELIVERED: 'entregue', COMPLETED: 'entregue', CANCELLED: 'cancelado' }
/** O TikTok esconde nome e telefone (***) quando o transporte é dele. */
const visivel = (v: unknown) => { const t = String(v ?? '').trim(); return t && !t.includes('**') ? t : '' }
const pedidoDe = async (a: Acesso, id: string): Promise<J> => ((await chamar(a, '/order/202507/orders', { parametros: { ids: id } }))?.orders ?? [])[0]

/** No Brasil as linhas são bairro, rua, número e complemento. Se a terceira não for um número, a ordem mudou: melhor sem endereço do que um errado na nota. */
export function lerEndereco(r: J): EnderecoCanal | null {
  const [bairro, logradouro, numero, complemento] = [1, 2, 3, 4].map(i => visivel(r?.[`address_line${i}`])), niveis = (r?.district_info ?? []) as J[], nivel = (n: string) => visivel(niveis.find(x => x.address_level === n)?.address_name)
  const estado = uf(nivel('L1')), cidade = nivel('L2')
  if (!logradouro || !cidade || !estado || (numero && !/^(n[º°.]?\s*)?\d+[\s-]*[a-z]?$|^s\/?n$/i.test(numero))) return null
  return { destinatario: visivel(r.name), telefone: telefone(r.phone_number), cep: digitos(r.postal_code), logradouro, numero: /^\D*$/.test(numero) ? 'SN' : numero.replace(/^n[º°.]?\s*/i, ''), complemento, bairro, cidade, uf: estado }
}
const telefone = (v: unknown) => digitos(visivel(v).replace(/^\(?\+55\)?/, ''))

/** Cada unidade vendida vem numa linha: junta as iguais. O desconto da plataforma é pago à loja pelo TikTok e não diminui a venda. */
function itensDe(p: J): ItemPedidoCanal[] {
  const linhas = ((p.line_items ?? []) as J[]).filter(l => p.status === 'CANCELLED' || l.display_status !== 'CANCELLED'), juntos = new Map<string, ItemPedidoCanal>()
  for (const l of linhas) {
    const valor_unitario = reais((Number(l.sale_price) || 0) + (Number(l.platform_discount) || 0)), chave = `${l.product_id}:${l.sku_id}:${valor_unitario}`, antes = juntos.get(chave)
    if (antes) antes.quantidade++
    else juntos.set(chave, { externo_id: String(l.product_id), variacao_id: String(l.sku_id), sku: textoOuNulo(l.seller_sku), titulo: [l.product_name, l.sku_name].filter(x => x && !/^default$/i.test(x)).join(' - '), quantidade: 1, valor_unitario, desconto: 0 })
  }
  return [...juntos.values()]
}

// ---------------------------------------------------------------- anúncios

function anunciosDe(p: J): AnuncioCanal[] {
  if (['DRAFT', 'DELETED'].includes(p.status)) return []
  return ((p.skus ?? []) as J[]).map(s => {
    const estoque = (s.inventory ?? []) as J[], variacao = ((s.sales_attributes ?? []) as J[]).map(x => x.value_name).filter(Boolean).join(' / ') || (p.skus.length > 1 ? s.seller_sku : ''), preco = Number(s.price?.tax_exclusive_price || s.price?.sale_price)
    return { externo_id: String(p.id), variacao_id: String(s.id), titulo: [p.title, variacao].filter(Boolean).join(' - '), sku: textoOuNulo(s.seller_sku), situacao: p.status === 'ACTIVATE' ? 'ativo' : 'pausado', link: null,
      estoque: estoque.length ? estoque.reduce((t, x) => t + (Number(x.quantity) || 0), 0) : null, preco: preco ? reais(preco) : null, estoque_do_canal: false, dados: { depositos: estoque.map(x => x.warehouse_id).filter(Boolean).join(',') } }
  })
}

// ---------------------------------------------------------------- envio

const simples = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase()
const pacotesDe = (p: J) => [...new Set([...((p.packages ?? []) as J[]).map(x => x.id), ...((p.line_items ?? []) as J[]).filter(l => l.display_status !== 'CANCELLED').map(l => l.package_id)].filter(Boolean).map(String))]
/** Combina o envio: entrega no ponto de postagem quando existe; senão, a primeira coleta livre. */
async function combinarEnvio(a: Acesso, pacote: string) {
  const h = await chamar(a, `/fulfillment/202309/packages/${pacote}/handover_time_slots`), coleta = ((h?.pickup_slots ?? []) as J[]).find(x => x.avaliable ?? x.available)
  if (!h?.can_drop_off && !(h?.can_pickup && coleta)) throw new ErroCanal('O TikTok Shop não oferece agora um ponto de postagem nem horário de coleta para este pacote. Organize o envio no painel dele.')
  await chamar(a, `/fulfillment/202309/packages/${pacote}/ship`, { json: h.can_drop_off ? { handover_method: 'DROP_OFF' } : { handover_method: 'PICKUP', pickup_slot: { start_time: coleta.start_time, end_time: coleta.end_time } } })
}

export const tiktokShop: Conector = {
  plataforma: 'tiktok_shop',
  variaveis: ['TIKTOK_SHOP_APP_KEY', 'TIKTOK_SHOP_APP_SECRET', 'TIKTOK_SHOP_SERVICE_ID'],
  // O endereço de retorno é o que está cadastrado no aplicativo.
  autorizacao: ({ estado }) => `https://services.tiktokshop.com/open/authorize?${new URLSearchParams({ service_id: variavel('TIKTOK_SHOP_SERVICE_ID'), state: estado })}`,
  async autorizar({ parametros }) {
    const code = parametros.get('code')
    if (!code || code === 'null') throw new ErroCanal('A autorização não foi concluída no TikTok Shop.')
    const r = await token('get', { auth_code: code, grant_type: 'authorized_code' }), lojas = ((await chamar({ conta: '', credenciais: r.credenciais }, '/authorization/202309/shops'))?.shops ?? []) as J[], loja = lojas.find(s => s.region === 'BR')
    if (!loja) throw new ErroCanal('Esta conta não tem uma loja do TikTok Shop no Brasil.')
    return { ...r, credenciais: { ...r.credenciais, cifra: String(loja.cipher) }, conta: String(loja.id), nome: String(loja.name || NOME) }
  },
  renovar: a => renovando(NOME, async () => { const r = await token('refresh', { refresh_token: a.credenciais.refresh_token ?? '', grant_type: 'refresh_token' }); return { ...r, credenciais: { ...a.credenciais, ...r.credenciais } } }),
  async aoConectar(a, address) { for (const event_type of AVISOS) await chamar(a, '/event/202309/webhooks', { metodo: 'PUT', json: { address, event_type } }) },
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    let pagina = ''
    for (let i = 0; i < 20; i++) {
      const r = await chamar(a, '/order/202309/orders/search', { parametros: { page_size: '100', sort_field: 'update_time', sort_order: 'ASC', ...(pagina ? { page_token: pagina } : {}) }, json: { update_time_ge: Math.floor(de.getTime() / 1000), update_time_lt: Math.floor(ate.getTime() / 1000) + 1 } })
      ids.push(...((r?.orders ?? []) as J[]).map(o => String(o.id)))
      if (!r?.next_page_token) return { ids, truncado: false }
      pagina = r.next_page_token
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = await pedidoDe(a, id)
    if (!p) return null
    const situacao = SITUACOES[p.status] ?? 'aguardando_pagamento', itens = itensDe(p), pelo_canal = p.shipping_type !== 'SELLER', v = p.payment ?? {}, entrega = lerEndereco(p.recipient_address)
    // Transporte do TikTok: o frete é cobrado por ele e não entra na venda. Transporte da loja: o frete é da loja, com a parte que o TikTok paga.
    const frete = pelo_canal ? 0 : reais((Number(v.shipping_fee) || 0) + (Number(v.shipping_fee_platform_discount) || 0) + (Number(v.shipping_fee_cofunded_discount) || 0))
    const total = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0) + frete)
    return { externo_id: String(p.id), numero: String(p.id), situacao, pedido_em: new Date(Number(p.create_time) * 1000).toISOString(),
      comprador: { nome: visivel(p.cpf_name) || visivel(p.recipient_address?.name) || 'Comprador do TikTok Shop', documento: textoOuNulo(digitos(visivel(p.cpf))), email: null, telefone: textoOuNulo(telefone(p.recipient_address?.phone_number)), endereco: entrega },
      entrega, itens, frete, desconto: 0, total,
      aviso: p.is_buyer_request_cancel ? 'O comprador pediu o cancelamento no TikTok Shop. Responda lá antes de enviar.' : p.status === 'AWAITING_SHIPMENT' && !entrega ? 'O TikTok Shop não informou o endereço completo. Preencha o endereço na venda antes de emitir a nota.' : null,
      envio: { id: pacotesDe(p)[0] ?? null, transportadora: textoOuNulo(p.shipping_provider), rastreio: textoOuNulo(p.tracking_number), link: null, pelo_canal, estoque_do_canal: p.fulfillment_type === 'FULFILLMENT_BY_TIKTOK' },
      // O valor certo só existe depois da liquidação: ver lerTaxas.
      taxas: null }
  },
  async lerTaxas(a, pedido) {
    const r = await chamar(a, `/finance/202501/orders/${pedido.externo_id}/statement_transactions`)
    if (!r?.sku_transactions?.length) return null
    const comissao = reais(-(Number(r.fee_and_tax_amount) || 0)), frete = reais(-(Number(r.shipping_cost_amount) || 0))
    return { comissao, frete, outros: reais(pedido.total - comissao - frete - (Number(r.settlement_amount) || 0)), liberado_em: null }
  },
  async listarAnuncios(a, cursor) {
    const r = await chamar(a, '/product/202502/products/search', { parametros: { page_size: '100', ...(cursor ? { page_token: cursor } : {}) }, json: { status: 'ALL' } })
    return { anuncios: ((r?.products ?? []) as J[]).flatMap(anunciosDe), proximo: textoOuNulo(r?.next_page_token) }
  },
  async lerAnuncio(a, id) { const p = await chamar(a, `/product/202309/products/${id}`); return p ? anunciosDe({ ...p, id }) : [] },
  async enviarEstoque(a, ref, quantidade) {
    const depositos = (ref.dados.depositos ?? '').split(',').filter(Boolean)
    // O estoque do ERP é um só: vai todo para o primeiro depósito e zera nos outros.
    semFalha(await chamar(a, `/product/202309/products/${ref.externo_id}/inventory/update`, { json: { skus: [{ id: ref.variacao_id, inventory: depositos.length ? depositos.map((warehouse_id, i) => ({ warehouse_id, quantity: i === 0 ? quantidade : 0 })) : [{ quantity: quantidade }] }] } }))
  },
  async enviarPreco(a, ref, preco) {
    semFalha(await chamar(a, `/product/202309/products/${ref.externo_id}/prices/update`, { json: { skus: [{ id: ref.variacao_id, price: { amount: preco.toFixed(2), currency: 'BRL' } }] } }))
  },
  async enviarNota(a, pedido, nota) {
    const p = await pedidoDe(a, pedido.externo_id), fase = String(p?.need_upload_invoice ?? '')
    if (!p || p.status === 'CANCELLED' || fase === 'NO_NEED') return 'dispensada'
    const pacotes = pacotesDe(p)
    // Pedido dividido: o TikTok marca como enviada já na nota do primeiro pacote.
    if (fase === 'INVOICE_UPLOADED') return pacotes.length > 1 ? { aviso: 'O TikTok Shop dividiu este pedido em mais de um pacote. Confira no painel dele se a nota fiscal foi aceita em todos.' } : 'enviada'
    if (fase !== 'NEED_INVOICE' || !pacotes.length) return 'aguardar'
    const r = await chamar(a, '/fulfillment/202502/invoice/upload', { json: { invoices: pacotes.map(package_id => ({ package_id, order_ids: [pedido.externo_id], file_type: 'XML', file: Buffer.from(nota.xml).toString('base64') })) } })
    // 10007014: a nota já foi enviada e está na conferência.
    semFalha({ errors: ((r?.errors ?? []) as J[]).filter(e => Number(e.code) !== 10007014) })
    // Recusada antes: vai de novo (a SEFAZ pode ter demorado), e a pessoa vê o problema enquanto isso.
    if (p.seller_invoice_upload_status === 'INVALID') throw new ErroCanal('O TikTok Shop recusou a nota fiscal. Enviamos de novo; se continuar, veja o motivo no painel dele. Os mais comuns: CNPJ diferente do cadastrado lá, nota cancelada ou já usada em outro pedido, e depósito em outro estado sem o local de retirada na nota.', 'temporario', 600_000)
    return 'aguardar'
  },
  async informarEnvio(a, pedido, envio) {
    if (pedido.envio.pelo_canal) return 'dispensado'
    const p = await pedidoDe(a, pedido.externo_id)
    if (!p || p.status !== 'AWAITING_SHIPMENT') return 'dispensado'
    if (['NEED_INVOICE', 'INVOICE_PROCESSING', 'UNKNOWN'].includes(p.need_upload_invoice)) return 'aguardar'
    if (!envio.rastreio) return { aviso: 'O TikTok Shop só aceita o envio com código de rastreio. Informe o envio no painel dele.' }
    const lista = ((await chamar(a, `/logistics/202309/delivery_options/${p.delivery_option_id}/shipping_providers`))?.shipping_providers ?? []) as J[], nome = simples(envio.transportadora)
    const transportadora = nome ? lista.find(x => simples(x.name) === nome) ?? lista.find(x => simples(x.name) && (nome.includes(simples(x.name)) || simples(x.name).includes(nome))) : undefined
    if (!transportadora) return { aviso: `O TikTok Shop não reconhece a transportadora "${envio.transportadora ?? 'não informada'}". Informe o envio no painel dele. Aceitas: ${lista.map(x => x.name).join(', ').slice(0, 300)}.` }
    const pacotes = pacotesDe(p)
    if (pacotes.length !== 1) return { aviso: 'O TikTok Shop dividiu este pedido em mais de um pacote. Informe o rastreio de cada um no painel dele.' }
    await chamar(a, `/fulfillment/202309/packages/${pacotes[0]}/ship`, { json: { self_shipment: { tracking_number: envio.rastreio, shipping_provider_id: String(transportadora.id) } } })
    return 'enviado'
  },
  async etiqueta(a, pedido) {
    const p = await pedidoDe(a, pedido.externo_id)
    if (!['AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING', 'AWAITING_COLLECTION'].includes(p?.status)) throw new ErroCanal('Este pedido não está na fase de etiqueta no TikTok Shop.')
    if (p.need_upload_invoice === 'NEED_INVOICE') throw new ErroCanal('O TikTok Shop espera a nota fiscal para liberar o envio. Emita a NF-e da venda e tente de novo.')
    if (['INVOICE_PROCESSING', 'UNKNOWN'].includes(p.need_upload_invoice)) throw new ErroCanal('O TikTok Shop ainda está conferindo a nota fiscal. Tente a etiqueta de novo em alguns minutos.', 'temporario')
    const pacotes = pacotesDe(p)
    if (pacotes.length !== 1) throw new ErroCanal(pacotes.length ? 'O TikTok Shop dividiu este pedido em mais de um pacote. Imprima as etiquetas no painel dele.' : 'O TikTok Shop ainda está preparando o pacote. Tente de novo em um minuto.', pacotes.length ? 'definitivo' : 'temporario')
    if ((await chamar(a, `/fulfillment/202309/packages/${pacotes[0]}`))?.package_status === 'TO_FULFILL') await combinarEnvio(a, pacotes[0])
    for (let i = 0; i < 8; i++) {
      if (i) await esperar(1500)
      try {
        const r = await chamar(a, `/fulfillment/202309/packages/${pacotes[0]}/shipping_documents`, { parametros: { document_type: 'SHIPPING_LABEL', document_size: 'A6', document_format: 'PDF' } })
        if (r?.doc_url) return await baixarDoCanal({ canal: NOME, url: String(r.doc_url), cabecalhos: { accept: '*/*' } })
      } catch (e) {
        // Ainda gerando (11034037, 11034023, 21023022) ou envio recém-combinado (21023035, 21042104).
        if (!(e instanceof ErroTikTok) || ![11034037, 11034023, 21023022, 21023034, 21023035, 21042104].includes(e.codigo)) throw e
      }
    }
    throw new ErroCanal('O TikTok Shop ainda está gerando a etiqueta. Tente de novo em um minuto.', 'temporario')
  },
  lerAviso({ cabecalhos, corpo }) {
    const certa = Buffer.from(hmac(variavel('TIKTOK_SHOP_APP_KEY') + corpo)), veio = Buffer.from(cabecalhos.get('authorization') ?? '')
    if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return null
    // Alguns ids vêm como número grande demais para o JavaScript: viram texto antes da leitura.
    const d = JSON.parse(corpo.replace(/([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"')) as { type?: number; shop_id?: string; data?: J }, conta = String(d.shop_id ?? ''), x = d.data ?? {}
    if (!conta) return []
    if (d.type === 6) return [{ conta, assunto: 'desconectado', recurso: 'app' }]
    if (x.product_id) return [{ conta, assunto: 'anuncio', recurso: String(x.product_id) }]
    const pedidos = [x.order_id, ...(x.order_ids ?? []), ...((x.package_list ?? []) as J[]).flatMap(p => p.order_id_list ?? [])].filter(Boolean).map(String)
    return [...new Set(pedidos)].map((recurso): AvisoCanal => ({ conta, assunto: 'pedido', recurso }))
  },
}
