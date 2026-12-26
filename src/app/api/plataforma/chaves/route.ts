// Chaves de API da empresa (Configurações › Tokens): só com o login do navegador, nunca com outra chave.
import { z } from 'zod'
import { contexto, erroParaResposta, json } from '@/products/plataforma/server/http'
import { criarChave, ESCOPOS, listarChaves, VALIDADES_DIAS } from '@/products/plataforma/server/chaves'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try { return json(200, { chaves: await listarChaves(ctx) }) } catch (error) { return erroParaResposta('chaves-listar', error) }
}

const corpo = z.object({ nome: z.string().trim().min(1).max(80), escopos: z.array(z.enum(ESCOPOS)).min(1).max(ESCOPOS.length),
  validade_dias: z.number().int().refine(d => (VALIDADES_DIAS as readonly number[]).includes(d)).nullable().optional() }).strict()

/** Cria e devolve a chave completa uma única vez (depois só o prefixo). */
export async function POST(request: Request) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  try {
    const c = corpo.parse(await request.json())
    return json(200, await criarChave(ctx, c.nome, c.escopos, c.validade_dias ?? null))
  } catch (error) { return erroParaResposta('chaves-criar', error) }
}
