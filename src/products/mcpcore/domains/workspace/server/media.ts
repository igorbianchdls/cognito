// Files of the drive bucket (attachments of the CRM): download from a public link (public addresses only, with a size
// limit), read its length and size from the file itself, store, sign and remove.
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { PluginError } from '../../../shared/contracts'

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
type Kind = 'video' | 'image' | 'audio'
export type Probe = { kind: Kind; mime: string; ext: string; duration: number | null; width: number; height: number }

// ---------- download (no private or local addresses) ----------

function privateAddress(ip: string) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7))
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff')
  }
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
}

async function checkTarget(url: URL) {
  if (url.protocol !== 'https:') throw new PluginError('INVALID_INPUT', 'Use um link https.', 422)
  if (url.username || url.password) throw new PluginError('INVALID_INPUT', 'O link não pode ter usuário e senha.', 422)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map(a => a.address)
  if (!addresses.length) throw new PluginError('INVALID_INPUT', 'Não encontrei o endereço desse link.', 422)
  if (addresses.some(privateAddress)) throw new PluginError('INVALID_INPUT', 'Esse link aponta para um endereço interno.', 422)
}

export async function download(link: string, send: typeof fetch = fetch): Promise<{ bytes: Buffer; name: string }> {
  let url: URL
  try { url = new URL(link) } catch { throw new PluginError('INVALID_INPUT', 'Link inválido.', 422) }
  for (let hop = 0; hop < 4; hop++) {
    await checkTarget(url)
    const response = await send(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'OttoEditor/1.0' } }).catch(() => null)
    if (!response) throw new PluginError('DOWNLOAD_FAILED', 'Não consegui baixar o arquivo desse link.', 502)
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) { url = new URL(response.headers.get('location')!, url); continue }
    if (!response.ok || !response.body) throw new PluginError('DOWNLOAD_FAILED', `O link respondeu com erro (${response.status}).`, 502)
    if (Number(response.headers.get('content-length') || 0) > MAX_UPLOAD_BYTES) throw new PluginError('FILE_TOO_LARGE', 'O arquivo passa de 50 MB. Envie pelo Drive no Otto.', 413)
    const chunks: Buffer[] = []
    let size = 0
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_UPLOAD_BYTES) { await reader.cancel().catch(() => undefined); throw new PluginError('FILE_TOO_LARGE', 'O arquivo passa de 50 MB. Envie pelo Drive no Otto.', 413) }
      chunks.push(Buffer.from(value))
    }
    const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '')
    return { bytes: Buffer.concat(chunks), name: last }
  }
  throw new PluginError('DOWNLOAD_FAILED', 'O link redireciona demais.', 502)
}

// ---------- what the file is, read from its bytes ----------

/** MP4 / MOV / M4A: length from mvhd and picture size from the first video tkhd. */
function probeMp4(b: Buffer) {
  let duration: number | null = null, width = 0, height = 0
  const walk = (start: number, end: number, depth: number) => {
    let at = start
    while (at + 8 <= end && depth < 8) {
      let size = b.readUInt32BE(at), header = 8
      const type = b.toString('latin1', at + 4, at + 8)
      if (size === 1 && at + 16 <= end) { size = Number(b.readBigUInt64BE(at + 8)); header = 16 }
      if (size === 0) size = end - at
      if (size < header || at + size > end) break
      const body = at + header
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) walk(body, at + size, depth + 1)
      if (type === 'mvhd') {
        const v = b[body]
        const scale = v === 1 ? b.readUInt32BE(body + 20) : b.readUInt32BE(body + 12)
        const units = v === 1 ? Number(b.readBigUInt64BE(body + 24)) : b.readUInt32BE(body + 16)
        if (scale) duration = units / scale
      }
      if (type === 'tkhd' && !width) {
        const v = b[body], off = body + (v === 1 ? 88 : 76)
        if (off + 8 <= at + size) { const w = b.readUInt32BE(off) / 65536, h = b.readUInt32BE(off + 4) / 65536; if (w && h) { width = Math.round(w); height = Math.round(h) } }
      }
      at += size
    }
  }
  walk(0, b.length, 0)
  return { duration, width, height }
}

function jpegSize(b: Buffer) {
  let at = 2
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) { at++; continue }
    const marker = b[at + 1]
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) }
    at += 2 + b.readUInt16BE(at + 2)
  }
  return { width: 0, height: 0 }
}

const MP3_RATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
function mp3Duration(b: Buffer) {
  let at = 0
  if (b.toString('latin1', 0, 3) === 'ID3') at = 10 + ((b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f))
  while (at + 4 < b.length && !(b[at] === 0xff && (b[at + 1] & 0xe0) === 0xe0)) at++
  const rate = MP3_RATES[(b[at + 2] ?? 0) >> 4]
  return rate ? (b.length - at) * 8 / (rate * 1000) : null
}

export function probe(b: Buffer): Probe | null {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to)
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    const info = probeMp4(b)
    if (/^M4A|^M4B/.test(brand) || (!info.width && info.duration)) return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a', ...info, width: 0, height: 0 }
    return brand.startsWith('qt') ? { kind: 'video', mime: 'video/quicktime', ext: 'mov', ...info } : { kind: 'video', mime: 'video/mp4', ext: 'mp4', ...info }
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return { kind: 'video', mime: 'video/webm', ext: 'webm', duration: null, width: 0, height: 0 }
  if (b.readUInt32BE(0) === 0x89504e47) return { kind: 'image', mime: 'image/png', ext: 'png', duration: null, width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b[0] === 0xff && b[1] === 0xd8) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg', duration: null, ...jpegSize(b) }
  if (ascii(0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif', ext: 'gif', duration: null, width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    const chunk = ascii(12, 16)
    const size = chunk === 'VP8X' ? { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
      : chunk === 'VP8 ' ? { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
      : chunk === 'VP8L' ? { width: 1 + ((b[21] | b[22] << 8) & 0x3fff), height: 1 + ((b[22] >> 6 | b[23] << 2 | b[24] << 10) & 0x3fff) } : { width: 0, height: 0 }
    return { kind: 'image', mime: 'image/webp', ext: 'webp', duration: null, ...size }
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') {
    const rate = b.readUInt32LE(28)
    return { kind: 'audio', mime: 'audio/wav', ext: 'wav', duration: rate ? (b.length - 44) / rate : null, width: 0, height: 0 }
  }
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3', duration: mp3Duration(b), width: 0, height: 0 }
  return null
}

// ---------- storing ----------

function storageTarget() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) throw new PluginError('STORAGE_UNAVAILABLE', 'O armazenamento do Drive não está configurado.', 503)
  const origin = new URL(base)
  if (origin.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(origin.hostname)) throw new PluginError('STORAGE_UNAVAILABLE', 'Confira a configuração do armazenamento.', 503)
  return { origin: origin.origin, key }
}

export const safeName = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'arquivo'

/** Puts bytes at `path` of the drive bucket (attachments of the CRM). */
export async function uploadObject(path: string, bytes: Buffer, mime: string, deps: StoreDeps = {}) {
  const { origin, key } = storageTarget()
  const response = await (deps.send || fetch)(`${origin}/storage/v1/object/drive/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': mime, 'x-upsert': 'false' },
    body: new Uint8Array(bytes), signal: AbortSignal.timeout(20000),
  }).catch(() => null)
  if (!response?.ok) throw new PluginError('STORAGE_UNAVAILABLE', 'Não foi possível guardar o arquivo. Tente de novo.', 503)
}

export type StoreDeps = { send?: typeof fetch }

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
