import { appDb } from '@/products/crm/server/db'
import { salvarMarca } from '@/products/marketing/server/automacoes'
import { corpo, rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** PUT { logo_url, cor, dominio }: a marca dos e-mails e o domínio de envio. */
export function PUT(request: Request) { return rota('email-marca', async quem => salvarMarca(quem, await corpo(request), appDb)) }
