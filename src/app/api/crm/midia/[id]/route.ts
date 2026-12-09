import { signObject } from '@/products/mcpcore/domains/workspace/server/media'
import { appDb, InboxError } from '@/products/crm/server/core/db'
import { mediaPath } from '@/products/crm/server/atendimento/actions'
import { handle, UUID } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: redirects to a 10-minute link of a message attachment (?baixar=1 saves it with its name). */
export function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('midia', async who => {
    const { id } = await ctx.params
    if (!UUID.test(id)) throw new InboxError('NOT_FOUND', 'Arquivo não encontrado.', 404)
    const row = await mediaPath(who, id, appDb)
    const download = new URL(request.url).searchParams.get('baixar') ? row.media_name ?? 'arquivo' : undefined
    return new Response(null, { status: 302, headers: { location: await signObject(row.media_path!, 600, download), 'cache-control': 'private, max-age=300' } })
  })
}
