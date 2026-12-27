import { sesConfig } from '@/products/crm/server/automacoes/email'
import { handle, json } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: what the server can send (e-mail depends on Amazon SES keys). */
export function GET() {
  return handle('disparos-config', async () => json(200, { email: !!sesConfig() }))
}
