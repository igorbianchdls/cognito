// Agendamento sem login: a página pública da clínica (pagina/<endereço>) e o link de confirmação (confirmacao/<token>).
import { corpo, json, responder } from '@/products/clinica/server/api/http'
import { banco, ClinicaError } from '@/products/clinica/server/core/db'
import { agendarPublico, paginaPublica, responderConfirmacao, vagasPublicas, verConfirmacao } from '@/products/clinica/server/online/publico'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Limite simples por endereço (por instância): 60 leituras e 8 gravações por minuto.
const vistos = new Map<string, number[]>()
function demais(chave: string, max: number) {
  const agora = Date.now(), lista = (vistos.get(chave) ?? []).filter(t => agora - t < 60_000)
  lista.push(agora)
  if (vistos.size > 5000) vistos.clear()
  vistos.set(chave, lista)
  return lista.length > max
}
async function rota(request: Request, ctx: { params: Promise<{ caminho: string[] }> }) {
  const { caminho: [tipo, chave = '', acao] } = await ctx.params
  const get = request.method === 'GET', ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'
  if (demais(`${request.method}:${ip}`, get ? 60 : 8)) return json(429, { erro: 'Muitos pedidos. Tente em um minuto.' })
  return responder(`publico ${tipo}`, async () => {
    if (tipo === 'confirmacao' && !acao) return get ? verConfirmacao(banco, chave) : responderConfirmacao(banco, chave, await corpo(request, 4096))
    if (tipo === 'pagina' && get && !acao) return paginaPublica(banco, chave)
    if (tipo === 'pagina' && get && acao === 'vagas') return vagasPublicas(banco, chave, new URL(request.url).searchParams)
    if (tipo === 'pagina' && !get && !acao) return agendarPublico(banco, chave, await corpo(request, 16 * 1024))
    throw new ClinicaError('Página não encontrada.', 404, 'NAO_ENCONTRADO')
  })
}
export { rota as GET, rota as POST }
