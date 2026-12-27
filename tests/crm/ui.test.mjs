// Roteiro de tela do CRM: empresas, ficha do contato (dados, campos, linha do tempo, negócios, atividades) e a agenda.
// Roda com tests/crm/ui.sh (Next em modo de teste com a pessoa fixa e um banco de testes novo).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import pg from 'pg'
import { navegadorFalso } from './navegador-falso.mjs'

const require = createRequire(import.meta.url)
let chromium, executablePath
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); executablePath = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }
const BASE = process.env.CRM_UI_URL ?? 'http://localhost:3110'
const FOTOS = process.env.CRM_UI_FOTOS
let browser, page
const api = async (metodo, caminho, corpo) => {
  const r = await fetch(`${BASE}/api/crm/v1${caminho}`, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined })
  const d = await r.json(); if (!r.ok) throw new Error(`${metodo} ${caminho}: ${d.erro}`); return d
}
const foto = async nome => { if (FOTOS) await page.screenshot({ path: `${FOTOS}/${nome}.png`, fullPage: true }) }
const semRolagemLateral = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'sem rolagem lateral')

let contato, empresa
before(async () => {
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), proxy: { server: process.env.HTTPS_PROXY || 'direct://', bypass: '<-loopback>,localhost,127.0.0.1' } })
  page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  page.setDefaultTimeout(60000)
  await api('POST', '/funis', { nome: 'Vendas' })
  await api('PUT', '/campos', { entidade: 'contato', nome: 'Plano', tipo: 'opcao', opcoes: ['Básico', 'Pro'] })
  empresa = (await api('POST', '/empresas', { nome: 'Padaria Sol', setor: 'Varejo', cidade: 'Campinas', uf: 'SP' })).empresa_id
  contato = (await api('POST', '/contatos', { nome: 'Ana Souza', telefone: '11 98888-7777', email: 'ana@sol.com', empresa_id: empresa, cargo: 'Compras', campos: { Plano: 'Pro' } })).contato_id
})
after(async () => { await browser?.close() })

test('empresas: a lista mostra a empresa e a ficha edita os dados', async () => {
  await page.goto(`${BASE}/crm/empresas`)
  await page.getByRole('link', { name: 'Padaria Sol' }).click()
  await page.waitForURL(/\/crm\/empresas\//)
  await page.getByRole('link', { name: 'Ana Souza' }).waitFor()
  await page.getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Site').fill('padariasol.com.br')
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('Salvo.').waitFor()
  assert.equal((await api('GET', `/empresas/${empresa}`)).dominio, 'padariasol.com.br')
  await foto('empresa')
})

test('ficha do contato: dados, campo personalizado, edição, linha do tempo, negócio e atividade', async () => {
  await page.goto(`${BASE}/crm/contatos/${contato}`)
  await page.getByRole('heading', { name: 'Ana Souza' }).waitFor()
  await page.getByText('Pro', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Cargo').fill('Gerente de compras')
  await page.getByLabel('Fase').selectOption('oportunidade')
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('Salvo.').waitFor()
  const f = await api('GET', `/contatos/${contato}`)
  assert.deepEqual([f.cargo, f.ciclo], ['Gerente de compras', 'oportunidade'])
  await page.getByText('Contato criado').waitFor()
  await page.getByRole('tab', { name: /Negócios/ }).click()
  await page.getByLabel('Título do negócio').fill('Forno novo')
  await page.getByLabel('Valor').fill('4.800')
  await page.getByRole('button', { name: 'Criar' }).click()
  await page.getByText('Forno novo').waitFor()
  await page.getByRole('tab', { name: 'Atividades' }).click()
  await page.getByLabel('O que fazer').fill('Ligar para apresentar a proposta')
  await page.getByLabel('Quando').fill(new Date(Date.now() + 86400_000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16))
  await page.getByRole('button', { name: 'Agendar' }).click()
  await page.getByText('Ligar para apresentar a proposta').waitFor()
  await page.getByRole('tab', { name: 'Linha do tempo' }).click()
  await page.getByText('Forno novo').first().waitFor()
  await foto('contato')
})

test('atividades: a lista de pendentes e a agenda da semana mostram o que foi agendado', async () => {
  await page.goto(`${BASE}/crm/atividades`)
  await page.getByLabel('Filtrar por responsável').selectOption('')
  await page.getByRole('button', { name: 'Todas pendentes' }).click()
  await page.getByText('Ligar para apresentar a proposta').waitFor()
  await page.getByRole('tab', { name: 'Agenda' }).click()
  // Agendada para amanhã: num domingo, amanhã já é a semana seguinte.
  if (new Date().getDay() === 0) await page.getByRole('button', { name: 'Próxima semana' }).click()
  await page.getByText(/Ligar para apresentar a proposta/).waitFor()
  await foto('agenda')
})

test('lista de contatos: filtro, seleção e etiqueta em massa, visão salva', async () => {
  await page.setViewportSize({ width: 1360, height: 900 })
  for (const n of ['Bruno Lima', 'Carla Dias', 'Davi Reis']) await api('POST', '/contatos', { nome: n, email: n.split(' ')[0].toLowerCase() + '@x.com', ciclo: 'lead' })
  await page.goto(`${BASE}/crm/contatos`)
  await page.getByRole('link', { name: 'Carla Dias' }).waitFor()
  await page.getByLabel('Buscar contatos').fill('carla')
  await page.waitForFunction(() => !document.body.innerText.includes('Bruno Lima'))
  await page.getByLabel('Buscar contatos').fill('')
  await page.getByRole('link', { name: 'Bruno Lima' }).waitFor()
  await page.getByLabel('Selecionar Bruno Lima').check()
  await page.getByLabel('Selecionar Davi Reis').check()
  await page.getByText('2 selecionado(s)').waitFor()
  page.once('dialog', d => d.accept('Evento'))
  await page.getByRole('button', { name: 'Etiquetar' }).click()
  await page.getByText('2 contato(s) atualizado(s).').waitFor()
  await page.getByLabel('Etiqueta', { exact: true }).selectOption('Evento')
  await page.getByRole('link', { name: 'Carla Dias' }).waitFor({ state: 'detached' })
  await page.getByRole('link', { name: 'Davi Reis' }).waitFor()
  const respostas = ['Do evento', null] // nome da visão; "para toda a equipe?" → não
  const responder = d => { const r = respostas.shift(); void (r === null ? d.dismiss() : d.accept(r)); if (!respostas.length) page.off('dialog', responder) }
  page.on('dialog', responder)
  await page.getByRole('button', { name: 'Salvar visão' }).click()
  await page.getByText('Visão salva.').waitFor()
  assert.equal((await api('GET', '/visoes?entidade=contatos')).visoes[0].nome, 'Do evento')
  await foto('contatos')
})

test('funil: cartão com "sem próxima atividade", painel salva valor, arrastar muda de etapa e o parado aparece', async () => {
  const n = await api('POST', '/negocios', { titulo: 'Plano anual', contato_id: contato, valor: 1200 })
  await page.goto(`${BASE}/crm/negocios`)
  const cartao = page.getByRole('listitem').filter({ hasText: 'Plano anual' })
  await cartao.getByText('sem próxima atividade').waitFor()
  await cartao.click()
  const painel = page.getByRole('complementary', { name: 'Negócio' })
  await painel.getByLabel('Valor (R$)').fill('1500')
  await painel.getByRole('button', { name: 'Salvar', exact: true }).click()
  await painel.getByText('Salvo.').waitFor()
  assert.equal((await api('GET', `/negocios/${n.negocio_id}`)).valor, 1500)
  await painel.getByLabel('O que fazer').fill('Enviar proposta')
  await painel.getByRole('button', { name: 'Agendar' }).click()
  await cartao.getByText('sem próxima atividade').waitFor({ state: 'detached' })
  const destino = page.getByRole('region', { name: 'Ganho' })
  await cartao.dragTo(destino)
  await page.waitForFunction(async id => (await (await fetch(`/api/crm/v1/negocios/${id}`)).json()).situacao === 'ganho', n.negocio_id)
  await foto('funil')
})

test('configurações e relatórios: regra automática, formulário de captura e metas; formulário público vira contato e negócio', async () => {
  await page.goto(`${BASE}/crm/configuracoes`)
  await page.getByText('Avançado', { exact: true }).click()
  await page.getByRole('button', { name: 'Nova regra' }).click()
  await page.getByLabel('Quando', { exact: true }).selectOption('ganho')
  await page.getByRole('button', { name: 'Salvar regra' }).click()
  await page.getByText(/Regra salva/).waitFor()
  await page.getByRole('button', { name: 'Novo formulário' }).click()
  await page.getByLabel('Nome do formulário').fill('Site')
  await page.getByLabel('Abrir negócio no funil').selectOption({ label: 'Negócio em Vendas' })
  await page.getByRole('button', { name: 'Criar formulário' }).click()
  await page.getByText(/Formulário criado/).waitFor()
  await foto('configuracoes')
  const link = (await api('GET', '/formularios')).formularios[0].link
  await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE) + '?utm_source=instagram')
  await page.getByLabel('Nome *').fill('Elisa Prado')
  await page.getByLabel('E-mail *').fill('elisa@x.com')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await page.getByRole('status').waitFor()
  const k = (await api('GET', '/contatos?busca=elisa')).contatos[0]
  assert.equal(k.origem, 'Formulário: Site · instagram')
  assert.equal((await api('GET', `/negocios?contato_id=${k.id}`)).total, 1)
  await page.goto(`${BASE}/crm/relatorios`)
  page.once('dialog', d => d.accept('10000'))
  await page.getByRole('button', { name: 'Meta da empresa' }).click()
  await page.getByText(/de R\$\s?10\.000/).waitFor()
  await page.getByText('Conversão por etapa', { exact: false }).waitFor()
  await foto('relatorios')
  // Painel do vendedor (veio do ERP para o CRM): o mês da pessoa no CRM, com a meta; o ERP aparece ou explica a falta de acesso.
  await page.goto(`${BASE}/crm/painel-vendedor`)
  await page.getByRole('heading', { name: 'Painel do vendedor' }).waitFor()
  await page.getByText('Negócios no CRM').waitFor()
  await page.getByText('Vendas no ERP').waitFor()
  await page.getByText('Ganho no mês').waitFor()
  await foto('painel-vendedor')
})

test('celular: ficha do contato e empresas cabem na tela, sem rolagem lateral', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/crm/contatos/${contato}`)
  await page.getByRole('heading', { name: 'Ana Souza' }).waitFor()
  await semRolagemLateral()
  await foto('contato-celular')
  await page.goto(`${BASE}/crm/empresas`)
  await page.getByRole('link', { name: 'Padaria Sol' }).waitFor()
  await semRolagemLateral()
})

test('um produto só: o menu do CRM leva a conversas, contatos, vendas, automações, relatórios e configurações', async () => {
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.goto(`${BASE}/atendimento`)
  const menu = page.getByRole('navigation', { name: 'Menu do Otto' })
  const item = nome => menu.getByRole('button', { name: nome, exact: true })
  await item('Conversas').waitFor()
  for (const antiga of ['Atendimento', 'Automações']) assert.equal(await menu.getByRole('tab', { name: antiga }).count(), 0, `sem a aba ${antiga}`)
  assert.equal(await menu.getByRole('tab', { name: 'CRM' }).getAttribute('aria-selected'), 'true')
  await foto('menu-conversas')
  // A moldura é a mesma nos três endereços: o menu não é recriado ao navegar.
  await menu.evaluate(n => { n.dataset.mesmo = 'sim' })
  for (const [nome, endereco, sub] of [['Contatos', '/crm/contatos', 'Empresas'], ['Vendas', '/crm/negocios', 'Atividades'], ['Automações', '/automacoes/jornadas', 'Públicos'], ['Relatórios', '/crm/relatorios'], ['Configurações', '/crm/configuracoes', 'Canais'], ['Conversas', '/atendimento']]) {
    await item(nome).click()
    await page.waitForURL(`${BASE}${endereco}`)
    assert.equal(await item(nome).getAttribute('aria-current'), 'page', nome)
    if (sub) await item(sub).waitFor()
    await foto(`menu-${nome}`)
  }
  assert.equal(await menu.getAttribute('data-mesmo'), 'sim', 'o menu continua o mesmo')
})

test('sino: o lembrete aparece no menu, abre a tela certa e fica lido', async () => {
  const banco = new pg.Client({ connectionString: process.env.CRM_UI_BANCO }); await banco.connect()
  try {
    for (const [texto, link, chave] of [['Reunião às 15:00: Demo (Ana Souza)', `/crm/contatos/${contato}`, 'ui-1'], ['O canal "Loja" parou de receber', '/atendimento/canais', 'ui-2']])
      await banco.query("INSERT INTO crm.notifications (workspace_id, user_id, text, link, key) VALUES ('org_ui', 'ana_ui', $1, $2, $3)", [texto, link, chave])
    await page.goto(`${BASE}/crm/atividades`)
    await page.getByRole('button', { name: 'Avisos (2 não lidos)' }).click()
    await page.getByText('O canal "Loja" parou de receber').waitFor()
    await foto('sino')
    await page.getByRole('button', { name: /Demo \(Ana Souza\)/ }).click()
    await page.waitForURL(`${BASE}/crm/contatos/${contato}`)
    await page.getByRole('button', { name: 'Avisos (1 não lido)' }).click()
    await page.getByRole('button', { name: 'Marcar tudo como lido' }).click()
    await page.getByRole('button', { name: 'Avisos', exact: true }).waitFor()
    assert.equal((await banco.query("SELECT count(*)::int AS n FROM crm.notifications WHERE user_id = 'ana_ui' AND read_at IS NULL")).rows[0].n, 0)
    await page.keyboard.press('Escape')
  } finally { await banco.end() }
})

test('configurações: endereço antigo leva para a tela única, com o avançado fechado', async () => {
  await page.goto(`${BASE}/atendimento/configuracoes`)
  await page.waitForURL(`${BASE}/crm/configuracoes`)
  const pontuacao = page.getByRole('heading', { name: 'Pontuação de contatos' })
  await page.getByText('Avançado', { exact: true }).waitFor()
  assert.equal(await pontuacao.isVisible(), false)
  await page.getByText('Avançado', { exact: true }).click()
  await pontuacao.waitFor()
})

/** Evolution de mentira: devolve um QR Code e, quando o "celular lê", avisa o Otto como a de verdade. */
function evolutionFalsa(qr) {
  const estado = { canal: null, conexao: 'close', enviados: [] }
  const servidor = createServer(async (req, res) => {
    let texto = ''; for await (const p of req) texto += p
    const corpo = texto ? JSON.parse(texto) : {}, json = d => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    if (req.url === '/instance/create') { estado.canal = corpo; estado.conexao = 'connecting'; return json({ hash: corpo.token, qrcode: { base64: qr } }) }
    if (req.url.startsWith('/instance/connectionState/')) return json({ instance: { state: estado.conexao } })
    if (req.url.startsWith('/instance/connect/')) return json({ base64: qr })
    if (req.url.startsWith('/message/sendText/')) { estado.enviados.push(corpo.text); return json({ key: { id: 'ENV' + estado.enviados.length } }) }
    json({ status: 'SUCCESS' })
  })
  const avisar = async (event, data, headers = estado.canal.webhook.headers) => (await fetch(estado.canal.webhook.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ event, instance: estado.canal.instanceName, data }) })).status
  return { estado, servidor, avisar }
}

test('canais: conectar por QR Code pede o aceite, conecta, recebe e responde', async () => {
  const falsa = evolutionFalsa(await require('qrcode').toDataURL('codigo-de-teste-do-otto', { width: 512, margin: 1 }))
  await new Promise(ok => falsa.servidor.listen(Number(process.env.CRM_UI_EVOLUTION ?? 3111), '127.0.0.1', ok))
  const banco = new pg.Pool({ connectionString: process.env.CRM_UI_BANCO, max: 2 }), anterior = page
  const contexto = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'pt-BR' })
  await navegadorFalso(contexto, async q => (await banco.query(q)).rows)
  page = await contexto.newPage(); page.setDefaultTimeout(15000)
  try {
    await page.goto(`${BASE}/atendimento/canais`)
    await page.getByRole('button', { name: 'Conectar por QR Code' }).click()
    const mostrar = page.getByRole('button', { name: 'Mostrar QR Code' })
    assert.equal(await mostrar.isDisabled(), true, 'sem aceitar o risco não conecta')
    await page.getByPlaceholder('Atendimento', { exact: true }).fill('Loja')
    await page.getByLabel(/Entendi que o número pode ser bloqueado/).check()
    await foto('qr-aviso')
    await mostrar.click()
    const janela = page.getByRole('dialog', { name: 'Leia o código com o celular' })
    await janela.getByAltText('QR Code para conectar o WhatsApp').waitFor()
    await foto('qr-codigo')
    await page.setViewportSize({ width: 390, height: 844 }); await semRolagemLateral(); await foto('qr-celular'); await page.setViewportSize({ width: 1360, height: 900 })
    falsa.estado.conexao = 'open'
    assert.equal(await falsa.avisar('connection.update', { state: 'open', wuid: '5511977776666@s.whatsapp.net' }, { 'x-otto-assinatura': 'errada' }), 401)
    assert.equal(await falsa.avisar('connection.update', { state: 'open', wuid: '5511977776666@s.whatsapp.net' }), 200)
    await janela.waitFor({ state: 'detached' })
    await page.getByText('WhatsApp por QR Code · +55 11 97777-6666').waitFor()
    await foto('qr-conectado')
    const tresDias = Math.floor(Date.now() / 1000) - 3 * 86400
    assert.equal(await falsa.avisar('messages.upsert', { key: { remoteJid: '5511955554444@s.whatsapp.net', fromMe: false, id: 'UI1' }, pushName: 'Carla Dias', message: { conversation: 'Vocês abrem sábado?' }, messageTimestamp: tresDias }), 200)
    let conversa
    for (let i = 0; i < 20 && !conversa; i++) { conversa = (await api('GET', '/conversas')).conversas.find(c => c.contato === 'Carla Dias'); if (!conversa) await new Promise(r => setTimeout(r, 500)) }
    assert.equal(conversa.pode_responder, true, 'por QR Code não há janela de 24 horas')
    await page.goto(`${BASE}/atendimento?c=${conversa.id}`)
    await page.getByRole('button', { name: /Responder Carla/ }).first().click()
    await page.getByPlaceholder(/Responder Carla/).fill('Abrimos, das 9 às 13.')
    await foto('qr-conversa')
    await page.keyboard.press('Enter')
    for (let i = 0; i < 20 && !falsa.estado.enviados.length; i++) await new Promise(r => setTimeout(r, 500))
    assert.deepEqual(falsa.estado.enviados, ['Abrimos, das 9 às 13.'])
  } catch (erro) { await foto('qr-falha'); throw erro } finally { page = anterior; await contexto.close(); await banco.end(); falsa.servidor.closeAllConnections(); falsa.servidor.close() }
})
