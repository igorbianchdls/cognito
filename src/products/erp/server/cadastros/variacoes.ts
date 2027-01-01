// Variações de produto (cor, tamanho): cada uma é um produto com SKU, preço e estoque próprios, ligado ao principal por
// produto_pai_id. O principal só agrupa: não tem estoque e não entra em venda nem em compra.
import { z } from 'zod'
import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

const LIMITE = 100
const nomeCurto = z.string().trim().min(1).max(40)
export const variacoesBody = z.object({
  /** Ex.: [{ nome: 'Cor', opcoes: ['Azul', 'Preto'] }, { nome: 'Tamanho', opcoes: ['P', 'M'] }]: cria as combinações que faltam. */
  atributos: z.array(z.object({ nome: nomeCurto, opcoes: z.array(nomeCurto).min(1).max(50) }).strict()).min(1).max(3),
}).strict()
export type Atributo = { nome: string; valor: string }
export type Variacao = { id: string; nome: string; sku: string; preco: number; atributos: Atributo[]; disponivel: number | null; ativo: boolean }

/** Todas as combinações das opções, na ordem digitada. */
export function combinar(atributos: Array<{ nome: string; opcoes: string[] }>): Atributo[][] {
  return atributos.reduce<Atributo[][]>((linhas, a) => linhas.flatMap(linha => [...new Set(a.opcoes)].map(valor => [...linha, { nome: a.nome, valor }])), [[]])
}
export const sufixoSku = (atributos: Atributo[]) => atributos.map(a => a.valor.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 8) || 'X').join('-')
export const nomeVariacao = (principal: string, atributos: Atributo[]) => `${principal} - ${atributos.map(a => a.valor).join(' / ')}`

export async function listarVariacoes(empresa: number, produto: number): Promise<Variacao[]> {
  const linhas = await runQuery<Record<string, unknown>>(`SELECT p.id::text, p.nome, coalesce(p.sku, '') AS sku, p.preco_venda, p.variacao_atributos, p.ativo, p.controla_estoque,
      (SELECT coalesce(sum(s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id)), 0) FROM erp.saldos_estoque s WHERE s.empresa_id = p.empresa_id AND s.produto_id = p.id) AS disponivel
    FROM erp.produtos p WHERE p.empresa_id = $1 AND p.produto_pai_id = $2 AND p.excluido_em IS NULL ORDER BY p.id`, [empresa, produto])
  return linhas.map(l => ({ id: String(l.id), nome: String(l.nome), sku: String(l.sku), preco: Number(l.preco_venda), atributos: l.variacao_atributos as Atributo[],
    disponivel: l.controla_estoque ? Number(l.disponivel) : null, ativo: Boolean(l.ativo) }))
}

// O que a variação herda do principal ao nascer; depois cada uma segue com o seu.
const HERDADAS = ['categoria_id', 'categoria_tipo', 'marca_id', 'centro_custo_id', 'unidade_medida', 'preco_venda', 'custo', 'permite_estoque_negativo', 'estoque_minimo', 'estoque_maximo', 'ponto_reposicao', 'controla_lote', 'controla_serie', 'dias_alerta_validade',
  'ncm', 'cest', 'origem', 'tipo_produto', 'cfop', 'cst_icms', 'csosn', 'aliquota_icms', 'reducao_base_icms', 'codigo_beneficio_fiscal', 'cst_pis_cofins', 'ibscbs_cst', 'ibscbs_classificacao', 'codigo_atividade_simples',
  'peso_bruto', 'peso_liquido', 'altura', 'largura', 'profundidade'].join(', ')

export async function criarVariacoes(empresa: number, pessoa: number, produto: number, corpo: z.infer<typeof variacoesBody>) {
  const nomes = corpo.atributos.map(a => a.nome.toLowerCase())
  if (new Set(nomes).size !== nomes.length) throw new ErpDomainError('VALIDATION_ERROR', 'Cada característica (cor, tamanho) aparece uma vez só.', 422)
  const combinacoes = combinar(corpo.atributos)
  if (combinacoes.length > LIMITE) throw new ErpDomainError('VALIDATION_ERROR', `São ${combinacoes.length} combinações; o limite é ${LIMITE} por produto.`, 422)
  const criadas = await withTransaction(async client => {
    const principal = await prepararPrincipal(client, empresa, pessoa, produto)
    const antes = (await client.query('SELECT variacao_atributos FROM erp.produtos WHERE empresa_id = $1 AND produto_pai_id = $2 AND excluido_em IS NULL', [empresa, produto])).rows
    const chave = (a: Atributo[]) => a.map(x => `${x.nome.toLowerCase()}=${x.valor.toLowerCase()}`).sort().join('|')
    const existentes = new Set(antes.map(r => chave(r.variacao_atributos as Atributo[])))
    const usadas = (antes[0]?.variacao_atributos as Atributo[] | undefined)?.map(a => a.nome.toLowerCase()).sort().join('|')
    if (usadas !== undefined && usadas !== [...nomes].sort().join('|')) throw new ErpDomainError('VALIDATION_ERROR', `As variações deste produto já usam: ${usadas.replaceAll('|', ', ')}. Use as mesmas características.`, 422)
    if (antes.length + combinacoes.filter(c => !existentes.has(chave(c))).length > LIMITE) throw new ErpDomainError('VALIDATION_ERROR', `O limite é ${LIMITE} variações por produto.`, 422)
    let total = 0
    for (const atributos of combinacoes) {
      if (existentes.has(chave(atributos))) continue
      const sku = await skuLivre(client, empresa, `${principal.sku || `P${produto}`}-${sufixoSku(atributos)}`)
      await client.query(`INSERT INTO erp.produtos (empresa_id, nome, sku, codigo, formato, produto_pai_id, variacao_atributos, controla_estoque, ativo, criado_por, atualizado_por, ${HERDADAS})
        SELECT empresa_id, $3, $4, $4, 'variacao', id, $5::jsonb, true, ativo, $6, $6, ${HERDADAS} FROM erp.produtos WHERE empresa_id = $1 AND id = $2`,
      [empresa, produto, nomeVariacao(String(principal.nome), atributos).slice(0, 200), sku, JSON.stringify(atributos), pessoa])
      total++
    }
    return total
  })
  return { criadas, records: await listarVariacoes(empresa, produto) }
}

async function prepararPrincipal(client: SQLClient, empresa: number, pessoa: number, produto: number) {
  const p = (await client.query('SELECT id, nome, sku, formato FROM erp.produtos WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE', [empresa, produto])).rows[0]
  if (!p) throw new ErpDomainError('NOT_FOUND', 'Produto não encontrado.', 404)
  if (p.formato === 'variacao') throw new ErpDomainError('INVALID_STATE', 'Este produto já é uma variação de outro.', 409)
  if (p.formato === 'com_variacoes') return p
  const uso = (await client.query(`SELECT EXISTS (SELECT 1 FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND produto_id = $2) AS estoque,
      EXISTS (SELECT 1 FROM erp.kits_produtos_itens i WHERE i.empresa_id = $1 AND i.produto_componente_id = $2) OR EXISTS (SELECT 1 FROM erp.kits_produtos k WHERE k.empresa_id = $1 AND k.produto_id = $2) AS kit,
      EXISTS (SELECT 1 FROM erp.vendas_itens i JOIN erp.vendas v ON v.empresa_id = i.empresa_id AND v.id = i.venda_id WHERE i.empresa_id = $1 AND i.produto_id = $2 AND i.excluido_em IS NULL AND v.excluido_em IS NULL AND v.status = 'rascunho') AS rascunho`, [empresa, produto])).rows[0]
  if (uso?.estoque || uso?.kit || uso?.rascunho) throw new ErpDomainError('INVALID_STATE', 'Este produto já tem estoque movimentado, kit ou venda em aberto. Cadastre um produto novo para ser o principal das variações.', 409)
  await client.query("UPDATE erp.produtos SET formato = 'com_variacoes', controla_estoque = false, versao = versao + 1, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2", [empresa, produto, pessoa])
  return p
}
async function skuLivre(client: SQLClient, empresa: number, base: string) {
  for (let n = 0; n < 50; n++) {
    const sku = n ? `${base}-${n + 1}` : base
    if (!(await client.query('SELECT 1 FROM erp.produtos WHERE empresa_id = $1 AND (sku = $2 OR codigo = $2)', [empresa, sku])).rows.length) return sku
  }
  throw new ErpDomainError('VALIDATION_ERROR', `Não achei um SKU livre a partir de ${base}.`, 422)
}
