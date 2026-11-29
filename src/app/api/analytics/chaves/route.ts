// Chaves de API da empresa (Configurações → Chaves de API): só com o login do navegador, nunca com outra chave.
import { z } from 'zod'
import { contexto, erroParaResposta, json } from '@/products/analytics/server/http'
import { criarChave, ESCOPOS, listarChaves } from '@/products/analytics/server/chaves'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try { return json(200, { chaves: await listarChaves(ctx) }) } catch (error) { return erroParaResposta('chaves-listar', error) }
}

const corpo = z.object({ nome: z.string().trim().min(1).max(80), escopos: z.array(z.enum(ESCOPOS)).min(1).max(4) }).strict()

/** Cria e devolve a chave completa uma única vez (depois só o prefixo). */
export async function POST(request: Request) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try {
    const c = corpo.parse(await request.json())
    return json(200, await criarChave(ctx, c.nome, c.escopos))
  } catch (error) { return erroParaResposta('chaves-criar', error) }
}
