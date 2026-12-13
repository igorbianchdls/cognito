import { runWithErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { withErpHttp } from '../../http/handler'
import { verifyAccountantPackageLink } from '../../../server/fiscal/accountantPackageLinks'
import { buildAccountantPackage } from '../../../server/fiscal/fiscalDocumentsRepository'

type RouteContext = { params: Promise<{ token: string }> }
// Sem sessão: o token assinado e com validade curta é a credencial; a leitura usa o contexto de quem pediu o link.
export const GET = withErpHttp(async (_request: Request, route: RouteContext) => {
  const link = verifyAccountantPackageLink(decodeURIComponent((await route.params).token))
  return runWithErpDatabaseContext({ tenantId: link.empresa, userId: link.usuario, readOnly: true, statementTimeoutMs: 30000 }, async () => {
    const file = await buildAccountantPackage(link.empresa, link.mes)
    return new Response(new Uint8Array(file.bytes), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${file.nome}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' } })
  })
}, { operation: 'GET /api/public/pacote-contador/[token]', authentication: 'none' })
