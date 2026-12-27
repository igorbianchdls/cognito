// Formulários de captura: uma página pública (/f/<token>) ou um POST do site da empresa cria (ou atualiza) o contato com
// a origem e as UTMs, coloca a etiqueta, abre o negócio no funil escolhido e inicia uma automação. Sem login: o token
// identifica o formulário; o campo-isca "site" barra robôs simples.
import { camposLegiveis, juntarCampos, type DefCampo } from '../../shared/campos'
import { enqueueEvent } from '@/products/crm/server/automacoes/gatilhos'
import { InboxError, type Query } from '../core/db'
import { startFlow } from '@/products/crm/server/automacoes/motor'

export type CampoForm = { chave: string; rotulo: string; tipo: 'texto' | 'email' | 'telefone' | 'texto_longo'; obrigatorio?: boolean }
export type Formulario = { id: string; workspace_id: string; name: string; title: string | null; fields: CampoForm[]; pipeline_id: string | null; stage_id: string | null
  tag: string | null; flow_id: string | null; success_message: string | null; active: boolean }
export const CAMPOS_PADRAO: CampoForm[] = [{ chave: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true }, { chave: 'email', rotulo: 'E-mail', tipo: 'email', obrigatorio: true },
  { chave: 'telefone', rotulo: 'WhatsApp', tipo: 'telefone' }, { chave: 'mensagem', rotulo: 'Mensagem', tipo: 'texto_longo' }]
const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const

export async function lerFormulario(service: Query, token: string) {
  if (!/^[0-9a-f]{16,40}$/.test(token)) return null
  const [f] = await service<Formulario>('SELECT id, workspace_id, name, title, fields, pipeline_id, stage_id, tag, flow_id, success_message, active FROM crm.forms WHERE token = $1', [token])
  return f && f.active ? f : null
}

function telefone(raw: string) {
  let d = raw.replace(/\D/g, '')
  if (!raw.trim().startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d
  return /^[0-9]{8,15}$/.test(d) ? '+' + d : null
}

/** Recebe um envio do formulário. Devolve a mensagem de sucesso; erros de preenchimento vêm como InboxError 400. */
export async function receberEnvio(service: Query, token: string, dados: Record<string, unknown>, send?: typeof fetch) {
  const f = await lerFormulario(service, token)
  if (!f) throw new InboxError('NOT_FOUND', 'Formulário não encontrado.', 404)
  if (typeof dados.site === 'string' && dados.site.trim()) return { mensagem: f.success_message ?? 'Recebemos seus dados. Obrigado!' } // isca de robô: finge que deu certo
  const txt = (k: string) => (typeof dados[k] === 'string' ? (dados[k] as string).trim().slice(0, 2000) : '')
  for (const c of f.fields) if (c.obrigatorio && !txt(c.chave)) throw new InboxError('INVALID', `Preencha: ${c.rotulo}.`, 400)
  const email = txt('email').toLowerCase() || null
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new InboxError('INVALID', 'E-mail inválido.', 400)
  const fone = txt('telefone') ? telefone(txt('telefone')) : null
  if (txt('telefone') && !fone) throw new InboxError('INVALID', 'Telefone inválido.', 400)
  if (!email && !fone) throw new InboxError('INVALID', 'Informe um e-mail ou telefone.', 400)
  const nome = txt('nome') || email || fone!
  const utm = Object.fromEntries(UTMS.filter(k => txt(k)).map(k => [k, txt(k).slice(0, 200)]))
  const origem = `Formulário: ${f.name}${utm.utm_source ? ` · ${utm.utm_source}` : ''}`.slice(0, 120)
  const defs = await service<DefCampo>('SELECT id, entity, key, label, type, options, required, position FROM crm.field_defs WHERE workspace_id = $1 AND entity = $2', [f.workspace_id, 'contato'])
  const extras: Record<string, unknown> = { ...utm }
  for (const c of f.fields) if (!['nome', 'email', 'telefone'].includes(c.chave) && txt(c.chave)) extras[c.chave] = txt(c.chave)
  let campos: Record<string, unknown>
  const [existe] = await service<{ id: string; fields: Record<string, unknown> }>('SELECT id, fields FROM crm.contacts WHERE workspace_id = $1 AND (lower(email) = $2 OR phone = $3) ORDER BY created_at LIMIT 1', [f.workspace_id, email, fone])
  // Campos com definição são conferidos pelo tipo; o que não passar fica fora (um formulário público não pode travar por isso).
  try { campos = juntarCampos(defs.map(d => ({ ...d, required: false })), existe?.fields ?? {}, extras) } catch { campos = { ...(existe?.fields ?? {}), ...utm } }
  let contato: string
  if (existe) {
    contato = existe.id
    await service(`UPDATE crm.contacts SET name = CASE WHEN name = 'Sem nome' THEN $2 ELSE name END, email = coalesce(email, $3), phone = coalesce(phone, $4), fields = $5, source = coalesce(source, $6) WHERE id = $1`,
      [contato, nome.slice(0, 120), email, fone, campos, origem])
  } else {
    const [k] = await service<{ id: string }>('INSERT INTO crm.contacts (workspace_id, name, email, phone, fields, source) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [f.workspace_id, nome.slice(0, 120), email, fone, campos, origem])
    contato = k.id
  }
  if (f.tag) {
    await service('INSERT INTO crm.tags (workspace_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [f.workspace_id, f.tag])
    await service('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) SELECT $1, $2, id FROM crm.tags WHERE workspace_id = $1 AND lower(name) = lower($3) ON CONFLICT DO NOTHING', [f.workspace_id, contato, f.tag])
  }
  let negocio: string | null = null
  // Quem já tem negócio aberto neste funil não ganha outro a cada envio.
  const [aberto] = f.pipeline_id ? await service<{ id: string }>(`SELECT d.id FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id
    WHERE d.contact_id = $1 AND d.pipeline_id = $2 AND s.kind = 'aberto' LIMIT 1`, [contato, f.pipeline_id]) : []
  if (aberto) negocio = aberto.id
  else if (f.pipeline_id) {
    const [st] = await service<{ id: string }>(`SELECT id FROM crm.pipeline_stages WHERE pipeline_id = $1 AND ($2::uuid IS NULL OR id = $2) ORDER BY (id = $2) DESC NULLS LAST, position LIMIT 1`, [f.pipeline_id, f.stage_id])
    if (st) {
      const [d] = await service<{ id: string }>(`INSERT INTO crm.deals (workspace_id, pipeline_id, stage_id, contact_id, title, source, notes, position)
        VALUES ($1, $2, $3, $4, $5, $6, $7, extract(epoch FROM now())) RETURNING id`, [f.workspace_id, f.pipeline_id, st.id, contato, `${nome} · ${f.name}`.slice(0, 160), origem, txt('mensagem') || null])
      negocio = d.id
    }
  }
  if (f.flow_id) {
    const [fl] = await service<{ id: string }>(`SELECT id FROM crm.flows WHERE id = $1 AND status = 'ativo'`, [f.flow_id])
    if (fl) await startFlow({ service, send }, { flowId: fl.id, workspaceId: f.workspace_id, contactId: contato, conversationId: null, vars: { formulario: f.name, ...camposLegiveis([], extras) } }).catch(e => console.error(JSON.stringify({ scope: 'crm', code: 'FORM_FLOW_FAILED', message: (e as Error).message })))
  }
  await enqueueEvent(service, { workspaceId: f.workspace_id, kind: 'formulario', contactId: contato, data: { form_id: f.id, formulario: f.name, ...utm } })
  await service('UPDATE crm.forms SET submissions = submissions + 1 WHERE id = $1', [f.id])
  return { mensagem: f.success_message ?? 'Recebemos seus dados. Obrigado!', contato_id: contato, negocio_id: negocio }
}
