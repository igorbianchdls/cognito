// Separação e entrega das vendas confirmadas: pendente → separado → despachado (código de rastreio) → entregue,
// ou retirado no balcão. A baixa de estoque continua no atendimento da venda; aqui fica a logística.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}

export const DELIVERY_STATUSES = ['pendente', 'separado', 'despachado', 'entregue', 'retirado'] as const
export const deliveryFiltersSchema = z.object({
  status: z.enum([...DELIVERY_STATUSES, 'abertas', 'todas']).default('abertas'),
  busca: z.string().trim().max(100).optional(),
}).strict()
export const deliveryUpdateSchema = z.object({
  venda_ids: z.array(z.coerce.number().int().positive()).min(1).max(100),
  status: z.enum(DELIVERY_STATUSES),
  codigo_rastreio: z.string().trim().max(80).nullable().optional(),
  url_rastreio: z.string().trim().url('Link de rastreio inválido.').max(500).refine(value => /^https:\/\//i.test(value), 'Use um link https.').nullable().optional(),
  previsao_entrega: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  observacao: z.string().trim().max(500).nullable().optional(),
}).strict()

/** Próximos passos permitidos (voltar um passo também, para corrigir engano). */
export const DELIVERY_FLOW: Record<string, string[]> = {
  pendente: ['separado', 'despachado', 'entregue', 'retirado'],
  separado: ['pendente', 'despachado', 'entregue', 'retirado'],
  despachado: ['separado', 'entregue'],
  entregue: ['despachado'],
  retirado: ['separado'],
}

export async function listDeliveries(company: number, input: z.infer<typeof deliveryFiltersSchema>) {
  context(company)
  const search = input.busca ? `%${input.busca.replace(/[\\%_]/g, '\\$&')}%` : null
  const rows = await runQuery<Row>(`SELECT v.id::text, v.numero, v.data_venda::text AS data_venda, v.total, v.entrega_status, v.codigo_rastreio, v.url_rastreio, v.previsao_entrega::text AS previsao_entrega,
      v.separado_em, v.despachado_em, v.entregue_em, v.entrega_observacao, v.atendimento_status, v.modalidade_frete, v.volumes,
      coalesce(c.nome, v.cliente_snapshot->>'nome') AS cliente, coalesce(c.cidade, '') AS cidade, coalesce(c.uf, '') AS uf, t.nome AS transportadora
    FROM erp.vendas v
    LEFT JOIN erp.entidades c ON c.empresa_id = v.empresa_id AND c.id = v.cliente_id
    LEFT JOIN erp.entidades t ON t.empresa_id = v.empresa_id AND t.id = v.transportadora_id
    WHERE v.empresa_id = $1 AND v.excluido_em IS NULL AND v.tipo_documento = 'venda' AND v.status = 'confirmada' AND v.entrega_status <> 'nao_aplicavel'
      AND ($2::text = 'todas' OR ($2 = 'abertas' AND v.entrega_status IN ('pendente', 'separado', 'despachado')) OR v.entrega_status = $2)
      AND ($3::text IS NULL OR v.numero ILIKE $3 OR coalesce(c.nome, v.cliente_snapshot->>'nome', '') ILIKE $3 OR coalesce(v.codigo_rastreio, '') ILIKE $3)
    ORDER BY CASE v.entrega_status WHEN 'pendente' THEN 0 WHEN 'separado' THEN 1 WHEN 'despachado' THEN 2 ELSE 3 END, v.previsao_entrega NULLS LAST, v.data_venda, v.id
    LIMIT 300`, [company, input.status, search])
  const [totals] = await runQuery<Row>(`SELECT count(*) FILTER (WHERE entrega_status = 'pendente') AS pendente, count(*) FILTER (WHERE entrega_status = 'separado') AS separado,
      count(*) FILTER (WHERE entrega_status = 'despachado') AS despachado, count(*) FILTER (WHERE entrega_status IN ('entregue', 'retirado') AND entregue_em > now() - interval '30 days') AS entregue_30d,
      count(*) FILTER (WHERE entrega_status IN ('pendente', 'separado', 'despachado') AND previsao_entrega < erp.hoje()) AS atrasadas
    FROM erp.vendas WHERE empresa_id = $1 AND excluido_em IS NULL AND tipo_documento = 'venda' AND status = 'confirmada'`, [company])
  return {
    records: rows.map(row => ({ ...row, total: Number(row.total ?? 0), volumes: row.volumes == null ? null : Number(row.volumes) })),
    totais: Object.fromEntries(Object.entries(totals ?? {}).map(([key, value]) => [key, Number(value ?? 0)])),
  }
}

export async function updateDeliveries(company: number, actor: number, input: z.infer<typeof deliveryUpdateSchema>) {
  context(company, actor)
  const current = await runQuery<Row>(`SELECT id::text, numero, entrega_status FROM erp.vendas WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND excluido_em IS NULL
    AND tipo_documento = 'venda' AND status = 'confirmada'`, [company, input.venda_ids])
  if (current.length !== new Set(input.venda_ids).size) throw new ErpDomainError('NOT_FOUND', 'Alguma venda não foi encontrada ou não está confirmada.', 404)
  const blocked = current.filter(row => row.entrega_status !== input.status && !(DELIVERY_FLOW[String(row.entrega_status)] ?? []).includes(input.status))
  if (blocked.length) throw new ErpDomainError('INVALID_STATE', `Não dá para mudar ${blocked.map(row => row.numero).join(', ')} de ${blocked[0].entrega_status} para ${input.status}.`, 409)
  const rows = await runQuery<Row>(`UPDATE erp.vendas SET entrega_status = $3,
      separado_em = CASE WHEN $3 IN ('separado', 'despachado', 'entregue', 'retirado') THEN coalesce(separado_em, now()) ELSE NULL END,
      despachado_em = CASE WHEN $3 IN ('despachado', 'entregue') THEN coalesce(despachado_em, now()) ELSE NULL END,
      entregue_em = CASE WHEN $3 IN ('entregue', 'retirado') THEN coalesce(entregue_em, now()) ELSE NULL END,
      codigo_rastreio = CASE WHEN $4::boolean THEN $5 ELSE codigo_rastreio END,
      url_rastreio = CASE WHEN $6::boolean THEN $7 ELSE url_rastreio END,
      previsao_entrega = CASE WHEN $8::boolean THEN $9::date ELSE previsao_entrega END,
      entrega_observacao = CASE WHEN $10::boolean THEN $11 ELSE entrega_observacao END,
      atualizado_por = $12, atualizado_em = now()
    WHERE empresa_id = $1 AND id = ANY($2::bigint[]) RETURNING id::text, entrega_status`,
  [company, input.venda_ids, input.status, input.codigo_rastreio !== undefined, input.codigo_rastreio || null, input.url_rastreio !== undefined, input.url_rastreio || null,
    input.previsao_entrega !== undefined, input.previsao_entrega || null, input.observacao !== undefined, input.observacao || null, actor])
  // Sem permissão de gerenciar vendas, o banco não atualiza nenhuma linha (RLS): recusa em vez de fingir sucesso.
  if (rows.length !== current.length) throw new ErpDomainError('ACCESS_DENIED', 'Seu perfil não permite alterar a entrega destas vendas.', 403)
  return { records: rows }
}
