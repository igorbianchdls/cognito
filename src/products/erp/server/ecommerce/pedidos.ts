// Pedidos das lojas: cada um vira uma venda do ERP (cliente, itens, estoque reservado, conta a receber e nota). O pedido
// original fica guardado, e o que não deu certo aparece com o motivo e é tentado de novo.
import { erpToday } from '@/products/erp/server/core/businessDate'
import { runQuery, withTransaction } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { PLATAFORMA_INFO, type SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { limparDocumento, validCnpj, validCpf } from '@/products/erp/shared/cpfCnpj'
import { cancelErpSale, confirmErpSale, createErpEntityWithClient } from '../core/repository'
import { emitInvoiceAfterConfirm } from '../vendas/autoInvoice'
import { lerXmlGuardado } from '../fiscal/nfe/xmlNotas'
import { comAcesso, lerCanal, type Canal } from './canais'
import { conectorDe } from './canais/registro'
import { ErroCanal, type EnderecoCanal, type NotaCanal, type PedidoCanal, type TaxasCanal } from './canais/tipos'
import { linkDaNota } from './linkNota'
import { avisarNotaFalhou, limparNotaFalhou } from './avisoNota'
import { mudarEntrega } from './expedicao'
import { esperaMs, mensagemDe } from './falhas'
import { APAGADO, DADOS_APAGADOS } from './privacidade'

const PRECISA_DE_ATENCAO = '(p.erro IS NOT NULL OR p.aviso IS NOT NULL)'
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
type Linha = { id: string; canal_id: string; externo_id: string; numero: string; situacao: string; situacao_canal: SituacaoPedidoCanal; dados: PedidoCanal; venda_id: string | null; tentativas: number; erro: string | null; pedido_em: string }

export async function listarPedidos(empresa: number, f: { canal?: number; busca?: string; situacao?: string; pagina?: number }) {
  const params: unknown[] = [empresa], pagina = Math.max(1, f.pagina ?? 1)
  let filtro = ''
  if (f.canal) { params.push(f.canal); filtro += ` AND p.canal_id = $${params.length}` }
  if (f.busca?.trim()) { params.push(`%${f.busca.trim()}%`); filtro += ` AND concat_ws(' ', p.numero, p.externo_id, p.comprador, v.numero) ILIKE $${params.length}` }
  const de = `FROM erp.canais_pedidos p JOIN erp.canais_venda c ON c.empresa_id = p.empresa_id AND c.id = p.canal_id LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id WHERE p.empresa_id = $1${filtro}`
  const recorte = f.situacao === 'erro' ? ` AND ${PRECISA_DE_ATENCAO}` : ['novo', 'aguardando', 'importado', 'cancelado', 'ignorado'].includes(f.situacao ?? '') ? ` AND p.situacao = '${f.situacao}'` : ''
  const [[resumo], linhas] = await Promise.all([
    runQuery(`SELECT count(*)::int AS todos, count(*) FILTER (WHERE ${PRECISA_DE_ATENCAO})::int AS erro, count(*) FILTER (WHERE p.situacao = 'aguardando')::int AS aguardando, count(*) FILTER (WHERE p.situacao = 'importado')::int AS importado,
        coalesce(sum(p.total) FILTER (WHERE p.situacao = 'importado'), 0)::float AS vendido ${de}`, params),
    runQuery(`SELECT p.id::text, p.externo_id, p.numero, p.situacao, p.situacao_canal, p.comprador, p.total::float, p.pedido_em, p.erro, p.aviso, p.venda_id::text, v.numero AS venda_numero, v.status AS venda_status, v.fiscal_status, v.entrega_status,
        p.nota_enviada_em, c.id::text AS canal_id, c.nome AS canal, c.plataforma, p.dados->'itens' AS itens, coalesce((p.dados->'envio'->>'estoque_do_canal')::boolean, false) AS estoque_do_canal
      ${de}${recorte} ORDER BY p.pedido_em DESC, p.id DESC LIMIT 51 OFFSET ${(pagina - 1) * 50}`, params),
  ])
  return { records: linhas.slice(0, 50), hasMore: linhas.length > 50, resumo }
}

export const ACOES_PEDIDO = ['tentar', 'ignorar', 'conferido', 'reenviar_nota'] as const
type AcaoPedido = typeof ACOES_PEDIDO[number]
export async function agirNoPedido(empresa: number, pessoa: number, id: number, acao: AcaoPedido) {
  const [l] = await runQuery<Linha>('SELECT * FROM erp.canais_pedidos WHERE empresa_id = $1 AND id = $2', [empresa, id])
  if (!l) throw new ErpDomainError('NOT_FOUND', 'Pedido não encontrado.', 404)
  if (acao === 'ignorar') {
    if (l.venda_id) throw new ErpDomainError('INVALID_STATE', 'Este pedido já virou venda. Trate pela venda.', 409)
    await runQuery("UPDATE erp.canais_pedidos SET situacao = 'ignorado', erro = NULL, aviso = NULL WHERE empresa_id = $1 AND id = $2", [empresa, id])
    return { id: String(id), situacao: 'ignorado', erro: null }
  }
  if (acao === 'conferido') {
    await runQuery('UPDATE erp.canais_pedidos SET aviso = NULL WHERE empresa_id = $1 AND id = $2', [empresa, id])
    return { id: String(id), situacao: l.situacao, erro: l.erro }
  }
  if (acao === 'reenviar_nota') {
    if (!l.venda_id || !['pago', 'enviado'].includes(l.situacao_canal)) throw new ErpDomainError('INVALID_STATE', 'Só pedidos pagos que viraram venda recebem a nota.', 409)
    await runQuery('UPDATE erp.canais_pedidos SET nota_enviada_em = NULL, aviso = NULL WHERE empresa_id = $1 AND id = $2', [empresa, id])
  }
  if (!l.venda_id && l.dados.dados_apagados) throw new ErpDomainError('INVALID_STATE', 'Os dados do comprador foram apagados a pedido da loja: este pedido não pode mais virar venda.', 409)
  if (l.situacao === 'ignorado') await runQuery("UPDATE erp.canais_pedidos SET situacao = 'novo' WHERE empresa_id = $1 AND id = $2", [empresa, id])
  const canal = await lerCanal(empresa, Number(l.canal_id))
  if (canal.situacao === 'conectado') await receberPedido(empresa, canal, l.externo_id).catch(() => undefined)
  const erro = await processarPedido(empresa, pessoa, canal, id)
  if (erro) throw new ErpDomainError('INVALID_STATE', erro, 409)
  // Se o canal recusar de novo pelo mesmo motivo, o aviso volta a aparecer.
  if (acao === 'reenviar_nota') await runQuery(`UPDATE erp.canais_pedidos SET dados = dados || '{"aviso": null}'::jsonb WHERE empresa_id = $1 AND id = $2`, [empresa, id])
  const [depois] = await runQuery('SELECT id::text, situacao, venda_id::text, erro FROM erp.canais_pedidos WHERE empresa_id = $1 AND id = $2', [empresa, id])
  return depois
}

/** Busca o pedido no canal e guarda como está agora. Devolve o id interno (null: não é um pedido que interessa). */
export async function receberPedido(empresa: number, canal: Canal, externo: string) {
  const p = await comAcesso(empresa, canal, a => conectorDe(canal.plataforma).lerPedido(a, externo))
  if (!p) return null
  const [l] = await runQuery<{ id: string }>(`INSERT INTO erp.canais_pedidos (empresa_id, canal_id, externo_id, numero, situacao_canal, comprador, total, pedido_em, dados, aviso, situacao)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $9::jsonb->>'aviso', CASE WHEN $10::date IS NOT NULL AND ($8::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date < $10::date THEN 'ignorado' ELSE 'novo' END)
    ON CONFLICT (empresa_id, canal_id, externo_id) DO UPDATE SET situacao_canal = excluded.situacao_canal, comprador = CASE WHEN canais_pedidos.dados ? 'dados_apagados' THEN $13 ELSE excluded.comprador END, total = excluded.total, proxima_tentativa_em = now(),
      aviso = CASE WHEN excluded.situacao_canal = 'devolvido' AND canais_pedidos.situacao_canal <> 'devolvido' AND canais_pedidos.venda_id IS NOT NULL THEN $12
        WHEN excluded.dados->>'aviso' IS DISTINCT FROM canais_pedidos.dados->>'aviso' THEN excluded.dados->>'aviso'
        WHEN canais_pedidos.venda_id IS NOT NULL AND canais_pedidos.total <> excluded.total AND excluded.situacao_canal NOT IN ('cancelado', 'devolvido') THEN $11 ELSE canais_pedidos.aviso END,
      dados = CASE WHEN canais_pedidos.dados ? 'dados_apagados' THEN excluded.dados || $14::jsonb ELSE excluded.dados END, situacao = CASE WHEN canais_pedidos.situacao = 'cancelado' AND canais_pedidos.venda_id IS NULL AND excluded.situacao_canal NOT IN ('cancelado', 'devolvido') THEN 'novo' ELSE canais_pedidos.situacao END RETURNING id::text`,
  [empresa, canal.id, p.externo_id, p.numero.slice(0, 100), p.situacao, p.comprador.nome.slice(0, 200), p.total, p.pedido_em, JSON.stringify(p), canal.configuracao.importar_desde, `O valor deste pedido mudou na loja (agora ${brl(p.total)}). Confira a venda.`,
    'O pedido foi devolvido na loja. Registre a devolução na venda para o estoque e o dinheiro voltarem.', APAGADO, DADOS_APAGADOS])
  if (p.taxas) await gravarTaxas(empresa, Number(l.id), p.total, p.taxas)
  return Number(l.id)
}
const gravarTaxas = (empresa: number, pedido: number, bruto: number, t: TaxasCanal) =>
  runQuery(`INSERT INTO erp.canais_repasses (empresa_id, pedido_id, bruto, comissao, frete, outros, liberado_em) VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (empresa_id, pedido_id) DO UPDATE SET bruto = excluded.bruto, comissao = excluded.comissao, frete = excluded.frete, outros = excluded.outros, liberado_em = coalesce(excluded.liberado_em, canais_repasses.liberado_em)
    WHERE canais_repasses.recebido_em IS NULL`, [empresa, pedido, bruto, t.comissao, t.frete, t.outros, t.liberado_em])

/** Tarifas que o canal só informa depois do envio: consulta os pedidos enviados, uma vez por dia, até o dinheiro ser liberado. */
export async function buscarTaxas(empresa: number, canal: Canal, ate: number) {
  const conector = conectorDe(canal.plataforma)
  if (!conector.lerTaxas) return
  const linhas = await runQuery<{ id: string; dados: PedidoCanal; total: number }>(`SELECT p.id::text, p.dados, p.total::float FROM erp.canais_pedidos p LEFT JOIN erp.canais_repasses r ON r.empresa_id = p.empresa_id AND r.pedido_id = p.id
    WHERE p.empresa_id = $1 AND p.canal_id = $2 AND p.situacao = 'importado' AND p.situacao_canal IN ('enviado', 'entregue', 'devolvido') AND p.pedido_em > now() - interval '90 days' AND r.recebido_em IS NULL
      AND (r.liberado_em IS NULL OR r.liberado_em >= current_date - 2) AND (p.taxas_lidas_em IS NULL OR p.taxas_lidas_em < now() - interval '1 day') ORDER BY p.taxas_lidas_em NULLS FIRST, p.id LIMIT 10`, [empresa, canal.id])
  for (const l of linhas) {
    if (Date.now() >= ate) return
    const taxas = await comAcesso(empresa, canal, a => conector.lerTaxas!(a, l.dados))
    if (taxas) await gravarTaxas(empresa, Number(l.id), l.total, taxas)
    await runQuery('UPDATE erp.canais_pedidos SET taxas_lidas_em = now() WHERE empresa_id = $1 AND id = $2', [empresa, l.id])
  }
}

/** Leva o pedido até onde ele deve estar. Devolve o erro (já guardado no pedido) ou null. */
export async function processarPedido(empresa: number, pessoa: number, canal: Canal, id: number): Promise<string | null> {
  const [l] = await runQuery<Linha>('SELECT id::text, canal_id::text, externo_id, numero, situacao, situacao_canal, dados, venda_id::text, tentativas, erro, pedido_em FROM erp.canais_pedidos WHERE empresa_id = $1 AND id = $2', [empresa, id])
  if (!l || l.situacao === 'ignorado') return null
  try {
    // Devolvido antes de virar venda: não há o que lançar.
    if (l.situacao_canal === 'cancelado' || (l.situacao_canal === 'devolvido' && !l.venda_id)) await cancelar(empresa, pessoa, l)
    else if (l.situacao_canal === 'aguardando_pagamento' && !l.venda_id) await marcar(empresa, id, 'aguardando')
    else {
      const venda = await importar(empresa, pessoa, canal, l)
      await acompanhar(empresa, pessoa, canal, l, venda)
    }
    await runQuery('UPDATE erp.canais_pedidos SET erro = NULL, tentativas = 0 WHERE empresa_id = $1 AND id = $2', [empresa, id])
    return null
  } catch (e) {
    if (e instanceof ErroCanal && e.tipo === 'reconectar') throw e
    const erro = mensagemDe(e)
    await runQuery('UPDATE erp.canais_pedidos SET erro = $3, tentativas = tentativas + 1, proxima_tentativa_em = now() + make_interval(secs => $4) WHERE empresa_id = $1 AND id = $2', [empresa, id, erro, esperaMs(l.tentativas, e) / 1000])
    return erro
  }
}
const marcar = (empresa: number, id: number | string, situacao: string) => runQuery('UPDATE erp.canais_pedidos SET situacao = $3 WHERE empresa_id = $1 AND id = $2', [empresa, id, situacao])

async function cancelar(empresa: number, pessoa: number, l: Linha) {
  if (l.venda_id) {
    const [v] = await runQuery<{ status: string }>('SELECT status FROM erp.vendas WHERE empresa_id = $1 AND id = $2', [empresa, l.venda_id])
    if (v && v.status !== 'cancelada') {
      try { await cancelErpSale({ tenantId: empresa, actorId: pessoa, id: Number(l.venda_id), reason: `Pedido ${l.numero} cancelado na loja` }) }
      catch (e) { if (e instanceof ErpDomainError) throw new ErpDomainError('INVALID_STATE', `O pedido foi cancelado na loja, mas a venda não pôde ser cancelada: ${e.message}`, 409); throw e }
    }
  }
  await marcar(empresa, l.id, 'cancelado')
}

async function importar(empresa: number, pessoa: number, canal: Canal, l: Linha): Promise<number> {
  let venda = l.venda_id ? Number(l.venda_id) : null
  if (!venda) {
    const itens = await produtosDosItens(empresa, canal, l.dados)
    venda = await withTransaction(async client => {
      // Trava o pedido: duas rotinas ao mesmo tempo não criam duas vendas.
      const antes = (await client.query('SELECT venda_id FROM erp.canais_pedidos WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [empresa, l.id])).rows[0]
      if (antes?.venda_id) return Number(antes.venda_id)
      const chave = `loja:${canal.id}:${l.externo_id}`
      const cliente = await clienteDoPedido(client, empresa, pessoa, l.dados)
      const criada = await createErpEntityWithClient(client, { tenantId: empresa, actorId: pessoa, entityId: 'pedidos', idempotencyKey: chave, values: valoresDaVenda(canal, l.dados, cliente, itens) })
      await client.query('UPDATE erp.canais_pedidos SET venda_id = $3 WHERE empresa_id = $1 AND id = $2', [empresa, l.id, Number(criada.id)])
      return Number(criada.id)
    })
  }
  const [v] = await runQuery<{ status: string; versao: number }>('SELECT status, versao FROM erp.vendas WHERE empresa_id = $1 AND id = $2', [empresa, venda])
  if (canal.configuracao.confirmar_venda && v?.status === 'rascunho') {
    // Na loja virtual o estoque baixa quando o pedido sai (expedicao.ts).
    await confirmErpSale({ tenantId: empresa, actorId: pessoa, saleId: venda, expectedVersion: Number(v.versao), entregarDepois: true })
    if (!l.dados.envio.estoque_do_canal) {
      const nota = await emitInvoiceAfterConfirm(empresa, pessoa, venda).catch(() => ({ status: 'falha', mensagem: 'falha ao preparar a nota' }))
      if (nota?.status === 'falha') await avisarNotaFalhou(empresa, venda, nota.mensagem)
    }
  }
  if (l.situacao !== 'importado') await marcar(empresa, l.id, 'importado')
  return venda
}

export function valoresDaVenda(canal: Canal, p: PedidoCanal, cliente: number, itens: { item_id: number; quantidade: number; valor_unitario: number; desconto: number; descricao: string }[]) {
  const c = canal.configuracao, info = PLATAFORMA_INFO[canal.plataforma]
  // A loja usa o horário de Brasília; numa empresa com fuso atrás dele, o pedido do fim da noite já seria de "amanhã" (VD-29).
  const pedidoEm = new Date(p.pedido_em).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), hoje = erpToday()
  const data = pedidoEm < hoje ? pedidoEm : hoje, vencimento = new Date(`${data}T12:00:00Z`)
  vencimento.setUTCDate(vencimento.getUTCDate() + c.prazo_recebimento_dias)
  const entrega = p.entrega && p.entrega.logradouro && p.entrega.cidade && p.entrega.uf ? p.entrega : null
  return {
    tipo_documento: 'venda', cliente_id: cliente, data_venda: data, data_vencimento: vencimento.toISOString().slice(0, 10),
    observacoes: `Pedido ${p.numero} - ${canal.nome}`, frete: p.frete, desconto: p.desconto, tipo_desconto: 'valor',
    itens: itens.map(i => ({ tipo: 'produto', ...i })),
    ...(c.local_estoque_id ? { local_estoque_id: c.local_estoque_id } : {}), ...(c.conta_financeira_id ? { conta_financeira_id: c.conta_financeira_id } : {}),
    ...(c.metodo_pagamento_id ? { metodo_pagamento_id: c.metodo_pagamento_id } : {}), ...(c.categoria_id ? { categoria_id: c.categoria_id } : {}),
    // Marketplace contrata o transporte (terceiros); na loja própria, quem envia é a empresa.
    modalidade_frete: p.envio.pelo_canal ? 'terceiros' : 'emitente', volumes: 1, especie_volumes: 'Volume',
    ...(entrega ? { entrega_endereco: entrega } : {}), presenca_comprador: 2,
    ...(info.marketplace ? { intermediador_cnpj: c.intermediador_cnpj ?? info.cnpj, intermediador_id: canal.conta } : {}),
  }
}

/** O produto do ERP de cada item: pelo anúncio ligado ou, sem anúncio, pelo SKU. */
async function produtosDosItens(empresa: number, canal: Canal, p: PedidoCanal) {
  if (!p.itens.length) throw new ErpDomainError('VALIDATION_ERROR', 'O pedido veio sem itens.', 422)
  const saida: { item_id: number; quantidade: number; valor_unitario: number; desconto: number; descricao: string }[] = []
  for (const i of p.itens) {
    const [r] = await runQuery<{ anuncio: string | null; porsku: string | null }>(`SELECT (SELECT a.produto_id FROM erp.canais_anuncios a WHERE a.empresa_id = $1 AND a.canal_id = $2 AND a.externo_id = $3 AND a.variacao_id = $4) AS anuncio,
        (SELECT CASE WHEN count(*) = 1 THEN min(p.id) END FROM erp.produtos p WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.formato <> 'com_variacoes' AND lower(p.sku) = lower(nullif(btrim($5), ''))) AS porsku`,
    [empresa, canal.id, i.externo_id, i.variacao_id, i.sku])
    const produto = Number(r?.anuncio ?? r?.porsku ?? 0)
    if (!produto) throw new ErpDomainError('VALIDATION_ERROR', `Ligue o item "${i.titulo}"${i.sku ? ` (SKU ${i.sku})` : ''} a um produto, em Anúncios, ou cadastre o produto com este SKU.`, 422)
    if (!(i.valor_unitario > 0)) throw new ErpDomainError('VALIDATION_ERROR', `O item "${i.titulo}" veio sem preço (brinde). Lance esta venda pela tela de vendas e ignore o pedido.`, 422)
    saida.push({ item_id: produto, quantidade: i.quantidade, valor_unitario: i.valor_unitario, desconto: i.desconto, descricao: i.titulo.slice(0, 200) })
  }
  return saida
}

/** O mesmo CPF/CNPJ (ou, sem documento, o mesmo e-mail) já cadastrado é usado; senão, cadastra o cliente. */
async function clienteDoPedido(client: Parameters<typeof createErpEntityWithClient>[0], empresa: number, pessoa: number, p: PedidoCanal) {
  const b = p.comprador, documento = limparDocumento(b.documento), endereco: EnderecoCanal = b.endereco ?? p.entrega ?? {}
  const achado = documento
    ? (await client.query("SELECT id, eh_cliente FROM erp.entidades WHERE empresa_id = $1 AND upper(regexp_replace(coalesce(documento, ''), '[^0-9A-Za-z]', '', 'g')) = $2 AND excluido_em IS NULL ORDER BY eh_cliente DESC, id LIMIT 1", [empresa, documento])).rows[0]
    : b.email ? (await client.query('SELECT id, eh_cliente FROM erp.entidades WHERE empresa_id = $1 AND lower(email) = lower($2) AND documento IS NULL AND eh_cliente AND excluido_em IS NULL ORDER BY id LIMIT 1', [empresa, b.email])).rows[0] : null
  if (achado) {
    if (!achado.eh_cliente) await client.query('UPDATE erp.entidades SET eh_cliente = true, versao = versao + 1, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2', [empresa, achado.id, pessoa])
    return Number(achado.id)
  }
  const pj = documento.length === 14, ie = String(b.inscricao_estadual ?? '').replace(/\D/g, '')
  const criado = await createErpEntityWithClient(client, { tenantId: empresa, actorId: pessoa, entityId: 'clientes', values: {
    nome: b.nome.trim().slice(0, 200) || 'Cliente da loja', tipo: pj ? 'PJ' : 'PF', status: 'ativo', ...(documento && (validCpf(documento) || validCnpj(documento)) ? { documento } : {}), ...(b.email ? { email: b.email } : {}), ...(b.telefone ? { celular: b.telefone } : {}),
    ...(pj ? { indicador_inscricao_estadual: ie ? 'contribuinte' : 'nao_contribuinte', ...(ie ? { inscricao_estadual: ie } : {}) } : {}),
    ...(endereco.logradouro ? { cep: endereco.cep ?? '', logradouro: endereco.logradouro, numero: endereco.numero || 'SN', complemento: endereco.complemento ?? '', bairro: endereco.bairro ?? '', cidade: endereco.cidade ?? '', uf: endereco.uf ?? '' } : {}),
  } })
  return Number(criado.id)
}

/** Depois da venda: envio marcado no canal vira entrega no ERP; nota e rastreio do ERP vão para o canal. */
async function acompanhar(empresa: number, pessoa: number, canal: Canal, l: Linha, venda: number) {
  const conector = conectorDe(canal.plataforma), p = l.dados
  const ler = async () => (await runQuery<{ status: string; entrega: string; rastreio: string | null; link: string | null; transportadora: string | null; despachado_em: string | null; nota_enviada: boolean; envio_informado: boolean }>(
    `SELECT v.status, v.entrega_status AS entrega, v.codigo_rastreio AS rastreio, v.url_rastreio AS link, v.despachado_em, (SELECT t.nome FROM erp.entidades t WHERE t.empresa_id = v.empresa_id AND t.id = v.transportadora_id) AS transportadora,
       o.nota_enviada_em IS NOT NULL AS nota_enviada, o.envio_informado_em IS NOT NULL AS envio_informado FROM erp.vendas v JOIN erp.canais_pedidos o ON o.empresa_id = v.empresa_id AND o.venda_id = v.id WHERE v.empresa_id = $1 AND v.id = $2`, [empresa, venda]))[0]
  let v = await ler(), adiar = false
  if (v?.status !== 'confirmada') return
  // Venda do centro do canal (Full, FBA): a nota e o envio são do canal.
  if (!p.envio.estoque_do_canal && !v.nota_enviada && conector.enviarNota && ['pago', 'enviado'].includes(l.situacao_canal)) {
    const nota = await notaDaVenda(empresa, venda)
    if (nota) {
      await limparNotaFalhou(empresa, venda)
      const r = await comAcesso(empresa, canal, a => conector.enviarNota!(a, p, nota))
      if (r !== 'aguardar') await runQuery('UPDATE erp.canais_pedidos SET nota_enviada_em = now(), aviso = coalesce($3, aviso) WHERE empresa_id = $1 AND id = $2', [empresa, l.id, typeof r === 'object' ? r.aviso : null])
      else adiar = true
    }
  }
  const noCanal = l.situacao_canal === 'entregue' || l.situacao_canal === 'devolvido' ? 'entregue' : l.situacao_canal === 'enviado' ? 'despachado' : null
  if (noCanal && (['pendente', 'separado'].includes(v.entrega) || (noCanal === 'entregue' && v.entrega === 'despachado'))) {
    await mudarEntrega(empresa, pessoa, venda, { situacao: noCanal, ...(p.envio.rastreio ? { codigo_rastreio: p.envio.rastreio.slice(0, 80) } : {}), ...(p.envio.link && /^https?:/.test(p.envio.link) ? { url_rastreio: p.envio.link.slice(0, 500) } : {}) })
    await runQuery('UPDATE erp.canais_pedidos SET envio_informado_em = coalesce(envio_informado_em, now()) WHERE empresa_id = $1 AND id = $2', [empresa, l.id])
    v = await ler()
  }
  if (!v.envio_informado && !noCanal && v.entrega === 'despachado' && conector.informarEnvio && !p.envio.estoque_do_canal) {
    const r = await comAcesso(empresa, canal, a => conector.informarEnvio!(a, p, { rastreio: v.rastreio, link: v.link, transportadora: v.transportadora, enviado_em: new Date(v.despachado_em ?? Date.now()).toISOString() }))
    if (r !== 'aguardar') await runQuery('UPDATE erp.canais_pedidos SET envio_informado_em = now(), aviso = coalesce($3, aviso) WHERE empresa_id = $1 AND id = $2', [empresa, l.id, typeof r === 'object' ? r.aviso : null])
    else adiar = true
  }
  // O canal ainda não aceita a nota ou o envio: pergunta de novo em 10 minutos, sem insistir a cada minuto.
  if (adiar) await runQuery("UPDATE erp.canais_pedidos SET proxima_tentativa_em = now() + interval '10 minutes' WHERE empresa_id = $1 AND id = $2", [empresa, l.id])
}

async function notaDaVenda(empresa: number, venda: number): Promise<NotaCanal | null> {
  const [n] = await runQuery<Record<string, string>>(`SELECT n.id::text, n.chave_acesso, n.numero, n.serie, n.valor_total::text, n.valor_produtos::text, coalesce(n.autorizada_em, n.emitida_em, n.criado_em) AS emitida_em, n.ambiente FROM erp.notas_fiscais n
    WHERE n.empresa_id = $1 AND n.venda_id = $2 AND n.tipo = 'nfe' AND n.direcao = 'saida' AND n.status = 'emitida' AND n.excluido_em IS NULL AND n.chave_acesso IS NOT NULL ORDER BY n.id DESC LIMIT 1`, [empresa, venda])
  // Nota de teste (homologação) não vai para o canal.
  if (!n || n.ambiente === 'homologacao') return null
  const xml = await lerXmlGuardado(null, empresa, n.id, 'nfe_autorizada', n.chave_acesso)
  if (!xml) return null
  return { chave: n.chave_acesso, numero: n.numero, serie: n.serie, emitida_em: new Date(n.emitida_em).toISOString(), valor: Number(n.valor_total), valor_produtos: Number(n.valor_produtos), cfop: /<CFOP>(\d{4})<\/CFOP>/.exec(xml)?.[1] ?? '', xml, cnpj: n.chave_acesso.slice(6, 20), link: linkDaNota(empresa, Number(n.id)) }
}

/** Pedidos com algo a fazer: a importar, com nota ou rastreio para enviar, com envio marcado no canal, ou com erro na hora de tentar de novo. */
export async function pedidosParaProcessar(empresa: number, canal: Canal) {
  const c = conectorDe(canal.plataforma)
  return (await runQuery<{ id: string }>(`SELECT p.id::text FROM erp.canais_pedidos p LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id
    WHERE p.empresa_id = $1 AND p.canal_id = $2 AND p.situacao <> 'ignorado' AND p.proxima_tentativa_em <= now() AND (p.situacao = 'novo' OR (p.situacao = 'aguardando' AND p.situacao_canal <> 'aguardando_pagamento')
      OR (p.situacao = 'importado' AND (p.erro IS NOT NULL OR (p.situacao_canal = 'cancelado' AND p.tentativas < 5)
        OR (v.status = 'confirmada' AND ((p.situacao_canal = 'enviado' AND v.entrega_status IN ('pendente', 'separado')) OR (p.situacao_canal IN ('entregue', 'devolvido') AND v.entrega_status IN ('pendente', 'separado', 'despachado'))))
        OR (v.status = 'confirmada' AND NOT coalesce((p.dados->'envio'->>'estoque_do_canal')::boolean, false) AND (
          ($3 AND p.nota_enviada_em IS NULL AND p.situacao_canal IN ('pago', 'enviado') AND EXISTS (SELECT 1 FROM erp.notas_fiscais n WHERE n.empresa_id = v.empresa_id AND n.venda_id = v.id AND n.tipo = 'nfe' AND n.status = 'emitida' AND n.ambiente IS DISTINCT FROM 'homologacao' AND n.excluido_em IS NULL))
          OR ($4 AND p.envio_informado_em IS NULL AND p.situacao_canal = 'pago' AND v.entrega_status = 'despachado'))))))
    ORDER BY p.erro IS NOT NULL, p.pedido_em LIMIT 100`, [empresa, canal.id, Boolean(c.enviarNota), Boolean(c.informarEnvio)])).map(r => Number(r.id))
}

export async function etiquetaDoPedido(empresa: number, id: number) {
  const [l] = await runQuery<Linha>('SELECT canal_id::text, dados FROM erp.canais_pedidos WHERE empresa_id = $1 AND id = $2', [empresa, id])
  if (!l) throw new ErpDomainError('NOT_FOUND', 'Pedido não encontrado.', 404)
  const canal = await lerCanal(empresa, Number(l.canal_id)), conector = conectorDe(canal.plataforma)
  if (!conector.etiqueta || !l.dados.envio.pelo_canal) throw new ErpDomainError('INVALID_STATE', 'A etiqueta deste pedido é gerada no painel da loja.', 409)
  return comAcesso(empresa, canal, a => conector.etiqueta!(a, l.dados))
}
