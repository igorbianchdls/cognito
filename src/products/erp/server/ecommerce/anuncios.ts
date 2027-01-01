// Anúncios das lojas e o produto do ERP de cada um. O estoque é sempre o do ERP: a cada minuto, o que mudou é enviado.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import type { Plataforma } from '@/products/erp/shared/ecommerce'
import { listarFotos } from '../cadastros/fotosProduto'
import { comAcesso, lerCanal, type Canal } from './canais'
import { conectorDe } from './canais/registro'
import { ErroCanal, type AnuncioCanal, type AnuncioRef } from './canais/tipos'
import { esperaMs, mensagemDe } from './falhas'

export const anuncioBody = z.object({ produto_id: z.number().int().positive().nullable().optional(), preco_proprio: z.number().positive().max(1e9).nullable().optional() }).strict()
export const publicarBody = z.object({ canal_id: z.number().int().positive(), produto_id: z.number().int().positive() }).strict()

export async function listarAnuncios(empresa: number, f: { canal?: number; busca?: string; situacao?: string; pagina?: number }) {
  const params: unknown[] = [empresa], pagina = Math.max(1, f.pagina ?? 1)
  let filtro = ''
  if (f.canal) { params.push(f.canal); filtro += ` AND a.canal_id = $${params.length}` }
  if (f.busca?.trim()) { params.push(`%${f.busca.trim()}%`); filtro += ` AND concat_ws(' ', a.titulo, a.sku, a.externo_id, p.nome, p.sku) ILIKE $${params.length}` }
  const de = `FROM erp.canais_anuncios a JOIN erp.canais_venda c ON c.empresa_id = a.empresa_id AND c.id = a.canal_id AND c.situacao <> 'desconectado'
    LEFT JOIN erp.produtos p ON p.empresa_id = a.empresa_id AND p.id = a.produto_id WHERE a.empresa_id = $1 AND a.situacao <> 'encerrado'${filtro}`
  const recorte = f.situacao === 'sem_produto' ? ' AND a.produto_id IS NULL' : f.situacao === 'erro' ? ' AND a.erro IS NOT NULL' : f.situacao === 'ligados' ? ' AND a.produto_id IS NOT NULL' : ''
  const [[resumo], linhas] = await Promise.all([
    runQuery(`SELECT count(*)::int AS todos, count(*) FILTER (WHERE a.produto_id IS NULL)::int AS sem_produto, count(*) FILTER (WHERE a.produto_id IS NOT NULL)::int AS ligados, count(*) FILTER (WHERE a.erro IS NOT NULL)::int AS erro ${de}`, params),
    runQuery(`SELECT a.id::text, a.externo_id, a.variacao_id, a.titulo, a.sku, a.situacao, a.link, a.estoque_do_canal, a.preco_canal::float, a.preco_proprio::float, a.estoque_enviado, a.preco_enviado::float, a.enviado_em, a.erro,
        a.produto_id::text, p.nome AS produto, p.sku AS produto_sku, c.id::text AS canal_id, c.nome AS canal, c.plataforma ${de}${recorte} ORDER BY a.titulo, a.id LIMIT 51 OFFSET ${(pagina - 1) * 50}`, params),
  ])
  return { records: linhas.slice(0, 50), hasMore: linhas.length > 50, resumo }
}

export async function alterarAnuncio(empresa: number, id: number, v: z.infer<typeof anuncioBody>) {
  if (v.produto_id) {
    const [p] = await runQuery<{ formato: string }>('SELECT formato FROM erp.produtos WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL', [empresa, v.produto_id])
    if (!p) throw new ErpDomainError('VALIDATION_ERROR', 'Produto não encontrado.', 422)
    if (p.formato === 'com_variacoes') throw new ErpDomainError('VALIDATION_ERROR', 'Escolha a variação (cor, tamanho) do produto.', 422)
  }
  const [l] = await runQuery(`UPDATE erp.canais_anuncios SET produto_id = CASE WHEN $3 THEN $4::bigint ELSE produto_id END, preco_proprio = CASE WHEN $5 THEN $6::numeric ELSE preco_proprio END,
      estoque_enviado = CASE WHEN $3 AND $4::bigint IS DISTINCT FROM produto_id THEN NULL ELSE estoque_enviado END, erro = NULL, tentativas = 0, proxima_tentativa_em = now()
    WHERE empresa_id = $1 AND id = $2 RETURNING id::text, produto_id::text, preco_proprio::float, canal_id`, [empresa, id, v.produto_id !== undefined, v.produto_id ?? null, v.preco_proprio !== undefined, v.preco_proprio ?? null])
  if (!l) throw new ErpDomainError('NOT_FOUND', 'Anúncio não encontrado.', 404)
  // Pedidos que esperavam esta ligação tentam de novo já.
  if (v.produto_id) await runQuery("UPDATE erp.canais_pedidos SET proxima_tentativa_em = now() WHERE empresa_id = $1 AND canal_id = $2 AND situacao = 'novo' AND erro IS NOT NULL", [empresa, l.canal_id])
  return l
}

/** Liga os anúncios sem produto pelo SKU igual (ou código de barras), quando só um produto combina. */
export async function ligarPorSku(empresa: number, canal?: number) {
  const linhas = await runQuery(`UPDATE erp.canais_anuncios a SET produto_id = m.produto_id, estoque_enviado = NULL, proxima_tentativa_em = now(), tentativas = 0, erro = NULL
    FROM (SELECT x.id, min(p.id) AS produto_id FROM erp.canais_anuncios x JOIN erp.produtos p ON p.empresa_id = x.empresa_id AND p.excluido_em IS NULL AND p.ativo AND p.formato <> 'com_variacoes'
        AND (lower(p.sku) = lower(btrim(x.sku)) OR p.codigo_barras = btrim(x.sku))
      WHERE x.empresa_id = $1 AND x.produto_id IS NULL AND x.situacao <> 'encerrado' AND nullif(btrim(x.sku), '') IS NOT NULL AND ($2::bigint IS NULL OR x.canal_id = $2) GROUP BY x.id HAVING count(*) = 1) m
    WHERE a.empresa_id = $1 AND a.id = m.id RETURNING a.id`, [empresa, canal ?? null])
  return { ligados: linhas.length }
}

export async function gravarAnuncios(empresa: number, canal: number, anuncios: AnuncioCanal[]) {
  if (!anuncios.length) return
  // O estoque que o canal mostra vira a referência: se ele estiver diferente do ERP, a próxima rotina corrige.
  await runQuery(`INSERT INTO erp.canais_anuncios (empresa_id, canal_id, externo_id, variacao_id, titulo, sku, situacao, link, estoque_do_canal, preco_canal, estoque_enviado, preco_enviado, dados)
    SELECT $1, $2, x.externo_id, x.variacao_id, left(x.titulo, 500), left(x.sku, 200), x.situacao, left(x.link, 2000), x.estoque_do_canal, x.preco, x.estoque, x.preco, x.dados
    FROM jsonb_to_recordset($3::jsonb) x(externo_id text, variacao_id text, titulo text, sku text, situacao text, link text, estoque_do_canal boolean, estoque integer, preco numeric, dados jsonb)
    ON CONFLICT (empresa_id, canal_id, externo_id, variacao_id) DO UPDATE SET titulo = excluded.titulo, sku = excluded.sku, situacao = excluded.situacao, link = excluded.link, estoque_do_canal = excluded.estoque_do_canal,
      preco_canal = excluded.preco_canal, estoque_enviado = excluded.estoque_enviado, preco_enviado = excluded.preco_enviado, dados = excluded.dados, lido_em = now()`, [empresa, canal, JSON.stringify(anuncios)])
}

/** Lê os anúncios da loja em páginas; o que não couber no tempo continua na próxima rotina. */
export async function lerAnunciosDoCanal(empresa: number, canal: Canal, ate: number) {
  const [l] = await runQuery<{ leitura_cursor: string | null; leitura_inicio: string | null; pendente: boolean }>(`SELECT leitura_cursor, leitura_inicio::text, (leitura_inicio IS NOT NULL OR anuncios_lidos_em IS NULL OR anuncios_lidos_em < now() - interval '12 hours') AS pendente
    FROM erp.canais_venda WHERE empresa_id = $1 AND id = $2`, [empresa, canal.id])
  if (!l?.pendente) return
  let cursor = l.leitura_cursor
  if (!l.leitura_inicio) await runQuery('UPDATE erp.canais_venda SET leitura_inicio = now(), leitura_cursor = NULL WHERE empresa_id = $1 AND id = $2', [empresa, canal.id])
  while (Date.now() < ate) {
    let pagina
    try { pagina = await comAcesso(empresa, canal, a => conectorDe(canal.plataforma).listarAnuncios(a, cursor)) } catch (e) {
      // O ponto guardado pode ter vencido no canal: a leitura recomeça na próxima rotina em vez de travar aqui.
      if (cursor && e instanceof ErroCanal && e.tipo === 'definitivo') await runQuery('UPDATE erp.canais_venda SET leitura_inicio = NULL, leitura_cursor = NULL WHERE empresa_id = $1 AND id = $2', [empresa, canal.id])
      throw e
    }
    await gravarAnuncios(empresa, canal.id, pagina.anuncios)
    cursor = pagina.proximo
    await runQuery('UPDATE erp.canais_venda SET leitura_cursor = $3 WHERE empresa_id = $1 AND id = $2', [empresa, canal.id, cursor])
    if (cursor) continue
    // Terminou: o que não apareceu na leitura inteira não existe mais na loja.
    await runQuery(`UPDATE erp.canais_anuncios a SET situacao = 'encerrado' FROM erp.canais_venda c WHERE a.empresa_id = $1 AND a.canal_id = $2 AND c.empresa_id = a.empresa_id AND c.id = a.canal_id AND a.lido_em < c.leitura_inicio`, [empresa, canal.id])
    await runQuery('UPDATE erp.canais_venda SET leitura_inicio = NULL, leitura_cursor = NULL, anuncios_lidos_em = now() WHERE empresa_id = $1 AND id = $2', [empresa, canal.id])
    await ligarPorSku(empresa, canal.id)
    return
  }
}

/** Um anúncio que o canal avisou que mudou. */
export async function relerAnuncio(empresa: number, canal: Canal, externo: string) {
  const conector = conectorDe(canal.plataforma)
  if (!conector.lerAnuncio) return
  const anuncios = await comAcesso(empresa, canal, a => conector.lerAnuncio!(a, externo))
  await gravarAnuncios(empresa, canal.id, anuncios)
  const vivos = anuncios.map(a => a.variacao_id)
  await runQuery("UPDATE erp.canais_anuncios SET situacao = 'encerrado' WHERE empresa_id = $1 AND canal_id = $2 AND externo_id = $3 AND NOT (variacao_id = ANY($4::text[]))", [empresa, canal.id, externo, vivos])
  await ligarPorSku(empresa, canal.id)
}

// O que cada anúncio deve mostrar: físico menos reservado e vencido nos locais do canal (kit: o componente que menos rende, ou o kit pronto),
// menos os pedidos de lojas que ainda não reservaram o estoque, menos a reserva de segurança.
const ALVOS = `WITH config AS (SELECT $3::bigint AS local_id, $4::int AS seguranca, $5::numeric AS ajuste),
  livre AS (SELECT s.produto_id, sum(s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id)) AS livre FROM erp.saldos_estoque s JOIN erp.locais_estoque l ON l.empresa_id = s.empresa_id AND l.id = s.local_estoque_id, config
    WHERE s.empresa_id = $1 AND l.ativo AND l.excluido_em IS NULL AND CASE WHEN config.local_id IS NULL THEN l.permite_venda ELSE l.id = config.local_id END GROUP BY s.produto_id),
  componentes AS (SELECT k.produto_id AS kit, c.produto_componente_id AS produto_id, c.quantidade FROM erp.kits_produtos k JOIN erp.kits_produtos_itens c ON c.empresa_id = k.empresa_id AND c.kit_id = k.id
    JOIN erp.produtos pc ON pc.empresa_id = c.empresa_id AND pc.id = c.produto_componente_id AND pc.controla_estoque WHERE k.empresa_id = $1 AND k.ativo AND k.excluido_em IS NULL),
  -- Vendido na loja e ainda não reservado: pedido que não virou venda, ou venda que ficou como rascunho. Kit conta pelos componentes.
  vendido AS (SELECT x.produto_id, (i->>'quantidade')::numeric AS quantidade FROM erp.canais_pedidos o CROSS JOIN LATERAL jsonb_array_elements(o.dados->'itens') i
      JOIN erp.canais_anuncios x ON x.empresa_id = o.empresa_id AND x.canal_id = o.canal_id AND x.externo_id = i->>'externo_id' AND x.variacao_id = coalesce(i->>'variacao_id', '') AND x.produto_id IS NOT NULL
      WHERE o.empresa_id = $1 AND o.situacao IN ('novo', 'aguardando') AND o.venda_id IS NULL AND NOT coalesce((o.dados->'envio'->>'estoque_do_canal')::boolean, false) AND o.pedido_em > now() - interval '10 days'
    UNION ALL SELECT i.produto_id, i.quantidade FROM erp.canais_pedidos o JOIN erp.vendas v ON v.empresa_id = o.empresa_id AND v.id = o.venda_id AND v.status = 'rascunho' AND v.excluido_em IS NULL
      JOIN erp.vendas_itens i ON i.empresa_id = v.empresa_id AND i.venda_id = v.id AND i.excluido_em IS NULL AND i.produto_id IS NOT NULL
      WHERE o.empresa_id = $1 AND o.situacao_canal NOT IN ('cancelado', 'devolvido') AND NOT coalesce((o.dados->'envio'->>'estoque_do_canal')::boolean, false)),
  esperando AS (SELECT coalesce(c.produto_id, x.produto_id) AS produto_id, sum(x.quantidade * coalesce(c.quantidade, 1)) AS quantidade FROM vendido x LEFT JOIN componentes c ON c.kit = x.produto_id GROUP BY 1),
  alvos AS (SELECT a.id, a.externo_id, a.variacao_id, a.sku, a.dados, a.estoque_enviado, a.preco_enviado,
      CASE WHEN a.estoque_do_canal THEN NULL WHEN NOT p.ativo OR p.excluido_em IS NOT NULL THEN 0
        -- ES-32: o kit pronto em estoque também vende, mas uma venda não mistura os dois; vale o maior.
        WHEN EXISTS (SELECT 1 FROM componentes c WHERE c.kit = p.id) THEN greatest(0, least(99999, greatest(CASE WHEN p.controla_estoque THEN floor(coalesce((SELECT livre FROM livre WHERE produto_id = p.id), 0) - coalesce((SELECT sum(x.quantidade) FROM vendido x WHERE x.produto_id = p.id), 0)) END, (SELECT min(floor((coalesce(l.livre, 0) - coalesce(e.quantidade, 0)) / c.quantidade)) FROM componentes c
          LEFT JOIN livre l ON l.produto_id = c.produto_id LEFT JOIN esperando e ON e.produto_id = c.produto_id WHERE c.kit = p.id)) - config.seguranca))
        WHEN p.controla_estoque THEN greatest(0, least(99999, floor(coalesce((SELECT livre FROM livre WHERE produto_id = p.id), 0) - coalesce((SELECT quantidade FROM esperando WHERE produto_id = p.id), 0)) - config.seguranca)) END::int AS estoque,
      coalesce(a.preco_proprio, nullif(round(p.preco_venda * (1 + config.ajuste / 100), 2), 0))::float AS preco
    FROM erp.canais_anuncios a JOIN erp.produtos p ON p.empresa_id = a.empresa_id AND p.id = a.produto_id, config
    WHERE a.empresa_id = $1 AND a.canal_id = $2 AND a.situacao <> 'encerrado' AND a.proxima_tentativa_em <= now())
  SELECT * FROM alvos WHERE ($6 AND estoque IS DISTINCT FROM estoque_enviado AND estoque IS NOT NULL) OR ($7 AND preco IS NOT NULL AND preco IS DISTINCT FROM preco_enviado::float) ORDER BY estoque, id LIMIT 200`

/** Envia à loja o estoque e o preço que mudaram. Uma falha não para os outros anúncios. */
export async function enviarMudancas(empresa: number, canal: Canal, ate: number) {
  const c = canal.configuracao, conector = conectorDe(canal.plataforma)
  if (!c.enviar_estoque && !c.enviar_preco) return 0
  const alvos = await runQuery<AnuncioRef & { id: string; estoque: number | null; preco: number | null; estoque_enviado: number | null; preco_enviado: string | null }>(ALVOS, [empresa, canal.id, c.local_estoque_id, c.estoque_seguranca, c.ajuste_preco, c.enviar_estoque, c.enviar_preco])
  let enviados = 0
  for (const a of alvos) {
    if (Date.now() >= ate) break
    try {
      if (c.enviar_estoque && a.estoque !== null && a.estoque !== a.estoque_enviado) {
        await comAcesso(empresa, canal, acesso => conector.enviarEstoque(acesso, a, a.estoque!))
        await runQuery('UPDATE erp.canais_anuncios SET estoque_enviado = $3, enviado_em = now(), erro = NULL, tentativas = 0 WHERE empresa_id = $1 AND id = $2', [empresa, a.id, a.estoque])
      }
      if (c.enviar_preco && a.preco !== null && a.preco !== (a.preco_enviado === null ? null : Number(a.preco_enviado))) {
        await comAcesso(empresa, canal, acesso => conector.enviarPreco(acesso, a, a.preco!))
        await runQuery('UPDATE erp.canais_anuncios SET preco_enviado = $3, preco_canal = $3, enviado_em = now(), erro = NULL, tentativas = 0 WHERE empresa_id = $1 AND id = $2', [empresa, a.id, a.preco])
      }
      enviados++
    } catch (e) {
      if (e instanceof ErroCanal && (e.tipo === 'reconectar' || e.status === 429)) throw e
      await runQuery("UPDATE erp.canais_anuncios SET erro = $3, tentativas = tentativas + 1, proxima_tentativa_em = now() + make_interval(secs => $4) WHERE empresa_id = $1 AND id = $2",
        [empresa, a.id, mensagemDe(e), esperaMs(await tentativas(empresa, a.id), e) / 1000])
    }
  }
  return enviados
}
const tentativas = async (empresa: number, id: string) => Number((await runQuery<{ n: number }>('SELECT tentativas AS n FROM erp.canais_anuncios WHERE empresa_id = $1 AND id = $2', [empresa, id]))[0]?.n ?? 0)

/** Cria o produto do ERP na loja (com variações e fotos) e já deixa ligado. */
export async function publicarProduto(empresa: number, v: z.infer<typeof publicarBody>) {
  const canal = await lerCanal(empresa, v.canal_id), conector = conectorDe(canal.plataforma)
  if (canal.situacao !== 'conectado') throw new ErpDomainError('INVALID_STATE', 'A loja não está conectada.', 409)
  if (!conector.publicar) throw new ErpDomainError('INVALID_STATE', 'Neste canal o anúncio é criado no painel dele, porque cada categoria pede dados próprios. Depois de criado com o mesmo SKU, o Otto liga sozinho.', 409)
  const [p] = await runQuery<Record<string, string | null>>('SELECT id::text, nome, descricao_loja, formato FROM erp.produtos WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL AND ativo', [empresa, v.produto_id])
  if (!p) throw new ErpDomainError('NOT_FOUND', 'Produto não encontrado ou inativo.', 404)
  if (p.formato === 'variacao') throw new ErpDomainError('VALIDATION_ERROR', 'Publique o produto principal: as variações vão junto.', 422)
  const variacoes = await runQuery<Record<string, unknown>>(`SELECT p.id, coalesce(p.sku, '') AS sku, p.preco_venda::float AS preco, p.codigo_barras, p.variacao_atributos AS atributos, p.controla_estoque,
      coalesce(p.peso_bruto, p.peso_liquido)::float AS peso, p.altura::float, p.largura::float, p.profundidade::float
    FROM erp.produtos p WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.ativo AND ${p.formato === 'com_variacoes' ? 'p.produto_pai_id = $2' : 'p.id = $2'} ORDER BY p.id`, [empresa, v.produto_id])
  if (!variacoes.length) throw new ErpDomainError('VALIDATION_ERROR', 'O produto não tem variação ativa para publicar.', 422)
  const ja = await runQuery("SELECT 1 FROM erp.canais_anuncios WHERE empresa_id = $1 AND canal_id = $2 AND produto_id = ANY($3::bigint[]) AND situacao <> 'encerrado' LIMIT 1", [empresa, canal.id, variacoes.map(x => x.id)])
  if (ja.length) throw new ErpDomainError('INVALID_STATE', 'Este produto já tem anúncio nesta loja.', 409)
  const ajuste = 1 + canal.configuracao.ajuste_preco / 100
  // O estoque vai como zero e a rotina envia o certo em seguida, pela mesma conta de todos os anúncios.
  const anuncios = await comAcesso(empresa, canal, async a => conector.publicar!(a, { nome: String(p.nome), descricao: p.descricao_loja ?? '', fotos: (await listarFotos(empresa, v.produto_id)).map(f => f.url),
    variacoes: variacoes.map(x => ({ produto_id: Number(x.id), sku: String(x.sku), preco: Math.round(Number(x.preco) * ajuste * 100) / 100, estoque: x.controla_estoque ? 0 : null, codigo_barras: x.codigo_barras as string | null,
      atributos: x.atributos as { nome: string; valor: string }[], peso: x.peso as number | null, altura: x.altura as number | null, largura: x.largura as number | null, profundidade: x.profundidade as number | null })) }))
  await gravarAnuncios(empresa, canal.id, anuncios)
  for (const a of anuncios) {
    const x = variacoes.find(y => String(y.sku) && String(y.sku) === a.sku) ?? (variacoes.length === 1 ? variacoes[0] : null)
    if (x) await runQuery('UPDATE erp.canais_anuncios SET produto_id = $5 WHERE empresa_id = $1 AND canal_id = $2 AND externo_id = $3 AND variacao_id = $4', [empresa, canal.id, a.externo_id, a.variacao_id, x.id])
  }
  return { anuncios: anuncios.length, link: anuncios[0]?.link ?? null, plataforma: canal.plataforma as Plataforma }
}
