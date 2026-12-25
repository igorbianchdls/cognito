// O sino do Otto: avisos da pessoa na empresa ativa.
import { z } from 'zod'
import { contexto, erroParaResposta, json } from '@/products/plataforma/server/http'
import { listarAvisos, marcarLidos } from '@/products/plataforma/server/avisos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try { return json(200, await listarAvisos(ctx)) } catch (error) { return erroParaResposta('avisos-listar', error) }
}

const corpo = z.union([z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).strict(), z.object({ todos: z.literal(true) }).strict()])

/** Marca como lidos: { ids } ou { todos: true }. */
export async function PATCH(request: Request) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try {
    const c = corpo.parse(await request.json())
    return json(200, await marcarLidos(ctx, 'ids' in c ? c.ids : 'todos'))
  } catch (error) { return erroParaResposta('avisos-ler', error) }
}
