// Saúde do atendimento: o que falta configurar no servidor (para a tela de Canais dizer o que fazer) e o aviso no sino
// para donos e administradores quando algo para de funcionar sem ninguém ver — canal com erro, mensagens que não
// saíram, anexos que não baixaram, automações com erro e avisos da Meta que desistimos de processar. Parte do relógio
// de um minuto; cada aviso sai uma vez (por dia, ou uma vez só no caso dos avisos da Meta).
import type { Query } from '../core/db'
import { evolutionPronta, lerAviso } from './evolution'
import { parseWebhook, type MetaEvent } from './meta'
import { avisarNoSino } from '../core/sino'
import { MAX_ATTEMPTS } from './webhooks'

type Item = { variavel: string; para: string; ok: boolean }
type Grupo = { pronto: boolean; itens: Item[] }
export type Configuracao = { meta: Grupo & { webhook: string }; evolution: Grupo; email: Grupo; relogio: Grupo }

const item = (variavel: string, para: string, ok = !!process.env[variavel]): Item => ({ variavel, para, ok })
const grupo = (itens: Item[]): Grupo => ({ pronto: itens.every(i => i.ok), itens })

/** Só nomes e se existem: os valores nunca saem do servidor. */
export function configuracao(origem: string): Configuracao {
  const chave = process.env.INBOX_CREDENTIAL_KEY
  return {
    meta: {
      ...grupo([
        item('INBOX_CREDENTIAL_KEY', 'cifrar os tokens dos canais (32 bytes em base64)', !!chave && Buffer.from(chave, 'base64').length === 32),
        item('INBOX_META_APP_SECRET', 'conferir a assinatura dos avisos da Meta (sem ela o webhook recusa tudo)'),
        item('INBOX_META_VERIFY_TOKEN', 'confirmar o webhook no painel do app da Meta'),
      ]),
      webhook: `${origem}/api/crm/webhook/meta`,
    },
    evolution: { ...grupo([
      item('INBOX_EVOLUTION_URL', 'endereço do servidor da Evolution API (WhatsApp por QR Code)'),
      item('INBOX_EVOLUTION_KEY', 'chave geral desse servidor (AUTHENTICATION_API_KEY)'),
    ]), pronto: evolutionPronta() },
    email: grupo([
      item('INBOX_SES_REGION', 'região do Amazon SES (ex.: us-east-1)'),
      item('INBOX_SES_ACCESS_KEY_ID', 'chave de acesso do Amazon SES'),
      item('INBOX_SES_SECRET_ACCESS_KEY', 'segredo da chave do Amazon SES'),
      item('SES_EVENTOS_SEGREDO', 'receber devoluções e reclamações do SES'),
    ]),
    relogio: grupo([item('CRON_SECRET', 'o relógio de um minuto (automações, disparos, lembretes)', [process.env.CRON_SECRET, process.env.INBOX_TICK_SECRET].some(s => !!s && s.length >= 16))]),
  }
}

type Problema = { ws: string; chave: string; texto: string; link: string }
const dia = (agora: Date) => agora.toISOString().slice(0, 10)

/** Donos e administradores da empresa (quem pode resolver). */
async function quemResolve(service: Query, ws: string) {
  return (await service<{ user_id: string }>(`SELECT u.clerk_user_id AS user_id FROM shared.usuarios_empresas ue
    JOIN shared.empresas e ON e.id = ue.empresa_id JOIN shared.usuarios u ON u.id = ue.usuario_id
    WHERE e.clerk_organization_id = $1 AND ue.status = 'active' AND ue.role IN ('owner', 'admin') AND u.clerk_user_id IS NOT NULL`, [ws])).map(r => r.user_id)
}

/** Canais com erro. O número por QR Code cai mais: cada queda avisa de novo, mesmo no mesmo dia. */
async function canaisParados(service: Query, agora: Date) {
  const out: Problema[] = []
  for (const c of await service<{ id: string; workspace_id: string; name: string; last_error: string | null; provider: string; desde: string }>(
    `SELECT id, workspace_id, name, last_error, provider, (extract(epoch FROM updated_at) * 1000)::bigint::text AS desde FROM crm.channels WHERE status = 'erro'`)) {
    out.push({ ws: c.workspace_id, chave: `crm-saude:canal:${c.id}:${c.provider === 'evolution' ? c.desde : dia(agora)}`, link: '/atendimento/canais',
      texto: `O canal "${c.name}" parou de enviar e receber${c.last_error ? ` (${c.last_error.slice(0, 160)})` : ''}. Conecte de novo em Canais.` })
  }
  return out
}

export async function problemas(service: Query, agora = new Date()): Promise<Problema[]> {
  const hoje = dia(agora), out: Problema[] = []
  out.push(...await canaisParados(service, agora))
  for (const r of await service<{ workspace_id: string; n: number }>(`SELECT workspace_id, count(*)::int AS n FROM crm.messages
    WHERE direction = 'saida' AND status = 'falhou' AND created_at > $1::timestamptz - interval '1 day' GROUP BY workspace_id`, [agora])) {
    out.push({ ws: r.workspace_id, chave: `crm-saude:envio:${r.workspace_id}:${hoje}`, link: '/atendimento',
      texto: `${r.n === 1 ? '1 mensagem não foi enviada' : `${r.n} mensagens não foram enviadas`} nas últimas 24 h. Veja na caixa de entrada o motivo em cada uma.` })
  }
  // Anexo recebido que não chegou ao Drive em 10 minutos (o link da Meta expira).
  for (const r of await service<{ workspace_id: string; n: number }>(`SELECT workspace_id, count(*)::int AS n FROM crm.messages
    WHERE direction = 'entrada' AND media_path IS NULL AND kind IN ('imagem', 'video', 'audio', 'documento', 'figurinha')
      AND created_at BETWEEN $1::timestamptz - interval '1 day' AND $1::timestamptz - interval '10 minutes' GROUP BY workspace_id`, [agora])) {
    out.push({ ws: r.workspace_id, chave: `crm-saude:anexo:${r.workspace_id}:${hoje}`, link: '/atendimento',
      texto: `${r.n === 1 ? '1 arquivo recebido não pôde ser guardado' : `${r.n} arquivos recebidos não puderam ser guardados`} nas últimas 24 h (aparecem como "Arquivo indisponível").` })
  }
  for (const r of await service<{ workspace_id: string; n: number; flow: string }>(`SELECT r.workspace_id, count(*)::int AS n, min(f.name) AS flow FROM crm.flow_runs r
    JOIN crm.flows f ON f.id = r.flow_id WHERE r.status = 'erro' AND r.updated_at > $1::timestamptz - interval '1 day' GROUP BY r.workspace_id`, [agora])) {
    out.push({ ws: r.workspace_id, chave: `crm-saude:automacao:${r.workspace_id}:${hoje}`, link: '/automacoes/jornadas',
      texto: `${r.n === 1 ? '1 automação parou' : `${r.n} automações pararam`} com erro nas últimas 24 h (ex.: "${r.flow}").` })
  }
  // Avisos da Meta que desistimos de processar: a empresa sai do número/conta que está no próprio aviso.
  const desistidos = await service<{ id: string; payload: unknown; source: string }>(`SELECT id::text, payload, source FROM crm_private.webhook_events
    WHERE processed_at IS NULL AND attempts >= $1 ORDER BY id DESC LIMIT 50`, [MAX_ATTEMPTS])
  for (const e of desistidos) {
    let eventos: MetaEvent[] = []
    try { eventos = e.source === 'evolution' ? lerAviso(e.payload).filter(x => x.type !== 'conexao') : parseWebhook(e.payload) } catch { /* aviso ilegível: fica só no log */ }
    const canais = [...new Set(eventos.map(x => `${x.channelKind}:${x.channelId}`))]
    for (const k of canais) {
      const [kind, externo] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)]
      const [c] = await service<{ workspace_id: string; name: string }>('SELECT workspace_id, name FROM crm.channels WHERE kind::text = $1 AND external_id = $2', [kind, externo])
      if (c) out.push({ ws: c.workspace_id, chave: `crm-saude:aviso:${e.id}:${c.workspace_id}`, link: '/atendimento/canais',
        texto: `Um aviso do canal "${c.name}" não pôde ser processado depois de ${MAX_ATTEMPTS} tentativas: alguma mensagem pode não ter entrado.` })
    }
  }
  return out
}

/** Cada problema vira um aviso no sino de quem pode resolver. */
export async function avisarProblemas(service: Query, agora = new Date()) { return avisar(service, await problemas(service, agora)) }
/** Só os canais parados: roda junto com a conferência dos números por QR Code, sem esperar o aviso de hora em hora. */
export async function avisarCanaisParados(service: Query, agora = new Date()) { return avisar(service, await canaisParados(service, agora)) }

/** Leva cada problema ao sino de donos e administradores da empresa (ws: organização do Clerk). */
export async function avisar(service: Query, lista: Problema[]) {
  const pessoas = new Map<string, string[]>()
  let avisos = 0
  for (const p of lista) {
    if (!pessoas.has(p.ws)) pessoas.set(p.ws, await quemResolve(service, p.ws))
    for (const user of pessoas.get(p.ws)!) if (await avisarNoSino(service, { ws: p.ws, user, texto: p.texto, link: p.link, chave: `${p.chave}:${user}` })) avisos++
  }
  if (lista.length) console.warn(JSON.stringify({ scope: 'crm', code: 'HEALTH_PROBLEMS', problemas: lista.length, avisos }))
  return { problemas: lista.length, avisos }
}
