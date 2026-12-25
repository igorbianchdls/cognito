// API da Clínica: as rotas estão em src/products/clinica/server/api/rotas.ts.
import { corpo, json, pessoa, responder } from '@/products/clinica/server/api/http'
import { atender } from '@/products/clinica/server/api/rotas'
import { banco, sessaoClinica } from '@/products/clinica/server/core/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function rota(request: Request, ctx: { params: Promise<{ caminho: string[] }> }) {
  const { caminho } = await ctx.params
  const quem = await pessoa()
  if (!quem) return json(401, { erro: 'Entre e escolha uma empresa.' })
  return responder(`${request.method} ${caminho[0]}`, async () => {
    const s = await sessaoClinica(banco, quem.userId, quem.orgId)
    const dados = request.method === 'GET' || request.method === 'DELETE' ? {} : await corpo(request, caminho[0] === 'importacoes' ? 4 * 1024 * 1024 : 512 * 1024)
    return atender(request.method, caminho, { b: banco, s, query: new URL(request.url).searchParams, corpo: dados })
  })
}
export { rota as DELETE, rota as GET, rota as PATCH, rota as POST, rota as PUT }
