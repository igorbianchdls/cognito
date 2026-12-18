import { appDb } from '@/products/crm/server/core/db'
import { prepararEnvio } from '@/products/marketing/server/swipe/swipeRepository'
import { corpo, rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { nome, mime, tamanho }: link assinado para o navegador enviar o arquivo direto ao bucket. */
export function POST(request: Request) { return rota('swipe-envio', async quem => prepararEnvio(quem, await corpo(request), { db: appDb })) }
