// Regras do Swipe File usadas pela tela (antes de enviar os arquivos) e pelo servidor (ao gravar): as mesmas mensagens
// dos dois lados. Funções puras, testadas em swipeRegras.test.ts.
export const SWIPE_MIMES: Record<string, 'video' | 'imagem'> = {
  'video/mp4': 'video', 'video/quicktime': 'video', 'video/webm': 'video',
  'image/jpeg': 'imagem', 'image/png': 'imagem', 'image/webp': 'imagem', 'image/gif': 'imagem',
}
export const SWIPE_MAX_BYTES = 500 * 1024 * 1024
export const SWIPE_MAX_ARQUIVOS = 10

export const MSG_TIPO = 'Envie um vídeo (MP4, MOV, WEBM) ou uma imagem (JPG, PNG, WEBP, GIF).'
export const MSG_TAMANHO = 'Cada arquivo precisa ter até 500 MB.'
export const MSG_CARROSSEL = 'Carrossel aceita só imagens. Envie o vídeo sozinho.'
export const MSG_LINK = 'Link inválido: use um endereço que comece com http.'
export const MSG_DATAS = 'A data de fim não pode ser antes do início.'

/** Link vazio é aceito; preenchido precisa ser http(s). */
export function linkValido(valor: string | null | undefined) {
  const v = (valor ?? '').trim()
  if (!v) return true
  try { return ['http:', 'https:'].includes(new URL(v).protocol) } catch { return false }
}

/** Data ISO (AAAA-MM-DD) válida ou vazia. */
export function dataValida(valor: string | null | undefined) {
  const v = (valor ?? '').trim()
  return !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T12:00:00Z')))
}

/** Problema nos arquivos escolhidos (tipo, tamanho, quantidade, vídeo em carrossel), ou '' quando estão certos. */
export function problemaArquivos(arquivos: Array<{ type: string; size: number }>) {
  if (!arquivos.length) return 'Escolha o vídeo ou as imagens do anúncio.'
  if (arquivos.length > SWIPE_MAX_ARQUIVOS) return `Envie até ${SWIPE_MAX_ARQUIVOS} arquivos por anúncio.`
  if (arquivos.some(a => !SWIPE_MIMES[a.type])) return MSG_TIPO
  if (arquivos.some(a => a.size <= 0 || a.size > SWIPE_MAX_BYTES)) return MSG_TAMANHO
  if (arquivos.length > 1 && arquivos.some(a => SWIPE_MIMES[a.type] === 'video')) return MSG_CARROSSEL
  return ''
}

/** Problema nos campos (links e datas), ou ''. */
export function problemaCampos(f: { link_destino?: string | null; link_origem?: string | null; iniciado_em?: string | null; encerrado_em?: string | null }) {
  if (!linkValido(f.link_destino) || !linkValido(f.link_origem)) return MSG_LINK
  if (!dataValida(f.iniciado_em) || !dataValida(f.encerrado_em)) return 'Data inválida.'
  if (f.iniciado_em && f.encerrado_em && f.encerrado_em < f.iniciado_em) return MSG_DATAS
  return ''
}

/** Formato do anúncio pelos arquivos: um vídeo ou uma imagem; várias imagens viram carrossel. */
export function formatoDosArquivos(tipos: Array<'video' | 'imagem'>) {
  return tipos.length > 1 ? 'carrossel' : tipos[0]
}
