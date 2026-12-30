import { erpJson, currency } from '../vendas/commercialUi'
import type { TurnoDetalhado } from './CloseShiftDialog'
import { imprimir, nomeForma, quantidade } from './comum'
import type { VendaDetalhada } from './SaleDetails'

const seguro = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const ESTILO = `<style>@page{size:80mm auto;margin:3mm}body{font:12px system-ui,sans-serif;margin:0}h1{font-size:14px;margin:0}p{margin:4px 0}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.v{text-align:right;white-space:nowrap;padding-left:6px}hr{border:0;border-top:1px dashed #000}</style>`
const linha = (a: string, b: string) => `<tr><td>${seguro(a)}</td><td class="v">${seguro(b)}</td></tr>`
/** Para a venda que ainda não tem nota: deixa claro que não vale como documento fiscal. */
export async function imprimirComprovante(id: string) {
  const { venda, itens, loja } = await erpJson<VendaDetalhada>(`/api/erp/pdv/vendas/${id}`)
  imprimir({ html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Venda ${seguro(venda.numero)}</title>${ESTILO}</head><body>
    <h1>${seguro(loja.nome ?? 'Comprovante de venda')}</h1>${loja.cnpj ? `<p>CNPJ ${seguro(loja.cnpj)}</p>` : ''}<p><strong>COMPROVANTE SEM VALOR FISCAL</strong></p><p>Venda ${seguro(venda.numero)} · ${new Date(venda.criado_em).toLocaleString('pt-BR')}</p><hr>
    <table>${itens.map(i => linha(`${quantidade(i.quantidade)} × ${i.descricao}`, currency(i.total))).join('')}</table><hr><table>${linha('Total', currency(venda.total))}${venda.formas.map(f => linha(nomeForma(f.tipo), currency(f.valor))).join('')}${venda.troco ? linha('Troco', currency(venda.troco)) : ''}</table></body></html>` })
}

/** Resumo do turno fechado, em 80 mm: o que foi contado, as diferenças, as sangrias e o que ficou para resolver. */
export function imprimirFechamento({ turno: t, conferencia, movimentos, pendencias }: TurnoDetalhado) {
  const quando = (v: string | null) => v ? new Date(v).toLocaleString('pt-BR') : '', tabela = (linhas: string) => `<table>${linhas}</table>`
  const resolver = [pendencias.notas && `${pendencias.notas} nota(s) não emitida(s)`, pendencias.estornos && `${pendencias.estornos} estorno(s) a confirmar`].filter(Boolean).join(' e ')
  imprimir({ html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fechamento ${seguro(t.caixa)}</title>${ESTILO}</head><body>
    <h1>Fechamento de caixa</h1><p>${seguro(t.caixa)} · Turno ${seguro(t.id)}</p><p>Operador: ${seguro(t.operador)}</p><p>Aberto em ${quando(t.aberto_em)}</p><p>Fechado em ${quando(t.fechado_em)}${t.fechado_por ? ` por ${seguro(t.fechado_por)}` : ''}</p><hr>
    ${tabela(linha('Abertura', currency(t.valor_abertura)) + linha(`Vendas (${t.vendas})`, currency(t.total)))}${t.justificativa_abertura ? `<p>Motivo na abertura: ${seguro(t.justificativa_abertura)}</p>` : ''}
    ${conferencia.map(c => `<hr><strong>${seguro(nomeForma(c.tipo))}</strong>${tabela(linha('Esperado', currency(c.esperado)) + linha('Contado', currency(c.informado)) + linha('Diferença', currency(c.diferenca)))}${c.justificativa ? `<p>Motivo: ${seguro(c.justificativa)}</p>` : ''}`).join('')}
    ${movimentos.length ? `<hr><strong>Sangrias e suprimentos</strong>${tabela(movimentos.map(m => linha(`${m.tipo === 'sangria' ? 'Sangria' : 'Suprimento'}: ${m.motivo}`, `${m.tipo === 'sangria' ? '−' : '+'} ${currency(m.valor)}`)).join(''))}` : ''}
    ${resolver ? `<hr><p>A resolver: ${seguro(resolver)}</p>` : ''}${t.observacao ? `<hr><p>Observação: ${seguro(t.observacao)}</p>` : ''}
    <hr><p style="margin-top:36px;border-top:1px solid #000;text-align:center">Operador</p><p style="margin-top:36px;border-top:1px solid #000;text-align:center">Conferido por</p></body></html>` })
}
