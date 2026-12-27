import { appDb } from '@/products/crm/server/core/db'
import { verificarDominio } from '@/products/crm/server/automacoes/automacoes'
import { rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST: confere no DNS o SPF, o DKIM (Amazon SES) e o DMARC do domínio salvo. */
export function POST() { return rota('email-dominio', quem => verificarDominio(quem, appDb)) }
