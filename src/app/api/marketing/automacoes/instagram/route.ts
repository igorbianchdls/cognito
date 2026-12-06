import { appDb } from '@/products/crm/server/db'
import { resumoInstagram } from '@/products/marketing/server/automacoes'
import { rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET() { return rota('instagram-resumo', quem => resumoInstagram(quem, appDb)) }
