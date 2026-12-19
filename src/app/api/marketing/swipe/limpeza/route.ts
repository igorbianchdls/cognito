import { appDb } from '@/products/crm/server/core/db'
import { limparArquivosSoltos } from '@/products/marketing/server/swipe/swipeRepository'
import { rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST: apaga do armazenamento os arquivos da empresa que não pertencem a nenhum anúncio (dono ou administrador). */
export function POST() { return rota('swipe-limpeza', quem => limparArquivosSoltos(quem, { db: appDb })) }
