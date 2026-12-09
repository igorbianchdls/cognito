import { appDb } from '@/products/crm/server/core/db'
import { resumoInstagram } from '@/products/automacoes/server/automacoes'
import { rota } from '@/products/automacoes/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET() { return rota('instagram-resumo', quem => resumoInstagram(quem, appDb)) }
