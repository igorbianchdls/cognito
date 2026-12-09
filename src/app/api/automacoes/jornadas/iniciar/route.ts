import { appDb } from '@/products/crm/server/core/db'
import { manualStart } from '@/products/automacoes/server/gatilhos'
import { corpo, rota } from '@/products/automacoes/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { jornada_id, contato_id | segmento_id, confirmar?, contatos_previstos? }: sem confirmar, a prévia; com, inicia. */
export function POST(request: Request) { return rota('jornada-iniciar', async quem => manualStart(quem, await corpo(request), appDb, { service: appDb.service })) }
