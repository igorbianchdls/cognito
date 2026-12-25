// Evolution API (WhatsApp por QR Code, não oficial): chamadas ao servidor da Evolution e leitura dos avisos dela, no
// mesmo formato de evento da Meta. Tudo aqui é puro ou recebe `send` (fetch), para rodar nos testes sem rede.
// A chave geral (INBOX_EVOLUTION_KEY) cria e apaga instâncias; cada canal envia com a chave só da instância dele.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MessageKind } from '../../shared/rules'
import { InboxError } from '../core/db'
import { MAX_MEDIA_BYTES, MetaError, type InboundMessage, type MetaEvent, type OutgoingMedia } from './meta'

export const evolutionPronta = () => /^https?:\/\//.test(process.env.INBOX_EVOLUTION_URL ?? '') && !!process.env.INBOX_EVOLUTION_KEY && !!process.env.INBOX_CREDENTIAL_KEY
function config() {
  if (!evolutionPronta()) throw new InboxError('EVOLUTION_OFF', 'A conexão por QR Code ainda não está ligada no Otto.', 503)
  return { url: process.env.INBOX_EVOLUTION_URL!.replace(/\/+$/, ''), chave: process.env.INBOX_EVOLUTION_KEY! }
}

/** Erro de envio com a mesma cara do erro da Meta, para o envio e os disparos tratarem igual. */
export class EvolutionError extends MetaError {
  constructor(message: string, public http = 0) { super(message) }
  /** A instância não existe mais ou a chave dela não vale: precisa ler o QR Code de novo. */
  get tokenInvalid() { return this.http === 401 }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

async function chamar(send: typeof fetch, metodo: 'GET' | 'POST' | 'DELETE', caminho: string, o: { token?: string; corpo?: object; espera?: number } = {}) {
  const { url, chave } = config()
  const r = await send(url + caminho, {
    method: metodo, headers: { apikey: o.token ?? chave, ...(o.corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: o.corpo ? JSON.stringify(o.corpo) : undefined, signal: AbortSignal.timeout(o.espera ?? 20000),
  }).catch(() => null)
  if (!r) throw new EvolutionError('O servidor do WhatsApp por QR Code não respondeu. Tente de novo.')
  const texto = await r.text().catch(() => '')
  let dados: unknown = null
  try { dados = JSON.parse(texto) } catch { /* resposta sem JSON */ }
  if (!r.ok) {
    if (/"exists"\s*:\s*false/.test(texto)) throw new EvolutionError('Este número não tem WhatsApp.', r.status)
    console.error(JSON.stringify({ scope: 'crm', code: 'EVOLUTION_HTTP', http: r.status, rota: caminho.split('/').slice(0, 3).join('/') }))
    throw new EvolutionError(r.status === 401 ? 'O WhatsApp deste canal foi desconectado. Leia o QR Code de novo em Canais.' : `O servidor do WhatsApp por QR Code recusou o pedido (HTTP ${r.status}).`, r.status)
  }
  return dados
}

const nome = (instancia: string) => encodeURIComponent(instancia)

/** Assinatura que o Otto manda a Evolution devolver em cada aviso; muda por instância e não fica guardada. */
export function assinaturaDe(instancia: string) {
  return createHmac('sha256', process.env.INBOX_CREDENTIAL_KEY ?? '').update('evolution:' + instancia).digest('hex')
}
export function assinaturaValida(instancia: unknown, recebida: string | null) {
  if (typeof instancia !== 'string' || !instancia || !recebida || !process.env.INBOX_CREDENTIAL_KEY) return false
  const a = Buffer.from(assinaturaDe(instancia)), b = Buffer.from(recebida)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Cria a instância (um número) já avisando o Otto do que chega. Grupos ficam de fora. */
export async function criarInstancia(send: typeof fetch, instancia: string, token: string, origem: string) {
  return qrDe(await chamar(send, 'POST', '/instance/create', { espera: 40000, corpo: {
    instanceName: instancia, token, integration: 'WHATSAPP-BAILEYS', qrcode: true, groupsIgnore: true, rejectCall: false, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false,
    webhook: { enabled: true, url: `${origem}/api/crm/webhook/evolution`, byEvents: false, base64: false, headers: { 'x-otto-assinatura': assinaturaDe(instancia) },
      events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'] },
  } }))
}

function qrDe(resposta: unknown) {
  const r = obj(resposta), base64 = str(obj(r.qrcode).base64) ?? str(r.base64)
  if (!base64) return null
  const imagem = base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`
  return /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imagem) ? imagem : null
}

export type EstadoInstancia = 'open' | 'connecting' | 'close' | null
/** Situação da conexão; null quando a instância não existe no servidor. */
export async function estadoInstancia(send: typeof fetch, instancia: string): Promise<EstadoInstancia> {
  const estado = str(obj(obj(await chamar(send, 'GET', `/instance/connectionState/${nome(instancia)}`, { espera: 10000 }).catch(e => { if (e instanceof EvolutionError && e.http === 404) return null; throw e })).instance).state)
  return estado === 'open' || estado === 'connecting' ? estado : estado ? 'close' : null
}
/** Pede (ou renova) o QR Code. */
export async function pedirQr(send: typeof fetch, instancia: string) {
  return qrDe(await chamar(send, 'GET', `/instance/connect/${nome(instancia)}`, { espera: 25000 }))
}
/** Sai do WhatsApp e apaga a instância no servidor. */
export async function apagarInstancia(send: typeof fetch, instancia: string) {
  await chamar(send, 'DELETE', `/instance/delete/${nome(instancia)}`).catch(e => { if (!(e instanceof EvolutionError && e.http === 404)) throw e })
}

const idDaMensagem = (resposta: unknown) => {
  const id = str(obj(obj(resposta).key).id)
  if (!id) throw new EvolutionError('O servidor do WhatsApp não devolveu o id da mensagem.')
  return id
}
/** Botões não funcionam fora da API oficial: viram uma lista numerada no texto (a resposta "1" vale o primeiro). */
export function comOpcoes(texto: string, botoes?: string[]) {
  if (!botoes?.length) return texto
  const jaNumerados = botoes.some(b => /^\s*\d/.test(b))
  return `${texto}\n\n${botoes.map((b, i) => (jaNumerados ? b : `${i + 1}. ${b}`)).join('\n')}`
}
export async function enviarTexto(send: typeof fetch, instancia: string, token: string, para: string, texto: string, botoes?: string[]) {
  return idDaMensagem(await chamar(send, 'POST', `/message/sendText/${nome(instancia)}`, { token, corpo: { number: para, text: comOpcoes(texto, botoes), linkPreview: true } }))
}
const TIPO_MIDIA = { imagem: 'image', video: 'video', documento: 'document' } as const
export async function enviarArquivo(send: typeof fetch, instancia: string, token: string, para: string, m: OutgoingMedia & { mime: string }) {
  if (m.kind === 'audio') return idDaMensagem(await chamar(send, 'POST', `/message/sendWhatsAppAudio/${nome(instancia)}`, { token, espera: 45000, corpo: { number: para, audio: m.link } }))
  return idDaMensagem(await chamar(send, 'POST', `/message/sendMedia/${nome(instancia)}`, { token, espera: 45000,
    corpo: { number: para, mediatype: TIPO_MIDIA[m.kind], mimetype: m.mime, media: m.link, fileName: m.name, ...(m.caption ? { caption: m.caption } : {}) } }))
}
/** Baixa um arquivo recebido, pelo id da mensagem (a Evolution guarda as mensagens dela). */
export async function baixarArquivo(send: typeof fetch, instancia: string, token: string, mensagemId: string) {
  const r = obj(await chamar(send, 'POST', `/chat/getBase64FromMediaMessage/${nome(instancia)}`, { token, espera: 45000, corpo: { message: { key: { id: mensagemId } } } }))
  const base64 = str(r.base64)
  if (!base64) throw new EvolutionError('Não foi possível baixar o arquivo do WhatsApp.')
  if (base64.length * 0.75 > MAX_MEDIA_BYTES) throw new EvolutionError('Arquivo grande demais.')
  return { bytes: Buffer.from(base64.replace(/^data:[^,]*,/, ''), 'base64'), mime: str(r.mimetype) ?? 'application/octet-stream' }
}

// ---- Avisos ----
export type EventoConexao = { type: 'conexao'; instancia: string; estado: 'conectado' | 'caiu'; numero?: string }

/** O que fica guardado do aviso: sem a chave da instância, miniaturas e chaves de mídia, que o Otto não usa. */
const FORA = new Set(['apikey', 'jpegThumbnail', 'thumbnailDirectPath', 'mediaKey', 'fileEncSha256', 'fileSha256', 'messageContextInfo', 'contextInfo', 'profilePictureUrl', 'destination', 'server_url'])
export const avisoLimpo = (corpo: unknown): unknown => JSON.parse(JSON.stringify(corpo, (k, v) => (FORA.has(k) ? undefined : typeof v === 'string' ? v.replaceAll('\u0000', '') : v)))

const ENVELOPES = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage']
function semEnvelope(m: Obj): Obj {
  for (let i = 0; i < 4; i++) {
    const k = ENVELOPES.find(e => m[e])
    if (!k) break
    m = obj(obj(m[k]).message)
  }
  return m
}
type Conteudo = { kind: MessageKind; text: string | null; media?: { mime?: string; name?: string } }
/** Conteúdo da mensagem do WhatsApp; null para o que não é mensagem de gente (chaves, apagar, enquete votada…). */
function conteudo(bruto: Obj): Conteudo | null {
  const m = semEnvelope(bruto), texto = str(m.conversation) ?? str(obj(m.extendedTextMessage).text)
  if (texto) return { kind: 'texto', text: texto }
  const escolha = str(obj(m.buttonsResponseMessage).selectedDisplayText) ?? str(obj(m.templateButtonReplyMessage).selectedDisplayText) ?? str(obj(m.listResponseMessage).title)
  if (escolha) return { kind: 'texto', text: escolha }
  for (const [k, kind] of [['imageMessage', 'imagem'], ['videoMessage', 'video'], ['ptvMessage', 'video'], ['audioMessage', 'audio'], ['documentMessage', 'documento'], ['stickerMessage', 'figurinha']] as const) {
    if (!m[k]) continue
    const x = obj(m[k])
    return { kind, text: str(x.caption) ?? null, media: { mime: str(x.mimetype)?.split(';')[0].trim(), name: str(x.fileName) } }
  }
  const local = obj(m.locationMessage ?? m.liveLocationMessage)
  if (typeof local.degreesLatitude === 'number' && typeof local.degreesLongitude === 'number') {
    return { kind: 'localizacao', text: [str(local.name), str(local.address), `https://maps.google.com/?q=${local.degreesLatitude},${local.degreesLongitude}`].filter(Boolean).join('\n') }
  }
  if (m.reactionMessage) { const emoji = str(obj(m.reactionMessage).text); return emoji ? { kind: 'reacao', text: emoji } : null }
  if (m.contactMessage) return { kind: 'outro', text: `Contato: ${str(obj(m.contactMessage).displayName) ?? 'sem nome'}` }
  if (m.contactsArrayMessage || m.pollCreationMessage || m.pollCreationMessageV3) return { kind: 'outro', text: 'Tipo de mensagem ainda não suportado.' }
  return null
}

/**
 * Quem está do outro lado: o telefone (só números) ou, quando o WhatsApp esconde o telefone, o código "…@lid".
 * null para grupos, status, canais e listas.
 */
function pessoa(key: Obj) {
  const jids = [str(key.remoteJid), str(key.remoteJidAlt), str(key.senderPn)].filter((j): j is string => !!j)
  if (!jids[0] || !/@(s\.whatsapp\.net|c\.us|lid)$/.test(jids[0])) return null
  const telefone = jids.find(j => /@(s\.whatsapp\.net|c\.us)$/.test(j))
  const id = (telefone ?? jids[0]).replace(/:\d+@/, '@')
  if (!telefone) return id
  const n = id.slice(0, id.indexOf('@'))
  return /^[0-9]{8,15}$/.test(n) ? n : null
}
const SITUACAO: Record<string, 'enviada' | 'entregue' | 'lida' | 'falhou'> = { SERVER_ACK: 'enviada', DELIVERY_ACK: 'entregue', READ: 'lida', PLAYED: 'lida', ERROR: 'falhou' }
/** Códigos em que o WhatsApp encerrou a sessão; nos outros a Evolution reconecta sozinha. */
const SESSAO_ENCERRADA = new Set([401, 402, 403, 406])

/** Mensagens, situações e conexão de um aviso. Formato desconhecido é ignorado, nunca dá erro. */
export function lerAviso(corpo: unknown): (MetaEvent | EventoConexao)[] {
  const raiz = obj(corpo), instancia = str(raiz.instance), evento = str(raiz.event)?.toLowerCase().replaceAll('_', '.')
  if (!instancia || !evento) return []
  const lista = (Array.isArray(raiz.data) ? raiz.data : [raiz.data]).map(obj)
  if (evento === 'connection.update') {
    const d = lista[0] ?? {}
    if (d.state === 'open') return [{ type: 'conexao', instancia, estado: 'conectado', numero: str(d.wuid)?.replace(/[:@].*$/, '') }]
    return d.state === 'close' && SESSAO_ENCERRADA.has(Number(d.statusReason)) ? [{ type: 'conexao', instancia, estado: 'caiu' }] : []
  }
  const eventos: MetaEvent[] = []
  for (const d of lista) {
    const key = obj(d.key)
    if (evento === 'messages.upsert') {
      const id = str(key.id), contactId = pessoa(key), c = conteudo(obj(d.message))
      if (!id || !contactId || !c) continue
      const quando = Number(typeof d.messageTimestamp === 'object' ? obj(d.messageTimestamp).low : d.messageTimestamp)
      const saida = key.fromMe === true
      const m: InboundMessage = { type: 'message', channelKind: 'whatsapp', channelId: instancia, contactId, contactName: saida ? undefined : str(d.pushName), messageId: id,
        at: quando > 0 ? new Date(quando * 1000) : new Date(), direction: saida ? 'saida' : 'entrada', kind: c.kind, text: c.text }
      if (c.media) m.media = { id, ...c.media }
      eventos.push(m)
    } else if (evento === 'messages.update') {
      const id = str(d.keyId) ?? str(key.id), status = SITUACAO[String(d.status)]
      if (id && status) eventos.push({ type: 'status', channelKind: 'whatsapp', channelId: instancia, messageId: id, status, error: status === 'falhou' ? 'O WhatsApp não entregou a mensagem.' : undefined })
    }
  }
  return eventos
}
