import { appDb } from '@/products/crm/server/core/db'
import { verificarDominio } from '@/products/automacoes/server/automacoes'
import { rota } from '@/products/automacoes/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST: confere no DNS o SPF, o DKIM (Amazon SES) e o DMARC do domínio salvo. */
export function POST() { return rota('email-dominio', quem => verificarDominio(quem, appDb)) }
