// Teste das telas do ERP num navegador de verdade: menu, busca, relatórios e os formulários principais, clicando
// como uma pessoa. As telas são as reais (tests/erp/telas-ui-build.mjs); o servidor é o do ERP em modo de teste,
// com banco em memória e dados fictícios (tests/erp/api-http-smoke.mjs --serve-ui). Cada roteiro confere o que a
// tela salvou pela API. Capturas em .cache/erp-ui/telas/.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'

// Playwright do ambiente (com o navegador já instalado) ou o playwright-core do projeto com um Chromium indicado.
const require = createRequire(import.meta.url)
let chromium, launchOptions = {}
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); launchOptions = { executablePath: process.env.ERP_UI_CHROMIUM || '/opt/pw-browsers/chromium' } }
const root = resolve('.'), shots = resolve('.cache/erp-ui/telas')
mkdirSync(shots, { recursive: true })
execFileSync(process.execPath, ['tests/erp/telas-ui-build.mjs'], { cwd: root, stdio: 'inherit' })

const env = { ...process.env }; for (const k of ['PGHOST', 'INBOX_TEST_DB_URL', 'WORKSPACE_TEST_DB_URL']) delete env[k]
const server = spawn(process.execPath, ['tests/erp/api-http-smoke.mjs', '--serve-ui'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
const base = await new Promise((done, fail) => {
  const timer = setTimeout(() => fail(new Error('O servidor de teste não subiu.')), 90000)
  createInterface({ input: server.stdout }).on('line', line => { try { const d = JSON.parse(line); if (d.uiFixture) { clearTimeout(timer); done(d.uiFixture) } } catch { /* outras linhas */ } })
  server.once('exit', code => fail(new Error('O servidor de teste saiu com ' + code)))
})
const api = async (path, init) => { const r = await fetch(base + path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } }); return { status: r.status, data: await r.json().catch(() => null) } }

const browser = await chromium.launch(launchOptions)
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
const page = await context.newPage()
const problemas = []
page.on('pageerror', e => problemas.push('Erro na tela: ' + e.message))
page.on('response', r => { if (r.status() >= 500) problemas.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`) })
const results = []
async function check(name, fn) {
  if (process.env.ERP_UI_SO && !name.includes(process.env.ERP_UI_SO)) return
  const antes = problemas.length
  try {
    await fn()
    assert.deepEqual(problemas.slice(antes), [], 'erros na tela ou no servidor')
    results.push({ name, ok: true }); console.log('Passou: ' + name)
  } catch (error) {
    results.push({ name, ok: false, error: error.message.split('\n').slice(0, 4).join(' ') }); console.log('FALHOU: ' + name + '\n  ' + error.message.split('\n').slice(0, 4).join('\n  '))
  } finally { await page.screenshot({ path: resolve(shots, name.slice(0, 40).replace(/[^\w]+/g, '-') + '.png') }).catch(() => {}) }
}
const abrir = async path => { await page.goto(base + path); await page.waitForLoadState('networkidle') }
const menu = page.getByRole('navigation', { name: 'Menu do Otto' })
const itemMenu = nome => menu.locator('li').getByRole('button', { name: nome, exact: typeof nome === 'string' })
const escolher = async (campo, busca, opcao) => { await campo.click(); await campo.fill(busca); await page.getByRole('button', { name: opcao }).first().click() }
const salvar = () => page.getByRole('button', { name: 'Salvar', exact: true }).click()
const novo = async opcao => { await menu.getByRole('button', { name: 'Novo' }).click(); await page.getByRole('menuitem', { name: opcao }).click() }

try {
  await check('Menu: grupos na ordem, Ajustes recolhido, abrir e lembrar, recolher um grupo', async () => {
    await abrir('/erp')
    const titulos = await menu.locator('[role=group]').evaluateAll(gs => gs.map(g => g.getAttribute('aria-label')).filter(Boolean))
    assert.deepEqual(titulos, ['Vendas', 'Financeiro', 'Compras', 'Estoque', 'Relatórios', 'Cadastros', 'Ajustes do ERP'])
    assert.equal(await itemMenu('Centros de custo').count(), 0, 'Ajustes do ERP começa recolhido')
    await menu.getByRole('button', { name: 'Ajustes do ERP' }).click()
    await itemMenu('Centros de custo').waitFor()
    await page.reload(); await page.waitForLoadState('networkidle')
    assert.equal(await itemMenu('Centros de custo').count(), 1, 'a escolha fica guardada')
    await menu.getByRole('button', { name: 'Vendas', exact: true }).click()
    assert.equal(await itemMenu('Contratos').count(), 0, 'Vendas recolhido')
    await menu.getByRole('button', { name: 'Vendas', exact: true }).click()
    await itemMenu('Contratos').waitFor()
    // O grupo da página atual não recolhe.
    await itemMenu('Contratos').click(); await page.waitForLoadState('networkidle')
    assert.equal(await menu.getByRole('button', { name: 'Vendas', exact: true }).isDisabled(), true)
    assert.equal(await itemMenu('Contratos').getAttribute('aria-current'), 'page')
  })

  await check('Busca do menu (Ctrl+K) acha uma aba e abre a tela certa', async () => {
    await abrir('/erp')
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder('Pesquisar páginas e recursos…').fill('concilia')
    await page.getByRole('button', { name: /Conciliação bancária/ }).click()
    await page.waitForURL('**/erp/financeiro/conciliacao-bancaria')
    await page.waitForLoadState('networkidle')
    assert.equal(await itemMenu('Contas bancárias').getAttribute('aria-current'), 'page', 'o item que agrupa a aba fica marcado')
  })

  await check('Relatórios: página com os cartões; o cartão abre o relatório', async () => {
    await abrir('/erp')
    await itemMenu('Relatórios').click()
    await page.waitForURL('**/erp/relatorios')
    for (const nome of ['DRE', 'Fluxo de caixa', 'Contas em atraso', 'Margem']) await page.getByRole('link', { name: new RegExp('^' + nome) }).first().waitFor()
    await page.getByRole('link', { name: /^DRE/ }).first().click()
    await page.waitForURL('**/erp/relatorios/dre')
  })

  await check('Nova venda pelo botão Novo: cliente, produto, quantidade, desconto "1,50", salvar → venda confirmada de R$ 58,50', async () => {
    await abrir('/erp')
    await novo('Nova venda')
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
    await page.locator('select').filter({ hasText: 'Receita A' }).first().selectOption({ label: 'Receita A' })
    await escolher(page.getByPlaceholder('Selecione ou crie um novo item'), 'Produto', /Produto A/)
    await page.locator('tbody input[type=number]').first().fill('3')
    await page.getByText('R$ 60,00').first().waitFor()
    assert.ok(!(await page.getByLabel('Valor unitário').inputValue()).includes('.'), 'valor com vírgula, não ponto')
    // Desconto digitado no formato brasileiro.
    await page.getByLabel('Desconto da venda').fill('1,50')
    await page.getByText('R$ 58,50').first().waitFor()
    await salvar()
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor({ state: 'detached' })
    const vendas = (await api('/api/erp/vendas?pageSize=10')).data.records
    const venda = vendas.find(v => Number(v.total ?? v.valor) === 58.5)
    assert.ok(venda, JSON.stringify(vendas))
    assert.equal(venda.status ?? venda.situacao, 'confirmada')
    await page.getByText(venda.numero).first().waitFor()
  })

  await check('Nova despesa pelo botão Novo: valor com vírgula e milhar, salvar → conta a pagar de R$ 1.234,56 e contador do menu', async () => {
    await abrir('/erp')
    await novo('Nova despesa')
    await page.getByRole('heading', { name: 'Nova despesa' }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
    await page.getByLabel('Descrição').fill('Aluguel pela tela')
    await page.getByPlaceholder('0,00').fill('1.234,56')
    await page.locator('select').filter({ hasText: 'Despesa A' }).first().selectOption({ label: 'Despesa A' })
    await salvar()
    await page.getByRole('heading', { name: 'Nova despesa' }).waitFor({ state: 'detached' })
    const lista = (await api('/api/erp/contas-a-pagar?pageSize=50&query=Aluguel pela tela')).data.records
    assert.ok(lista.some(r => Number(r.valor) === 1234.56), JSON.stringify(lista).slice(0, 400))
    // Vence hoje: entra no contador de Contas a pagar.
    await abrir('/erp/financeiro/contas-a-pagar')
    const contador = itemMenu(/Contas a pagar/).locator('em')
    await contador.waitFor()
    assert.ok(Number(await contador.innerText()) >= 1)
  })

  await check('Novo cliente com endereço e e-mails de cobrança: salva nas tabelas de contatos e endereços', async () => {
    await abrir('/erp')
    await novo('Novo cliente')
    await page.getByRole('heading', { name: 'Novo cliente' }).waitFor()
    await page.getByLabel('Tipo de pessoa').selectOption('PF')
    await page.getByRole('textbox', { name: /^CPF/ }).fill('529.982.247-25')
    await page.getByLabel('Nome ou razão social').fill('Cliente pela Tela')
    await page.getByLabel('E-mail', { exact: true }).fill('cliente.tela@example.invalid')
    await page.getByLabel('Telefone comercial').fill('(11) 3333-4444')
    await page.getByLabel('E-mails de cobrança').fill('financeiro@example.invalid, contas@example.invalid')
    await page.getByLabel('CEP').fill('01310-100')
    await page.getByLabel('Endereço').fill('Avenida Paulista')
    await page.getByLabel('Número').fill('1000')
    await page.getByLabel('Cidade').fill('São Paulo')
    await page.getByLabel('Estado (UF)').fill('SP')
    await salvar()
    await page.getByRole('heading', { name: 'Novo cliente' }).waitFor({ state: 'detached' })
    const [cliente] = (await api('/api/erp/clientes?pageSize=5&query=Cliente pela Tela')).data.records
    assert.ok(cliente, 'cliente criado')
    const ficha = (await api('/api/erp/clientes/' + cliente.id)).data.record
    assert.deepEqual([ficha.cidade, ficha.uf, ficha.email], ['São Paulo', 'SP', 'cliente.tela@example.invalid'])
    const enderecos = JSON.parse(ficha.enderecos_json || '[]'), contatos = JSON.parse(ficha.contatos_json || '[]')
    assert.ok(enderecos.some(e => e.logradouro === 'Avenida Paulista' && e.cep === '01310-100'), JSON.stringify(enderecos))
    assert.ok(contatos.filter(c => c.finalidades?.includes('financeiro')).length === 2, JSON.stringify(contatos))
  })

  await check('Movimentação de estoque em 2 etapas: entrada de 5 a R$ 8 no Local A', async () => {
    const saldo = async () => (await api('/api/erp/operacoes/posicao-estoque?query=Produto A')).data.records.find(r => String(r.id) === '101')
    const antes = Number((await saldo()).quantidade_fisica ?? (await saldo()).fisico)
    await abrir('/erp/estoque/movimentacoes')
    await page.getByRole('button', { name: 'Nova movimentação' }).first().click()
    await page.getByRole('heading', { name: 'Nova movimentação de estoque' }).waitFor()
    await page.getByText('Hoje,').waitFor()
    const local = page.getByLabel('Local de estoque')
    await local.locator('option', { hasText: 'Local A' }).first().waitFor({ state: 'attached' })
    await local.selectOption(await local.locator('option', { hasText: 'Local A' }).first().getAttribute('value'))
    await page.getByRole('button', { name: 'Próximo' }).click()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    await page.getByLabel('Quantidade 1').fill('5')
    await page.getByLabel('Custo 1').fill('8')
    await salvar()
    await page.getByRole('heading', { name: 'Nova movimentação de estoque' }).waitFor({ state: 'detached' })
    const depois = await saldo()
    assert.equal(Number(depois.quantidade_fisica ?? depois.fisico), antes + 5, JSON.stringify(depois))
  })

  await check('Nova conta financeira: escolhe o tipo primeiro; os campos mudam com o tipo; salva', async () => {
    await abrir('/erp/financeiro/contas-financeiras')
    await page.getByRole('button', { name: 'Nova conta financeira' }).first().click()
    await page.getByText('Que tipo de conta você quer cadastrar?').waitFor()
    await page.getByRole('button', { name: /Conta corrente ou poupança/ }).click()
    await page.getByLabel('Agência').waitFor()
    await page.getByRole('button', { name: /Trocar tipo de conta/ }).click()
    await page.getByRole('button', { name: /Caixinha/ }).click()
    assert.equal(await page.getByLabel('Agência').count(), 0, 'caixinha não pede agência')
    await page.getByRole('textbox', { name: /^Nome da conta/ }).fill('Caixa da loja pela tela')
    await salvar()
    await page.getByText('Que tipo de conta').waitFor({ state: 'detached' })
    const contas = (await api('/api/erp/contas-financeiras?pageSize=50&query=Caixa da loja pela tela')).data.records
    assert.ok(contas.some(c => c.tipo === 'caixa'), JSON.stringify(contas))
  })

  await check('Inventário: salvar para depois aparece "Em contagem" e Continuar contagem reabre com o produto', async () => {
    await abrir('/erp/estoque/inventarios')
    await page.getByRole('button', { name: 'Nova contagem' }).first().click()
    await escolher(page.getByPlaceholder('Buscar e selecionar'), 'Local', /Local A/)
    await page.getByLabel(/Motivo/).fill('Contagem pela tela')
    await escolher(page.getByPlaceholder('Buscar por nome ou código').last(), 'Produto', /Produto A/)
    await page.getByRole('button', { name: 'Salvar para depois' }).click()
    await page.getByText('Contagem salva').waitFor()
    await page.getByText('Em contagem').first().waitFor()
    await page.screenshot({ path: resolve(shots, 'inventario-lista.png') })
    await page.getByRole('row', { name: /Em contagem/ }).getByRole('button', { name: 'Ações' }).click()
    await page.screenshot({ path: resolve(shots, 'inventario-acoes.png') })
    await page.getByRole('menuitem', { name: 'Continuar contagem' }).click()
    await page.getByRole('button', { name: 'Salvar para depois' }).waitFor()
    const valores = await page.getByRole('dialog').locator('input').evaluateAll(inputs => inputs.map(i => i.value || i.placeholder))
    assert.ok(valores.some(v => v.includes('Produto A')), 'o produto da contagem voltou: ' + JSON.stringify(valores))
    assert.ok(valores.includes('Contagem pela tela'), 'o motivo voltou')
  })
} finally {
  await browser.close(); server.kill('SIGTERM')
}
const falhas = results.filter(r => !r.ok)
console.log(JSON.stringify({ status: falhas.length ? 'failed' : 'passed', checks: results.length, falhas: falhas.map(f => f.name), capturas: '.cache/erp-ui/telas' }))
process.exit(falhas.length ? 1 : 0)
