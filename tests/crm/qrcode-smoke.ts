// WhatsApp por QR Code (Evolution API): leitura dos avisos, formato dos envios e, com INBOX_TEST_DB_URL, o caminho todo
// no banco com um servidor de mentira — aceite do risco, código, conexão, mensagens, arquivo, automação, limites e queda.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

process.env.INBOX_CREDENTIAL_KEY ||= randomBytes(32).toString('base64')
process.env.INBOX_EVOLUTION_URL = 'https://evolution.test/'
process.env.INBOX_EVOLUTION_KEY = 'CHAVE-GERAL'

type Obj = Record<string, unknown>
type Pedido = { rota: string; metodo: string; chave: string | null; corpo: Obj }
const PNG = 'data:image/png;base64,iVBORw0KGgo='

/** Servidor de mentira: guarda os pedidos e o estado de cada instância. */
function servidor() {
  const pedidos: Pedido[] = [], instancias = new Map<string, { token: string; estado: string; webhook: { url: string; headers: Record<string, string> } }>()
  let n = 0, fora = false
  const send = (async (url: string | URL, init: RequestInit = {}) => {
    if (fora) throw new Error('ECONNREFUSED')
    const u = new URL(String(url)), chave = new Headers(init.headers).get('apikey'), corpo = init.body ? JSON.parse(String(init.body)) as Obj : {}
    pedidos.push({ rota: u.pathname, metodo: init.method ?? 'GET', chave, corpo })
    const json = (dados: unknown, status = 200) => new Response(JSON.stringify(dados), { status })
    const partes = u.pathname.split('/').filter(Boolean), acao = partes.slice(0, 2).join('/'), nome = partes[2], i = instancias.get(nome)
    if (acao === 'instance/create') {
      if (chave !== 'CHAVE-GERAL') return json({ message: 'Unauthorized' }, 401)
      instancias.set(String(corpo.instanceName), { token: String(corpo.token), estado: 'connecting', webhook: corpo.webhook as never })
      return json({ instance: { instanceName: corpo.instanceName }, hash: corpo.token, qrcode: { base64: PNG, count: 1 } }, 201)
    }
    if (chave !== 'CHAVE-GERAL' && chave !== i?.token) return json({ message: 'Unauthorized' }, 401)
    if (acao === 'instance/connectionState') return json({ instance: { instanceName: nome, ...(i ? { state: i.estado } : {}) } })
    if (acao === 'instance/connect') { if (i!.estado === 'close') i!.estado = 'connecting'; return json({ code: '2@x', base64: PNG, count: 2 }) }
    if (acao === 'instance/delete') { instancias.delete(nome); return json({ status: 'SUCCESS' }) }
    if (acao === 'chat/getBase64FromMediaMessage') return json({ mimetype: 'audio/ogg; codecs=opus', base64: Buffer.from('som').toString('base64') }, 201)
    if (acao.startsWith('message/')) return corpo.number === '5511000000000' ? json({ status: 400, response: { message: [{ exists: false, number: corpo.number }] } }, 400) : json({ key: { id: `ENV${++n}`, fromMe: true } }, 201)
    return json({}, 404)
  }) as typeof fetch
  return { pedidos, instancias, send, cair: (v: boolean) => { fora = v } }
}

const agora = () => Math.floor(Date.now() / 1000)
const msg = (instance: string, id: string, message: Obj, key: Obj = {}, extra: Obj = {}) => ({ event: 'messages.upsert', instance, apikey: 'SEGREDO',
  data: { key: { remoteJid: '5511988887777@s.whatsapp.net', fromMe: false, id, ...key }, pushName: 'Maria', message, messageTimestamp: agora(), ...extra } })

async function puro() {
  const E = await import('../../src/products/crm/server/atendimento/evolution')
  const R = await import('../../src/products/crm/shared/rules')
  const um = (corpo: unknown) => E.lerAviso(corpo)[0] as Obj | undefined
  const de = (message: Obj, key?: Obj) => { const m = um(msg('otto-1', 'A1', message, key)); return m && [m.kind, m.text] }
  assert.deepEqual(de({ conversation: 'Oi' }), ['texto', 'Oi'])
  assert.deepEqual(de({ extendedTextMessage: { text: 'com link' } }), ['texto', 'com link'])
  assert.deepEqual(de({ ephemeralMessage: { message: { imageMessage: { caption: 'olha', mimetype: 'image/jpeg' } } } }), ['imagem', 'olha'])
  assert.deepEqual(de({ documentWithCaptionMessage: { message: { documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf' } } } }), ['documento', null])
  assert.deepEqual(de({ locationMessage: { degreesLatitude: -23.5, degreesLongitude: -46.6 } }), ['localizacao', 'https://maps.google.com/?q=-23.5,-46.6'])
  assert.deepEqual(de({ reactionMessage: { text: '👍' } }), ['reacao', '👍'])
  for (const nada of [{ protocolMessage: { type: 'REVOKE' } }, { senderKeyDistributionMessage: {} }, { reactionMessage: { text: '' } }, {}]) assert.equal(de(nada), undefined)
  // Grupos, status, listas e canais ficam de fora; telefone escondido (@lid) usa o telefone quando ele vem junto.
  for (const jid of ['1203630@g.us', 'status@broadcast', '123@broadcast', '99@newsletter']) assert.equal(de({ conversation: 'x' }, { remoteJid: jid }), undefined, jid)
  assert.equal(um(msg('i', 'A', { conversation: 'x' }, { remoteJid: '777@lid', remoteJidAlt: '5511988887777@s.whatsapp.net' }))!.contactId, '5511988887777')
  assert.equal(um(msg('i', 'A', { conversation: 'x' }, { remoteJid: '777@lid' }))!.contactId, '777@lid')
  assert.equal(um(msg('i', 'A', { conversation: 'x' }, { remoteJid: '5511988887777:12@s.whatsapp.net' }))!.contactId, '5511988887777')
  const doCelular = um(msg('i', 'A', { conversation: 'x' }, { fromMe: true }))!
  assert.deepEqual([doCelular.direction, doCelular.contactName], ['saida', undefined], 'nome de quem escreve do celular não vira nome do cliente')
  assert.equal(um({ event: 'MESSAGES_UPDATE', instance: 'i', data: { keyId: 'A', status: 'READ' } })!.status, 'lida')
  assert.deepEqual(um({ event: 'connection.update', instance: 'i', data: { state: 'open', wuid: '5511977776666:3@s.whatsapp.net' } }), { type: 'conexao', instancia: 'i', estado: 'conectado', numero: '5511977776666' })
  assert.equal(um({ event: 'connection.update', instance: 'i', data: { state: 'close', statusReason: 401 } })!.estado, 'caiu')
  assert.equal(um({ event: 'connection.update', instance: 'i', data: { state: 'close', statusReason: 515 } }), undefined, 'o reinício normal depois da leitura não é queda')
  for (const lixo of [null, 1, 'x', [], {}, { event: 'messages.upsert', instance: 'i' }, { event: 'messages.upsert', instance: 'i', data: [null, 3] }]) assert.deepEqual(E.lerAviso(lixo), [])
  const limpo = JSON.stringify(E.avisoLimpo(msg('i', 'A', { imageMessage: { jpegThumbnail: 'xxx', caption: 'a\u0000b' } })))
  assert(!limpo.includes('SEGREDO') && !limpo.includes('xxx') && limpo.includes('"ab"'), 'chave e miniatura não ficam guardadas')
  const a = E.assinaturaDe('otto-1')
  assert.deepEqual([E.assinaturaValida('otto-1', a), E.assinaturaValida('otto-2', a), E.assinaturaValida('otto-1', null), E.assinaturaValida(undefined, a)], [true, false, false, false])
  assert.equal(E.comOpcoes('Escolha', ['Preço', 'Horário']), 'Escolha\n\n1. Preço\n2. Horário')
  assert.equal(R.canReply({ kind: 'whatsapp', provider: 'evolution' }, null), true); assert.equal(R.canReply({ kind: 'whatsapp', provider: 'meta' }, null), false)
  console.log('PASS avisos da Evolution lidos no formato do CRM; grupos fora; assinatura por instância; nada secreto guardado')
}

async function banco(url: string) {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const Q = await import('../../src/products/crm/server/atendimento/qrcode')
  const A = await import('../../src/products/crm/server/atendimento/actions')
  const W = await import('../../src/products/crm/server/atendimento/webhooks')
  const { lerAviso, avisoLimpo } = await import('../../src/products/crm/server/atendimento/evolution')
  const { ingest } = await import('../../src/products/crm/server/atendimento/ingest')
  const { deliver, loadTarget, LIMITE_AUTOMATICO } = await import('../../src/products/crm/server/atendimento/send')
  const { avisarCanaisParados } = await import('../../src/products/crm/server/atendimento/saude')
  const B = await import('../../src/products/crm/server/automacoes/disparos')
  const pool = new pg.Pool({ connectionString: url, max: 4 }), db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []) => (await pool.query(q, p)).rows
  const tag = randomBytes(4).toString('hex'), org = 'org_qr_' + tag, outra = 'org_qr2_' + tag
  const dono = { userId: 'u_dono_' + tag, orgId: org }, leitor = { userId: 'u_leitor_' + tag, orgId: org }, estranho = { userId: 'u_outro_' + tag, orgId: outra }
  const ids: number[] = [], empresas = new Map<string, number>(), novo = () => { const id = 9e9 + Math.floor(Math.random() * 1e9); ids.push(id); return id }
  for (const [p, role] of [[dono, 'owner'], [leitor, 'viewer'], [estranho, 'admin']] as const) {
    if (!empresas.has(p.orgId)) { const e = novo(); empresas.set(p.orgId, e); await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [e, p.orgId]) }
    const u = novo(); await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, p.userId])
    await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, $3, 'active')`, [u, empresas.get(p.orgId), role])
  }
  // O sino é do Notas, que este banco de testes não tem: uma tabela com o mesmo formato, só durante o teste.
  const [{ sino }] = await sql(`SELECT to_regclass('notas.notificacoes') IS NOT NULL AS sino`)
  if (!sino) await sql(`CREATE SCHEMA IF NOT EXISTS notas; CREATE TABLE notas.notificacoes (workspace_id text, user_id text, tipo text, texto text, link text, chave text UNIQUE)`)
  const s = servidor(), deps = { db, send: s.send, origem: 'https://otto.test' }
  const canal = async (id: string) => (await sql('SELECT * FROM crm.channels WHERE id = $1', [id]))[0]
  try {
    // Aceite do risco, permissão e conexão.
    await assert.rejects(Q.conectarQr(leitor, { aceite: true }, deps), /só pode visualizar/)
    await assert.rejects(Q.conectarQr(dono, { nome: 'Loja' }, deps), /risco de bloqueio/)
    assert.equal(s.pedidos.length, 0, 'sem aceite nada é criado')
    s.cair(true)
    await assert.rejects(Q.conectarQr(dono, { aceite: true }, deps), /não respondeu/)
    s.cair(false)
    assert.equal((await sql('SELECT 1 FROM crm.channels WHERE workspace_id = $1', [org])).length, 0, 'falhou: não sobra canal pela metade')
    const c = await Q.conectarQr(dono, { nome: 'Loja', aceite: true }, deps)
    assert.deepEqual([c.situacao, c.qr], ['conectando', PNG])
    let linha = await canal(c.id)
    assert.deepEqual([linha.status, linha.provider, linha.risk_accepted_by, !!linha.risk_accepted_at], ['conectando', 'evolution', dono.userId, true])
    assert(!JSON.stringify(linha).includes('base64'), 'o código não fica no banco')
    const inst = linha.external_id as string, i = s.instancias.get(inst)!
    assert.equal(i.webhook.url, 'https://otto.test/api/crm/webhook/evolution')
    const [cred] = await sql('SELECT token_sealed FROM crm_private.channel_credentials WHERE channel_id = $1', [c.id])
    assert(!cred.token_sealed.includes(i.token), 'chave da instância guardada cifrada')
    await assert.rejects(sql(`INSERT INTO crm.channels (workspace_id, kind, name, external_id, provider) VALUES ($1, 'whatsapp', 'x', 'y', 'evolution')`, [org]), /channels_risco_aceito/)
    await assert.rejects(db.asPerson(dono, q => q(`UPDATE crm.channels SET provider = 'meta' WHERE id = $1`, [c.id])), /permission denied/)
    await assert.rejects(Q.lerQr(estranho, c.id, false, deps), /não encontrado/)
    assert.equal((await Q.lerQr(dono, c.id, false, deps)).qr, PNG)
    // Logo depois da leitura a conexão fecha e reabre: a tela só espera, não manda conectar de novo.
    i.estado = 'close'
    const conexoes = () => s.pedidos.filter(p => p.rota.startsWith('/instance/connect/')).length, antes = conexoes()
    assert.deepEqual([(await Q.lerQr(dono, c.id, false, deps)).qr, conexoes()], [null, antes])
    i.estado = 'open'
    assert.equal((await Q.lerQr(dono, c.id, false, deps)).situacao, 'conectado')
    const receber = async (corpo: unknown, storeMedia?: Parameters<typeof W.processWebhook>[1]['storeMedia']) => {
      const id = await W.storeWebhook(db.service, avisoLimpo(corpo), 'evolution')
      assert.equal(await W.processWebhook(id, { service: db.service, storeMedia, automations: { send: s.send } }), true, (await sql('SELECT last_error FROM crm_private.webhook_events WHERE id = $1', [id]))[0]?.last_error)
    }
    await receber({ event: 'connection.update', instance: inst, data: { state: 'open', wuid: '5511977776666@s.whatsapp.net' } })
    linha = await canal(c.id)
    assert.deepEqual([linha.status, linha.display], ['conectado', '+55 11 97777-6666'])
    console.log('PASS conexão: exige aceite e permissão, código só na tela, chave cifrada, número aparece ao conectar')

    // Mensagens que chegam; a mesma entrega repetida; arquivo; o que a pessoa escreve no celular.
    const mensagens = (): Promise<{ [k: string]: string }[]> => sql(`SELECT m.* FROM crm.messages m JOIN crm.conversations k ON k.id = m.conversation_id WHERE k.channel_id = $1 ORDER BY m.created_at, m.id`, [c.id])
    await receber(msg(inst, 'IN1', { conversation: 'Oi, tem em estoque?' })); await receber(msg(inst, 'IN1', { conversation: 'Oi, tem em estoque?' }))
    let ms = await mensagens()
    assert.deepEqual(ms.map(m => [m.direction, m.body]), [['entrada', 'Oi, tem em estoque?']])
    const conv = ms[0].conversation_id as string
    const guardados: string[] = []
    await receber(msg(inst, 'IN2', { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } }), async (_c, m, path) => { guardados.push(m.messageId); return { path: path('a.ogg'), mime: 'audio/ogg', name: null } })
    assert.deepEqual(guardados, ['IN2'])
    await receber(msg(inst, 'CEL1', { conversation: 'Respondi do celular' }, { fromMe: true }))
    ms = await mensagens()
    const doCelular = ms.find(m => m.external_id === 'CEL1')!
    assert.deepEqual([ms.length, doCelular.direction, doCelular.status], [3, 'saida', 'enviada'])
    assert.equal((await sql('SELECT name, phone FROM crm.contacts WHERE workspace_id = $1', [org]))[0].name, 'Maria')

    // Resposta da equipe: chave só da instância; sem janela de 24 horas; o eco não duplica, nem quando chega antes.
    await sql(`UPDATE crm.conversations SET last_inbound_at = now() - interval '3 days' WHERE id = $1`, [conv])
    const r = await A.reply(dono, conv, 'Tem sim!', deps)
    assert.equal(r.status, 'enviada')
    const envio = s.pedidos.at(-1)!
    assert.deepEqual([envio.rota, envio.chave === i.token, envio.corpo.number, envio.corpo.text], [`/message/sendText/${inst}`, true, '5511988887777', 'Tem sim!'])
    const idEnv = (await sql('SELECT external_id FROM crm.messages WHERE id = $1', [r.id]))[0].external_id
    await receber(msg(inst, idEnv, { conversation: 'Tem sim!' }, { fromMe: true }))
    assert.equal((await mensagens()).length, 4)
    const ecoAntes = (async (u: string, o: RequestInit) => {
      const resposta = await s.send(u, o), id = ((await resposta.clone().json()) as { key: { id: string } }).key.id
      await receber(msg(inst, id, { extendedTextMessage: { text: 'Pode vir hoje' } }, { fromMe: true }))
      return resposta
    }) as typeof fetch
    assert.equal((await A.reply(dono, conv, 'Pode vir hoje', { ...deps, send: ecoAntes })).status, 'enviada')
    ms = await mensagens()
    assert.equal(ms.filter(m => m.body === 'Pode vir hoje').length, 1, 'aviso antes da resposta não duplica')
    await receber({ event: 'messages.update', instance: inst, data: { keyId: idEnv, status: 'READ' } })
    assert.equal((await sql('SELECT status FROM crm.messages WHERE id = $1', [r.id]))[0].status, 'lida')
    const { deliverMedia } = await import('../../src/products/crm/server/atendimento/send')
    const arq = { path: `${org}/crm/x/a`, mime: 'application/pdf', name: 'orcamento.pdf', caption: 'Segue' }
    await deliverMedia(db.service, await loadTarget(db.service, conv), { ...arq, kind: 'documento' }, { sentBy: dono.userId, send: s.send, sign: async p => 'https://arq.test/' + p })
    assert.deepEqual([s.pedidos.at(-1)!.rota, s.pedidos.at(-1)!.corpo.mediatype, s.pedidos.at(-1)!.corpo.fileName], [`/message/sendMedia/${inst}`, 'document', 'orcamento.pdf'])
    await deliverMedia(db.service, await loadTarget(db.service, conv), { ...arq, kind: 'audio', caption: undefined }, { sentBy: dono.userId, send: s.send, sign: async p => 'https://arq.test/' + p })
    assert.equal(s.pedidos.at(-1)!.rota, `/message/sendWhatsAppAudio/${inst}`)
    const [semZap] = await sql(`WITH k AS (INSERT INTO crm.contacts (workspace_id, name) VALUES ($1, 'Fixo') RETURNING id), ci AS (INSERT INTO crm.contact_identities (workspace_id, contact_id, channel_id, external_id) SELECT $1, id, $2, '5511000000000' FROM k)
      INSERT INTO crm.conversations (workspace_id, channel_id, contact_id) SELECT $1, $2, id FROM k RETURNING id`, [org, c.id])
    assert.match((await A.reply(dono, semZap.id, 'Oi', deps)).erro ?? '', /não tem WhatsApp/)
    console.log('PASS mensagens, arquivos e situações entram uma vez só; a equipe responde sem janela de 24 h')

    // Automação: só para quem escreveu há pouco, opções numeradas, com limite; mensagem atrasada não dispara.
    await assert.rejects(deliver(db.service, await loadTarget(db.service, conv), { texto: 'robô' }, { send: s.send }), /últimas 24 horas/)
    const grafo = { start: 'a', nodes: [{ id: 'a', type: 'mensagem', texto: 'Como ajudo?', botoes: [{ label: 'Preço', next: 'p' }, { label: 'Horário', next: 'h' }] },
      { id: 'p', type: 'mensagem', texto: 'Custa 10', next: null }, { id: 'h', type: 'mensagem', texto: 'Das 9 às 18', next: null }] }
    const [f] = await sql(`INSERT INTO crm.flows (workspace_id, name, draft, graph, status, version) VALUES ($1, 'Menu', $2, $2, 'ativo', 1) RETURNING id`, [org, JSON.stringify(grafo)])
    await sql(`INSERT INTO crm.triggers (workspace_id, flow_id, kind, config) VALUES ($1, $2, 'palavra_chave', '{"palavras": ["menu"]}')`, [org, f.id])
    const textos = () => s.pedidos.filter(p => p.rota.startsWith('/message/sendText')).map(p => p.corpo.text)
    const n0 = textos().length
    await receber(msg(inst, 'VELHA', { conversation: 'menu' }, {}, { messageTimestamp: agora() - 3600 }))
    assert.equal(textos().length, n0, 'mensagem de uma hora atrás não acorda o robô')
    await receber(msg(inst, 'NOVA', { conversation: 'menu' }))
    assert.equal(textos().at(-1), 'Como ajudo?\n\n1. Preço\n2. Horário')
    await receber(msg(inst, 'OPCAO', { conversation: '2' }))
    assert.equal(textos().at(-1), 'Das 9 às 18')
    await sql(`INSERT INTO crm.messages (workspace_id, conversation_id, direction, kind, body, status) SELECT $1, $2, 'saida', 'texto', 'x', 'enviada' FROM generate_series(1, $3)`, [org, conv, LIMITE_AUTOMATICO.conversaPorHora])
    await assert.rejects(deliver(db.service, await loadTarget(db.service, conv), { texto: 'robô' }, { send: s.send }), /proteger o número/)
    assert.equal((await A.reply(dono, conv, 'Gente responde', deps)).status, 'enviada', 'o limite é só do robô')
    console.log('PASS automações respondem com opções numeradas, dentro do limite, e não respondem atrasado')

    // Disparo e modelo: bloqueados.
    const [t] = await sql(`INSERT INTO crm.wa_templates (workspace_id, channel_id, name, language, category, body, status) VALUES ($1, $2, 'promo', 'pt_BR', 'MARKETING', 'Oi', 'rascunho') RETURNING *`, [org, c.id])
    await assert.rejects(B.submitTemplateFor(dono, t.id, db, { service: db.service, send: s.send }), /conexão oficial/)
    assert.deepEqual(await B.syncTemplatesFor(dono, c.id, db, { service: db.service, send: s.send }), { atualizados: 0 })
    const nPed = s.pedidos.length
    await assert.rejects(B.sendWhatsApp({ service: db.service, send: s.send }, { workspace_id: org, channel_id: c.id }, t, { id: ms[0].contact_id } as never), /conexão oficial/)
    assert.equal(s.pedidos.length, nPed)
    console.log('PASS campanhas e modelos não saem por número de QR Code')

    // Queda: vira erro, avisa no sino, religa pelo código; desligar e excluir saem do servidor.
    i.estado = 'close'
    await receber({ event: 'connection.update', instance: inst, data: { state: 'close', statusReason: 401 } })
    linha = await canal(c.id)
    assert.deepEqual([linha.status, linha.last_error], ['erro', Q.CAIU])
    assert.equal((await avisarCanaisParados(db.service)).avisos, 1)
    assert.equal((await avisarCanaisParados(db.service)).avisos, 0, 'a mesma queda avisa uma vez')
    assert.equal((await Q.lerQr(dono, c.id, true, deps)).qr, PNG)
    i.estado = 'open'; await Q.lerQr(dono, c.id, false, deps)
    // O aviso se perdeu: a conferência do relógio descobre. Servidor fora do ar não derruba ninguém.
    s.cair(true); await Q.conferirConexoes(db.service, s.send); assert.equal((await canal(c.id)).status, 'conectado'); s.cair(false)
    i.estado = 'close'; await Q.conferirConexoes(db.service, s.send)
    assert.equal((await canal(c.id)).status, 'erro')
    assert.equal((await avisarCanaisParados(db.service)).avisos, 1, 'nova queda no mesmo dia avisa de novo')
    assert.deepEqual(await A.setChannelState(dono, c.id, 'desconectar', deps), { status: 'desconectado', aviso: null })
    assert.equal(s.instancias.has(inst), false)
    assert.deepEqual(await ingest(lerAviso(msg(inst, 'DEPOIS', { conversation: 'x' })) as never, { service: db.service }), { messages: 0, statuses: 0, ignored: 1 })
    await receber({ event: 'connection.update', instance: inst, data: { state: 'open' } })
    assert.equal((await canal(c.id)).status, 'desconectado', 'desligado pela pessoa não volta sozinho')
    assert.equal((await Q.lerQr(dono, c.id, true, deps)).situacao, 'conectando')
    assert.equal((await mensagens()).length > 5, true, 'o histórico fica no mesmo canal')
    s.cair(true)
    assert.match((await A.deleteChannel(dono, c.id, deps)).aviso ?? '', /Aparelhos conectados/)
    assert.equal(await canal(c.id), undefined)
    console.log('PASS queda avisa no sino e religa pelo código; desligar e excluir saem do WhatsApp')
  } finally {
    if (!sino) await sql('DROP TABLE notas.notificacoes')
    for (const t of ['flows', 'channels', 'contacts']) await sql(`DELETE FROM crm.${t} WHERE workspace_id = ANY($1)`, [[org, outra]])
    await sql('DELETE FROM shared.usuarios_empresas WHERE empresa_id = ANY($1)', [ids]); await sql('DELETE FROM shared.empresas WHERE id = ANY($1)', [ids]); await sql('DELETE FROM shared.usuarios WHERE id = ANY($1)', [ids])
    await pool.end()
  }
}

async function main() {
  await puro()
  if (process.env.INBOX_TEST_DB_URL) await banco(process.env.INBOX_TEST_DB_URL)
  else console.log('SKIP banco (defina INBOX_TEST_DB_URL)')
}
main().catch(error => { console.error(error); process.exit(1) })
