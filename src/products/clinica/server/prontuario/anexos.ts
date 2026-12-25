// Anexos do prontuário (exames, imagens, vias assinadas fora) no bucket privado "clinica". O navegador envia e baixa
// por links assinados de curta duração; o caminho começa pela empresa e pelo paciente.
import { randomUUID } from 'node:crypto'
import { uuid, type Corpo } from '../core/campos'
import { ClinicaError, exigirProntuario, type Banco, type Sessao } from '../core/db'
import { alterar, inserir, ler, registrarAcesso } from '../core/registro'

export const MIMES_ANEXO: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/dicom': 'dcm', 'text/plain': 'txt' }
export const MAX_ANEXO = 50 * 1024 * 1024
function storage() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, ''), key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) throw new ClinicaError('O armazenamento de arquivos não está disponível.', 503, 'ARQUIVOS')
  return { base, headers: { apikey: key, authorization: `Bearer ${key}` } }
}
const url = (c: string) => 'clinica/' + c.split('/').map(encodeURIComponent).join('/')
const lerArquivo = (corpo: Corpo) => {
  const mime = String(corpo.mime ?? '').toLowerCase(), tamanho = Number(corpo.tamanho)
  if (!MIMES_ANEXO[mime]) throw new ClinicaError('Tipo de arquivo não aceito. Use PDF, imagem, DICOM ou texto.')
  if (!Number.isInteger(tamanho) || tamanho <= 0 || tamanho > MAX_ANEXO) throw new ClinicaError('O arquivo pode ter até 50 MB.')
  return { mime, tamanho }
}
export async function prepararAnexo(b: Banco, s: Sessao, corpo: Corpo, send: typeof fetch = fetch) {
  exigirProntuario(s)
  const { mime } = lerArquivo(corpo), paciente = uuid(corpo.paciente_id, 'Paciente'), st = storage()
  await b.em(s, q => ler(q, s, 'pacientes', paciente))
  const caminho = `${s.empresaId}/${paciente}/${randomUUID()}.${MIMES_ANEXO[mime]}`
  const r = await send(`${st.base}/storage/v1/object/upload/sign/${url(caminho)}`, { method: 'POST', headers: { ...st.headers, 'content-type': 'application/json' }, body: '{}', cache: 'no-store' })
  const d = await r.json().catch(() => null) as { url?: string } | null
  if (!r.ok || !d?.url) throw new ClinicaError('Não foi possível preparar o envio do arquivo.', 502, 'ARQUIVOS')
  return { caminho, enviar: `${st.base}/storage/v1${d.url}` }
}
export async function salvarAnexo(b: Banco, s: Sessao, corpo: Corpo, send: typeof fetch = fetch) {
  exigirProntuario(s)
  const { mime } = lerArquivo(corpo), paciente = uuid(corpo.paciente_id, 'Paciente'), caminho = String(corpo.caminho ?? ''), nome = String(corpo.nome ?? '').trim().slice(0, 200), st = storage()
  if (!new RegExp(`^${s.empresaId}/${paciente}/[0-9a-f-]{36}\\.${MIMES_ANEXO[mime]}$`).test(caminho) || !nome) throw new ClinicaError('Arquivo inválido.')
  const h = await send(`${st.base}/storage/v1/object/authenticated/${url(caminho)}`, { method: 'HEAD', headers: st.headers, cache: 'no-store' }).catch(() => null)
  if (!h?.ok) throw new ClinicaError('O envio do arquivo não terminou. Envie de novo.', 409, 'ARQUIVO_AUSENTE')
  const real = Number(h.headers.get('content-length')) || Number(corpo.tamanho)
  return b.em(s, async q => {
    const documento = corpo.documento_id ? await ler<{ id: string; paciente_id: string; assinada_em: Date | null }>(q, s, 'documentos', uuid(corpo.documento_id, 'Documento')) : null
    if (documento && documento.paciente_id !== paciente) throw new ClinicaError('O documento é de outro paciente.', 409)
    const { caminho: _c, ...a } = await inserir(q, s, 'anexos', { paciente_id: paciente, documento_id: documento?.id ?? null, nome, categoria: documento ? 'documento_assinado' : ['exame', 'imagem', 'outro'].includes(String(corpo.categoria)) ? corpo.categoria : 'exame', mime, tamanho: real, caminho })
    await registrarAcesso(q, s, paciente, 'criou', 'anexo', a.id as string)
    return a
  })
}
export async function baixarAnexo(b: Banco, s: Sessao, id: string, send: typeof fetch = fetch) {
  exigirProntuario(s)
  const st = storage()
  const a = await b.em(s, async q => {
    const r = await ler<{ id: string; caminho: string; nome: string; mime: string; paciente_id: string }>(q, s, 'anexos', uuid(id))
    await registrarAcesso(q, s, r.paciente_id, 'baixou', 'anexo', id)
    return r
  })
  const r = await send(`${st.base}/storage/v1/object/sign/${url(a.caminho)}`, { method: 'POST', headers: { ...st.headers, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: 120 }), cache: 'no-store' })
  const d = await r.json().catch(() => null) as { signedURL?: string } | null
  if (!r.ok || !d?.signedURL) throw new ClinicaError('O arquivo não está disponível agora.', 502, 'ARQUIVOS')
  return { url: `${st.base}/storage/v1${d.signedURL}`, nome: a.nome, mime: a.mime }
}
/** Sai da lista; o arquivo continua guardado (o prontuário não se apaga). */
export async function arquivarAnexo(b: Banco, s: Sessao, id: string) {
  exigirProntuario(s)
  return b.em(s, async q => { const a = await alterar<{ id: string; paciente_id: string }>(q, s, 'anexos', uuid(id), { ativo: false }); await registrarAcesso(q, s, a.paciente_id, 'alterou', 'anexo', id); return { id } })
}
