// Link do XML da NF-e para a loja que recebe um endereço em vez do arquivo (Nuvemshop). Abre sem login: o token assinado
// é a credencial. Ele fica guardado no pedido da loja, então vale por bastante tempo, mas só para aquela nota.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { appUrl, comoServidor } from './canais'

const DIAS = 365
function assinar(texto: string) {
  const chave = process.env.INBOX_CREDENTIAL_KEY?.trim()
  if (!chave) throw new Error('INBOX_CREDENTIAL_KEY ausente: não dá para assinar o link da nota.')
  return createHmac('sha256', `canais-nota-xml:v1:${chave}`).update(texto).digest('base64url')
}

export function linkDaNota(empresa: number, nota: number, agora = Date.now()) {
  const dados = `${empresa}-${nota}-${Math.floor(agora / 1000) + DIAS * 86400}`
  return `${appUrl()}/api/public/canais/nota-xml/${dados}.${assinar(dados)}`
}

/** A nota do token. null: token alterado, inválido ou vencido. */
export function lerTokenNota(token: string, agora = Date.now()) {
  const m = /^((\d{1,15})-(\d{1,15})-(\d{1,12}))\.([\w-]{43})$/.exec(token)
  if (!m || !timingSafeEqual(Buffer.from(assinar(m[1])), Buffer.from(m[5])) || Number(m[4]) * 1000 <= agora) return null
  return { empresa: Number(m[2]), nota: Number(m[3]) }
}

/** O XML autorizado, enquanto a nota vale e os dados do comprador não foram apagados a pedido da loja. */
export async function xmlDoLink(token: string): Promise<{ chave: string; xml: string } | null> {
  const t = lerTokenNota(token)
  if (!t) return null
  const [n] = await comoServidor(q => q<{ chave: string; xml: string }>(`SELECT n.chave_acesso AS chave, x.xml FROM erp.notas_fiscais n
      JOIN erp.notas_fiscais_xml x ON x.empresa_id = n.empresa_id AND x.nota_fiscal_id = n.id AND x.tipo = 'nfe_autorizada' AND x.chave_acesso = n.chave_acesso
    WHERE n.empresa_id = $1 AND n.id = $2 AND n.tipo = 'nfe' AND n.direcao = 'saida' AND n.status = 'emitida' AND n.ambiente IS DISTINCT FROM 'homologacao' AND n.excluido_em IS NULL
      AND EXISTS (SELECT 1 FROM erp.canais_pedidos p WHERE p.empresa_id = n.empresa_id AND p.venda_id = n.venda_id AND NOT p.dados ? 'dados_apagados')
    ORDER BY x.sequencial DESC LIMIT 1`, [t.empresa, t.nota]))
  return n ?? null
}
