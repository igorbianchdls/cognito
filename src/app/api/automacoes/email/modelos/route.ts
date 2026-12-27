import { appDb } from '@/products/crm/server/core/db'
import { listarModelos, salvarModelo } from '@/products/crm/server/automacoes/automacoes'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: os modelos de e-mail. POST { id?, nome, assunto, pre_cabecalho?, blocos }: cria ou altera. */
export function GET() { return rota('email-modelos', quem => listarModelos(quem, appDb)) }
export function POST(request: Request) { return rota('email-modelo-salvar', async quem => salvarModelo(quem, await corpo(request), appDb)) }
