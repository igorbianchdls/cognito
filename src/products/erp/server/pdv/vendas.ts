import { runQuery } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import type { VendaDoPdv } from '../../shared/pdv'
import { idOuNulo, n, noPdv, type Linha, type Pdv } from './acesso'
import { NOTA_DA_VENDA, notaPublica } from './nota'

const ESTORNOS = `(SELECT count(*) FROM erp.pagamentos g LEFT JOIN erp.contas_receber_parcelas x ON x.empresa_id = g.empresa_id AND x.id = g.conta_receber_parcela_id LEFT JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
  LEFT JOIN erp.contas_pagar_parcelas y ON y.empresa_id = g.empresa_id AND y.id = g.conta_pagar_parcela_id LEFT JOIN erp.devolucoes d ON d.empresa_id = y.empresa_id AND d.conta_pagar_id = y.conta_pagar_id
  WHERE g.empresa_id = p.empresa_id AND g.estorno_externo = 'pendente' AND coalesce(c.venda_id, d.venda_id) = p.venda_id)`
const NOTA_RESOLVIDA = `nf.status IN ('emitida', 'cancelada')`
const VENDAS = `SELECT p.id, p.venda_id, p.turno_id, p.criado_em, p.total, p.recebido, p.troco, p.documento_nota, v.numero, v.status, v.desfazer_etapa, e.nome AS cliente, coalesce(u.full_name, u.email) AS operador, k.nome AS caixa,
    nf.id AS nota_id, nf.status AS nota_status, nf.numero AS nota_numero, nf.erro_mensagem AS nota_erro, nf.mensagem AS nota_mensagem, nf.offline AS nota_offline,
    (SELECT jsonb_agg(jsonb_build_object('tipo', x.tipo, 'valor', x.valor, 'parcelas', x.parcelas) ORDER BY x.id) FROM erp.pdv_transacoes x WHERE x.empresa_id = p.empresa_id AND x.pdv_venda_id = p.id AND x.sentido = 'entrada') AS formas,
    coalesce((SELECT sum(d.valor_total) FROM erp.devolucoes d WHERE d.empresa_id = p.empresa_id AND d.venda_id = p.venda_id), 0) AS devolvido, ${ESTORNOS} AS estornos
  FROM erp.pdv_vendas p JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id JOIN erp.pdv_turnos t ON t.empresa_id = p.empresa_id AND t.id = p.turno_id JOIN erp.pdv_caixas k ON k.empresa_id = t.empresa_id AND k.id = t.caixa_id
  LEFT JOIN erp.entidades e ON e.empresa_id = v.empresa_id AND e.id = v.cliente_id LEFT JOIN shared.usuarios u ON u.id = t.operador_id ${NOTA_DA_VENDA}
  WHERE p.empresa_id = $1 AND ($2 OR t.operador_id = $3)`
const publica = (r: Linha): VendaDoPdv => ({ id: String(r.id), venda_id: String(r.venda_id), turno_id: String(r.turno_id), numero: String(r.numero ?? ''), criado_em: new Date(String(r.criado_em)).toISOString(), total: n(r.total), recebido: n(r.recebido), troco: n(r.troco),
  status: String(r.status), desfazer_etapa: idOuNulo(r.desfazer_etapa), cliente: String(r.cliente ?? ''), documento_nota: idOuNulo(r.documento_nota), operador: String(r.operador ?? ''), caixa: String(r.caixa), nota: notaPublica(r),
  formas: ((r.formas ?? []) as VendaDoPdv['formas']).map(f => ({ ...f, valor: n(f.valor) })), devolvido: n(r.devolvido), estornos_pendentes: n(r.estornos) })

export type FiltroVendas = { turno?: number; busca?: string; resolver?: boolean; pagina?: number }
/** `resolver`: notas sem autorização, cancelamentos pela metade e estornos a confirmar. */
export async function listarVendas(ctx: Pdv, filtro: FiltroVendas) {
  const tamanho = 30, pagina = Math.max(1, filtro.pagina ?? 1)
  const rows = await noPdv(ctx, () => runQuery<Linha>(`${VENDAS} AND ($4::bigint IS NULL OR p.turno_id = $4) AND ($5::text IS NULL OR v.numero ILIKE $5 OR e.nome ILIKE $5)
      AND (NOT $6::boolean OR (v.status <> 'cancelada' AND ${NOTA_RESOLVIDA} IS NOT TRUE) OR v.desfazer_etapa IN ('iniciado', 'notas_canceladas') OR ${ESTORNOS} > 0)
    ORDER BY p.id DESC LIMIT $7 OFFSET $8`, [ctx.empresa, ctx.supervisor, ctx.pessoa, filtro.turno ?? null, filtro.busca?.trim() ? `%${filtro.busca.trim()}%` : null, filtro.resolver === true, tamanho + 1, (pagina - 1) * tamanho]))
  return { registros: rows.slice(0, tamanho).map(publica), tem_mais: rows.length > tamanho }
}
export async function lerVenda(ctx: Pdv, id: number) {
  return noPdv(ctx, async () => {
    const [row] = await runQuery<Linha>(`${VENDAS} AND p.id = $4`, [ctx.empresa, ctx.supervisor, ctx.pessoa, id])
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Venda não encontrada neste caixa.', 404)
    const [itens, estornos, [fiscal], [caixa]] = await Promise.all([
      runQuery<Linha>(`SELECT i.id::text, i.descricao, i.quantidade::float AS quantidade, i.valor_unitario::float AS preco, i.desconto::float AS desconto, i.total::float AS total,
        coalesce((SELECT sum(d.quantidade) FROM erp.devolucoes_itens d WHERE d.empresa_id = i.empresa_id AND d.venda_item_id = i.id), 0)::float AS devolvido FROM erp.vendas_itens i WHERE i.empresa_id = $1 AND i.venda_id = $2 AND i.excluido_em IS NULL ORDER BY i.id`, [ctx.empresa, row.venda_id]),
      runQuery<Linha>(`SELECT g.id::text, g.valor_liquido::float AS valor, m.nome AS forma FROM erp.pagamentos g LEFT JOIN erp.metodos_pagamento m ON m.empresa_id = g.empresa_id AND m.id = g.metodo_pagamento_id
        LEFT JOIN erp.contas_receber_parcelas x ON x.empresa_id = g.empresa_id AND x.id = g.conta_receber_parcela_id LEFT JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
        LEFT JOIN erp.contas_pagar_parcelas y ON y.empresa_id = g.empresa_id AND y.id = g.conta_pagar_parcela_id LEFT JOIN erp.devolucoes d ON d.empresa_id = y.empresa_id AND d.conta_pagar_id = y.conta_pagar_id
        WHERE g.empresa_id = $1 AND g.estorno_externo = 'pendente' AND coalesce(c.venda_id, d.venda_id) = $2 ORDER BY g.id`, [ctx.empresa, row.venda_id]),
      runQuery<Linha>(`SELECT coalesce(nome_fantasia, razao_social) AS nome, cnpj FROM erp.configuracoes_fiscais WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1`, [ctx.empresa]),
      runQuery<Linha>(`SELECT v.cliente_id = c.cliente_padrao_id AS sem_cliente FROM erp.pdv_turnos t JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id JOIN erp.vendas v ON v.empresa_id = t.empresa_id AND v.id = $3 WHERE t.empresa_id = $1 AND t.id = $2`, [ctx.empresa, row.turno_id, row.venda_id])])
    return { venda: publica(row), itens, estornos, cliente_identificado: caixa?.sem_cliente === false, loja: { nome: idOuNulo(fiscal?.nome), cnpj: idOuNulo(fiscal?.cnpj) } }
  })
}
