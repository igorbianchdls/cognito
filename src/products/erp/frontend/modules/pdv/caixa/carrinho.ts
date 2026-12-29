import { lineTotal, sumMoney } from '@/products/erp/shared/erpMoney'
import type { ProdutoPdv } from '@/products/erp/shared/pdv'

// O carrinho da tela do caixa. Fica no navegador, por empresa e operador, para sobreviver a uma recarga; o CPF não é guardado.
export type ItemCarrinho = { produto_id: string; nome: string; codigo: string | null; unidade: string; preco: number; quantidade: number; desconto: number; disponivel: number | null }
export type Carrinho = { chave: string; itens: ItemCarrinho[]; cliente: { id: string; nome: string } | null; vendedor_id: string; desconto: number; guardado_em?: string }
export type Guardados = { atual: Carrinho; espera: Carrinho[] }

export const novoCarrinho = (vendedor_id = ''): Carrinho => ({ chave: crypto.randomUUID(), itens: [], cliente: null, vendedor_id, desconto: 0 })

export function adicionar(c: Carrinho, p: ProdutoPdv, quantidade: number): Carrinho {
  const atual = c.itens.find(i => i.produto_id === p.id)
  if (atual) return { ...c, itens: c.itens.map(i => i === atual ? { ...i, quantidade: Math.round((i.quantidade + quantidade) * 10000) / 10000, disponivel: p.disponivel } : i) }
  return { ...c, itens: [...c.itens, { produto_id: p.id, nome: p.nome, codigo: p.sku ?? p.codigo_barras, unidade: p.unidade, preco: p.preco, quantidade, desconto: 0, disponivel: p.disponivel }] }
}
/** Muda um item. O desconto nunca passa do valor da linha. */
export function mudarItem(c: Carrinho, produto: string, mudanca: Partial<Pick<ItemCarrinho, 'quantidade' | 'preco' | 'desconto'>>): Carrinho {
  return ajustar({ ...c, itens: c.itens.map(i => {
    if (i.produto_id !== produto) return i
    const novo = { ...i, ...mudanca }
    return { ...novo, desconto: Math.min(novo.desconto, lineTotal(novo.quantidade, novo.preco)) }
  }) })
}
export const retirar = (c: Carrinho, produto: string): Carrinho => ajustar({ ...c, itens: c.itens.filter(i => i.produto_id !== produto) })
const ajustar = (c: Carrinho): Carrinho => { const { subtotal } = totais(c); return c.desconto > subtotal ? { ...c, desconto: subtotal } : c }

/** A mesma conta do servidor (server/pdv/finalizar.ts). `desconto` soma os descontos dos itens e o da venda. */
export function totais(c: Carrinho) {
  const brutos = c.itens.map(i => lineTotal(i.quantidade, i.preco)), bruto = sumMoney(brutos), subtotal = sumMoney([bruto, ...c.itens.map(i => -i.desconto)])
  const total = sumMoney([subtotal, -Math.min(c.desconto, subtotal)]), desconto = sumMoney([bruto, -total])
  return { bruto, subtotal, total, desconto, percentual: bruto > 0 ? desconto / bruto * 100 : 0 }
}

/** `3*789…` lança três unidades. */
export function lerBusca(texto: string): { quantidade: number; termo: string } {
  const [, vezes, termo] = /^\s*(\d{1,6}(?:[.,]\d{1,4})?)\s*[*xX]\s*(.*)$/.exec(texto) ?? []
  const numero = Number((vezes ?? '1').replace(',', '.'))
  // "x" só vale como multiplicação quando vem um código depois; "2x4" pode ser o nome do produto.
  if (!vezes || numero <= 0 || (!texto.includes('*') && !/^\d{8,}$/.test(termo.trim()))) return { quantidade: 1, termo: texto.trim() }
  return { quantidade: numero, termo: termo.trim() }
}

const chaveLocal = (empresa: number, pessoa: number) => `otto:pdv:${empresa}:${pessoa}`
export function lerGuardados(empresa: number, pessoa: number): Guardados {
  try {
    const g = JSON.parse(localStorage.getItem(chaveLocal(empresa, pessoa)) ?? 'null') as Guardados | null
    if (g?.atual?.chave && Array.isArray(g.atual.itens) && Array.isArray(g.espera)) return g
  } catch { /* guardado ilegível: começa do zero */ }
  return { atual: novoCarrinho(), espera: [] }
}
export function guardar(empresa: number, pessoa: number, g: Guardados) { try { localStorage.setItem(chaveLocal(empresa, pessoa), JSON.stringify(g)) } catch { /* sem armazenamento: o carrinho vale só nesta visita */ } }
export function apagarGuardados(empresa: number, pessoa: number) { try { localStorage.removeItem(chaveLocal(empresa, pessoa)) } catch { /* nada a apagar */ } }
