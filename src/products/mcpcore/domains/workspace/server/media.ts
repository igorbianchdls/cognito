// Os anexos do atendimento no Storage (bucket privado "drive", em <empresa>/crm/…): guardar, assinar e apagar.
import { PluginError } from '../../../shared/contracts'

export type StoreDeps = { send?: typeof fetch }

function storageTarget() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) throw new PluginError('STORAGE_UNAVAILABLE', 'O armazenamento não está configurado.', 503)
  const origin = new URL(base)
  if (origin.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(origin.hostname)) throw new PluginError('STORAGE_UNAVAILABLE', 'Confira a configuração do armazenamento.', 503)
  return { origin: origin.origin, key }
}

export const safeName = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'arquivo'

/** Puts bytes at `path` of the drive bucket (attachments of the conversations). */
export async function uploadObject(path: string, bytes: Buffer, mime: string, deps: StoreDeps = {}) {
  const { origin, key } = storageTarget()
  const response = await (deps.send || fetch)(`${origin}/storage/v1/object/drive/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': mime, 'x-upsert': 'false' },
    body: new Uint8Array(bytes), signal: AbortSignal.timeout(20000),
  }).catch(() => null)
  if (!response?.ok) throw new PluginError('STORAGE_UNAVAILABLE', 'Não foi possível guardar o arquivo. Tente de novo.', 503)
}

const objectUrl = (origin: string, path: string) => `${origin}/storage/v1/object/%s/drive/${path.split('/').map(encodeURIComponent).join('/')}`

/** Short-lived link to a file of the drive bucket; with `download`, the browser saves it under that name. */
export async function signObject(path: string, seconds: number, download?: string, deps: StoreDeps = {}) {
  const { origin, key } = storageTarget()
  const response = await (deps.send || fetch)(objectUrl(origin, path).replace('%s', 'sign'), {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: seconds }), signal: AbortSignal.timeout(10000),
  }).catch(() => null)
  const body = response?.ok ? await response.json().catch(() => null) as { signedURL?: string } | null : null
  if (!body?.signedURL?.startsWith('/object/sign/')) throw new PluginError('STORAGE_UNAVAILABLE', 'Não foi possível gerar o link do arquivo.', 503)
  const url = new URL('/storage/v1' + body.signedURL, origin)
  if (download) url.searchParams.set('download', download)
  return url.toString()
}

/** Deletes objects of the drive bucket (paths under the company's folder only; the caller checks the rows). */
export async function removeObjects(paths: string[], deps: StoreDeps = {}) {
  if (!paths.length) return
  const { origin, key } = storageTarget()
  for (let i = 0; i < paths.length; i += 100) {
    const response = await (deps.send || fetch)(`${origin}/storage/v1/object/drive`, {
      method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: paths.slice(i, i + 100) }), signal: AbortSignal.timeout(20000),
    }).catch(() => null)
    if (!response?.ok) throw new PluginError('STORAGE_UNAVAILABLE', 'Não foi possível apagar os arquivos do armazenamento. Tente de novo.', 503)
  }
}
