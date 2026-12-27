// Expedição: o que falta separar e enviar das vendas confirmadas de produtos (de qualquer origem), com rastreio.
// Despachar, entregar ou retirar baixa do estoque o que ainda estava só reservado.
import { z } from 'zod'
import { runQuery, withTransaction } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { attendStockForSale } from '../estoque/stockRepository'

export const ENTREGAS = ['pendente', 'separado', 'despachado', 'entregue', 'retirado'] as const
export type Entrega = typeof ENTREGAS[number]
export const entregaBody = z.object({
  situacao: z.enum(ENTREGAS),
  codigo_rastreio: z.string().trim().max(80).nullish(),
  url_rastreio: z.string().trim().max(500).refine(v => !v || /^https?:\/\//i.test(v), 'O link de rastreio começa com https://.').nullish(),
  transportadora_id: z.number().int().positive().nullish(),
  observacao: z.string().trim().max(1000).nullish(),
}).strict()

const BASE = "v.empresa_id = $1 AND v.status = 'confirmada' AND v.excluido_em IS NULL AND v.tipo_documento = 'venda' AND v.entrega_status <> 'nao_aplicavel'"

export async function listarExpedicao(empresa: number, f: { situacao?: string; busca?: string; pagina?: number; canal?: number }) {
  const situacao = (ENTREGAS as readonly string[]).includes(f.situacao ?? '') ? f.situacao : 'pendente', pagina = Math.max(1, f.pagina ?? 1)
  const params: unknown[] = [empresa]
  let filtro = ''
  if (f.busca?.trim()) { params.push(`%${f.busca.trim()}%`); filtro += ` AND concat_ws(' ', v.numero, v.cliente_snapshot->>'nome', e.nome, v.codigo_rastreio, p.numero) ILIKE $${params.length}` }
  if (f.canal) { params.push(f.canal); filtro += ` AND p.canal_id = $${params.length}` }
  const de = `FROM erp.vendas v JOIN erp.entidades e ON e.empresa_id = v.empresa_id AND e.id = v.cliente_id
    LEFT JOIN erp.canais_pedidos p ON p.empresa_id = v.empresa_id AND p.venda_id = v.id LEFT JOIN erp.canais_venda c ON c.empresa_id = p.empresa_id AND c.id = p.canal_id WHERE ${BASE}${filtro}`
  const [transportadoras, resumo, linhas] = await Promise.all([
    runQuery<{ id: string; nome: string }>('SELECT id::text, nome FROM erp.entidades WHERE empresa_id = $1 AND eh_transportadora AND ativo AND excluido_em IS NULL ORDER BY nome LIMIT 200', [empresa]),
    runQuery<{ situacao: string; n: number }>(`SELECT v.entrega_status AS situacao, count(*)::int AS n ${de} GROUP BY 1`, params),
    runQuery(`SELECT v.id::text, v.numero, v.data_venda::text AS data, coalesce(v.cliente_snapshot->>'nome', e.nome) AS cliente, v.entrega_status, v.codigo_rastreio, v.url_rastreio, v.entrega_observacao, v.fiscal_status,
        v.transportadora_id::text, (SELECT t.nome FROM erp.entidades t WHERE t.empresa_id = v.empresa_id AND t.id = v.transportadora_id) AS transportadora, v.previsao_entrega::text,
        coalesce(v.entrega_endereco, jsonb_build_object('destinatario', e.nome, 'cep', e.cep, 'logradouro', e.logradouro, 'numero', e.numero, 'complemento', e.complemento, 'bairro', e.bairro, 'cidade', e.cidade, 'uf', e.uf)) AS endereco,
        p.id::text AS pedido_id, p.numero AS pedido_numero, c.plataforma, c.nome AS canal, coalesce((p.dados->'envio'->>'pelo_canal')::boolean, false) AS envio_pelo_canal,
        (SELECT jsonb_agg(jsonb_build_object('descricao', i.descricao, 'quantidade', i.quantidade, 'sku', pr.sku) ORDER BY i.id) FROM erp.vendas_itens i JOIN erp.produtos pr ON pr.empresa_id = i.empresa_id AND pr.id = i.produto_id
          WHERE i.empresa_id = v.empresa_id AND i.venda_id = v.id AND i.excluido_em IS NULL) AS itens
      ${de} AND v.entrega_status = $${params.length + 1} ORDER BY v.data_venda ${situacao === 'pendente' || situacao === 'separado' ? 'ASC' : 'DESC'}, v.id LIMIT 51 OFFSET ${(pagina - 1) * 50}`, [...params, situacao]),
  ])
  return { transportadoras, records: linhas.slice(0, 50), hasMore: linhas.length > 50, resumo: Object.fromEntries(ENTREGAS.map(s => [s, resumo.find(r => r.situacao === s)?.n ?? 0])) }
}

/** Muda a situação da entrega. Voltar atrás é livre enquanto o estoque não saiu. */
export async function mudarEntrega(empresa: number, pessoa: number, venda: number, corpo: z.infer<typeof entregaBody>) {
  const [atual] = await runQuery<{ status: string; entrega_status: Entrega | 'nao_aplicavel'; atendimento_status: string }>(
    'SELECT status, entrega_status, atendimento_status FROM erp.vendas WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL', [empresa, venda])
  if (!atual) throw new ErpDomainError('NOT_FOUND', 'Venda não encontrada.', 404)
  if (atual.status !== 'confirmada') throw new ErpDomainError('INVALID_STATE', 'Só vendas confirmadas entram na expedição.', 409)
  if (atual.entrega_status === 'nao_aplicavel') throw new ErpDomainError('INVALID_STATE', 'Esta venda não tem produto para entregar.', 409)
  const saiu = ['despachado', 'entregue', 'retirado'].includes(corpo.situacao)
  if (!saiu && atual.atendimento_status !== 'pendente') throw new ErpDomainError('INVALID_STATE', 'O estoque desta venda já saiu. Para voltar atrás, registre a devolução.', 409)
  // A baixa do estoque vem antes: se faltar algo (lote, número de série), a situação não muda.
  if (saiu && atual.atendimento_status !== 'atendido') await attendStockForSale({ tenantId: empresa, actorId: pessoa, saleId: venda })
  return withTransaction(async client => {
    if (corpo.transportadora_id && !(await client.query('SELECT 1 FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_transportadora AND excluido_em IS NULL', [empresa, corpo.transportadora_id])).rows.length)
      throw new ErpDomainError('VALIDATION_ERROR', 'Transportadora não encontrada.', 422)
    const tem = (k: keyof typeof corpo) => corpo[k] !== undefined
    const [linha] = (await client.query(`UPDATE erp.vendas SET entrega_status = $3,
        separado_em = CASE WHEN $3 = 'pendente' THEN NULL ELSE coalesce(separado_em, now()) END,
        despachado_em = CASE WHEN $3 IN ('pendente', 'separado') THEN NULL WHEN $3 IN ('despachado', 'entregue') THEN coalesce(despachado_em, now()) ELSE despachado_em END,
        entregue_em = CASE WHEN $3 IN ('entregue', 'retirado') THEN coalesce(entregue_em, now()) ELSE NULL END,
        codigo_rastreio = CASE WHEN $4 THEN nullif($5, '') ELSE codigo_rastreio END, url_rastreio = CASE WHEN $6 THEN nullif($7, '') ELSE url_rastreio END,
        transportadora_id = CASE WHEN $8 THEN $9::bigint ELSE transportadora_id END, entrega_observacao = CASE WHEN $10 THEN nullif($11, '') ELSE entrega_observacao END,
        versao = versao + 1, atualizado_por = $12
      WHERE empresa_id = $1 AND id = $2 RETURNING id::text, entrega_status, codigo_rastreio, url_rastreio, versao`,
    [empresa, venda, corpo.situacao, tem('codigo_rastreio'), corpo.codigo_rastreio ?? null, tem('url_rastreio'), corpo.url_rastreio ?? null, tem('transportadora_id'), corpo.transportadora_id ?? null,
      tem('observacao'), corpo.observacao ?? null, pessoa])).rows
    await client.query(`INSERT INTO erp.vendas_eventos (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por) VALUES ($1, $2, 'entrega', 'confirmada', 'confirmada', $3, $4::jsonb, $5)`,
      [empresa, venda, linha.versao, JSON.stringify({ de: atual.entrega_status, para: corpo.situacao, rastreio: linha.codigo_rastreio }), pessoa])
    return linha
  })
}
