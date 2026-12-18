import { appDb } from '@/products/crm/server/core/db'
import { listarSwipe, salvarAnuncio } from '@/products/marketing/server/swipe/swipeRepository'
import { corpo, rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }

/** GET: a grade do Swipe File (?pasta=&autor=meus|equipe&formato=&plataforma=&marca=&busca=&de=&ate=&pagina=). POST: salva um anúncio com os arquivos já enviados. */
export function GET(request: Request) {
  const q = new URL(request.url).searchParams
  return rota('swipe-lista', quem => listarSwipe(quem, {
    pasta: q.get('pasta') || undefined, autor: q.get('autor') || undefined, formato: q.get('formato') || undefined,
    plataforma: q.get('plataforma') || undefined, marca: q.get('marca') || undefined, busca: q.get('busca') || undefined,
    de: q.get('de') || undefined, ate: q.get('ate') || undefined, pagina: Number(q.get('pagina')) || 1,
  }, d))
}
export function POST(request: Request) { return rota('swipe-salvar', async quem => salvarAnuncio(quem, await corpo(request), d)) }
