import { appDb } from '@/products/crm/server/core/db'
import { importarLista } from '@/products/crm/server/automacoes/automacoes'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { nome, contatos }: importa uma lista (CSV lido no navegador) e cria o público dela. */
export function POST(request: Request) { return rota('publico-importar', async quem => importarLista(quem, await corpo(request), appDb)) }
