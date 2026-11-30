import { comPropriedade } from '@/products/analytics/server/http'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { tokenBarra } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { propriedade }: um token de 2 horas para abrir a barra no site (só quem pode alterar o site). */
export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null) as { propriedade?: string } | null
  return comPropriedade('barra-token', corpo?.propriedade ?? null, async (db, id) => {
    const [p] = await db.query<{ pode: boolean }>('SELECT acesso.can_write(workspace_id) AS pode FROM analytics.properties WHERE id = $1', [id])
    if (!p?.pode) throw new AnalyticsError('Seu perfil nesta empresa só pode visualizar.', 403)
    return { token: tokenBarra(id) }
  })
}
