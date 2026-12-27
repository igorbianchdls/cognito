import { appDb } from '@/products/crm/server/core/db'
import { resumoInstagram } from '@/products/crm/server/automacoes/automacoes'
import { rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET() { return rota('instagram-resumo', quem => resumoInstagram(quem, appDb)) }
