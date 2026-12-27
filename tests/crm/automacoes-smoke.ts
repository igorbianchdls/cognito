// Automações do Marketing (jornadas multicanal, consentimento, limites, horário, A/B, gatilhos, e-mail e rastreio)
// contra um Postgres real com as migrações.   INBOX_TEST_DB_URL=postgres://… npx tsx tests/crm/automacoes-smoke.ts
// Sem o banco, só as regras puras rodam. SES e o provedor de SMS são falsos.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { abSide, nextSendWindow, validate, waitUntil, type Graph } from '../../src/products/crm/shared/fluxos'
import { emailProblems, renderEmailHtml, STARTER_TEMPLATES } from '../../src/products/crm/shared/email'

process.env.INBOX_CREDENTIAL_KEY = randomBytes(32).toString('base64')
const checks: string[] = []
const check = async (name: string, fn: () => Promise<void> | void) => { await fn(); checks.push(name); console.log('PASS', name) }

async function pure() {
  const { smsText } = await import('../../src/products/crm/server/automacoes/sms')
  const { clickUrl, verifyClick, trackToken, verifyTrackToken } = await import('../../src/products/crm/server/automacoes/envio')
  const { lerCsv } = await import('../../src/products/crm/frontend/automacoes/Publicos')

  await check('regras: horário permitido, esperar até, A/B estável e validação dos blocos novos', () => {
    // 12h em Brasília (15h UTC) está dentro de 08:00–21:00; 22h fica para as 8h do dia seguinte.
    assert.equal(nextSendWindow(new Date('2026-12-07T15:00:00Z'), '08:00', '21:00'), null)
    assert.equal(nextSendWindow(new Date('2026-12-08T01:00:00Z'), '08:00', '21:00')?.toISOString(), '2026-12-08T11:00:00.000Z')
    assert.equal(nextSendWindow(new Date('2026-12-07T09:00:00Z'), '08:00', '21:00')?.toISOString(), '2026-12-07T11:00:00.000Z', '6h → 8h do mesmo dia')
    const ate = waitUntil({ id: 'x', type: 'esperar_ate', modo: 'hora', hora: '09:00' }, new Date('2026-12-07T15:00:00Z'), {})
    assert.equal(ate?.toISOString(), '2026-12-08T12:00:00.000Z', 'próximo 9h é amanhã')
    const campo = waitUntil({ id: 'x', type: 'esperar_ate', modo: 'campo', campo: 'evento', dias: -1, hora: '10:00' }, new Date('2026-12-07T15:00:00Z'), { evento: '20/12/2026' })
    assert.equal(campo?.toISOString(), '2026-12-19T13:00:00.000Z', 'um dia antes da data do campo')
    let a = 0
    for (let i = 0; i < 2000; i++) if (abSide('run' + i, 'n1', 30) === 'a') a++
    assert(a > 500 && a < 700, `30% no A (${a}/2000)`)
    assert.equal(abSide('r1', 'n1', 50), abSide('r1', 'n1', 50), 'mesmo contato, mesmo lado')
    const g: Graph = { start: 'n1', nodes: [{ id: 'n1', type: 'ab', percentual: 50, a: 'n2', b: null }, { id: 'n2', type: 'email', modelo: '', next: null }, { id: 'n3', type: 'sms', texto: '' }] }
    const p = validate(g).join(' | ')
    assert(/modelo/i.test(p) && /SMS|texto/i.test(p), p)
  })

  await check('SMS com SAIR no fim e e-mail em blocos com descadastro, rastreio assinado e CSV', () => {
    const t = smsText('Oi   Ana,\n oferta! ' + 'x'.repeat(400), 'Loja X')
    assert(t.startsWith('Loja X: Oi Ana, oferta!') && t.endsWith(' Resp. SAIR p/ nao receber.') && t.length <= 306)
    assert.deepEqual(emailProblems([{ id: 'a', tipo: 'botao', texto: 'Ir', link: 'javascript:alert(1)' }]).length > 0, true, 'link perigoso barrado')
    const html = renderEmailHtml(STARTER_TEMPLATES[0].blocos, { vars: { primeiro_nome: '<b>Ana</b>' }, brand: { brand_color: '#ff0000' }, unsubscribeUrl: 'https://x/sair?t=1', trackLink: u => 'https://x/c?u=' + encodeURIComponent(u), openPixelUrl: 'https://x/a.gif' })
    assert(html.includes('&lt;b&gt;Ana') && !html.includes('<b>Ana'), 'dados do contato escapados')
    assert(html.includes('https://x/sair?t=1') && html.includes('https://x/a.gif'))
    const S1 = '11111111-2222-4333-8444-555555555555', S2 = '66666666-2222-4333-8444-555555555555'
    const url = new URL(clickUrl('https://app', S1, 'https://loja.com/oferta'))
    assert.equal(verifyClick(url.searchParams.get('t'), url.searchParams.get('u'), url.searchParams.get('s')), S1)
    assert.equal(verifyClick(url.searchParams.get('t'), 'https://golpe.com', url.searchParams.get('s')), null, 'não vira redirecionador aberto')
    assert.equal(verifyTrackToken(trackToken(S2)), S2); assert.equal(verifyTrackToken(S2 + '.abc'), null)
    assert.deepEqual(lerCsv('Nome;E-mail;Celular\n"Souza, Ana";ana@x.com;11999990000\n\nBia;;11988880000'),
      [{ nome: 'Souza, Ana', email: 'ana@x.com', telefone: '11999990000' }, { nome: 'Bia', email: '', telefone: '11988880000' }])
  })
}

async function database(url: string) {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const { startFlow, wakeRuns } = await import('../../src/products/crm/server/automacoes/motor')
  const { sendMarketing, setConsent } = await import('../../src/products/crm/server/automacoes/envio')
  const { enqueueEvent, processEvents, processSegmentTriggers, processDateTriggers, manualStart } = await import('../../src/products/crm/server/automacoes/gatilhos')
  const { registerSmsProvider } = await import('../../src/products/crm/server/automacoes/sms')
  const auto = await import('../../src/products/crm/server/automacoes/automacoes')
  const { criarJornada } = await import('../../src/products/crm/server/automacoes/jornadas')
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  const db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []): Promise<any[]> => (await pool.query(q, p)).rows // eslint-disable-line @typescript-eslint/no-explicit-any
  const service = sql as never
  const tag = randomBytes(4).toString('hex')
  const org = 'org_mk_' + tag, other = 'org_mk2_' + tag
  const owner = { userId: 'u_mk_owner_' + tag, orgId: org }, viewer = { userId: 'u_mk_view_' + tag, orgId: org }, stranger = { userId: 'u_mk_str_' + tag, orgId: other }
  const ids: number[] = []
  const seed = async (user: string, o: string, role: string) => {
    const e = 8e9 + Math.floor(Math.random() * 1e9), u = 8e9 + Math.floor(Math.random() * 1e9)
    const [known] = await sql('SELECT id FROM shared.empresas WHERE clerk_organization_id = $1', [o])
    const empresa = known?.id ?? e
    if (!known) { await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [empresa, o]); ids.push(empresa) }
    await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, user]); ids.push(u)
    await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, $3, 'active')`, [u, empresa, role])
  }
  await seed(owner.userId, org, 'owner'); await seed(viewer.userId, org, 'viewer'); await seed(stranger.userId, other, 'owner')

  // SES falso (guarda os e-mails) e SMS falso.
  const emails: { to: string; subject: string; html: string }[] = []
  const fakeSes = (async (_u: unknown, init?: { body?: string }) => {
    const b = JSON.parse(String(init?.body ?? '{}'))
    emails.push({ to: b.Destination.ToAddresses[0], subject: b.Content.Simple.Subject.Data, html: b.Content.Simple.Body.Html.Data })
    return new Response(JSON.stringify({ MessageId: 'ses-' + emails.length }), { status: 200 })
  }) as typeof fetch
  const sms: { to: string; text: string }[] = []
  registerSmsProvider({ name: 'falso', send: async (to, text) => { sms.push({ to, text }); return { id: 'sms-' + sms.length } } })
  let clock = new Date('2026-12-07T15:00:00Z') // 12h em Brasília
  const deps = { service, send: fakeSes, ses: { region: 'us-east-1', accessKeyId: 'AKIA', secretAccessKey: 'x' }, baseUrl: 'https://app.teste', now: () => clock }

  const contact = async (name: string, extra: { email?: string; phone?: string; fields?: Record<string, unknown>; source?: string } = {}) =>
    (await sql('INSERT INTO crm.contacts (workspace_id, name, email, phone, fields, source) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [org, name, extra.email ?? null, extra.phone ?? null, extra.fields ?? {}, extra.source ?? null]))[0].id as string
  const flow = async (name: string, graph: Graph, trigger?: { kind: string; config?: Record<string, unknown> }) => {
    const [f] = await sql(`INSERT INTO crm.flows (workspace_id, name, draft, graph, status, version) VALUES ($1, $2, $3, $3, 'ativo', 1) RETURNING id`, [org, name, graph])
    if (trigger) await sql('INSERT INTO crm.triggers (workspace_id, flow_id, kind, config) VALUES ($1, $2, $3::crm.trigger_kind, $4)', [org, f.id, trigger.kind, trigger.config ?? {}])
    return f.id as string
  }
  const sends = async (contactId: string) => sql('SELECT channel, status, error, variant, subject FROM crm.marketing_sends WHERE contact_id = $1 ORDER BY sent_at, channel', [contactId])
  const runOf = async (flowId: string, contactId: string) => (await sql('SELECT * FROM crm.flow_runs WHERE flow_id = $1 AND contact_id = $2 ORDER BY started_at DESC LIMIT 1', [flowId, contactId]))[0]

  try {
    await sql(`INSERT INTO crm.email_settings (workspace_id, from_name, from_email, address) VALUES ($1, 'Loja Teste', 'contato@loja.teste', 'Rua A, 1')`, [org])
    const modelo = await auto.salvarModelo(owner, { nome: 'Oferta', assunto: 'Oi {{primeiro_nome}}', blocos: [{ id: 'a', tipo: 'texto', texto: 'Olá {{primeiro_nome}}' }, { id: 'b', tipo: 'botao', texto: 'Ver', link: 'https://loja.teste/oferta' }] }, db) as { id: string }

    await check('modelos de e-mail: só quem edita salva; outra empresa não vê', async () => {
      await assert.rejects(auto.salvarModelo(viewer, { nome: 'X', assunto: 'Y', blocos: [{ id: 'a', tipo: 'texto', texto: 'z' }] }, db))
      assert.equal(((await auto.listarModelos(stranger, db)) as { modelos: unknown[] }).modelos.length, 0)
      await assert.rejects(auto.salvarModelo(owner, { nome: 'Ruim', assunto: 'a', blocos: [{ id: 'a', tipo: 'botao', texto: 'x', link: 'javascript:1' }] }, db))
    })

    await check('jornada: e-mail com modelo, espera, SMS; o motor respeita a espera e registra os envios', async () => {
      const ana = await contact('Ana Lima', { email: 'ana@x.com', phone: '+5511999990001' })
      const f = await flow('Boas-vindas', { start: 'n1', nodes: [
        { id: 'n1', type: 'email', modelo: modelo.id, next: 'n2' }, { id: 'n2', type: 'esperar', minutos: 60, next: 'n3' }, { id: 'n3', type: 'sms', texto: 'Oi {{primeiro_nome}}!', next: null }] })
      await startFlow(deps, { flowId: f, workspaceId: org, contactId: ana, conversationId: null, exclusive: false })
      assert.equal(emails.at(-1)?.to, 'ana@x.com'); assert.equal(emails.at(-1)?.subject, 'Oi Ana')
      assert(emails.at(-1)!.html.includes('/api/marketing/e/c?') && emails.at(-1)!.html.includes('/api/marketing/e/a?t='), 'link e abertura rastreados')
      assert(emails.at(-1)!.html.includes('/api/crm/sair?t='), 'descadastro no rodapé')
      assert.equal((await runOf(f, ana)).status, 'aguardando')
      clock = new Date(clock.getTime() + 61 * 60000)
      await wakeRuns(deps)
      assert.equal(sms.at(-1)?.text, 'Oi Ana! Resp. SAIR p/ nao receber.')
      assert.deepEqual((await sends(ana)).map(s => [s.channel, s.status]), [['email', 'enviado'], ['sms', 'enviado']])
      assert.equal((await runOf(f, ana)).status, 'concluido')
    })

    await check('consentimento: quem saiu do canal fica de fora; voltar libera; histórico guardado', async () => {
      const bia = await contact('Bia', { email: 'bia@x.com', phone: '+5511999990002' })
      await setConsent(service, { workspaceId: org, contactId: bia, channel: 'email', allow: false, source: 'teste' })
      const r = await sendMarketing(deps, { workspaceId: org, contactId: bia, channel: 'email', email: { templateId: modelo.id } })
      assert.equal(r.status, 'ignorado'); assert.equal(r.motivo, 'Pediu para não receber')
      assert.equal((await sendMarketing(deps, { workspaceId: org, contactId: bia, channel: 'sms', sms: { text: 'oi' } })).status, 'enviado', 'outro canal segue liberado')
      await setConsent(service, { workspaceId: org, contactId: bia, channel: 'email', allow: true, source: 'teste' })
      assert.equal((await sendMarketing(deps, { workspaceId: org, contactId: bia, channel: 'email', email: { templateId: modelo.id } })).status, 'enviado')
      assert.deepEqual((await sql('SELECT action FROM crm.consent_events WHERE contact_id = $1 ORDER BY id', [bia])).map(x => x.action), ['saiu', 'voltou'])
    })

    await check('limite por pessoa a cada 24 h e horário permitido (a jornada espera até abrir)', async () => {
      await sql(`INSERT INTO crm.marketing_settings (workspace_id, daily_limit) VALUES ($1, 2) ON CONFLICT (workspace_id) DO UPDATE SET daily_limit = 2`, [org])
      const caio = await contact('Caio', { phone: '+5511999990003' })
      const st = [] as string[]
      for (let i = 0; i < 3; i++) st.push((await sendMarketing(deps, { workspaceId: org, contactId: caio, channel: 'sms', sms: { text: 'oi' } })).status)
      assert.deepEqual(st, ['enviado', 'enviado', 'ignorado'])
      assert.match((await sends(caio)).find(x => x.status === 'ignorado')!.error, /Limite de 2/)
      const noite = new Date('2026-12-08T01:30:00Z') // 22h30 em Brasília
      const dani = await contact('Dani', { phone: '+5511999990004' })
      const f = await flow('Noite', { start: 'n1', nodes: [{ id: 'n1', type: 'sms', texto: 'boa noite', next: null }] })
      const before = sms.length
      clock = noite
      await startFlow(deps, { flowId: f, workspaceId: org, contactId: dani, conversationId: null, exclusive: false })
      const r = await runOf(f, dani)
      assert.equal(sms.length, before, 'nada enviado de noite'); assert.equal(r.status, 'aguardando'); assert.equal(new Date(r.wake_at).toISOString(), '2026-12-08T11:00:00.000Z')
      clock = new Date('2026-12-08T11:01:00Z')
      await wakeRuns(deps)
      assert.equal(sms.length, before + 1); assert.equal((await runOf(f, dani)).status, 'concluido')
      await sql('UPDATE crm.marketing_settings SET daily_limit = 5 WHERE workspace_id = $1', [org])
    })

    await check('teste A/B: cada contato cai num lado e o lado fica registrado', async () => {
      const f = await flow('AB', { start: 'n1', nodes: [{ id: 'n1', type: 'ab', percentual: 50, a: 'n2', b: 'n3' },
        { id: 'n2', type: 'sms', texto: 'A', next: null }, { id: 'n3', type: 'sms', texto: 'B', next: null }] })
      const got = new Set<string>()
      for (let i = 0; i < 12; i++) {
        const c = await contact('AB ' + i, { phone: `+55119888800${String(i).padStart(2, '0')}` })
        await startFlow(deps, { flowId: f, workspaceId: org, contactId: c, conversationId: null, exclusive: false })
        got.add(sms.at(-1)!.text.slice(0, 1))
      }
      assert.deepEqual([...got].sort(), ['A', 'B'])
      const lados = await sql(`SELECT detail, count(*)::int n FROM crm.flow_events WHERE flow_id = $1 AND kind = 'clicou' GROUP BY 1`, [f])
      assert.equal(lados.reduce((s, x) => s + x.n, 0), 12)
    })

    await check('gatilhos: etiqueta, contato novo, formulário (fila), público (só quem entra depois) e data (uma vez por ano)', async () => {
      const [t] = await sql(`INSERT INTO crm.tags (workspace_id, name) VALUES ($1, 'VIP') RETURNING id`, [org])
      const fTag = await flow('Etiqueta', { start: 'n1', nodes: [{ id: 'n1', type: 'sms', texto: 'vip', next: null }] }, { kind: 'etiqueta', config: { etiqueta: t.id } })
      const eva = await contact('Eva', { phone: '+5511999990005' })
      await sql('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) VALUES ($3, $1, $2)', [eva, t.id, org])
      await processEvents(deps)
      assert(await runOf(fTag, eva), 'etiqueta colocada inicia a jornada')

      const fNovo = await flow('Novo', { start: 'n1', nodes: [{ id: 'n1', type: 'esperar', minutos: 10, next: null }] }, { kind: 'cliente_novo', config: { origem: 'site' } })
      const fe = await contact('Fê', { source: 'Site' }), gi = await contact('Gi', { source: 'loja' })
      await processEvents(deps)
      assert(await runOf(fNovo, fe)); assert.equal(await runOf(fNovo, gi), undefined, 'outra origem não entra')

      const fForm = await flow('Form', { start: 'n1', nodes: [{ id: 'n1', type: 'esperar', minutos: 10, next: null }] }, { kind: 'formulario' })
      const hu = await contact('Hu')
      assert.equal(await enqueueEvent(service, { workspaceId: org, kind: 'formulario', contactId: hu, data: { form_id: 'f1' } }), true)
      await processEvents(deps)
      assert(await runOf(fForm, hu))

      const [seg] = await sql(`INSERT INTO crm.segments (workspace_id, name, rules) VALUES ($1, 'Com VIP', $2) RETURNING id`, [org, { modo: 'todas', condicoes: [{ campo: 'etiqueta', op: 'tem', valor: t.id }] }])
      const fSeg = await flow('Público', { start: 'n1', nodes: [{ id: 'n1', type: 'esperar', minutos: 10, next: null }] }, { kind: 'segmento', config: { segmento: seg.id } })
      await processSegmentTriggers(deps)
      assert.equal(await runOf(fSeg, eva), undefined, 'quem já estava não entra')
      const ivo = await contact('Ivo'); await sql('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) VALUES ($3, $1, $2)', [ivo, t.id, org])
      await processSegmentTriggers(deps); await processSegmentTriggers(deps)
      assert(await runOf(fSeg, ivo), 'quem entrou depois entra')
      assert.equal((await sql('SELECT count(*)::int n FROM crm.flow_runs WHERE flow_id = $1', [fSeg]))[0].n, 1, 'uma vez só')

      const fData = await flow('Aniversário', { start: 'n1', nodes: [{ id: 'n1', type: 'esperar', minutos: 10, next: null }] }, { kind: 'data', config: { campo: 'aniversario', hora: '09:00' } })
      const ju = await contact('Ju', { fields: { aniversario: '08/12/1990' } }), ka = await contact('Ka', { fields: { aniversario: '1991-12-09' } })
      clock = new Date('2026-12-08T11:30:00Z') // 8h30: antes da hora
      await processDateTriggers(deps); assert.equal(await runOf(fData, ju), undefined)
      clock = new Date('2026-12-08T12:30:00Z')
      await processDateTriggers(deps); await processDateTriggers(deps)
      assert(await runOf(fData, ju)); assert.equal(await runOf(fData, ka), undefined)
      assert.equal((await sql('SELECT count(*)::int n FROM crm.flow_runs WHERE flow_id = $1', [fData]))[0].n, 1)
    })

    await check('início manual em duas etapas: prévia, número conferido e só quem edita', async () => {
      const [seg] = await sql(`INSERT INTO crm.segments (workspace_id, name, rules) VALUES ($1, 'Todos', $2) RETURNING id`, [org, { modo: 'todas', condicoes: [] }])
      const f = await flow('Manual', { start: 'n1', nodes: [{ id: 'n1', type: 'esperar', minutos: 10, next: null }] }, { kind: 'manual' })
      const p = await manualStart(owner, { jornada_id: f, segmento_id: seg.id }, db, deps) as { previa: boolean; contatos: number }
      assert.equal(p.previa, true); assert(p.contatos > 5)
      assert.equal((await sql('SELECT count(*)::int n FROM crm.flow_runs WHERE flow_id = $1', [f]))[0].n, 0, 'prévia não inicia nada')
      await assert.rejects(manualStart(owner, { jornada_id: f, segmento_id: seg.id, confirmar: true, contatos_previstos: p.contatos - 1 }, db, deps), /mudou/)
      await assert.rejects(manualStart(viewer, { jornada_id: f, segmento_id: seg.id }, db, deps))
      await assert.rejects(manualStart(stranger, { jornada_id: f, segmento_id: seg.id }, db, deps))
      const r = await manualStart(owner, { jornada_id: f, segmento_id: seg.id, confirmar: true, contatos_previstos: p.contatos }, db, deps) as { iniciadas: number }
      assert.equal(r.iniciadas, p.contatos)
    })

    await check('modelos de jornada nascem em rascunho com os e-mails criados', async () => {
      const { id } = await criarJornada(owner, 'lead_anuncio', db)
      const [f] = await sql('SELECT status, draft, graph FROM crm.flows WHERE id = $1', [id])
      assert.equal(f.status, 'rascunho'); assert.equal(f.graph, null); assert.deepEqual(validate(f.draft), [])
      assert.equal((await sql(`SELECT kind::text FROM crm.triggers WHERE flow_id = $1`, [id]))[0].kind, 'lead_anuncio')
      await assert.rejects(criarJornada(viewer, 'boas_vindas', db))
    })

    await check('SES: entrega, devolução permanente e reclamação tiram do e-mail; abertura e clique contados; resultados e alcance', async () => {
      const lu = await contact('Lu', { email: 'lu@x.com' }), mo = await contact('Mo', { email: 'mo@x.com' })
      const a = await sendMarketing(deps, { workspaceId: org, contactId: lu, channel: 'email', email: { templateId: modelo.id } })
      const b = await sendMarketing(deps, { workspaceId: org, contactId: mo, channel: 'email', email: { templateId: modelo.id } })
      const mid = async (id: string) => (await sql('SELECT external_id FROM crm.marketing_sends WHERE id = $1', [id]))[0].external_id
      await auto.eventoSes(service, { eventType: 'Bounce', mail: { messageId: await mid(a.sendId!) }, bounce: { bounceType: 'Permanent' } } as never)
      await auto.eventoSes(service, { eventType: 'Complaint', mail: { messageId: await mid(b.sendId!) } } as never)
      assert.equal((await sql(`SELECT count(*)::int n FROM crm.optouts WHERE contact_id = ANY($1) AND kind = 'email'`, [[lu, mo]]))[0].n, 2)
      await auto.registrarAbertura(service, b.sendId!); await auto.registrarClique(service, b.sendId!); await auto.registrarClique(service, b.sendId!)
      const [s] = await sql('SELECT opened_at, clicked_at, clicks, complained_at FROM crm.marketing_sends WHERE id = $1', [b.sendId])
      assert(s.opened_at && s.clicked_at && s.complained_at); assert.equal(s.clicks, 2)
      const res = await auto.resultados(owner, { dias: 30 }, db) as { totais: Record<string, number>; por_jornada: unknown[] }
      assert(res.totais.enviados >= 8 && res.totais.cliques >= 1 && res.totais.devolvidos >= 1 && res.totais.reclamacoes >= 1, JSON.stringify(res.totais))
      assert(res.por_jornada.length >= 2)
      const outra = await auto.resultados(stranger, { dias: 30 }, db) as { totais: Record<string, number> }
      assert.equal(outra.totais.enviados, 0, 'outra empresa não vê')
      const [seg] = await sql(`SELECT id FROM crm.segments WHERE workspace_id = $1 AND name = 'Todos'`, [org])
      const al = await auto.alcance(owner, seg.id, db) as Record<string, number>
      assert(al.total > al.email, 'quem saiu do e-mail não conta no alcance de e-mail')
      await assert.rejects(auto.alcance(stranger, seg.id, db))
    })

    await check('saúde do e-mail: devoluções demais suspendem o envio da empresa', async () => {
      const { checkEmailHealth } = await import('../../src/products/crm/server/automacoes/envio')
      const ze = await contact('Zé', { email: 'ze@x.com' })
      await sql(`INSERT INTO crm.marketing_sends (workspace_id, contact_id, channel, status, sent_at, bounced_at) SELECT $1, $2, 'email', 'enviado', now(), CASE WHEN g <= 10 THEN now() END FROM generate_series(1, 120) g`, [org, ze])
      assert.match(String(await checkEmailHealth(service, org)), /Devoluções/)
      const r = await sendMarketing({ ...deps, now: () => new Date('2026-12-08T15:00:00Z') }, { workspaceId: org, contactId: await contact('Nova', { email: 'n@x.com' }), channel: 'email', email: { templateId: modelo.id } })
      assert.match(String(r.motivo), /suspenso/)
    })
  } finally {
    registerSmsProvider(undefined)
    for (const w of [org, other]) {
      await sql('DELETE FROM crm.flows WHERE workspace_id = $1', [w]).catch(() => {})
      await sql('DELETE FROM crm.contacts WHERE workspace_id = $1', [w]).catch(() => {})
      for (const t of ['marketing_sends', 'consent_events', 'automation_events', 'email_templates', 'email_settings', 'marketing_settings', 'segments', 'tags']) await sql(`DELETE FROM crm.${t} WHERE workspace_id = $1`, [w]).catch(() => {})
    }
    await sql('DELETE FROM shared.usuarios_empresas WHERE usuario_id = ANY($1) OR empresa_id = ANY($1)', [ids]).catch(() => {})
    await sql('DELETE FROM shared.usuarios WHERE id = ANY($1)', [ids]).catch(() => {})
    await sql('DELETE FROM shared.empresas WHERE id = ANY($1)', [ids]).catch(() => {})
    await pool.end()
  }
}

async function main() {
  await pure()
  const url = process.env.INBOX_TEST_DB_URL
  if (url) await database(url)
  console.log(JSON.stringify({ status: 'passed', checks: checks.length, database: url ? 'tested' : 'skipped (INBOX_TEST_DB_URL)' }))
}
main().catch(error => { console.error(error); process.exit(1) })
