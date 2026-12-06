import { appDb } from '@/products/crm/server/db'
import { verificarDominio } from '@/products/marketing/server/automacoes'
import { rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST: confere no DNS o SPF, o DKIM (Amazon SES) e o DMARC do domínio salvo. */
export function POST() { return rota('email-dominio', quem => verificarDominio(quem, appDb)) }
