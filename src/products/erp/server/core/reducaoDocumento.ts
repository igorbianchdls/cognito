// Reduz uma venda ou compra confirmada ao que vale de fato: o que falta foi cancelado (VD-45, CP-32) ou parte voltou ao
// fornecedor (CP-40). Ajusta os itens, o cabeçalho, as parcelas em aberto e o título, para tudo continuar somando igual.
// O estoque, a situação do documento e o histórico ficam com quem chama, na mesma transação.
import type { SQLClient } from '@/lib/postgres'
import { distribuirReducao } from '../../regras/reducao'
import { financialCompositionSql } from '../financeiro/financialComposition'
import { lockInstallments } from '../financeiro/installmentLock'

type Entrada = { tenantId: number; actorId: number; tipo: 'venda' | 'compra'; id: number; /** Quantidade nova de cada item; zero tira o item. */ quantidades: Map<number, number> }
export type Reducao = { totalAnterior: number; total: number; itens: Array<{ itemId: number; descricao: string; de: number; para: number; valor: number }>; parcelasCortadas: number[]; /** O que não coube no valor em aberto, em centavos. */ semSaldoCentavos: number }

const centavos = (valor: unknown) => Math.round(Number(valor || 0) * 100)
const LADOS = {
  venda: { tabela: 'vendas', coluna: 'venda_id', previstas: 'vendas_recebimentos_previstos', vinculo: 'recebimento_previsto_id', lado: 'receber' },
  compra: { tabela: 'compras', coluna: 'compra_id', previstas: 'compras_parcelas_previstas', vinculo: 'parcela_prevista_id', lado: 'pagar' },
} as const

/**
 * Trava o título e as parcelas do documento. Cancelar e devolver chamam isto antes de mexer no estoque: o recebimento trava
 * o título e depois a empresa, e na ordem contrária as duas operações se travariam. Também faz o saldo lido depois ser o atual.
 */
export async function travarTituloDoDocumento(client: Pick<SQLClient, 'query'>, entrada: { tenantId: number; tipo: 'venda' | 'compra'; id: number }) {
  const { coluna, lado } = LADOS[entrada.tipo]
  const { rows } = await client.query(`SELECT p.id FROM erp.contas_${lado}_parcelas p JOIN erp.contas_${lado} c ON c.empresa_id = p.empresa_id AND c.id = p.conta_${lado}_id
    WHERE c.empresa_id = $1 AND c.${coluna} = $2`, [entrada.tenantId, entrada.id])
  if (rows.length) await lockInstallments(client, lado, entrada.tenantId, rows.map(row => String(row.id)))
}

export async function reduzirDocumento(client: Pick<SQLClient, 'query'>, entrada: Entrada): Promise<Reducao> {
  const { tenantId: empresa, actorId: pessoa, tipo, id, quantidades } = entrada, venda = tipo === 'venda'
  const { tabela, coluna, previstas, vinculo, lado } = LADOS[tipo]
  const antes = (await client.query(`SELECT subtotal, frete, total FROM erp.${tabela} WHERE empresa_id = $1 AND id = $2 FOR UPDATE`, [empresa, id])).rows[0]
  const linhas = (await client.query(`SELECT id, descricao, quantidade, total FROM erp.${tabela}_itens WHERE empresa_id = $1 AND ${coluna} = $2 AND excluido_em IS NULL ORDER BY id FOR UPDATE`, [empresa, id])).rows
  // Libera, só nesta transação e só para este documento, a redução das parcelas previstas que já viraram título.
  await client.query(`SELECT set_config('app.erp_reducao_documento', $1, true)`, [`${tipo}:${id}`])

  const itens: Reducao['itens'] = []
  // Do líquido do item, a parte do desconto do cabeçalho; o frete da venda fica fora.
  const fator = Number(antes.subtotal) > 0 ? Math.max(Number(antes.total) - (venda ? Number(antes.frete) : 0), 0) / Number(antes.subtotal) : 0
  for (const linha of linhas) {
    const para = quantidades.get(Number(linha.id)), de = Number(linha.quantidade)
    if (para === undefined || para >= de) continue
    // O desconto em reais acompanha a quantidade; o percentual da compra continua o mesmo.
    const desconto = venda ? 'least(round(desconto * $4 / quantidade, 2), round($4 * valor_unitario, 2))'
      : 'CASE WHEN percentual_desconto IS NULL THEN least(round(valor_desconto * $4 / quantidade, 2), round($4 * valor_unitario, 2)) ELSE round(round($4 * valor_unitario, 2) * percentual_desconto / 100, 2) END'
    const { rows: [nova] } = para <= 0
      ? await client.query(`UPDATE erp.${tabela}_itens SET excluido_em = now(), atualizado_por = $3 WHERE empresa_id = $1 AND id = $2 RETURNING 0 AS total`, [empresa, linha.id, pessoa])
      : await client.query(`UPDATE erp.${tabela}_itens SET quantidade = $4::numeric, ${venda ? 'desconto' : 'valor_desconto'} = ${desconto.replaceAll('$4', '$4::numeric')},
          total = round($4::numeric * valor_unitario, 2) - ${desconto.replaceAll('$4', '$4::numeric')}, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2 RETURNING total`, [empresa, linha.id, pessoa, para])
    itens.push({ itemId: Number(linha.id), descricao: String(linha.descricao), de, para: Math.max(para, 0), valor: Math.round((Number(linha.total) - Number(nova.total)) * fator * 100) / 100 })
  }

  // O desconto em reais do cabeçalho é proporcional. O frete da venda fica: a entrega foi feita. Na compra, frete e despesas
  // entram no custo de cada unidade, e por isso acompanham as que ficam.
  const parte = (campo: string) => `CASE WHEN c.subtotal > 0 THEN round(c.${campo} * n.subtotal / c.subtotal, 2) ELSE c.${campo} END`
  const extras = venda ? [] : ['frete', 'seguro', 'outras_despesas', 'impostos_adicionais', 'impostos_retidos']
  const depois = (await client.query(
    `WITH n AS (SELECT coalesce(sum(total), 0) AS subtotal FROM erp.${tabela}_itens WHERE empresa_id = $1 AND ${coluna} = $2 AND excluido_em IS NULL),
       v AS (SELECT n.subtotal, CASE WHEN c.tipo_desconto = 'percentual' THEN c.desconto ELSE ${parte('desconto')} END AS desconto,
           CASE WHEN c.tipo_desconto = 'percentual' THEN round(n.subtotal * c.desconto / 100, 2) ELSE ${parte('desconto')} END AS abate${extras.map(campo => `, ${parte(campo)} AS ${campo}`).join('')}
         FROM erp.${tabela} c, n WHERE c.empresa_id = $1 AND c.id = $2)
     UPDATE erp.${tabela} d SET subtotal = v.subtotal, desconto = v.desconto, ${extras.map(campo => `${campo} = v.${campo}, `).join('')}atualizado_por = $3,
       total = v.subtotal - v.abate + ${venda ? 'd.frete' : 'v.frete + v.seguro + v.outras_despesas + v.impostos_adicionais - v.impostos_retidos'}
     FROM v WHERE d.empresa_id = $1 AND d.id = $2 RETURNING d.total`, [empresa, id, pessoa])).rows[0]
  const reducao = centavos(antes.total) - centavos(depois.total)
  const resultado = { totalAnterior: Number(antes.total), total: Number(depois.total), itens, parcelasCortadas: [] as number[], semSaldoCentavos: 0 }
  if (reducao <= 0) return resultado

  // Título: a redução sai das últimas parcelas em aberto. Cada parcela e a previsão dela diminuem juntas.
  const parcelas = (await client.query(
    `SELECT parcelas.id, parcelas.valor, parcelas.${vinculo} AS prevista, contas.id AS conta, composicao.saldo FROM erp.contas_${lado} contas
     JOIN erp.contas_${lado}_parcelas parcelas ON parcelas.empresa_id = contas.empresa_id AND parcelas.conta_${lado}_id = contas.id AND parcelas.excluido_em IS NULL AND parcelas.status <> 'cancelado'
     ${financialCompositionSql(lado)}
     WHERE contas.empresa_id = $1 AND contas.${coluna} = $2 AND contas.excluido_em IS NULL AND contas.status <> 'cancelado'
     ORDER BY parcelas.data_vencimento DESC, parcelas.id DESC`, [empresa, id])).rows
  const { cortes, falta } = distribuirReducao(parcelas.map(p => ({ id: Number(p.id), abertoCentavos: centavos(p.saldo) })), reducao)
  if (parcelas.length && falta > 0) return { ...resultado, semSaldoCentavos: falta }

  const cortesPrevistos = new Map<number, number>()
  for (const p of parcelas) if (p.prevista && cortes.has(Number(p.id))) cortesPrevistos.set(Number(p.prevista), cortes.get(Number(p.id))!)
  // Sem título (ou parcela antiga sem vínculo), a previsão diminui sozinha, também das últimas para as primeiras.
  const restante = reducao - [...cortesPrevistos.values()].reduce((soma, corte) => soma + corte, 0)
  if (restante > 0) {
    const livres = (await client.query(`SELECT id, valor FROM erp.${previstas} p WHERE empresa_id = $1 AND ${coluna} = $2 AND excluido_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM erp.contas_${lado}_parcelas x WHERE x.empresa_id = p.empresa_id AND x.${vinculo} = p.id) ORDER BY data_vencimento DESC, id DESC`, [empresa, id])).rows
    for (const [prevista, corte] of distribuirReducao(livres.map(p => ({ id: Number(p.id), abertoCentavos: centavos(p.valor) })), restante).cortes) cortesPrevistos.set(prevista, corte)
  }
  // Parcela que zera sai da lista: o valor de uma previsão é sempre maior que zero.
  for (const [prevista, corte] of cortesPrevistos) await client.query(
    `UPDATE erp.${previstas} SET valor = CASE WHEN valor > $3 THEN valor - $3 ELSE valor END, excluido_em = CASE WHEN valor > $3 THEN NULL ELSE now() END, atualizado_por = $4
     WHERE empresa_id = $1 AND id = $2`, [empresa, prevista, corte / 100, pessoa])
  for (const [parcela, corte] of cortes) await client.query(
    `UPDATE erp.contas_${lado}_parcelas SET valor = CASE WHEN valor > $3 THEN valor - $3 ELSE valor END, valor_bruto = CASE WHEN valor > $3 THEN valor_bruto - $3 ELSE valor_bruto END,
       valor_liquido = CASE WHEN valor > $3 THEN valor_liquido - $3 ELSE valor_liquido END, status = CASE WHEN valor > $3 THEN status ELSE 'cancelado' END,
       excluido_em = CASE WHEN valor > $3 THEN NULL ELSE now() END, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2`, [empresa, parcela, corte / 100, pessoa])
  for (const conta of new Set(parcelas.map(p => Number(p.conta)))) {
    const corte = parcelas.filter(p => Number(p.conta) === conta).reduce((soma, p) => soma + (cortes.get(Number(p.id)) ?? 0), 0)
    if (corte > 0) await reduzirTitulo(client, { empresa, pessoa, lado, conta, corte })
  }
  return { ...resultado, parcelasCortadas: [...cortes.keys()] }
}

/** Total do título e o rateio dele, que precisa somar exatamente o total: a última linha fica com a diferença dos centavos. */
async function reduzirTitulo(client: Pick<SQLClient, 'query'>, dados: { empresa: number; pessoa: number; lado: 'receber' | 'pagar'; conta: number; corte: number }) {
  const { empresa, pessoa, lado, conta, corte } = dados
  const { rows: [titulo] } = await client.query(
    `UPDATE erp.contas_${lado} SET valor_total = valor_total - $3, status = CASE WHEN valor_total - $3 <= 0 THEN 'cancelado' ELSE status END,
       cancelado_em = CASE WHEN valor_total - $3 <= 0 THEN now() ELSE cancelado_em END, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2 RETURNING valor_total`, [empresa, conta, corte / 100, pessoa])
  const novo = centavos(titulo.valor_total), antigo = novo + corte
  const rateios = (await client.query(`SELECT id, valor FROM erp.rateios_financeiros WHERE empresa_id = $1 AND conta_${lado}_id = $2 AND excluido_em IS NULL ORDER BY valor, id`, [empresa, conta])).rows
  let soma = 0
  for (const [i, rateio] of rateios.entries()) {
    const valor = i === rateios.length - 1 ? novo - soma : Math.round(centavos(rateio.valor) * novo / antigo)
    soma += valor
    await client.query('UPDATE erp.rateios_financeiros SET valor = $3, percentual = NULL, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2', [empresa, rateio.id, valor / 100, pessoa])
  }
}
