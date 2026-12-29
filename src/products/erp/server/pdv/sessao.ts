import { runQuery, withTransaction } from '@/lib/postgres'
import { sellerRules } from '../vendas/commercialRules'
import { estadoDoPdv, noPdv, type Linha, type Pdv } from './acesso'
import { listarCaixas } from './caixas'
import { pedeSangria, turnoDaPessoa } from './turnos'

/** O que a tela do caixa precisa ao abrir: o turno da pessoa, o caixa dele, os vendedores e o que a empresa liberou. */
export async function sessaoDoPdv(ctx: Pdv) {
  const [estado, turno, { registros: caixas }, extra] = await Promise.all([noPdv(ctx, () => estadoDoPdv(ctx.empresa)), turnoDaPessoa(ctx), listarCaixas(ctx),
    noPdv(ctx, () => withTransaction(async client => ({
      limite: (await sellerRules(client))?.descontoMaximo ?? null,
      pessoa: (await client.query('SELECT coalesce(full_name, email) AS nome FROM shared.usuarios WHERE id = $1', [ctx.pessoa])).rows[0]?.nome,
    })))])
  const vendedores = turno ? await noPdv(ctx, () => runQuery<Linha>('SELECT id::text, nome FROM erp.entidades WHERE empresa_id = $1 AND eh_vendedor AND ativo AND excluido_em IS NULL ORDER BY nome LIMIT 200', [ctx.empresa])) : []
  const caixa = caixas.find(c => c.id === turno?.caixa_id) ?? null
  const pedir_sangria = turno && caixa ? await noPdv(ctx, () => withTransaction(client => pedeSangria(client, ctx.empresa, turno, caixa.configuracao.avisar_dinheiro_acima))) : false
  return { empresa_id: ctx.empresa, pessoa_id: ctx.pessoa, pessoa: String(extra.pessoa ?? ''), supervisor: ctx.supervisor, limite_desconto: extra.limite, estado, turno: turno && { ...turno, total: 0 }, caixa, caixas, vendedores, pedir_sangria }
}
export type SessaoPdv = Awaited<ReturnType<typeof sessaoDoPdv>>
