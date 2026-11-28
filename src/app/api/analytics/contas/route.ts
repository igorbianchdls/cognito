import { comPropriedade } from '@/products/analytics/server/http'
import { conta, contas } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET ?propriedade (&busca): as contas (empresas-clientes); com &id, uma conta com as pessoas e a linha do tempo. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  return comPropriedade('contas', q.get('propriedade'), (db, id) => q.get('id') ? conta(db, id, q.get('id')!.slice(0, 200)) : contas(db, id, (q.get('busca') ?? '').slice(0, 100)).then(c => ({ contas: c })))
}
