// O formato das operações do CRM e os ajudantes comuns. As operações ficam em cada pasta (atendimento, contatos, vendas, relatórios, integrações) e api/operacoes.ts junta todas, escritas uma vez: daqui saem a API v1 (/api/crm/v1, com chave ou login), a especificação OpenAPI,
// a página de documentação, o CLI, as ferramentas crm_ do conector do Claude/ChatGPT e as telas novas (ficha do
// contato, empresas, atividades, previsão). Tudo roda como a pessoa: as regras de acesso do banco decidem o que ela vê e
// muda. Envios ao cliente (WhatsApp, Instagram, Messenger) passam pelo servidor do atendimento, com a janela de 24 h.
import { z } from 'zod'
import { canReply, CHANNEL_LABEL, replyTimeLeft, type ChannelKind, type Provider } from '../../shared/rules'
import { juntarCampos, type DefCampo, type Entidade } from '../../shared/campos'
import { type RemoveMedia } from '../atendimento/actions'
import { InboxError, requireWriter, type Db, type Person, type Query } from '../core/db'
import { type PonteErp } from '../integracoes/erp'

export type DepsCrm = { db: Db; send?: typeof fetch; erp?: PonteErp; removeMedia?: RemoveMedia }
export type EscopoCrm = 'leitura' | 'escrita'
export type Exec<E> = { p: Person; e: E; origem: string; d: DepsCrm }
export type OperacaoCrm = {
  id: string; ferramenta?: string; titulo: string; descricao: string; grupo: string
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; caminho: string; escopo: EscopoCrm
  entrada: () => z.AnyZodObject
  /** Gravações difíceis de desfazer: o conector mostra a prévia e pede confirmação (a API executa direto). */
  impacto?: (e: Record<string, unknown>) => string | null
  /** Fala com o mundo de fora (manda mensagem ao cliente, chama o endereço do webhook). */
  externo?: boolean
  executar: (x: Exec<Record<string, unknown>>) => Promise<unknown>
}
export function op<S extends z.AnyZodObject>(o: Omit<OperacaoCrm, 'entrada' | 'executar' | 'impacto'> & { entrada: () => S
  impacto?: (e: z.infer<S>) => string | null; executar: (x: Exec<z.infer<S>>) => Promise<unknown> }): OperacaoCrm {
  return o as unknown as OperacaoCrm
}

// ---------------------------------------------------------------- campos e ajudantes comuns

export const uuid = (d: string) => z.string().uuid().describe(d)
export const limite = (max = 200, padrao = 50) => z.number().int().min(1).max(max).default(padrao).describe(`Quantos trazer (até ${max}).`)
export const pagina = () => z.number().int().min(1).max(10000).default(1).describe('Página, a partir de 1.')
export const dia = (d: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe(`${d} (AAAA-MM-DD).`)
export const quando = (d: string) => z.string().datetime({ offset: true }).describe(`${d} (ISO 8601 com fuso, ex.: 2026-12-01T14:00:00-03:00).`)
export const pessoa = (d = 'Responsável: "eu", "ninguem" ou o id da pessoa (responsavel_id das consultas).') => z.string().min(1).max(80).describe(d)
export const campos = (d = 'Campos personalizados, pela chave ou pelo nome: {"cidade": "Campinas", "Data de aniversário": "1990-05-02"}; null apaga.') =>
  z.record(z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()])).describe(d)
export const telefone = () => z.string().max(30).describe('Telefone com DDD (ex.: 11 98888-7777 ou +351 912 345 678).')
export const PRIORIDADES = ['nenhuma', 'baixa', 'media', 'alta', 'urgente'] as const
export const SITUACAO_CONVERSA = { aberta: 'aberta', aguardando_cliente: 'pendente', encerrada: 'fechada' } as const
export const situacaoDe = (s: string) => (Object.entries(SITUACAO_CONVERSA).find(([, v]) => v === s)?.[0] ?? s)
export const TIPOS_ATIVIDADE = ['tarefa', 'ligacao', 'reuniao', 'email', 'visita', 'mensagem'] as const
export const CICLOS = ['lead', 'oportunidade', 'cliente', 'inativo'] as const

export const comoPessoa = <T>(x: Exec<unknown>, fn: (q: Query) => Promise<T>) => x.d.db.asPerson(x.p, fn)
export const escrevendo = <T>(x: Exec<unknown>, fn: (q: Query) => Promise<T>) => x.d.db.asPerson(x.p, async q => { await requireWriter(q, x.p.orgId); return fn(q) })
export const naoAchou = (o: string) => new InboxError('NOT_FOUND', `${o} não encontrado nesta empresa.`, 404)
export const invalido = (m: string) => new InboxError('INVALID', m, 400)
export const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v))
export const semVazios = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length))) as Partial<T>

export function limparTelefone(raw: string | null | undefined) {
  if (raw === undefined) return undefined
  if (raw === null || !raw.trim()) return null
  let d = raw.replace(/\D/g, '')
  if (!raw.trim().startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d
  if (!/^[0-9]{8,15}$/.test(d)) throw invalido('Telefone inválido. Ex.: 11 98888-7777 ou +351 912 345 678.')
  return '+' + d
}
export const limparDocumento = (raw: string | null | undefined) => {
  if (raw === undefined) return undefined
  if (raw === null || !raw.trim()) return null
  const d = raw.replace(/\D/g, '')
  if (d.length !== 11 && d.length !== 14) throw invalido('CPF/CNPJ precisa ter 11 ou 14 dígitos.')
  return d
}
export function quem(p: Person, v: string | undefined) {
  if (v === undefined) return undefined
  if (v === 'ninguem') return null
  const id = v === 'eu' ? p.userId : v
  if (!/^[A-Za-z0-9_:-]{3,80}$/.test(id)) throw invalido('Responsável inválido: use "eu", "ninguem" ou um responsavel_id das consultas.')
  return id
}
/** UPDATE só das colunas enviadas. */
export function montarUpdate(campos: [string, unknown][]) {
  const sets: string[] = [], vals: unknown[] = []
  for (const [col, v] of campos) if (v !== undefined) { vals.push(v); sets.push(`${col} = $${vals.length + 1}`) }
  return { sets, vals }
}
export async function definicoes(q: Query, ws: string, entidade: Entidade) {
  return q<DefCampo>('SELECT id, entity, key, label, type, options, required, position FROM crm.field_defs WHERE workspace_id = $1 AND entity = $2 ORDER BY position, label', [ws, entidade])
}
export async function camposConferidos(q: Query, ws: string, entidade: Entidade, atuais: Record<string, unknown>, novos: Record<string, unknown> | undefined, criando = false) {
  try { return juntarCampos(await definicoes(q, ws, entidade), atuais, novos, { criando }) } catch (e) { throw invalido((e as Error).message) }
}
export const linkContato = (o: string, id: string) => `${o}/crm/contatos/${id}`
export const linkEmpresa = (o: string, id: string) => `${o}/crm/empresas/${id}`
export const linkNegocio = (o: string, id: string) => `${o}/crm/negocios?negocio=${id}`

// ---------------------------------------------------------------- conversas e contatos (usados em mais de um domínio)

export type ConvRow = { id: string; status: string; assignee: string | null; last_message_at: string; last_inbound_at: string | null; last_preview: string | null; unread: number
  number: string | number; priority: string; contact_id: string; name: string; phone: string | null; kind: ChannelKind; provider: Provider; channel_name: string; tags: string[] | null }
export const CONV_SQL = `SELECT c.id, c.number, c.priority::text, c.status, c.assignee, c.last_message_at, c.last_inbound_at, c.last_preview, c.unread, c.contact_id, k.name, k.phone, ch.kind, ch.provider, ch.name AS channel_name,
    (SELECT array_agg(t.name ORDER BY t.name) FROM crm.contact_tags x JOIN crm.tags t ON t.id = x.tag_id WHERE x.contact_id = c.contact_id) AS tags
  FROM crm.conversations c JOIN crm.contacts k ON k.id = c.contact_id JOIN crm.channels ch ON ch.id = c.channel_id`
export const conversa = (c: ConvRow, p: Person, o: string) => semVazios({
  id: c.id, numero: Number(c.number), prioridade: c.priority === 'nenhuma' ? undefined : c.priority, contato: c.name, contato_id: c.contact_id, telefone: c.phone, canal: `${CHANNEL_LABEL[c.kind]} · ${c.channel_name}`,
  situacao: situacaoDe(c.status), responsavel_id: c.assignee, responsavel_e_voce: c.assignee ? c.assignee === p.userId : undefined,
  nao_lidas: c.unread || undefined, ultima_mensagem: c.last_preview, ultima_em: c.last_message_at,
  pode_responder: canReply(c, c.last_inbound_at), janela_fecha_em: replyTimeLeft(c, c.last_inbound_at), etiquetas: c.tags, link: `${o}/atendimento?c=${c.id}`,
})
export async function precisaConversa(q: Query, ws: string, id: string) {
  const [c] = await q<{ id: string }>('SELECT id FROM crm.conversations WHERE id = $1 AND workspace_id = $2', [id, ws])
  if (!c) throw new InboxError('NOT_FOUND', 'Conversa não encontrada nesta empresa. Use crm_listar_conversas.', 404)
}
export async function precisaContato(q: Query, ws: string, id: string) {
  const [c] = await q<{ id: string; name: string; email: string | null; phone: string | null; erp_cliente_id: string | null; company_id: string | null; fields: Record<string, unknown> }>(
    'SELECT id, name, email, phone, erp_cliente_id::text, company_id, fields FROM crm.contacts WHERE id = $1 AND workspace_id = $2', [id, ws])
  if (!c) throw new InboxError('NOT_FOUND', 'Contato não encontrado nesta empresa. Use crm_buscar_contatos.', 404)
  return c
}
