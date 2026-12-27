import { appDb } from '@/products/crm/server/core/db'
import { salvarMarca } from '@/products/crm/server/automacoes/automacoes'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** PUT { logo_url, cor, dominio }: a marca dos e-mails e o domínio de envio. */
export function PUT(request: Request) { return rota('email-marca', async quem => salvarMarca(quem, await corpo(request), appDb)) }
