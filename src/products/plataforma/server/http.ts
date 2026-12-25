// Ponte HTTP das rotas da plataforma (chaves de API e avisos): pessoa e empresa ativa do Clerk (ou a pessoa fixa dos
// testes de tela, nunca em produção), respostas em JSON e erros com mensagem para a tela.
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { ErroApi, type Contexto } from './pg'

export const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })

export async function contexto(): Promise<Contexto | Response> {
  const teste = process.env.NODE_ENV !== 'production' ? process.env.NOTAS_TESTE_USUARIO : undefined
  if (teste) { const [userId, orgId] = teste.split(':'); if (userId && orgId) return { userId, orgId } }
  const { userId, orgId } = await auth()
  if (!userId) return json(401, { erro: 'Entre no Otto para continuar.' })
  if (!orgId) return json(403, { erro: 'Escolha uma empresa.' })
  return { userId, orgId }
}

/** Erros conhecidos viram mensagem com o status certo; o resto vai para o log. */
export function erroParaResposta(codigo: string, error: unknown) {
  if (error instanceof ErroApi) return json(error.status, { erro: error.message })
  if (error instanceof z.ZodError) return json(400, { erro: 'Dados inválidos: ' + error.issues.slice(0, 4).map(i => `${i.path.join('.') || 'corpo'} (${i.message})`).join('; ') })
  if (error instanceof SyntaxError) return json(400, { erro: 'O corpo precisa ser JSON.' })
  const code = (error as { code?: string }).code
  if (code === '42501') return json(403, { erro: 'Seu perfil nesta empresa só pode visualizar.' })
  if (code === '42P01') return json(503, { erro: 'Este recurso está em preparação. Volte em breve.' })
  if (code === '57014') return json(504, { erro: 'A consulta demorou demais. Tente de novo.' })
  if (code === '23514' || code === '22P02' || code === '23503') return json(400, { erro: 'Os dados não combinam com o que é aceito.' })
  console.error(JSON.stringify({ scope: 'plataforma', code: codigo, message: (error as Error).message?.slice(0, 300) }))
  return json(500, { erro: 'Não foi possível concluir. Tente de novo em instantes.' })
}
