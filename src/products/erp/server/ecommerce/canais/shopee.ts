// Shopee (open.shopee.com, API v2). Toda chamada é assinada, e os erros vêm como HTTP 200 com o campo "error".
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { baixarDoCanal, chamarCanal, digitos, dividir, esperar, reais, renovando, textoOuNulo, uf, variavel, venceEm } from './http'
import { ErroCanal, type Acesso, type AnuncioCanal, type Conector, type EnderecoCanal, type Renovacao } from './tipos'

const NOME = 'Shopee', TOKEN_RUIM = /error_auth|invalid_acc?ess?_?token|invalid_acceess_token|access_token/i
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any
type Parametros = Record<string, string | number | string[]>

const api = () => process.env.SHOPEE_API_URL?.trim().replace(/\/+$/, '') || 'https://partner.shopeemobile.com'
/** Endereço assinado: partner_id + caminho + hora [+ token + loja], com a chave do aplicativo. */
function assinado(caminho: string, a: Acesso | null, parametros: Parametros = {}) {
  const parceiro = variavel('SHOPEE_PARTNER_ID'), hora = String(Math.floor(Date.now() / 1000)), acesso = a ? a.credenciais.access_token + a.conta : ''
  const q = new URLSearchParams({ partner_id: parceiro, timestamp: hora, sign: createHmac('sha256', variavel('SHOPEE_PARTNER_KEY')).update(parceiro + caminho + hora + acesso).digest('hex'), ...(a ? { access_token: a.credenciais.access_token, shop_id: a.conta } : {}) })
  for (const [k, v] of Object.entries(parametros)) for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(x))
  return `${api()}${caminho}?${q}`
}
function conferir(d: J) {
  if (!d?.error) return
  const motivo = String(d.message || d.error).slice(0, 300)
  if (TOKEN_RUIM.test(String(d.error))) throw new ErroCanal(`A Shopee recusou o acesso: ${motivo}. Conecte a loja de novo.`, 'reconectar', undefined, 401)
  if (/rate_limit|too_many|error_limit/i.test(String(d.error))) throw new ErroCanal('A Shopee pediu para esperar (muitas chamadas).', 'temporario', 60_000, 429)
  throw new ErroCanal(`A Shopee recusou: ${motivo}.`, /error_(server|network|database|inner|system)/i.test(String(d.error)) ? 'temporario' : 'definitivo')
}
async function chamar(a: Acesso, caminho: string, p: { parametros?: Parametros; json?: unknown; corpo?: BodyInit } = {}): Promise<J> {
  const { dados } = await chamarCanal({ canal: NOME, url: assinado(`/api/v2/${caminho}`, a, p.parametros), tokenInvalido: TOKEN_RUIM, ...(p.json !== undefined ? { metodo: 'POST', json: p.json } : p.corpo ? { metodo: 'POST', corpo: p.corpo } : {}) })
  conferir(dados)
  return dados?.response ?? dados
}
async function token(caminho: string, campos: J): Promise<Renovacao> {
  const { dados } = await chamarCanal({ canal: NOME, url: assinado(caminho, null), metodo: 'POST', json: { ...campos, partner_id: Number(variavel('SHOPEE_PARTNER_ID')) } })
  if (dados?.error || !dados?.access_token) throw new ErroCanal(`A Shopee não autorizou: ${dados?.message || dados?.error || 'tente conectar de novo'}.`)
  return { credenciais: { access_token: String(dados.access_token), refresh_token: String(dados.refresh_token) }, expiraEm: venceEm(dados.expire_in, 14400) }
}

// ---------------------------------------------------------------- pedidos

const SITUACOES: Record<string, SituacaoPedidoCanal> = { UNPAID: 'aguardando_pagamento', PENDING: 'aguardando_pagamento', INVOICE_PENDING: 'pago', READY_TO_SHIP: 'pago', PROCESSED: 'pago', RETRY_SHIP: 'pago', IN_CANCEL: 'aguardando_pagamento', SHIPPED: 'enviado', TO_CONFIRM_RECEIVE: 'entregue', COMPLETED: 'entregue', CANCELLED: 'cancelado', TO_RETURN: 'devolvido' }
const CAMPOS = 'buyer_user_id,buyer_username,recipient_address,item_list,pay_time,buyer_cpf_id,fulfillment_flag,package_list,shipping_carrier,total_amount,invoice_data,estimated_shipping_fee,actual_shipping_fee'
/** A Shopee esconde dados do comprador (***) conforme a fase do pedido. */
const visivel = (v: unknown) => { const t = String(v ?? '').trim(); return t && !t.includes('**') ? t : '' }

/** O endereço vem numa linha só: "Rua das Flores, 123, Apto 4, Centro, São Paulo, SP, 01001000". */
export function lerEndereco(r: J): EnderecoCanal | null {
  const cheio = visivel(r?.full_address), cidade = visivel(r?.city), estado = uf(r?.state)
  if (!cheio || !cidade || !estado) return null
  const cep = digitos(r.zipcode), igual = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }) === 0
  const partes = cheio.split(',').map(x => x.trim()).filter(x => x && digitos(x) !== cep && !igual(x, cidade) && uf(x) !== estado && !/^(brasil|brazil|br)$/i.test(x))
  const [logradouro = '', ...resto] = partes
  const n = resto.findIndex(x => /^(n[º°.]?\s*)?\d+[a-z]?$|^s\/?n$/i.test(x)), numero = n >= 0 ? resto.splice(n, 1)[0].replace(/^n[º°.]?\s*/i, '') : (/\s(\d+)$/.exec(logradouro)?.[1] ?? 'SN')
  const distrito = visivel(r.district) || visivel(r.town), bairro = distrito && !igual(distrito, cidade) ? distrito : resto.at(-1) ?? ''
  return { destinatario: visivel(r.name), telefone: digitos(visivel(r.phone)), cep, logradouro: n < 0 && numero !== 'SN' ? logradouro.replace(/\s\d+$/, '') : logradouro, numero, complemento: resto.filter(x => !igual(x, bairro)).join(', '), bairro, cidade, uf: estado }
}

/** A nota enviada fica "pending" com o motivo quando a Shopee não a aceita (sem motivo, ela só está esperando a nota). */
function avisoDoPedido(p: J, situacao: SituacaoPedidoCanal) {
  if (p.order_status === 'IN_CANCEL') return 'O comprador pediu o cancelamento na Shopee. Responda lá antes de enviar.'
  const motivo = String(p.invoice_data?.pending_reason ?? '').trim().replace(/[.\s]+$/, '')
  if (!['pago', 'enviado'].includes(situacao) || p.invoice_data?.status !== 'pending' || !motivo || motivo === '-') return null
  return `A Shopee recusou a nota fiscal deste pedido: ${motivo.slice(0, 300)}. Confira a nota e use Enviar nota de novo.`
}

const chaveItem = (i: J) => `${i.item_id}:${Number(i.model_id) || ''}`
async function repasse(a: Acesso, id: string): Promise<J | null> {
  try { return (await chamar(a, 'payment/get_escrow_detail', { parametros: { order_sn: id } }))?.order_income ?? null }
  catch (e) { if (e instanceof ErroCanal && e.tipo === 'definitivo') return null; throw e }
}

// ---------------------------------------------------------------- anúncios

const soma = (v: J[] | undefined) => (v ?? []).reduce((s: number, x: J) => s + (Number(x.stock) || 0), 0)
const locaisDe = (v: J[] | undefined) => (v ?? []).map(x => x.location_id).filter(Boolean).join(',')
async function anunciosDe(a: Acesso, ids: string[]): Promise<AnuncioCanal[]> {
  if (!ids.length) return []
  const itens = ((await chamar(a, 'product/get_item_base_info', { parametros: { item_id_list: ids.join(',') } }))?.item_list ?? []) as J[], saida: AnuncioCanal[] = []
  for (const i of itens) {
    if (['BANNED', 'SELLER_DELETE', 'SHOPEE_DELETE', 'DELETED'].includes(i.item_status)) continue
    const base = { externo_id: String(i.item_id), situacao: i.item_status === 'NORMAL' ? 'ativo' as const : 'pausado' as const, link: `https://shopee.com.br/product/${a.conta}/${i.item_id}` }
    if (!i.has_model) {
      const e = i.stock_info_v2 ?? {}
      saida.push({ ...base, variacao_id: '', titulo: i.item_name, sku: textoOuNulo(i.item_sku), estoque: soma(e.seller_stock), preco: reais(i.price_info?.[0]?.original_price), estoque_do_canal: soma(e.shopee_stock) > 0 && soma(e.seller_stock) === 0, dados: { locais: locaisDe(e.seller_stock) } })
      continue
    }
    const modelos = await chamar(a, 'product/get_model_list', { parametros: { item_id: String(i.item_id) } })
    for (const m of (modelos?.model ?? []) as J[]) {
      const e = m.stock_info_v2 ?? {}
      saida.push({ ...base, variacao_id: String(m.model_id), titulo: `${i.item_name} - ${m.model_name ?? ''}`, sku: textoOuNulo(m.model_sku || i.item_sku), estoque: soma(e.seller_stock), preco: reais(m.price_info?.[0]?.original_price), estoque_do_canal: Boolean(m.is_fulfillment_by_shopee), dados: { locais: locaisDe(e.seller_stock) } })
    }
  }
  return saida
}
const semFalha = (r: J) => { const f = r?.failure_list?.[0]; if (f) throw new ErroCanal(`A Shopee recusou: ${f.failed_reason ?? 'motivo não informado'}.`) }

/** O pedido inteiro ou, quando a Shopee o dividiu, um dos pacotes (ela recusa a chamada sem o número do pacote). */
type Parte = { order_sn: string; package_number?: string }
/** Pacote que já saiu ou não vai mais sair: não tem etiqueta a imprimir. */
const PACOTE_ENCERRADO = /PICKUP_DONE|PICKUP_FAILED|DELIVERY|CANCEL|INVALID|LOST|COD_REJECTED/

/** Combina o envio na Shopee: entrega no ponto de postagem quando existe; senão, a primeira coleta sugerida. */
async function combinarEnvio(a: Acesso, parte: Parte) {
  const p = await chamar(a, 'logistics/get_shipping_parameter', { parametros: parte }), precisa = p?.info_needed ?? {}
  if (precisa.dropoff && !precisa.dropoff.some((x: string) => /tracking|real_name|slug/.test(x))) {
    const ponto = precisa.dropoff.includes('branch_id') ? p.dropoff?.branch_list?.[0]?.branch_id : null
    return chamar(a, 'logistics/ship_order', { json: { ...parte, dropoff: ponto ? { branch_id: ponto } : {} } })
  }
  const enderecos = (p?.pickup?.address_list ?? []) as J[], endereco = enderecos.find(e => e.address_flag?.includes('pickup_address')) ?? enderecos[0]
  if (!precisa.pickup || !endereco) throw new ErroCanal('A Shopee pede dados de envio que só dá para informar no painel dela. Organize o envio lá e tente a etiqueta de novo.')
  const horario = endereco.time_slot_list?.find((h: J) => h.flags?.includes('recommended')) ?? endereco.time_slot_list?.[0]
  return chamar(a, 'logistics/ship_order', { json: { ...parte, pickup: { address_id: endereco.address_id, ...(horario?.pickup_time_id ? { pickup_time_id: horario.pickup_time_id } : {}) } } })
}

export const shopee: Conector = {
  plataforma: 'shopee',
  variaveis: ['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY'],
  // A Shopee não devolve o "state": ele vai dentro do endereço de retorno.
  autorizacao: ({ estado, retorno }) => assinado('/api/v2/shop/auth_partner', null, { redirect: `${retorno}?state=${encodeURIComponent(estado)}` }),
  async autorizar({ parametros }) {
    const conta = parametros.get('shop_id') ?? ''
    if (!/^\d+$/.test(conta)) throw new ErroCanal('Autorize com a conta da loja (não a conta principal do grupo de lojas).')
    const r = await token('/api/v2/auth/token/get', { code: parametros.get('code') ?? '', shop_id: Number(conta) }), acesso = { conta, credenciais: r.credenciais }
    return { ...r, conta, nome: String((await chamar(acesso, 'shop/get_shop_info'))?.shop_name ?? NOME) }
  },
  renovar: a => renovando(NOME, () => token('/api/v2/auth/access_token/get', { refresh_token: a.credenciais.refresh_token, shop_id: Number(a.conta) })),
  async pedidosAlterados(a, de, ate) {
    const ids: string[] = []
    let cursor = ''
    for (let i = 0; i < 20; i++) {
      const r = await chamar(a, 'order/get_order_list', { parametros: { time_range_field: 'update_time', time_from: Math.floor(de.getTime() / 1000), time_to: Math.floor(ate.getTime() / 1000), page_size: 100, ...(cursor ? { cursor } : {}) } })
      ids.push(...((r?.order_list ?? []) as J[]).map(o => String(o.order_sn)))
      if (!r?.more || !r.next_cursor) return { ids, truncado: false }
      cursor = r.next_cursor
    }
    return { ids, truncado: true }
  },
  async lerPedido(a, id) {
    const p = ((await chamar(a, 'order/get_order_detail', { parametros: { order_sn_list: id, response_optional_fields: CAMPOS, request_order_status_pending: 'true' } }))?.order_list ?? [])[0] as J
    if (!p) return null
    const situacao = SITUACOES[p.order_status] ?? 'aguardando_pagamento'
    const renda = ['aguardando_pagamento', 'cancelado'].includes(situacao) ? null : await repasse(a, id), linhas = (renda?.items ?? []) as J[]
    const itens = (p.item_list as J[]).flatMap(i => {
      const quantidade = Number(i.model_quantity_purchased) - (situacao === 'cancelado' ? 0 : Number(i.cancelled_qty) || 0)
      if (!(quantidade > 0)) return []
      let preco = { valor_unitario: reais(i.model_discounted_price), desconto: 0 }
      if (!preco.valor_unitario) {
        // Oferta em conjunto: o preço da linha só aparece no repasse.
        const doItem = linhas.filter(l => chaveItem(l) === chaveItem(i)), n = doItem.reduce((s, l) => s + Number(l.quantity_purchased), 0), valor = doItem.reduce((s, l) => s + Number(l.discounted_price), 0)
        if (n && valor) preco = dividir((valor / n) * quantidade, quantidade)
        else if (situacao === 'pago') throw new ErroCanal('A Shopee ainda não informou o preço dos itens deste pedido.', 'temporario')
      }
      return [{ externo_id: String(i.item_id), variacao_id: Number(i.model_id) ? String(i.model_id) : '', sku: textoOuNulo(i.model_sku || i.item_sku), titulo: [i.item_name, i.model_name].filter(Boolean).join(' - '), quantidade, ...preco }]
    })
    const bruto = reais(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario - i.desconto, 0)), cupom = Math.min(reais(renda?.voucher_from_seller), bruto), total = reais(bruto - cupom)
    const comissao = reais((Number(renda?.commission_fee) || 0) + (Number(renda?.service_fee) || 0) + (Number(renda?.seller_transaction_fee) || 0)), liquido = reais(renda?.escrow_amount)
    const entrega = lerEndereco(p.recipient_address), pacote = p.package_list?.[0], fim = situacao === 'entregue' && p.order_status === 'COMPLETED' ? new Date(Number(p.update_time) * 1000).toISOString().slice(0, 10) : null
    return { externo_id: String(p.order_sn), numero: String(p.order_sn), situacao, pedido_em: new Date(Number(p.create_time) * 1000).toISOString(),
      comprador: { nome: visivel(p.recipient_address?.name) || visivel(p.buyer_username) || 'Comprador da Shopee', documento: textoOuNulo(digitos(visivel(p.buyer_cpf_id))), email: null, telefone: textoOuNulo(digitos(visivel(p.recipient_address?.phone))), endereco: entrega },
      // O frete é pago pelo comprador à Shopee, que contrata o transporte: não entra na venda nem na nota.
      entrega, itens, frete: 0, desconto: cupom, total,
      aviso: avisoDoPedido(p, situacao),
      envio: { id: textoOuNulo(pacote?.package_number), transportadora: textoOuNulo(pacote?.shipping_carrier || p.shipping_carrier), rastreio: null, link: null, pelo_canal: true, estoque_do_canal: p.fulfillment_flag === 'fulfilled_by_shopee' },
      taxas: renda ? { comissao, frete: 0, outros: reais(total - comissao - liquido), liberado_em: fim } : null }
  },
  async listarAnuncios(a, cursor) {
    const r = await chamar(a, 'product/get_item_list', { parametros: { offset: Number(cursor ?? 0), page_size: 50, item_status: ['NORMAL', 'UNLIST'] } })
    return { anuncios: await anunciosDe(a, ((r?.item ?? []) as J[]).map(i => String(i.item_id))), proximo: r?.has_next_page ? String(r.next_offset) : null }
  },
  lerAnuncio: (a, id) => anunciosDe(a, [id]),
  async enviarEstoque(a, ref, quantidade) {
    const locais = (ref.dados.locais ?? '').split(',').filter(Boolean)
    // O estoque do ERP é um só: vai todo para o primeiro depósito e zera nos outros.
    semFalha(await chamar(a, 'product/update_stock', { json: { item_id: Number(ref.externo_id), stock_list: [{ model_id: Number(ref.variacao_id || 0), seller_stock: locais.length ? locais.map((location_id, i) => ({ location_id, stock: i === 0 ? quantidade : 0 })) : [{ stock: quantidade }] }] } }))
  },
  async enviarPreco(a, ref, preco) {
    semFalha(await chamar(a, 'product/update_price', { json: { item_id: Number(ref.externo_id), price_list: [{ model_id: Number(ref.variacao_id || 0), original_price: preco }] } }))
  },
  async enviarNota(a, pedido, nota) {
    const corpo = new FormData()
    corpo.set('order_sn', pedido.externo_id)
    corpo.set('file_type', '4')
    corpo.set('file', new Blob([nota.xml], { type: 'application/xml' }), `${nota.chave}.xml`)
    await chamar(a, 'order/upload_invoice_doc', { corpo })
    return 'enviada'
  },
  informarEnvio: async () => 'dispensado',
  async etiqueta(a, pedido) {
    const id = pedido.externo_id
    const atual = ((await chamar(a, 'order/get_order_detail', { parametros: { order_sn_list: id, response_optional_fields: 'package_list' } }))?.order_list ?? [])[0] as J
    if (atual?.order_status === 'INVOICE_PENDING') throw new ErroCanal('A Shopee espera a nota fiscal para liberar o envio. Emita a NF-e da venda e tente de novo.')
    if (!['READY_TO_SHIP', 'PROCESSED', 'RETRY_SHIP'].includes(atual?.order_status)) throw new ErroCanal('Este pedido não está na fase de etiqueta na Shopee.')
    const pacotes = ((atual.package_list ?? []) as J[]).filter(p => p.package_number)
    let partes: Parte[] = [{ order_sn: id }]
    if (pacotes.length > 1) {
      const abertos = pacotes.filter(p => !PACOTE_ENCERRADO.test(String(p.logistics_status)))
      if (!abertos.length) throw new ErroCanal('Nenhum pacote deste pedido está na fase de etiqueta na Shopee.')
      // A Shopee só junta no mesmo arquivo as etiquetas da mesma transportadora.
      if (new Set(abertos.map(p => p.shipping_carrier ?? '')).size > 1) throw new ErroCanal('A Shopee dividiu este pedido em pacotes de transportadoras diferentes. Imprima as etiquetas no painel dela.')
      const parte = (p: J): Parte => ({ order_sn: id, package_number: String(p.package_number) })
      // Se um pacote falhar, a nova tentativa não combina de novo o que já foi combinado.
      for (const p of abertos) if (p.logistics_status !== 'LOGISTICS_REQUEST_CREATED') await combinarEnvio(a, parte(p))
      partes = abertos.map(parte)
    } else if (atual.order_status !== 'PROCESSED') await combinarEnvio(a, partes[0])
    const rastreios = await Promise.all(partes.map(async parte => {
      let rastreio = ''
      for (let i = 0; i < 6 && !rastreio; i++) { if (i) await esperar(1500); rastreio = String((await chamar(a, 'logistics/get_tracking_number', { parametros: parte }))?.tracking_number ?? '') }
      if (!rastreio) throw new ErroCanal('O envio foi combinado, mas a Shopee ainda está gerando o rastreio. Tente a etiqueta de novo em um minuto.', 'temporario')
      return rastreio
    }))
    const sugeridos = new Set(((await chamar(a, 'logistics/get_shipping_document_parameter', { json: { order_list: partes } }))?.result_list ?? []).map((r: J) => r.suggest_shipping_document_type).filter(Boolean))
    // O arquivo é de um tipo só: se os pacotes pedem tipos diferentes, vai o comum a todos.
    const tipo = sugeridos.size === 1 ? String([...sugeridos][0]) : 'NORMAL_AIR_WAYBILL', documentos = partes.map(parte => ({ ...parte, shipping_document_type: tipo }))
    const recusado = (((await chamar(a, 'logistics/create_shipping_document', { json: { order_list: documentos.map((d, i) => ({ ...d, tracking_number: rastreios[i] })) } }))?.result_list ?? []) as J[]).find(r => r.fail_error)
    if (recusado) throw new ErroCanal(`A Shopee não gerou a etiqueta: ${recusado.fail_message || recusado.fail_error}.`)
    for (let i = 0; i < 10; i++) {
      const prontos = ((await chamar(a, 'logistics/get_shipping_document_result', { json: { order_list: documentos } }))?.result_list ?? []) as J[], falha = prontos.find(r => r.status === 'FAILED')
      if (falha) throw new ErroCanal(`A Shopee não gerou a etiqueta: ${falha.fail_message || falha.fail_error || 'motivo não informado'}.`)
      if (prontos.length >= partes.length && prontos.every(r => r.status === 'READY')) {
        const pdf = await baixarDoCanal({ canal: NOME, url: assinado('/api/v2/logistics/download_shipping_document', a), metodo: 'POST', json: { shipping_document_type: tipo, order_list: partes }, cabecalhos: { accept: '*/*' }, tokenInvalido: TOKEN_RUIM })
        // Erro também vem com HTTP 200, em JSON.
        if (pdf[0] === 0x7b) conferir(JSON.parse(new TextDecoder().decode(pdf)))
        return pdf
      }
      await esperar(1000)
    }
    throw new ErroCanal('A Shopee ainda está gerando a etiqueta. Tente de novo em um minuto.', 'temporario')
  },
  lerAviso({ cabecalhos, corpo, endereco }) {
    // Os avisos têm chave própria no painel (Push Partner Key). Sem ela configurada, vale a do aplicativo.
    const chave = process.env.SHOPEE_PUSH_KEY?.trim() || variavel('SHOPEE_PARTNER_KEY')
    const certa = Buffer.from(createHmac('sha256', chave).update(`${endereco}|${corpo}`).digest('hex')), veio = Buffer.from(cabecalhos.get('authorization') ?? '')
    if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return null
    const d = JSON.parse(corpo) as { code?: number; shop_id?: number; data?: J }, conta = String(d.shop_id ?? d.data?.shop_id ?? '')
    if (d.code === 2) return conta ? [{ conta, assunto: 'desconectado', recurso: 'app' }] : []
    const id = d.data?.ordersn ?? d.data?.order_sn
    return conta && id ? [{ conta, assunto: 'pedido', recurso: String(id) }] : []
  },
}
