import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import type { FecharTurno, Movimento, TurnoPdv } from '../../shared/pdv'
import { esperadoNoFechamento, validarAberturaDeTurno, validarConferencia, validarSaidaDeDinheiro, type MovimentoDeCaixa, type TipoPagamentoPdv } from '../../regras/pdv'
import { erpToday } from '../core/businessDate'
import { createManualFinancialTitle } from '../core/crudRepository'
import { exigirRegra } from '../core/exigirRegra'
import { createManagementOperation } from '../core/operationsRepository'
import { settlePayableInstallment, settleReceivableInstallment } from '../financeiro/receivablesPayablesRepository'
import { idOuNulo, n, noPdv, numaTransacao, travarTurno, type Linha, type Pdv } from './acesso'
import { registrarEvento } from './eventos'

const TURNOS = `SELECT t.*, c.nome AS caixa, coalesce(u.full_name, u.email) AS operador, coalesce(f.full_name, f.email) AS fechou,
    (SELECT count(*) FROM erp.pdv_vendas p WHERE p.empresa_id = t.empresa_id AND p.turno_id = t.id) AS vendas,
    (SELECT coalesce(sum(p.total), 0) FROM erp.pdv_vendas p JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id AND v.status <> 'cancelada' WHERE p.empresa_id = t.empresa_id AND p.turno_id = t.id) AS total,
    (SELECT sum(x.diferenca) FROM erp.pdv_turnos_conferencias x WHERE x.empresa_id = t.empresa_id AND x.turno_id = t.id) AS diferenca
  FROM erp.pdv_turnos t JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id LEFT JOIN shared.usuarios u ON u.id = t.operador_id LEFT JOIN shared.usuarios f ON f.id = t.fechado_por
  WHERE t.empresa_id = $1`
const iso = (v: unknown) => v ? new Date(String(v)).toISOString() : null
export const turnoPublico = (t: Linha): TurnoPdv => ({ id: String(t.id), caixa_id: String(t.caixa_id), caixa: String(t.caixa), operador_id: String(t.operador_id), operador: String(t.operador ?? ''), situacao: t.situacao as TurnoPdv['situacao'],
  valor_abertura: n(t.valor_abertura), valor_anterior: t.valor_anterior == null ? null : n(t.valor_anterior), justificativa_abertura: idOuNulo(t.justificativa_abertura), aberto_em: iso(t.aberto_em)!, fechado_em: iso(t.fechado_em), fechado_por: idOuNulo(t.fechou),
  observacao: idOuNulo(t.observacao), vendas: n(t.vendas), total: n(t.total), diferenca: t.diferenca == null ? null : n(t.diferenca) })

/** O turno aberto da pessoa, ou null. */
export async function turnoDaPessoa(ctx: Pdv) {
  const [row] = await noPdv(ctx, () => runQuery<Linha>(`${TURNOS} AND t.operador_id = $2 AND t.situacao = 'aberto'`, [ctx.empresa, ctx.pessoa]))
  return row ? turnoPublico(row) : null
}
export async function listarTurnos(ctx: Pdv, filtro: { situacao?: string; caixa?: number; pagina?: number }) {
  const tamanho = 30, pagina = Math.max(1, filtro.pagina ?? 1)
  const rows = await noPdv(ctx, () => runQuery<Linha>(`${TURNOS} AND ($2 OR t.operador_id = $3) AND ($4::text IS NULL OR t.situacao = $4) AND ($5::bigint IS NULL OR t.caixa_id = $5) ORDER BY t.situacao = 'aberto' DESC, t.aberto_em DESC LIMIT $6 OFFSET $7`,
    [ctx.empresa, ctx.supervisor, ctx.pessoa, filtro.situacao ?? null, filtro.caixa ?? null, tamanho + 1, (pagina - 1) * tamanho]))
  // O operador fecha sem ver o esperado; a soma das vendas do turno aberto entregaria a resposta.
  return { registros: rows.slice(0, tamanho).map(turnoPublico).map(t => ctx.supervisor || t.situacao === 'fechado' ? t : { ...t, total: 0 }), tem_mais: rows.length > tamanho }
}

/** Dinheiro contado no último fechamento do caixa: é o que deveria estar na gaveta ao abrir. */
async function contadoAntes(client: Pick<SQLClient, 'query'>, empresa: number, caixa: number) {
  const { rows } = await client.query(`SELECT x.informado FROM erp.pdv_turnos t JOIN erp.pdv_turnos_conferencias x ON x.empresa_id = t.empresa_id AND x.turno_id = t.id AND x.tipo = 'dinheiro'
    WHERE t.empresa_id = $1 AND t.caixa_id = $2 AND t.situacao = 'fechado' ORDER BY t.fechado_em DESC, t.id DESC LIMIT 1`, [empresa, caixa])
  return rows[0] ? n(rows[0].informado) : 0
}

export async function abrirTurno(ctx: Pdv, dados: { caixa_id: number; valor_abertura: number; justificativa?: string }) {
  try {
    const id = await noPdv(ctx, () => numaTransacao(async client => {
      const caixa = (await client.query('SELECT id, ativo FROM erp.pdv_caixas WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [ctx.empresa, dados.caixa_id])).rows[0]
      if (!caixa) throw new ErpDomainError('NOT_FOUND', 'Caixa não encontrado.', 404)
      const { rows: abertos } = await client.query(`SELECT caixa_id, operador_id FROM erp.pdv_turnos WHERE empresa_id = $1 AND situacao = 'aberto' AND (caixa_id = $2 OR operador_id = $3)`, [ctx.empresa, dados.caixa_id, ctx.pessoa])
      exigirRegra(validarAberturaDeTurno({ caixaAtivo: caixa.ativo === true, caixaAberto: abertos.some(t => n(t.caixa_id) === dados.caixa_id), operadorComTurno: abertos.some(t => n(t.operador_id) === ctx.pessoa) }))
      const anterior = await contadoAntes(client, ctx.empresa, dados.caixa_id)
      exigirRegra(validarConferencia([{ tipo: 'dinheiro', esperado: anterior, informado: dados.valor_abertura, justificativa: dados.justificativa }]))
      const { rows } = await client.query(`INSERT INTO erp.pdv_turnos (empresa_id, caixa_id, operador_id, valor_abertura, valor_anterior, justificativa_abertura, criado_por) VALUES ($1, $2, $3, $4, $5, $6, $3) RETURNING id`,
        [ctx.empresa, dados.caixa_id, ctx.pessoa, dados.valor_abertura, anterior, dados.justificativa ?? null])
      if (anterior !== dados.valor_abertura) await registrarEvento(client, ctx, { tipo: 'abertura_com_diferenca', turno: n(rows[0].id), dados: { esperado: anterior, informado: dados.valor_abertura, justificativa: dados.justificativa ?? null } })
      return n(rows[0].id)
    }))
    return lerTurno(ctx, id)
  } catch (error) {
    // Duas aberturas ao mesmo tempo: a garantia é o índice único do banco (PDV-02).
    const e = error as { code?: string; constraint?: string }
    if (e.code === '23505' && String(e.constraint).startsWith('pdv_turnos_')) exigirRegra(validarAberturaDeTurno({ caixaAtivo: true, caixaAberto: e.constraint === 'pdv_turnos_caixa_aberto', operadorComTurno: e.constraint !== 'pdv_turnos_caixa_aberto' }))
    throw error
  }
}

async function esperado(client: Pick<SQLClient, 'query'>, empresa: number, turno: Linha) {
  const [mov, tra] = [(await client.query('SELECT tipo, sum(valor) AS valor FROM erp.pdv_movimentos WHERE empresa_id = $1 AND turno_id = $2 GROUP BY tipo', [empresa, turno.id])).rows,
    (await client.query('SELECT sentido, tipo, sum(valor) AS valor FROM erp.pdv_transacoes WHERE empresa_id = $1 AND turno_id = $2 GROUP BY sentido, tipo', [empresa, turno.id])).rows]
  const de = (tipo: string) => n(mov.find(m => m.tipo === tipo)?.valor)
  return esperadoNoFechamento({ abertura: n(turno.valor_abertura), suprimentos: de('suprimento'), sangrias: de('sangria'), transacoes: tra.map(t => ({ sentido: t.sentido, tipo: t.tipo, valor: n(t.valor) }) as MovimentoDeCaixa) })
}
/** Se o dinheiro na gaveta passou do valor em que o caixa pede uma sangria. Só diz sim ou não: o operador fecha sem ver o esperado. */
export async function pedeSangria(client: Pick<SQLClient, 'query'>, empresa: number, turno: TurnoPdv, limite: number | null) {
  return limite !== null && ((await esperado(client, empresa, turno)).find(l => l.tipo === 'dinheiro')?.esperado ?? 0) > limite
}
/** PDV-06, com o turno já travado com exclusividade por quem chama. */
export async function exigirDinheiro(client: Pick<SQLClient, 'query'>, empresa: number, turno: Linha, valor: number) {
  exigirRegra(validarSaidaDeDinheiro({ valor, esperado: (await esperado(client, empresa, turno)).find(l => l.tipo === 'dinheiro')?.esperado ?? 0 }))
}

/** Sangria leva o dinheiro da gaveta para o cofre; suprimento traz. Cada um é uma transferência entre as duas contas. */
export async function movimentar(ctx: Pdv, chave: string, dados: Movimento) {
  return noPdv(ctx, () => numaTransacao(async client => {
    const feito = (await client.query('SELECT m.id::text, m.tipo, m.valor::float AS valor, m.motivo, t.operador_id FROM erp.pdv_movimentos m JOIN erp.pdv_turnos t ON t.empresa_id = m.empresa_id AND t.id = m.turno_id WHERE m.empresa_id = $1 AND m.chave_idempotencia = $2', [ctx.empresa, chave])).rows[0]
    if (feito) {
      if (feito.tipo !== dados.tipo || n(feito.valor) !== dados.valor || feito.motivo !== dados.motivo || n(feito.operador_id) !== ctx.pessoa) throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta identificação já foi usada em outro movimento.', 409)
      return { id: String(feito.id), repetido: true }
    }
    const turno = await travarTurno(client, ctx, true), sangria = dados.tipo === 'sangria'
    if (sangria) await exigirDinheiro(client, ctx.empresa, turno, dados.valor)
    const transferencia = await transferir(client, ctx, sangria ? n(turno.conta_dinheiro_id) : n(turno.conta_cofre_id), sangria ? n(turno.conta_cofre_id) : n(turno.conta_dinheiro_id), dados.valor, `${sangria ? 'Sangria' : 'Suprimento'} do ${turno.caixa}: ${dados.motivo}`, `pdv:${chave}`)
    const { rows } = await client.query(`INSERT INTO erp.pdv_movimentos (empresa_id, turno_id, tipo, valor, motivo, transferencia_id, chave_idempotencia, criado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text`,
      [ctx.empresa, turno.id, dados.tipo, dados.valor, dados.motivo, transferencia, chave, ctx.pessoa])
    await registrarEvento(client, ctx, { tipo: dados.tipo, turno: n(turno.id), dados: { valor: dados.valor, motivo: dados.motivo } })
    return { id: String(rows[0].id), repetido: false }
  }))
}
export async function transferir(_client: SQLClient, ctx: Pdv, origem: number, destino: number, valor: number, descricao: string, chave: string) {
  const row = await createManagementOperation({ tenantId: ctx.empresa, actorId: ctx.pessoa, resource: 'transferencias-financeiras', idempotencyKey: chave,
    values: { conta_origem_id: origem, conta_destino_id: destino, data: erpToday(), valor, descricao: descricao.slice(0, 500) } }) as Linha
  return n(row.id)
}

export async function lerTurno(ctx: Pdv, id: number) {
  return noPdv(ctx, () => withTransaction(async client => {
    const row = (await client.query(`${TURNOS} AND t.id = $2 AND ($3 OR t.operador_id = $4)`, [ctx.empresa, id, ctx.supervisor, ctx.pessoa])).rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Turno não encontrado.', 404)
    const movimentos = (await client.query('SELECT id::text, tipo, valor::float AS valor, motivo, criado_em FROM erp.pdv_movimentos WHERE empresa_id = $1 AND turno_id = $2 ORDER BY id', [ctx.empresa, id])).rows
    const conferencia = (await client.query('SELECT id::text, tipo, esperado::float AS esperado, informado::float AS informado, diferenca::float AS diferenca, justificativa, pagamento_ajuste_id::text FROM erp.pdv_turnos_conferencias WHERE empresa_id = $1 AND turno_id = $2 ORDER BY id', [ctx.empresa, id])).rows
    // Fechamento às cegas: o operador sabe quais formas contar, não quanto deveria haver.
    const linhas = row.situacao === 'aberto' ? await esperado(client, ctx.empresa, row) : [], turno = turnoPublico(row), visivel = ctx.supervisor || turno.situacao === 'fechado'
    return { turno: visivel ? turno : { ...turno, total: 0 }, movimentos, conferencia, formas: linhas.map(l => l.tipo), esperado: ctx.supervisor && n(row.operador_id) !== ctx.pessoa ? linhas : null, pendencias: await pendencias(client, ctx.empresa, id) }
  }))
}
async function pendencias(client: Pick<SQLClient, 'query'>, empresa: number, turno: number) {
  const row = (await client.query(`SELECT count(*) FILTER (WHERE v.desfazer_etapa IN ('iniciado', 'notas_canceladas')) AS desfazendo,
      count(*) FILTER (WHERE v.status <> 'cancelada' AND NOT EXISTS (SELECT 1 FROM erp.notas_fiscais f WHERE f.empresa_id = v.empresa_id AND f.venda_id = v.id AND f.excluido_em IS NULL AND f.status IN ('emitida', 'cancelada'))) AS notas,
      (SELECT count(*) FROM erp.pagamentos g JOIN erp.contas_receber_parcelas x ON x.empresa_id = g.empresa_id AND x.id = g.conta_receber_parcela_id JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
        JOIN erp.pdv_vendas q ON q.empresa_id = c.empresa_id AND q.venda_id = c.venda_id AND q.turno_id = $2 WHERE g.empresa_id = $1 AND g.estorno_externo = 'pendente') AS estornos
    FROM erp.pdv_vendas p JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id WHERE p.empresa_id = $1 AND p.turno_id = $2`, [empresa, turno])).rows[0]
  return { desfazendo: n(row.desfazendo), notas: n(row.notas), estornos: n(row.estornos) }
}

export async function fecharTurno(ctx: Pdv, id: number, dados: FecharTurno) {
  await noPdv(ctx, () => numaTransacao(async client => {
    const turno = (await client.query('SELECT * FROM erp.pdv_turnos WHERE empresa_id = $1 AND id = $2 AND ($3 OR operador_id = $4) FOR UPDATE', [ctx.empresa, id, ctx.supervisor, ctx.pessoa])).rows[0]
    if (!turno) throw new ErpDomainError('NOT_FOUND', 'Turno não encontrado.', 404)
    if (turno.situacao === 'fechado') return
    const { desfazendo } = await pendencias(client, ctx.empresa, id)
    if (desfazendo) throw new ErpDomainError('INVALID_STATE', 'Há um cancelamento de venda pela metade neste caixa. Conclua-o antes de fechar.', 409)
    const calculado = await esperado(client, ctx.empresa, turno), tipos = new Set<TipoPagamentoPdv>([...calculado.map(l => l.tipo), ...dados.informados.map(i => i.tipo)])
    const faltam = calculado.filter(l => !dados.informados.some(i => i.tipo === l.tipo))
    if (faltam.length) throw new ErpDomainError('VALIDATION_ERROR', 'Informe quanto contou em cada forma de pagamento.', 422, { faltam: faltam.map(l => l.tipo) })
    const linhas = [...tipos].map(tipo => { const i = dados.informados.find(x => x.tipo === tipo)!; return { tipo, esperado: calculado.find(l => l.tipo === tipo)?.esperado ?? 0, informado: i.valor, justificativa: i.justificativa } })
    exigirRegra(validarConferencia(linhas))
    for (const l of linhas) await client.query(`INSERT INTO erp.pdv_turnos_conferencias (empresa_id, turno_id, tipo, esperado, informado, justificativa, criado_por) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [ctx.empresa, id, l.tipo, l.esperado, l.informado, l.justificativa ?? null, ctx.pessoa])
    const diferencas = linhas.filter(l => l.informado !== l.esperado)
    if (diferencas.length) await registrarEvento(client, ctx, { tipo: 'fechamento_com_diferenca', turno: id, dados: { diferencas } })
    await client.query(`UPDATE erp.pdv_turnos SET situacao = 'fechado', fechado_em = now(), fechado_por = $3, observacao = $4, versao = versao + 1 WHERE empresa_id = $1 AND id = $2`, [ctx.empresa, id, ctx.pessoa, dados.observacao ?? null])
  }))
  return lerTurno(ctx, id)
}

/** O gestor lança no financeiro a sobra ou a falta de dinheiro de um turno fechado, para a conta do caixa bater com a gaveta. */
export async function lancarDiferenca(ctx: Pdv, turno: number, categoria: number) {
  await noPdv(ctx, () => numaTransacao(async client => {
    const row = (await client.query(`SELECT x.id, x.diferenca, x.pagamento_ajuste_id, x.justificativa, c.nome AS caixa, c.conta_dinheiro_id, c.cliente_padrao_id FROM erp.pdv_turnos_conferencias x
      JOIN erp.pdv_turnos t ON t.empresa_id = x.empresa_id AND t.id = x.turno_id JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id
      WHERE x.empresa_id = $1 AND x.turno_id = $2 AND x.tipo = 'dinheiro' FOR UPDATE OF x`, [ctx.empresa, turno])).rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'O turno ainda não foi fechado.', 404)
    if (row.pagamento_ajuste_id) return
    const diferenca = n(row.diferenca)
    if (!diferenca) throw new ErpDomainError('INVALID_STATE', 'Este turno não tem diferença em dinheiro.', 409)
    const falta = diferenca < 0, lado = falta ? 'pagar' : 'receber', valor = Math.abs(diferenca), hoje = erpToday(), chave = `pdv:turno:${turno}:diferenca`
    const titulo = Number(await createManualFinancialTitle(client, ctx.empresa, ctx.pessoa, lado, { [falta ? 'fornecedor_id' : 'cliente_id']: n(row.cliente_padrao_id), descricao: `${falta ? 'Falta' : 'Sobra'} de caixa: ${row.caixa}, turno ${turno}`,
      valor_total: valor, data_competencia: hoje, data_emissao: hoje, categoria_id: categoria, conta_financeira_id: n(row.conta_dinheiro_id), observacoes: row.justificativa, parcelas: [{ data_vencimento: hoje, valor }] }, chave, 'api', true))
    const parcela = (await client.query(`SELECT id FROM erp.contas_${lado}_parcelas WHERE empresa_id = $1 AND conta_${lado}_id = $2 AND excluido_em IS NULL`, [ctx.empresa, titulo])).rows[0]
    const baixa = { tenantId: ctx.empresa, actorId: ctx.pessoa, id: n(parcela.id), idempotencyKey: `${chave}:baixa`, values: { valor, data_pagamento: hoje, conta_financeira_id: n(row.conta_dinheiro_id) } }
    const { payment } = falta ? await settlePayableInstallment(baixa) : await settleReceivableInstallment(baixa)
    await client.query('UPDATE erp.pdv_turnos_conferencias SET pagamento_ajuste_id = $3 WHERE empresa_id = $1 AND id = $2', [ctx.empresa, row.id, n((payment as Linha).id)])
    await registrarEvento(client, ctx, { tipo: 'ajuste_de_diferenca', turno, dados: { diferenca } })
  }))
  return lerTurno(ctx, turno)
}
