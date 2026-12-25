import { handle, json } from '@/products/crm/server/core/http'
import { configuracao } from '@/products/crm/server/atendimento/saude'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** O que falta configurar no servidor para os canais da Meta, o e-mail e o relógio (só nomes, nunca valores). */
export function GET(request: Request) {
  return handle('configuracao', async () => {
    const c = configuracao(new URL(request.url).origin)
    // Só se está pronto: os nomes das variáveis que faltam são assunto de quem cuida do servidor (README do CRM).
    return json(200, { meta: c.meta.pronto, qrcode: c.evolution.pronto, email: c.email.pronto, relogio: c.relogio.pronto })
  })
}
