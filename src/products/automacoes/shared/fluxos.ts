// The shape of an automation (shared by the editor and the engine) and the checks before publishing.

export type Rule =
  | { tipo: 'etiqueta'; etiqueta: string; tem: boolean }
  | { tipo: 'campo'; campo: string; operador: 'igual' | 'contem' | 'existe' | 'nao_existe'; valor?: string }
  | { tipo: 'horario'; dentro: boolean }
  | { tipo: 'canal'; canal: 'whatsapp' | 'instagram' | 'messenger' | 'teste' }

/** Prioridade da conversa (a mesma lista do banco, crm.conversation_priority). */
export type Prioridade = 'nenhuma' | 'baixa' | 'media' | 'alta' | 'urgente'
export const PRIORIDADE_LABEL: Record<Prioridade, string> = { nenhuma: 'Nenhuma', baixa: 'Baixa', media: 'Média', alta: 'Alta', urgente: 'Urgente' }

export type Button = { id: string; label: string; next?: string | null }
export type FlowNode =
  | { id: string; type: 'mensagem'; texto: string; botoes?: Button[]; next?: string | null }
  | { id: string; type: 'pergunta'; texto: string; campo: string; validar?: 'texto' | 'email' | 'telefone' | 'numero'; next?: string | null }
  | { id: string; type: 'condicao'; regra: Rule; sim?: string | null; nao?: string | null }
  | { id: string; type: 'etiqueta'; acao: 'colocar' | 'tirar'; etiqueta: string; next?: string | null }
  | { id: string; type: 'campo'; campo: string; valor: string; next?: string | null }
  | { id: string; type: 'prioridade'; prioridade: Prioridade; next?: string | null }
  | { id: string; type: 'esperar'; minutos: number; next?: string | null }
  | { id: string; type: 'humano'; texto?: string }
  | { id: string; type: 'webhook'; url: string; next?: string | null }
  | { id: string; type: 'ir_para'; fluxo: string }
  | { id: string; type: 'ia'; next?: string | null }
  | { id: string; type: 'negocio'; funil: string; etapa: string; titulo?: string; next?: string | null }
  // Marketing (jornadas multicanal): mensagens fora da conversa, com consentimento, limite diário e horário permitido.
  | { id: string; type: 'email'; modelo: string; assunto?: string; next?: string | null }
  | { id: string; type: 'sms'; texto: string; next?: string | null }
  | { id: string; type: 'whatsapp'; canal: string; modelo: string; next?: string | null }
  | { id: string; type: 'ab'; percentual: number; a?: string | null; b?: string | null }
  | { id: string; type: 'esperar_ate'; modo: 'hora' | 'data' | 'campo'; hora: string; data?: string; campo?: string; dias?: number; next?: string | null }

export type NodeType = FlowNode['type']
export type Graph = { start: string | null; nodes: FlowNode[]; positions?: Record<string, { x: number; y: number }> }

export const NODE_LABEL: Record<NodeType, string> = {
  mensagem: 'Enviar mensagem', pergunta: 'Fazer pergunta', condicao: 'Condição', etiqueta: 'Etiqueta', campo: 'Preencher campo', prioridade: 'Prioridade da conversa',
  esperar: 'Esperar', humano: 'Passar para humano', webhook: 'Chamar link externo', ir_para: 'Ir para outra automação', ia: 'IA responde', negocio: 'Criar negócio',
  email: 'Enviar e-mail', sms: 'Enviar SMS', whatsapp: 'Enviar WhatsApp (modelo)', ab: 'Teste A/B', esperar_ate: 'Esperar até',
}
/** Blocos que enviam mensagem de marketing (passam por consentimento, limite diário e horário). */
export const SEND_NODES = ['email', 'sms', 'whatsapp'] as const
export type SendNode = Extract<FlowNode, { type: (typeof SEND_NODES)[number] }>
export const isSendNode = (n: FlowNode): n is SendNode => (SEND_NODES as readonly string[]).includes(n.type)

export const TRIGGER_LABEL = {
  palavra_chave: 'Palavra-chave', primeira_mensagem: 'Primeira mensagem', fora_do_horario: 'Fora do horário', link_ref: 'Link com código',
  comentario: 'Comentário em post', story: 'Resposta ou menção no story', compra: 'Compra aprovada', reembolso: 'Reembolso', carrinho_abandonado: 'Carrinho abandonado',
  segmento: 'Entrou no público', etiqueta: 'Etiqueta colocada', formulario: 'Formulário enviado', data: 'Data do contato (aniversário…)',
  erp_compra: 'Compra no ERP', cliente_novo: 'Contato novo', /* Sem origem desde a saída dos Anúncios (dezembro de 2026): só para jornadas antigas. */ lead_anuncio: 'Lead de anúncio', manual: 'Início manual',
} as const
/** Gatilhos de marketing: não interrompem a conversa em andamento do contato (só impedem repetir a mesma jornada). */
export const MARKETING_TRIGGERS = ['segmento', 'etiqueta', 'formulario', 'data', 'erp_compra', 'cliente_novo', 'lead_anuncio', 'manual'] as const
export type TriggerKind = keyof typeof TRIGGER_LABEL

export const MAX_BUTTONS = 10
export const FIELD = /^[a-z][a-z0-9_]{0,39}$/

/** Where a node goes next, by output (the same names the editor uses for handles). */
export function outputs(n: FlowNode): { handle: string; target: string | null | undefined; label?: string }[] {
  switch (n.type) {
    case 'mensagem': return n.botoes?.length ? n.botoes.map(b => ({ handle: 'b:' + b.id, target: b.next, label: b.label })) : [{ handle: 'next', target: n.next }]
    case 'condicao': return [{ handle: 'sim', target: n.sim, label: 'Sim' }, { handle: 'nao', target: n.nao, label: 'Não' }]
    case 'ab': return [{ handle: 'a', target: n.a, label: `A (${n.percentual}%)` }, { handle: 'b', target: n.b, label: `B (${100 - n.percentual}%)` }]
    case 'humano': case 'ir_para': return []
    default: return [{ handle: 'next', target: n.next }]
  }
}

/** Problems that keep a flow from being published (empty list = ok). */
export function validate(g: Graph): string[] {
  const problems: string[] = []
  const ids = new Set(g.nodes.map(n => n.id))
  if (!g.nodes.length) return ['A automação não tem blocos.']
  if (!g.start || !ids.has(g.start)) problems.push('Escolha o bloco inicial.')
  if (ids.size !== g.nodes.length) problems.push('Há blocos com o mesmo id.')
  if (g.nodes.length > 200) problems.push('Use no máximo 200 blocos.')
  for (const n of g.nodes) {
    const name = NODE_LABEL[n.type] ?? n.type
    for (const o of outputs(n)) if (o.target && !ids.has(o.target)) problems.push(`"${name}" aponta para um bloco que não existe.`)
    if ((n.type === 'mensagem' || n.type === 'pergunta') && !n.texto?.trim()) problems.push(`"${name}" está sem texto.`)
    if (n.type === 'mensagem' && (n.botoes?.length ?? 0) > MAX_BUTTONS) problems.push(`Use no máximo ${MAX_BUTTONS} botões por mensagem.`)
    if (n.type === 'mensagem' && n.botoes?.some(b => !b.label.trim() || b.label.length > 20)) problems.push('Botões precisam de texto com até 20 caracteres (limite do WhatsApp).')
    if ((n.type === 'pergunta' || n.type === 'campo') && !FIELD.test(n.campo ?? '')) problems.push(`"${name}": nome de campo com letras minúsculas, números e _ (ex.: tamanho).`)
    if (n.type === 'etiqueta' && !n.etiqueta) problems.push('Escolha a etiqueta.')
    if (n.type === 'prioridade' && !(n.prioridade in PRIORIDADE_LABEL)) problems.push('Escolha a prioridade.')
    if (n.type === 'esperar' && !(n.minutos >= 1 && n.minutos <= 60 * 24 * 30)) problems.push('Espera entre 1 minuto e 30 dias.')
    if (n.type === 'webhook' && !/^https:\/\//.test(n.url ?? '')) problems.push('O link externo precisa começar com https://.')
    if (n.type === 'ir_para' && !n.fluxo) problems.push('Escolha a automação de destino.')
    if (n.type === 'negocio' && (!n.funil || !n.etapa)) problems.push('Escolha o funil e a etapa do negócio.')
    if (n.type === 'condicao' && !n.regra) problems.push('Defina a condição.')
    if (n.type === 'email' && !n.modelo) problems.push('"Enviar e-mail": escolha o modelo de e-mail.')
    if (n.type === 'sms' && !n.texto?.trim()) problems.push('"Enviar SMS" está sem texto.')
    if (n.type === 'sms' && (n.texto?.length ?? 0) > 300) problems.push('"Enviar SMS": até 300 caracteres.')
    if (n.type === 'whatsapp' && (!n.canal || !n.modelo)) problems.push('"Enviar WhatsApp": escolha o número e o modelo aprovado.')
    if (n.type === 'ab' && !(n.percentual >= 1 && n.percentual <= 99)) problems.push('Teste A/B: a parte A fica entre 1% e 99%.')
    if (n.type === 'esperar_ate') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(n.hora ?? '')) problems.push('"Esperar até": hora no formato 09:00.')
      if (n.modo === 'data' && !/^\d{4}-\d{2}-\d{2}$/.test(n.data ?? '')) problems.push('"Esperar até": escolha a data.')
      if (n.modo === 'campo' && !FIELD.test(n.campo ?? '')) problems.push('"Esperar até": escolha o campo com a data (ex.: aniversario).')
    }
  }
  return [...new Set(problems)]
}

/** Business hours: {"seg": [["09:00","18:00"]], ...}; null = always open. */
export type Hours = Partial<Record<'dom' | 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab', [string, string][]>> | null
const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const
export function isOpen(hours: Hours, timezone = 'America/Sao_Paulo', now = new Date()) {
  if (!hours) return true
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  const day = DAYS[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))]
  const minute = Number(get('hour')) * 60 + Number(get('minute'))
  const toMin = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0) }
  return (hours[day] ?? []).some(([a, b]) => minute >= toMin(a) && minute < toMin(b))
}

/** "Olá {{nome}}, seu tamanho é {{tamanho}}" with the contact's name and fields. */
export function fill(text: string, values: Record<string, unknown>) {
  return text.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_, k: string) => { const v = values[k.toLowerCase()]; return v === undefined || v === null ? '' : String(v) })
}

/** Minutos do dia ("09:30" → 570). */
const minutesOf = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0) }
/** Data e hora locais de um fuso (para regras de horário). */
export function localParts(now: Date, timezone: string) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (t: string) => p.find(x => x.type === t)?.value ?? '0'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) }
}
/** O instante (UTC) de uma data e hora locais do fuso. */
export function zonedTime(date: string, hhmm: string, timezone: string) {
  const guess = new Date(`${date}T${hhmm}:00Z`)
  const local = localParts(guess, timezone)
  const diff = (Date.parse(`${local.date}T00:00:00Z`) + local.minute * 60000) - guess.getTime()
  return new Date(guess.getTime() - diff)
}
const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

/** Horário permitido para mensagens de marketing: null quando pode enviar agora; senão, quando abre de novo. */
export function nextSendWindow(now: Date, from: string, until: string, timezone = 'America/Sao_Paulo'): Date | null {
  const { date, minute } = localParts(now, timezone)
  const a = minutesOf(from), b = minutesOf(until)
  if (minute >= a && minute < b) return null
  return zonedTime(minute < a ? date : addDays(date, 1), from.slice(0, 5), timezone)
}

/** Data de um campo do contato ("2026-03-15" ou "15/03/2026"), como AAAA-MM-DD. */
export function parseDateField(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim()); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v.trim()); if (br) return `${br[3]}-${br[2]}-${br[1]}`
  return null
}

/** "Esperar até": quando o bloco libera (null = já passou, segue na hora). */
export function waitUntil(n: Extract<FlowNode, { type: 'esperar_ate' }>, now: Date, fields: Record<string, unknown>, timezone = 'America/Sao_Paulo'): Date | null {
  const { date, minute } = localParts(now, timezone)
  let at: Date
  if (n.modo === 'hora') at = zonedTime(minute < minutesOf(n.hora) ? date : addDays(date, 1), n.hora, timezone)
  else if (n.modo === 'data') at = zonedTime(n.data!, n.hora, timezone)
  else {
    const d = parseDateField(fields[n.campo ?? '']); if (!d) return null
    at = zonedTime(addDays(d, n.dias ?? 0), n.hora, timezone)
  }
  return at.getTime() > now.getTime() ? at : null
}

/** Sorteio estável do Teste A/B: a mesma pessoa cai sempre no mesmo lado. */
export function abSide(runId: string, nodeId: string, percentual: number): 'a' | 'b' {
  let h = 2166136261
  for (const ch of runId + ':' + nodeId) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) }
  return ((h >>> 0) % 100) < percentual ? 'a' : 'b'
}
