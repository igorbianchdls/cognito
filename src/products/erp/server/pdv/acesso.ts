import { runErpDelegated, runQuery, runWithErpTransactionClient, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { avisoDoEstado, validarPdvAtivo, validarTurnoDoOperador } from '../../regras/pdv'
import { exigirRegra } from '../core/exigirRegra'

/** Quem está usando o PDV. O operador só alcança os próprios turnos; o supervisor, todos os da empresa. */
export type Pdv = { empresa: number; pessoa: number; supervisor: boolean }
export type Linha = Record<string, unknown>
export const n = (v: unknown) => Number(v ?? 0)
export const idOuNulo = (v: unknown) => v == null ? null : String(v)

/**
 * Toda operação do PDV roda delegada (lib/postgres.ts): o banco confere a capacidade em cada transação e o servidor faz a
 * venda, o estoque, o recebimento e a nota pela pessoa, que pode não ter acesso às áreas de vendas e financeiro.
 * Em troca, cada função daqui confere de quem é o turno antes de ler ou gravar.
 */
export const noPdv = <T>(ctx: Pdv, fn: () => Promise<T>) => runErpDelegated(ctx.supervisor ? 'erp.pdv.supervisionar' : 'erp.pdv.operar', fn)
/** Uma transação só para tudo que `fn` fizer, inclusive as funções do ERP que abririam a delas. */
export const numaTransacao = <T>(fn: (client: SQLClient) => Promise<T>) => withTransaction(client => runWithErpTransactionClient(client, () => fn(client)))

export async function estadoDoPdv(empresa: number) {
  const [row] = await runQuery<Linha>(
    `SELECT coalesce(c.pdv_liberado, false) AS liberado, c.pdv_uf_confirmada AS uf_confirmada, c.pdv_ativado_em, coalesce(c.reembolso_na_hora, true) AS reembolso_na_hora,
       f.endereco_uf AS uf, coalesce(f.provedor, 'simulador_local') <> 'simulador_local' AS nota_real, f.ambiente
     FROM (SELECT $1::bigint AS id) e LEFT JOIN erp.configuracoes_empresa c ON c.empresa_id = e.id
     LEFT JOIN LATERAL (SELECT endereco_uf, provedor, ambiente FROM erp.configuracoes_fiscais x WHERE x.empresa_id = $1 AND x.ativo AND x.excluido_em IS NULL ORDER BY x.padrao DESC, x.id LIMIT 1) f ON true`, [empresa])
  const uf = String(row.uf ?? '').trim().toUpperCase() || null
  return { liberado: row.liberado === true, uf, uf_confirmada: row.uf_confirmada as string | null, reembolso_na_hora: row.reembolso_na_hora === true, nota_configurada: row.nota_real === true, ambiente: row.ambiente === 'producao' ? 'producao' : 'homologacao',
    ativo: validarPdvAtivo({ liberado: row.liberado === true, ufConfirmada: row.uf_confirmada as string | null, ufAtual: uf }).ok, aviso: avisoDoEstado(uf) }
}
/** Recusa quando a empresa não tem o PDV; com `ativo`, também quando ninguém confirmou a regra do estado. */
export async function exigirPdv(empresa: number, ativo = true) {
  const estado = await estadoDoPdv(empresa)
  exigirRegra(validarPdvAtivo({ liberado: estado.liberado, ufConfirmada: ativo ? estado.uf_confirmada : 'XX', ufAtual: ativo ? estado.uf : null }))
  return estado
}

/** O administrador confirma que consultou o contador sobre usar maquininha não integrada no estado da empresa. */
export async function ativarPdv(ctx: Pdv, uf: string) {
  return noPdv(ctx, async () => {
    const estado = await exigirPdv(ctx.empresa, false)
    if (estado.uf && estado.uf !== uf) throw new ErpDomainError('VALIDATION_ERROR', `Os dados fiscais da empresa são de ${estado.uf}. Confirme esse estado.`)
    await withTransaction(client => client.query(`INSERT INTO erp.configuracoes_empresa (empresa_id, pdv_uf_confirmada, pdv_ativado_em, pdv_ativado_por, atualizado_por) VALUES ($1, $2, now(), $3, $3)
      ON CONFLICT (empresa_id) DO UPDATE SET pdv_uf_confirmada = EXCLUDED.pdv_uf_confirmada, pdv_ativado_em = now(), pdv_ativado_por = $3, atualizado_por = $3, atualizado_em = now()`, [ctx.empresa, uf, ctx.pessoa]))
    return estadoDoPdv(ctx.empresa)
  })
}

export const TURNO = `SELECT t.*, c.nome AS caixa, c.local_estoque_id, c.conta_dinheiro_id, c.conta_cofre_id, c.conta_recebimentos_id, c.cliente_padrao_id, c.tabela_preco_id, c.categoria_id, c.categoria_saida_id, c.configuracao
  FROM erp.pdv_turnos t JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id`
/**
 * Trava o turno em que a pessoa trabalha (PDV-01). Quem tira dinheiro da gaveta trava com exclusividade, para duas saídas
 * ao mesmo tempo não passarem do que há nela; a venda usa a trava compartilhada, que só espera o fechamento.
 * O supervisor pode indicar o turno aberto de outra pessoa.
 */
export async function travarTurno(client: SQLClient, ctx: Pdv, exclusivo: boolean, turno?: number) {
  const alheio = ctx.supervisor && turno
  const { rows } = await client.query(`${TURNO} WHERE t.empresa_id = $1 AND t.situacao = 'aberto' AND ${alheio ? 't.id' : 't.operador_id'} = $2 FOR ${exclusivo ? 'UPDATE' : 'SHARE'} OF t`, [ctx.empresa, alheio ? turno : ctx.pessoa])
  const row = rows[0]
  exigirRegra(validarTurnoDoOperador(row ? { situacao: String(row.situacao), operadorId: alheio ? ctx.pessoa : n(row.operador_id) } : null, ctx.pessoa))
  return row
}
/** A venda do PDV, se a pessoa pode vê-la: o supervisor vê todas; o operador, as dos próprios turnos. */
export async function vendaVisivel(client: Pick<SQLClient, 'query'>, ctx: Pdv, id: number, travar = false) {
  const { rows } = await client.query(`SELECT p.*, t.operador_id, t.caixa_id, v.status, v.numero, v.cliente_id, v.desfazer_etapa, v.versao AS venda_versao FROM erp.pdv_vendas p
    JOIN erp.pdv_turnos t ON t.empresa_id = p.empresa_id AND t.id = p.turno_id JOIN erp.vendas v ON v.empresa_id = p.empresa_id AND v.id = p.venda_id
    WHERE p.empresa_id = $1 AND p.id = $2 AND ($3 OR t.operador_id = $4)${travar ? ' FOR UPDATE OF p' : ''}`, [ctx.empresa, id, ctx.supervisor, ctx.pessoa])
  if (!rows[0]) throw new ErpDomainError('NOT_FOUND', 'Venda não encontrada neste caixa.', 404)
  return rows[0]
}
