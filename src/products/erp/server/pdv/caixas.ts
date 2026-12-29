import { runQuery, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { CONFIGURACAO_PADRAO, configuracaoCaixaSchema, type CaixaAlterar, type CaixaCriar, type CaixaPdv } from '../../shared/pdv'
import { conferirVersao } from '../../regras/geral'
import { exigirRegra } from '../core/exigirRegra'
import { createErpEntityWithClient } from '../core/repository'
import { idOuNulo, n, noPdv, numaTransacao, type Linha, type Pdv } from './acesso'

const CAIXAS = `SELECT c.*, t.id AS turno_id, coalesce(u.full_name, u.email) AS operador FROM erp.pdv_caixas c
  LEFT JOIN erp.pdv_turnos t ON t.empresa_id = c.empresa_id AND t.caixa_id = c.id AND t.situacao = 'aberto' LEFT JOIN shared.usuarios u ON u.id = t.operador_id WHERE c.empresa_id = $1`
export function caixaPublico(c: Linha): CaixaPdv {
  const configuracao = configuracaoCaixaSchema.safeParse(c.configuracao)
  return { id: String(c.id), nome: String(c.nome), ativo: c.ativo === true, versao: n(c.versao), local_estoque_id: idOuNulo(c.local_estoque_id), conta_dinheiro_id: String(c.conta_dinheiro_id), conta_cofre_id: String(c.conta_cofre_id),
    conta_recebimentos_id: String(c.conta_recebimentos_id), cliente_padrao_id: String(c.cliente_padrao_id), tabela_preco_id: idOuNulo(c.tabela_preco_id), categoria_id: idOuNulo(c.categoria_id), categoria_saida_id: idOuNulo(c.categoria_saida_id),
    configuracao: configuracao.success ? configuracao.data : CONFIGURACAO_PADRAO, turno_id: idOuNulo(c.turno_id), operador: idOuNulo(c.operador) }
}
export async function listarCaixas(ctx: Pdv) {
  const rows = await noPdv(ctx, () => runQuery<Linha>(`${CAIXAS} AND ($2 OR c.ativo) ORDER BY c.ativo DESC, lower(c.nome)`, [ctx.empresa, ctx.supervisor]))
  return { registros: rows.map(caixaPublico) }
}
/** Opções do cadastro do caixa: contas, locais, categorias, tabelas e formas de pagamento da empresa. */
export async function opcoesDoCaixa(ctx: Pdv) {
  return noPdv(ctx, async () => {
    const lista = (sql: string) => runQuery<Linha>(sql, [ctx.empresa])
    const folha = `AND NOT EXISTS (SELECT 1 FROM erp.categorias f WHERE f.empresa_id = c.empresa_id AND f.categoria_pai_id = c.id AND f.excluido_em IS NULL AND f.ativo)`
    const [contas, locais, categorias, tabelas, metodos] = await Promise.all([
      lista(`SELECT id::text, nome, tipo FROM erp.contas_financeiras WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND tipo <> 'cartao' ORDER BY nome`),
      lista(`SELECT id::text, nome FROM erp.locais_estoque WHERE empresa_id = $1 AND ativo ORDER BY nome`),
      lista(`SELECT c.id::text, c.nome, c.tipo FROM erp.categorias c WHERE c.empresa_id = $1 AND c.ativo AND c.excluido_em IS NULL AND c.tipo IN ('receita', 'despesa') ${folha} ORDER BY c.nome`),
      lista(`SELECT id::text, nome FROM erp.tabelas_preco WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY nome`),
      lista(`SELECT id::text, nome, tipo FROM erp.metodos_pagamento WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY nome`)])
    return { contas, locais, categorias, tabelas, metodos }
  })
}

const REFERENCIAS = [['local_estoque_id', 'locais_estoque', 'o local de estoque', 'ativo'], ['conta_dinheiro_id', 'contas_financeiras', 'a conta do dinheiro', "ativo AND excluido_em IS NULL AND tipo = 'caixa'"],
  ['conta_cofre_id', 'contas_financeiras', 'a conta do cofre', "ativo AND excluido_em IS NULL AND tipo IN ('caixa', 'banco', 'carteira', 'outro')"], ['conta_recebimentos_id', 'contas_financeiras', 'a conta de cartão e Pix', "ativo AND excluido_em IS NULL AND tipo NOT IN ('caixa', 'cartao')"],
  ['cliente_padrao_id', 'entidades', 'o cliente padrão', 'ativo AND excluido_em IS NULL AND eh_cliente'], ['tabela_preco_id', 'tabelas_preco', 'a tabela de preço', 'ativo AND excluido_em IS NULL'],
  ['categoria_id', 'categorias', 'a categoria de receita', "ativo AND excluido_em IS NULL AND tipo = 'receita'"], ['categoria_saida_id', 'categorias', 'a categoria de despesa', "ativo AND excluido_em IS NULL AND tipo = 'despesa'"]] as const
const METODOS_DO_TIPO: Record<string, string[]> = { dinheiro: ['dinheiro'], pix: ['pix'], cartao_debito: ['cartao_debito'], cartao_credito: ['cartao_credito'] }
async function conferirReferencias(client: SQLClient, empresa: number, valores: Linha) {
  for (const [campo, tabela, nome, filtro] of REFERENCIAS) if (valores[campo] != null) {
    const { rows } = await client.query(`SELECT id FROM erp.${tabela} WHERE empresa_id = $1 AND id = $2 AND ${filtro}`, [empresa, valores[campo]])
    if (!rows[0]) throw new ErpDomainError('VALIDATION_ERROR', `Escolha de novo ${nome}: a opção não serve ou não está mais disponível.`)
  }
  if (valores.conta_dinheiro_id != null && Number(valores.conta_dinheiro_id) === Number(valores.conta_cofre_id)) throw new ErpDomainError('VALIDATION_ERROR', 'O dinheiro do caixa e o do cofre precisam de contas diferentes.')
  for (const forma of (valores.configuracao as CaixaCriar['configuracao'] | undefined)?.formas ?? []) if (forma.metodo_pagamento_id) {
    const { rows } = await client.query('SELECT tipo FROM erp.metodos_pagamento WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL', [empresa, forma.metodo_pagamento_id])
    if (!rows[0] || (METODOS_DO_TIPO[forma.tipo] && !METODOS_DO_TIPO[forma.tipo].includes(String(rows[0].tipo)))) throw new ErpDomainError('VALIDATION_ERROR', 'A forma de pagamento do ERP não corresponde à do caixa.')
  }
}
async function criarConta(client: SQLClient, ctx: Pdv, nome: string) {
  const { rows } = await client.query(`INSERT INTO erp.contas_financeiras (empresa_id, nome, tipo, saldo_inicial, criado_por, atualizado_por) VALUES ($1, $2, 'caixa', 0, $3, $3) RETURNING id`, [ctx.empresa, nome.slice(0, 120), ctx.pessoa])
  return n(rows[0].id)
}
const COLUNAS = ['nome', 'local_estoque_id', 'conta_dinheiro_id', 'conta_cofre_id', 'conta_recebimentos_id', 'cliente_padrao_id', 'tabela_preco_id', 'categoria_id', 'categoria_saida_id', 'configuracao'] as const
const repetido = (error: unknown): never => {
  const e = error as { code?: string; constraint?: string }
  if (e.code === '23505' && e.constraint === 'pdv_caixas_nome') throw new ErpDomainError('DUPLICATE_OPERATION', 'Já existe um caixa com este nome.', 409)
  if (e.code === '23505' && e.constraint === 'pdv_caixas_conta_dinheiro') throw new ErpDomainError('DUPLICATE_OPERATION', 'Esta conta já é de outro caixa. Cada caixa precisa da própria conta de dinheiro.', 409)
  throw error
}
async function ler(client: SQLClient, empresa: number, id: number) { return caixaPublico((await client.query(`${CAIXAS} AND c.id = $2`, [empresa, id])).rows[0]) }

export async function criarCaixa(ctx: Pdv, dados: CaixaCriar) {
  return noPdv(ctx, () => numaTransacao(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`erp:pdv:caixas:${ctx.empresa}`])
    const { rows: [outro] } = await client.query('SELECT conta_cofre_id, cliente_padrao_id FROM erp.pdv_caixas WHERE empresa_id = $1 ORDER BY id LIMIT 1', [ctx.empresa])
    const valores: Linha = { ...dados }
    valores.cliente_padrao_id ??= outro?.cliente_padrao_id ?? await consumidorFinal(client, ctx)
    valores.conta_dinheiro_id ??= await criarConta(client, ctx, `Dinheiro do caixa: ${dados.nome}`)
    valores.conta_cofre_id ??= outro?.conta_cofre_id ?? await criarConta(client, ctx, 'Cofre da loja')
    await conferirReferencias(client, ctx.empresa, valores)
    const { rows } = await client.query(`INSERT INTO erp.pdv_caixas (empresa_id, ${COLUNAS.join(', ')}, criado_por, atualizado_por) VALUES ($1, ${COLUNAS.map((_, i) => `$${i + 2}`).join(', ')}, $${COLUNAS.length + 2}, $${COLUNAS.length + 2}) RETURNING id`,
      [ctx.empresa, ...COLUNAS.map(c => c === 'configuracao' ? JSON.stringify(valores[c]) : valores[c] ?? null), ctx.pessoa])
    return ler(client, ctx.empresa, n(rows[0].id))
  })).catch(repetido)
}
async function consumidorFinal(client: SQLClient, ctx: Pdv) {
  const { rows } = await client.query(`SELECT id FROM erp.entidades WHERE empresa_id = $1 AND lower(nome) = 'consumidor final' AND eh_cliente AND ativo AND excluido_em IS NULL AND documento IS NULL ORDER BY id LIMIT 1`, [ctx.empresa])
  if (rows[0]) return n(rows[0].id)
  return n((await createErpEntityWithClient(client, { tenantId: ctx.empresa, actorId: ctx.pessoa, entityId: 'clientes', values: { nome: 'Consumidor final', tipo: 'PF', status: 'ativo' } })).id)
}

export async function alterarCaixa(ctx: Pdv, id: number, dados: CaixaAlterar) {
  return noPdv(ctx, () => numaTransacao(async client => {
    const atual = (await client.query('SELECT * FROM erp.pdv_caixas WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [ctx.empresa, id])).rows[0]
    if (!atual) throw new ErpDomainError('NOT_FOUND', 'Caixa não encontrado.', 404)
    exigirRegra(conferirVersao({ atual: n(atual.versao), esperada: dados.versao, documento: 'Este caixa' }))
    // Desativar ou trocar as contas com o caixa aberto deixaria o turno com o dinheiro numa conta e as vendas em outra.
    const muda = (campo: keyof CaixaAlterar) => dados[campo] != null && String(dados[campo]) !== String(atual[campo])
    if (dados.ativo === false || (['conta_dinheiro_id', 'conta_cofre_id', 'conta_recebimentos_id'] as const).some(muda)) {
      const { rows } = await client.query(`SELECT id FROM erp.pdv_turnos WHERE empresa_id = $1 AND caixa_id = $2 AND situacao = 'aberto'`, [ctx.empresa, id])
      if (rows[0]) throw new ErpDomainError('INVALID_STATE', 'Feche o caixa antes de desativá-lo ou trocar as contas.', 409)
    }
    const obrigatorios = ['conta_dinheiro_id', 'conta_cofre_id', 'conta_recebimentos_id', 'cliente_padrao_id'] as const
    const valores: Linha = Object.fromEntries(COLUNAS.map(c => [c, dados[c] === undefined || (dados[c] === null && (obrigatorios as readonly string[]).includes(c)) ? atual[c] : dados[c]]))
    await conferirReferencias(client, ctx.empresa, valores)
    await client.query(`UPDATE erp.pdv_caixas SET ${COLUNAS.map((c, i) => `${c} = $${i + 3}`).join(', ')}, ativo = $${COLUNAS.length + 3}, versao = versao + 1, atualizado_por = $${COLUNAS.length + 4} WHERE empresa_id = $1 AND id = $2`,
      [ctx.empresa, id, ...COLUNAS.map(c => c === 'configuracao' ? JSON.stringify(valores[c]) : valores[c] ?? null), dados.ativo ?? atual.ativo, ctx.pessoa])
    return ler(client, ctx.empresa, id)
  })).catch(repetido)
}
