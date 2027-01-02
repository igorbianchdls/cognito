import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import type { ProdutoPdv } from '../../shared/pdv'
import { erpToday } from '../core/businessDate'
import { createErpEntityWithClient } from '../core/repository'
import { resolvePriceTable, tablePrice } from '../vendas/commercialRules'
import { idOuNulo, n, noPdv, numaTransacao, travarTurno, type Linha, type Pdv } from './acesso'

// A busca do caixa devolve só o necessário para vender: nada de custo, margem ou dados fiscais.
/** Preço do servidor (PDV-08) para cada produto e quantidade, na tabela do cliente, na do caixa ou no cadastro. */
export async function precos(client: Pick<SQLClient, 'query'>, empresa: number, turno: Linha, cliente: number | null | undefined, itens: { produto_id: number; quantidade: number }[]) {
  const tabela = await resolvePriceTable(client, empresa, cliente ?? n(turno.cliente_padrao_id), cliente && cliente !== n(turno.cliente_padrao_id) ? await tabelaDoCliente(client, empresa, cliente) ?? turno.tabela_preco_id : turno.tabela_preco_id, erpToday())
  const { rows } = await client.query(`SELECT id, nome, preco_venda, formato, ativo AND excluido_em IS NULL AS vende FROM erp.produtos WHERE empresa_id = $1 AND id = ANY($2::bigint[])`, [empresa, itens.map(i => i.produto_id)])
  const resultado: { produto_id: number; nome: string; preco: number }[] = []
  for (const item of itens) {
    const p = rows.find(r => n(r.id) === item.produto_id)
    if (!p || p.vende !== true || p.formato === 'com_variacoes') throw new ErpDomainError('VALIDATION_ERROR', `${p ? `"${p.nome}"` : 'Um dos produtos'} não está mais à venda. Retire-o do carrinho.`, 422, { produto_id: item.produto_id })
    const lista = await tablePrice(client, empresa, tabela, 'produto', item.produto_id, item.quantidade, n(p.preco_venda))
    resultado.push({ produto_id: item.produto_id, nome: String(p.nome), preco: Math.round((lista?.preco || n(p.preco_venda)) * 100) / 100 })
  }
  return { tabela, itens: resultado }
}
async function tabelaDoCliente(client: Pick<SQLClient, 'query'>, empresa: number, cliente: number) {
  return (await client.query('SELECT tabela_preco_id FROM erp.entidades WHERE empresa_id = $1 AND id = $2', [empresa, cliente])).rows[0]?.tabela_preco_id ?? null
}
export async function cotar(ctx: Pdv, dados: { cliente_id?: number | null; itens: { produto_id: number; quantidade: number }[] }) {
  return noPdv(ctx, () => numaTransacao(async client => ({ itens: (await precos(client, ctx.empresa, await turnoAberto(client, ctx), dados.cliente_id, dados.itens)).itens })))
}
/** Leitura do turno, sem travar (as buscas são GET, só leitura). */
async function turnoAberto(client: Pick<SQLClient, 'query'>, ctx: Pdv) {
  const row = (await client.query(`SELECT t.id, c.cliente_padrao_id, c.tabela_preco_id, c.local_estoque_id FROM erp.pdv_turnos t JOIN erp.pdv_caixas c ON c.empresa_id = t.empresa_id AND c.id = t.caixa_id
    WHERE t.empresa_id = $1 AND t.operador_id = $2 AND t.situacao = 'aberto'`, [ctx.empresa, ctx.pessoa])).rows[0]
  if (!row) throw new ErpDomainError('INVALID_STATE', 'Abra o caixa antes de continuar.', 409)
  return row
}

/** Código de barras, SKU ou código exatos vêm primeiro; `exato` diz se a tela pode incluir direto (leitor). */
export async function buscarProdutos(ctx: Pdv, busca: string, cliente?: number): Promise<{ exato: boolean; registros: ProdutoPdv[] }> {
  const termo = busca.trim().slice(0, 100)
  if (!termo) return { exato: false, registros: [] }
  return noPdv(ctx, () => withTransaction(async client => {
    const turno = await turnoAberto(client, ctx), palavras = termo.split(/\s+/).slice(0, 6).map(p => `%${p.replace(/[\\%_]/g, '\\$&')}%`)
    const { rows } = await client.query(
      `SELECT p.id, p.nome, p.sku, p.codigo_barras, coalesce(p.unidade_medida, 'UN') AS unidade, p.preco_venda, p.controla_estoque,
         (p.codigo_barras = $2 OR lower(p.sku) = lower($2) OR lower(p.codigo) = lower($2)) IS TRUE AS exato,
         (SELECT sum(s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id)) FROM erp.saldos_estoque s WHERE s.empresa_id = p.empresa_id AND s.produto_id = p.id AND ($4::bigint IS NULL OR s.local_estoque_id = $4)) AS disponivel,
         -- Kit vende os componentes (quantos kits eles montam) ou o kit pronto em estoque, sem misturar na mesma linha (ES-32).
         (SELECT floor(min(coalesce((SELECT sum(s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id)) FROM erp.saldos_estoque s WHERE s.empresa_id = c.empresa_id AND s.produto_id = c.id AND ($4::bigint IS NULL OR s.local_estoque_id = $4)), 0) / i.quantidade))
            FROM erp.kits_produtos k JOIN erp.kits_produtos_itens i ON i.empresa_id = k.empresa_id AND i.kit_id = k.id JOIN erp.produtos c ON c.empresa_id = i.empresa_id AND c.id = i.produto_componente_id AND c.controla_estoque
            WHERE k.empresa_id = p.empresa_id AND k.produto_id = p.id AND k.ativo AND k.excluido_em IS NULL) AS kits_disponiveis
       FROM erp.produtos p WHERE p.empresa_id = $1 AND p.ativo AND p.excluido_em IS NULL AND p.formato <> 'com_variacoes'
         AND (p.codigo_barras = $2 OR lower(p.sku) = lower($2) OR lower(p.codigo) = lower($2) OR (length($2) >= 2 AND concat_ws(' ', p.nome, p.sku, p.codigo) ILIKE ALL ($3::text[])))
       ORDER BY exato DESC, lower(p.nome), p.id LIMIT 20`, [ctx.empresa, termo, palavras, turno.local_estoque_id ?? null])
    const exatos = rows.filter(r => r.exato === true), achados = exatos.length ? exatos : rows
    const cotados = achados.length ? (await precos(client, ctx.empresa, turno, cliente, achados.map(r => ({ produto_id: n(r.id), quantidade: 1 })))).itens : []
    return { exato: exatos.length === 1, registros: achados.map((r, i) => ({ id: String(r.id), nome: String(r.nome), sku: idOuNulo(r.sku), codigo_barras: idOuNulo(r.codigo_barras), unidade: String(r.unidade), preco: cotados[i].preco,
      controla_estoque: r.controla_estoque === true, disponivel: r.kits_disponiveis != null ? Math.max(n(r.kits_disponiveis), r.controla_estoque === true ? n(r.disponivel) : 0) : r.controla_estoque === true ? n(r.disponivel) : null })) }
  }))
}

export type ClientePdv = { id: string; nome: string; documento: string | null; celular: string | null; bloqueado: boolean }
const cliente = (c: Linha): ClientePdv => ({ id: String(c.id), nome: String(c.nome), documento: idOuNulo(c.documento), celular: idOuNulo(c.celular ?? c.telefone), bloqueado: c.bloqueio_comercial === true })
export async function buscarClientes(ctx: Pdv, busca: string) {
  const termo = busca.trim().slice(0, 100), digitos = termo.replace(/\D/g, '')
  if (termo.length < 2) return { registros: [] as ClientePdv[] }
  const rows = await noPdv(ctx, () => runQuery<Linha>(`SELECT id, nome, documento, celular, telefone, bloqueio_comercial FROM erp.entidades WHERE empresa_id = $1 AND eh_cliente AND ativo AND excluido_em IS NULL
      AND (nome ILIKE $2 OR nome_fantasia ILIKE $2 OR (length($3) >= 4 AND (regexp_replace(coalesce(documento, ''), '\\D', '', 'g') LIKE $3 || '%' OR regexp_replace(concat_ws(' ', celular, telefone), '\\D', '', 'g') LIKE '%' || $3 || '%')))
    ORDER BY lower(nome), id LIMIT 15`, [ctx.empresa, `%${termo.replace(/[\\%_]/g, '\\$&')}%`, digitos]))
  return { registros: rows.map(cliente) }
}
export async function criarCliente(ctx: Pdv, dados: { nome: string; documento?: string; celular?: string }) {
  return noPdv(ctx, () => numaTransacao(async client => {
    await travarTurno(client, ctx, false)
    if (dados.documento) {
      const { rows } = await client.query(`SELECT id, nome, documento, celular, telefone, bloqueio_comercial, eh_cliente FROM erp.entidades WHERE empresa_id = $1 AND upper(regexp_replace(coalesce(documento, ''), '[^0-9A-Za-z]', '', 'g')) = $2 AND excluido_em IS NULL AND ativo ORDER BY eh_cliente DESC, id LIMIT 1`, [ctx.empresa, dados.documento])
      if (rows[0]) {
        if (rows[0].eh_cliente !== true) await client.query('UPDATE erp.entidades SET eh_cliente = true, versao = versao + 1, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2', [ctx.empresa, rows[0].id, ctx.pessoa])
        return cliente(rows[0])
      }
    }
    const pj = dados.documento?.length === 14
    const criado = await createErpEntityWithClient(client, { tenantId: ctx.empresa, actorId: ctx.pessoa, entityId: 'clientes', values: { nome: dados.nome, tipo: pj ? 'PJ' : 'PF', status: 'ativo',
      ...(dados.documento ? { documento: dados.documento } : {}), ...(dados.celular ? { celular: dados.celular } : {}), ...(pj ? { indicador_inscricao_estadual: 'nao_contribuinte' } : {}) } })
    return cliente((await client.query('SELECT id, nome, documento, celular, telefone, bloqueio_comercial FROM erp.entidades WHERE empresa_id = $1 AND id = $2', [ctx.empresa, n(criado.id)])).rows[0])
  }))
}
