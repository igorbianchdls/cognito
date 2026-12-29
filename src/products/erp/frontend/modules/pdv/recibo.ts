import { erpJson, currency } from '../vendas/commercialUi'
import { imprimir, nomeForma, quantidade } from './comum'
import type { VendaDetalhada } from './SaleDetails'

const seguro = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
/** Para a venda que ainda não tem nota: deixa claro que não vale como documento fiscal. */
export async function imprimirComprovante(id: string) {
  const { venda, itens, loja } = await erpJson<VendaDetalhada>(`/api/erp/pdv/vendas/${id}`)
  const linha = (a: string, b: string) => `<tr><td>${seguro(a)}</td><td class="v">${seguro(b)}</td></tr>`
  imprimir({ html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Venda ${seguro(venda.numero)}</title><style>@page{size:80mm auto;margin:3mm}body{font:12px system-ui,sans-serif;margin:0}h1{font-size:14px;margin:0}p{margin:4px 0}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.v{text-align:right;white-space:nowrap;padding-left:6px}hr{border:0;border-top:1px dashed #000}</style></head><body>
    <h1>${seguro(loja.nome ?? 'Comprovante de venda')}</h1>${loja.cnpj ? `<p>CNPJ ${seguro(loja.cnpj)}</p>` : ''}<p><strong>COMPROVANTE SEM VALOR FISCAL</strong></p><p>Venda ${seguro(venda.numero)} · ${new Date(venda.criado_em).toLocaleString('pt-BR')}</p><hr>
    <table>${itens.map(i => linha(`${quantidade(i.quantidade)} × ${i.descricao}`, currency(i.total))).join('')}</table><hr><table>${linha('Total', currency(venda.total))}${venda.formas.map(f => linha(nomeForma(f.tipo), currency(f.valor))).join('')}${venda.troco ? linha('Troco', currency(venda.troco)) : ''}</table></body></html>` })
}
