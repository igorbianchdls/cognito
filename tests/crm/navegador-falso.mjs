// Para os testes de tela que passam pelo navegador (useAuth e leituras pelo Supabase): uma pessoa já dentro da empresa,
// sem falar com a Clerk, e o Supabase respondido pelo próprio banco de testes.
const CLERK = `(() => {
  const org = { id: 'org_ui', name: 'Loja da Ana', slug: 'loja', imageUrl: '', hasImage: false, membersCount: 1 }
  const user = { id: 'ana_ui', fullName: 'Ana Souza', firstName: 'Ana', lastName: 'Souza', imageUrl: '', emailAddresses: [], primaryEmailAddress: null, publicMetadata: {}, getOrganizationMemberships: async () => ({ data: [], total_count: 0 }) }
  user.organizationMemberships = [{ id: 'm', role: 'org:admin', permissions: [], organization: org, publicMetadata: {}, publicUserData: { userId: 'ana_ui' } }]
  const session = { id: 's', status: 'active', user, getToken: async () => 'x.y.z', lastActiveOrganizationId: 'org_ui', checkAuthorization: () => true, factorVerificationAge: null, actor: null,
    lastActiveToken: { jwt: { claims: { sub: 'ana_ui', sid: 's', org_id: 'org_ui', org_role: 'org:admin' } } } }
  const client = { id: 'c', sessions: [session], activeSessions: [session], signedInSessions: [session], signIn: {}, signUp: {}, lastActiveSessionId: 's' }
  const estado = { client, session, user, organization: org }, nada = () => undefined
  window.Clerk = new Proxy({ __internal_lastEmittedResources: estado, loaded: true, status: 'ready', version: '6', isSignedIn: true, ...estado, load: async () => {}, addListener: f => { f(estado); return () => {} },
    on: (e, f) => { if (e === 'status') f('ready') }, off() {}, __internal_getOption: nada, __internal_updateProps() {}, telemetry: { record() {} } },
  { get: (t, k) => k in t ? t[k] : k === 'then' || typeof k !== 'string' ? undefined : nada })
})()`

const CONSULTAS = {
  channels: `SELECT id, kind, name, external_id, display, status, provider, last_error, created_at FROM crm.channels WHERE workspace_id = 'org_ui' ORDER BY created_at`,
  conversations: `SELECT c.id, c.number, c.priority, c.status, c.assignee, c.last_message_at, c.last_inbound_at, c.last_preview, c.unread, c.contact_id, c.channel_id, c.sla_alerted_at, c.team_id,
    json_build_object('id', k.id, 'name', k.name, 'phone', k.phone, 'email', k.email) AS contact, json_build_object('id', h.id, 'kind', h.kind, 'name', h.name, 'status', h.status, 'provider', h.provider) AS channel
    FROM crm.conversations c JOIN crm.contacts k ON k.id = c.contact_id JOIN crm.channels h ON h.id = c.channel_id WHERE c.workspace_id = 'org_ui' ORDER BY c.last_message_at DESC`,
  messages: `SELECT id, direction, kind, body, media_path, media_mime, media_name, status, error, sent_by, created_at FROM crm.messages WHERE workspace_id = 'org_ui' ORDER BY created_at`,
}

/** `sql(texto)` devolve as linhas; as tabelas que não estão acima respondem vazias. */
export async function navegadorFalso(contexto, sql) {
  await contexto.route(/^https:\/\/[^/]*clerk/, r => (/clerk\.browser/.test(r.request().url()) ? r.fulfill({ contentType: 'text/javascript', body: CLERK }) : r.abort()))
  await contexto.route(/falso\.supabase\.co/, async r => {
    const url = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    const tabela = /rest\/v1\/(\w+)/.exec(url)?.[1]
    if (!tabela) return r.abort()
    const linhas = r.request().method() === 'GET' && CONSULTAS[tabela] ? await sql(CONSULTAS[tabela]) : []
    const um = /pgrst\.object/.test(r.request().headers().accept ?? '')
    return r.fulfill({ json: um ? linhas[0] ?? null : linhas, headers: { ...cors, 'content-range': `0-${linhas.length}/${linhas.length}` } })
  })
}
