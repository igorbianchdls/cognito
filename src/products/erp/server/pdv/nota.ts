import { createHash } from 'node:crypto'
import { runQuery } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import type { NotaPdv } from '../../shared/pdv'
import { emitProductInvoiceBatch } from '../fiscal/nfe/productInvoiceBatch'
import { getProductInvoiceFile } from '../fiscal/nfe/arquivosNota'
import { refreshProductInvoice } from '../fiscal/nfe/productInvoiceRepository'
import { estadoDoPdv, idOuNulo, n, noPdv, vendaVisivel, type Linha, type Pdv } from './acesso'

const direto = { query: async (sql: string, params?: unknown[]) => ({ rows: await runQuery<Linha>(sql, params ?? []) }) }
/** A nota da venda, em SQL, para juntar às listas: a de produção vale mais que a de teste; depois, a mais recente. */
export const NOTA_DA_VENDA = `LEFT JOIN LATERAL (SELECT f.id, f.status, f.ambiente, f.numero, f.erro_mensagem, f.resposta_provedor ->> 'mensagem' AS mensagem, (f.integracao_snapshot #>> '{envio,offline}') = 'true' AS offline FROM erp.notas_fiscais f
  WHERE f.empresa_id = v.empresa_id AND f.venda_id = v.id AND f.tipo IN ('nfe', 'nfce') AND f.finalidade = 'normal' AND f.direcao = 'saida' AND f.excluido_em IS NULL ORDER BY (f.ambiente = 'producao') DESC, f.id DESC LIMIT 1) nf ON true`
export function notaPublica(l: { nota_id?: unknown; nota_status?: unknown; nota_numero?: unknown; nota_erro?: unknown; nota_mensagem?: unknown; nota_offline?: unknown }): NotaPdv {
  const status = String(l.nota_status ?? ''), offline = l.nota_offline === true
  const situacao = !l.nota_id || status === 'rascunho' ? 'sem_nota' : status === 'emitida' || status === 'cancelada' ? status : status === 'aguardando_retorno' ? offline ? 'contingencia' : 'aguardando' : 'falha'
  return { id: idOuNulo(l.nota_id), situacao, numero: idOuNulo(l.nota_numero), mensagem: idOuNulo(situacao === 'falha' ? l.nota_erro ?? l.nota_mensagem : situacao === 'aguardando' ? l.nota_mensagem : null), tem_cupom: ['emitida', 'cancelada', 'contingencia'].includes(situacao) }
}
async function notaAtual(ctx: Pdv, venda: number) {
  const [row] = await runQuery<Linha>(`SELECT nf.id AS nota_id, nf.status AS nota_status, nf.numero AS nota_numero, nf.erro_mensagem AS nota_erro, nf.mensagem AS nota_mensagem, nf.offline AS nota_offline, nf.ambiente AS nota_ambiente FROM erp.vendas v ${NOTA_DA_VENDA} WHERE v.empresa_id = $1 AND v.id = $2`, [ctx.empresa, venda])
  return { ...notaPublica(row), ambiente: row.nota_ambiente as string | null }
}

/** Uma chave por venda e ambiente: pedir de novo consulta ou reenvia a mesma nota, nunca emite outra. */
function chaveDaNota(empresa: number, venda: number, ambiente: string) {
  const h = createHash('sha256').update(`nota-pdv:${empresa}:${venda}${ambiente === 'producao' ? ':producao' : ''}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
/** Emite, reenvia ou consulta a NFC-e da venda. A venda já está gravada: o erro da nota volta como situação, não como falha. */
export async function emitirNotaDaVenda(ctx: Pdv, id: number): Promise<NotaPdv> {
  return noPdv(ctx, async () => {
    const venda = await vendaVisivel(direto, ctx, id), numero = n(venda.venda_id)
    if (venda.status !== 'confirmada') throw new ErpDomainError('INVALID_STATE', 'A venda está cancelada.', 409)
    if (venda.desfazer_etapa) throw new ErpDomainError('INVALID_STATE', 'Esta venda está sendo cancelada.', 409)
    const estado = await estadoDoPdv(ctx.empresa)
    if (!estado.nota_configurada) return { ...await notaAtual(ctx, numero), mensagem: 'A emissão de NFC-e não está configurada: ligue em Configurações › Fiscal e certificado.' }
    const atual = await notaAtual(ctx, numero)
    // A nota de teste não vale em produção: a venda ganha a nota de verdade.
    const antes = estado.ambiente === 'producao' && atual.ambiente === 'homologacao' ? { ...notaPublica({}), ambiente: null } : atual
    if (antes.situacao === 'emitida') return antes
    try {
      if (antes.id && (antes.situacao === 'aguardando' || antes.situacao === 'contingencia')) await refreshProductInvoice(ctx.empresa, ctx.pessoa, Number(antes.id))
      else {
        const { resultados: [r] } = await emitProductInvoiceBatch(ctx.empresa, ctx.pessoa, { chave_operacao: chaveDaNota(ctx.empresa, numero, estado.ambiente), modelo: 65, venda_ids: [numero] })
        const nota = await notaAtual(ctx, numero)
        return r.status === 'falha' && nota.situacao !== 'emitida' ? { ...nota, situacao: 'falha', mensagem: r.mensagem } : nota
      }
    } catch (error) { return { ...await notaAtual(ctx, numero), mensagem: error instanceof Error ? error.message : 'Não foi possível falar com a SEFAZ.' } }
    return notaAtual(ctx, numero)
  })
}
export async function cupomDaVenda(ctx: Pdv, id: number) {
  return noPdv(ctx, async () => {
    const nota = await notaAtual(ctx, n((await vendaVisivel(direto, ctx, id)).venda_id))
    if (!nota.id || !nota.tem_cupom) throw new ErpDomainError('NOT_FOUND', 'Esta venda ainda não tem cupom fiscal.', 404)
    return getProductInvoiceFile(ctx.empresa, Number(nota.id), 'danfe')
  })
}
