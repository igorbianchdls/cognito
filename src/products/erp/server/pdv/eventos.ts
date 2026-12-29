import { createHash } from 'node:crypto'
import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import type { EventoPdv, PedirAutorizacao } from '../../shared/pdv'
import { VALIDADE_AUTORIZACAO_MINUTOS, validarAutorizacao, validarDecisao, validarTurnoDoOperador } from '../../regras/pdv'
import { exigirRegra } from '../core/exigirRegra'
import { idOuNulo, n, noPdv, travarTurno, vendaVisivel, type Linha, type Pdv } from './acesso'

// Histórico das ações sensíveis e autorização do supervisor (PDV-07, PDV-10). O pedido guarda uma assinatura do que foi
// pedido; na hora de usar, o servidor refaz a assinatura com os dados reais. Se algo mudou, a autorização não vale.
const centavos = (v: number) => Math.round(v * 100)
export const assinaturaDesconto = (chave: string, bruto: number, desconto: number) => resumo('desconto', [chave, centavos(bruto), centavos(desconto)])
export const assinaturaCancelamento = (venda: number) => resumo('cancelamento', [venda])
export const assinaturaDevolucao = (venda: number, forma: string, itens: { venda_item_id: number; quantidade: number }[]) =>
  resumo('devolucao', [venda, forma, ...itens.map(i => [i.venda_item_id, i.quantidade]).sort((a, b) => a[0] - b[0])])
const resumo = (tipo: string, partes: unknown[]) => `${tipo}:${createHash('sha256').update(JSON.stringify(partes)).digest('hex')}`

type Registro = { tipo: string; turno?: number | null; venda?: number | null; dados?: Linha; decididoPor?: number | null }
export async function registrarEvento(client: Pick<SQLClient, 'query'>, ctx: Pdv, e: Registro) {
  await client.query(`INSERT INTO erp.pdv_eventos (empresa_id, turno_id, pdv_venda_id, tipo, dados, decidido_por, decidido_em, criado_por) VALUES ($1, $2, $3, $4, $5::jsonb, $6::bigint, CASE WHEN $6::bigint IS NULL THEN NULL ELSE now() END, $7)`,
    [ctx.empresa, e.turno ?? null, e.venda ?? null, e.tipo, JSON.stringify(e.dados ?? {}), e.decididoPor ?? null, ctx.pessoa])
}

const PEDIDO = 'SELECT id, situacao, expira_em, assinatura, criado_por, decidido_por FROM erp.pdv_eventos WHERE empresa_id = $1 AND id = $2'
const comoPedido = (row: Linha | undefined) => row && { situacao: String(row.situacao), expiraEm: new Date(String(row.expira_em)), assinatura: String(row.assinatura ?? ''), pedidoPor: n(row.criado_por) }
/** Confere a autorização sem gastá-la. O supervisor que opera o caixa autoriza a si mesmo, com registro. */
export async function conferirAutorizacao(client: Pick<SQLClient, 'query'>, ctx: Pdv, id: number | undefined, assinatura: string, travar = false) {
  if (ctx.supervisor) return ctx.pessoa
  const row = id ? (await client.query(PEDIDO + (travar ? ' FOR UPDATE' : ''), [ctx.empresa, id])).rows[0] : undefined
  exigirRegra(validarAutorizacao(comoPedido(row), { agora: new Date(), assinatura, pessoaId: ctx.pessoa }))
  return n(row!.decidido_por)
}
/** Usa a autorização na transação da operação e devolve quem autorizou. */
export async function usarAutorizacao(client: Pick<SQLClient, 'query'>, ctx: Pdv, id: number | undefined, assinatura: string, registro: Registro) {
  const autorizou = await conferirAutorizacao(client, ctx, id, assinatura, true)
  if (ctx.supervisor) await registrarEvento(client, ctx, { ...registro, decididoPor: ctx.pessoa })
  else await client.query(`UPDATE erp.pdv_eventos SET situacao = 'usado' WHERE empresa_id = $1 AND id = $2`, [ctx.empresa, id])
  return autorizou
}

export async function pedirAutorizacao(ctx: Pdv, pedido: PedirAutorizacao) {
  return noPdv(ctx, () => withTransaction(async client => {
    const turno = await travarTurno(client, ctx, false)
    let venda: Linha | null = null, assinatura: string, dados: Linha
    if (pedido.tipo === 'desconto') {
      assinatura = assinaturaDesconto(pedido.chave, pedido.bruto, pedido.desconto)
      dados = { bruto: pedido.bruto, desconto: pedido.desconto, percentual: Math.round(pedido.desconto / pedido.bruto * 10000) / 100 }
    } else {
      venda = await vendaVisivel(client, ctx, pedido.venda_id)
      dados = { numero: venda.numero, total: n(venda.total), motivo: pedido.motivo }
      if (pedido.tipo === 'cancelamento') assinatura = assinaturaCancelamento(pedido.venda_id)
      else {
        assinatura = assinaturaDevolucao(pedido.venda_id, pedido.forma, pedido.itens)
        const { rows } = await client.query('SELECT id, descricao FROM erp.vendas_itens WHERE empresa_id = $1 AND venda_id = $2', [ctx.empresa, venda.venda_id])
        dados = { ...dados, forma: pedido.forma, itens: pedido.itens.map(i => ({ quantidade: i.quantidade, descricao: rows.find(r => n(r.id) === i.venda_item_id)?.descricao ?? '' })) }
      }
    }
    const { rows } = await client.query(`INSERT INTO erp.pdv_eventos (empresa_id, turno_id, pdv_venda_id, tipo, dados, assinatura, situacao, expira_em, criado_por)
      VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'aguardando', now() + make_interval(mins => $7), $8) RETURNING id::text, expira_em`,
      [ctx.empresa, turno.id, venda?.id ?? null, pedido.tipo, JSON.stringify(dados), assinatura, VALIDADE_AUTORIZACAO_MINUTOS, ctx.pessoa])
    return { id: String(rows[0].id), situacao: 'aguardando', expira_em: rows[0].expira_em }
  }))
}

export async function decidirAutorizacao(ctx: Pdv, id: number, autorizar: boolean) {
  if (!ctx.supervisor) throw new ErpDomainError('ACCESS_DENIED', 'Só um supervisor autoriza.', 403)
  return noPdv(ctx, () => withTransaction(async client => {
    const row = (await client.query(PEDIDO + ' FOR UPDATE', [ctx.empresa, id])).rows[0]
    if (!row?.assinatura) throw new ErpDomainError('NOT_FOUND', 'Pedido não encontrado.', 404)
    exigirRegra(validarDecisao(comoPedido(row)!, { agora: new Date(), pessoaId: ctx.pessoa }))
    // Daqui conta de novo o prazo: é o tempo para o operador usar.
    await client.query(`UPDATE erp.pdv_eventos SET situacao = $3, decidido_por = $4, decidido_em = now(), expira_em = now() + make_interval(mins => $5) WHERE empresa_id = $1 AND id = $2`,
      [ctx.empresa, id, autorizar ? 'autorizado' : 'recusado', ctx.pessoa, VALIDADE_AUTORIZACAO_MINUTOS])
    return { id: String(id), situacao: autorizar ? 'autorizado' : 'recusado' }
  }))
}

/** O que a tela do caixa conta depois de feito (item retirado, carrinho descartado, cupom reimpresso). */
export async function registrarAcao(ctx: Pdv, acao: { tipo: string; venda_id?: number; dados: Linha }) {
  return noPdv(ctx, () => withTransaction(async client => {
    const turno = (await client.query(`SELECT id, operador_id, situacao FROM erp.pdv_turnos WHERE empresa_id = $1 AND operador_id = $2 AND situacao = 'aberto'`, [ctx.empresa, ctx.pessoa])).rows[0]
    if (!ctx.supervisor) exigirRegra(validarTurnoDoOperador(turno ? { situacao: String(turno.situacao), operadorId: n(turno.operador_id) } : null, ctx.pessoa))
    if (acao.venda_id) await vendaVisivel(client, ctx, acao.venda_id)
    await registrarEvento(client, ctx, { tipo: acao.tipo, turno: turno ? n(turno.id) : null, venda: acao.venda_id, dados: acao.dados })
    return { registrado: true }
  }))
}

export async function listarEventos(ctx: Pdv, filtro: { aguardando?: boolean; id?: number; tipo?: string; pagina?: number }): Promise<{ registros: EventoPdv[]; tem_mais: boolean }> {
  const tamanho = 50, pagina = Math.max(1, filtro.pagina ?? 1)
  const rows = await noPdv(ctx, () => runQuery<Linha>(
    `SELECT e.*, coalesce(q.full_name, q.email) AS pessoa, coalesce(d.full_name, d.email) AS decisor, c.nome AS caixa, v.numero AS venda,
       CASE WHEN e.situacao IN ('aguardando', 'autorizado') AND e.expira_em <= now() THEN 'expirado' ELSE e.situacao END AS situacao_atual
     FROM erp.pdv_eventos e LEFT JOIN shared.usuarios q ON q.id = e.criado_por LEFT JOIN shared.usuarios d ON d.id = e.decidido_por
     LEFT JOIN erp.pdv_turnos t ON t.empresa_id = e.empresa_id AND t.id = e.turno_id LEFT JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id
     LEFT JOIN erp.pdv_vendas p ON p.empresa_id = e.empresa_id AND p.id = e.pdv_venda_id LEFT JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id
     WHERE e.empresa_id = $1 AND ($2 OR e.criado_por = $3) AND ($4::bigint IS NULL OR e.id = $4) AND ($5::text IS NULL OR e.tipo = $5)
       AND (NOT $6::boolean OR (e.situacao = 'aguardando' AND e.expira_em > now()))
     ORDER BY e.id DESC LIMIT $7 OFFSET $8`,
    [ctx.empresa, ctx.supervisor, ctx.pessoa, filtro.id ?? null, filtro.tipo ?? null, filtro.aguardando === true, tamanho + 1, (pagina - 1) * tamanho]))
  return { tem_mais: rows.length > tamanho, registros: rows.slice(0, tamanho).map(e => ({ id: String(e.id), tipo: String(e.tipo), situacao: String(e.situacao_atual), dados: (e.dados ?? {}) as Linha, criado_em: new Date(String(e.criado_em)).toISOString(),
    expira_em: e.expira_em ? new Date(String(e.expira_em)).toISOString() : null, pessoa: idOuNulo(e.pessoa), decidido_por: idOuNulo(e.decisor), caixa: idOuNulo(e.caixa), venda: idOuNulo(e.venda) })) }
}
