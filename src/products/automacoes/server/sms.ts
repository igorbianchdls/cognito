// SMS de marketing com provedor plugável. Até um provedor ser contratado e ligado (SMS_PROVIDER + credenciais), o envio
// fica desligado: a tela mostra "Aguardando provedor" e os blocos de SMS das jornadas registram "ignorado". O provedor
// "teste" só existe fora de produção (testes automáticos).
import { randomUUID } from 'node:crypto'

export class SmsError extends Error {}
export type SmsProvider = { name: string; send: (to: string, text: string, sender?: string | null) => Promise<{ id: string }> }

let custom: SmsProvider | null | undefined
/** Os testes trocam o provedor; um provedor real se registra aqui quando for contratado. */
export function registerSmsProvider(p: SmsProvider | null | undefined) { custom = p }

export const sentInTest: { to: string; text: string }[] = []

export function smsProvider(): SmsProvider | null {
  if (custom !== undefined) return custom
  const name = process.env.SMS_PROVIDER
  if (name === 'teste' && process.env.NODE_ENV !== 'production') {
    return { name: 'teste', send: async (to, text) => { sentInTest.push({ to, text }); return { id: 'sms.' + randomUUID() } } }
  }
  return null
}

/** Texto do SMS com a saída obrigatória; corta em 2 partes (306 caracteres) no máximo. */
export function smsText(body: string, sender?: string | null) {
  const tail = ' Resp. SAIR p/ nao receber.'
  const head = sender ? `${sender}: ` : ''
  const room = 306 - tail.length - head.length
  const clean = body.replace(/\s+/g, ' ').trim()
  return head + (clean.length > room ? clean.slice(0, room - 1) + '…' : clean) + tail
}
