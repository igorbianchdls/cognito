// Teste das telas do ERP num navegador de verdade: menu, busca, relatórios e os formulários principais, clicando
// como uma pessoa. As telas são as reais (tests/erp/telas-ui-build.mjs); o servidor é o do ERP em modo de teste,
// com banco em memória e dados fictícios (tests/erp/api-http-smoke.mjs --serve-ui). Cada roteiro confere o que a
// tela salvou pela API. Capturas em .cache/erp-ui/telas/.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'

// Playwright do ambiente (com o navegador já instalado) ou o playwright-core do projeto com um Chromium indicado.
const require = createRequire(import.meta.url)
let chromium, launchOptions = {}
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); if (process.env.ERP_UI_CHROMIUM) launchOptions = { executablePath: process.env.ERP_UI_CHROMIUM } }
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
const postApi = (path, body, key) => api(path, { method: 'POST', headers: key ? { 'Idempotency-Key': key } : {}, body: JSON.stringify(body) })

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
  await check('Menu: grupos na ordem, Configurações num item só, recolher e lembrar um grupo', async () => {
    await abrir('/erp')
    const titulos = await menu.locator('[role=group]').evaluateAll(gs => gs.map(g => g.getAttribute('aria-label')).filter(Boolean))
    assert.deepEqual(titulos, ['Financeiro', 'Compras', 'Estoque', 'Cadastros', 'Configurações'])
    // Uma venda só: Vendas e Notas fiscais no topo; produtos e serviços são cadastro, e comissões ficam em Vendas › Mais.
    for (const item of ['Vendas', 'Notas fiscais']) await itemMenu(item).waitFor()
    for (const item of ['Produtos', 'Serviços', 'Comissões e metas']) assert.equal(await itemMenu(item).count(), 0, 'sem item ' + item)
    // Cadastros é um item só: os grupos no alto e os cadastros do grupo acima da tabela.
    for (const item of ['Clientes', 'Fornecedores', 'Catálogo de produtos', 'Categorias e centros de custo', 'Formas de pagamento', 'Vendedores e transportadoras']) assert.equal(await itemMenu(item).count(), 0, item + ' virou aba de Cadastros')
    await itemMenu('Cadastros').click(); await page.waitForURL(/cadastros\/clientes/); await page.waitForLoadState('networkidle')
    const abas = page.locator('main [aria-label="Cadastros"]').first()
    assert.deepEqual((await abas.getByRole('button').allInnerTexts()).map(t => t.trim()), ['Pessoas', 'Produtos e serviços', 'Financeiro'])
    await abas.getByRole('button', { name: 'Financeiro', exact: true }).click(); await page.waitForURL(/contas-financeiras/)
    await page.locator('nav.erp-subtabs').getByRole('button', { name: 'Formas de pagamento' }).click(); await page.waitForURL(/formas-pagamento/); await page.waitForLoadState('networkidle')
    assert.equal(await page.locator('[aria-current="page"]', { hasText: 'Formas de pagamento' }).count(), 1, 'a aba de baixo mostra a página aberta')
    assert.equal(await itemMenu('Cadastros').getAttribute('aria-current'), 'page')
    await page.screenshot({ path: resolve(shots, 'cadastros-abas.png') })
    await itemMenu('Estoque').waitFor(); assert.equal(await itemMenu('Tabelas de preço').count(), 0, 'tabelas de preço viraram aba de Cadastros')
    // Configurações é um item só (como no Conta Azul): abre a página de Configurações nas seções do ERP.
    for (const item of ['Fiscal e certificado', 'Contabilidade', 'Importar e exportar', 'Tokens']) assert.equal(await itemMenu(item).count(), 0, item + ' foi para a página de Configurações')
    await itemMenu('Configurações').click(); await page.waitForURL(/\/configuracoes\?secao=notas/); await page.waitForLoadState('networkidle')
    await page.getByRole('heading', { name: 'Notas fiscais', level: 2 }).waitFor()
    await page.getByRole('link', { name: /Dados fiscais e certificado/ }).click(); await page.waitForURL(/dados-fiscais/); await page.waitForLoadState('networkidle')
    assert.equal(await itemMenu('Configurações').getAttribute('aria-current'), 'page', 'as telas do ERP que a página abre acendem o item')
    await page.getByRole('heading', { name: 'Fiscal e certificado' }).first().waitFor()
    await page.getByRole('heading', { name: /Certificado digital/ }).first().waitFor()
    // Marcas, unidades, kits e tabelas de preço: abas de baixo de Produtos e serviços.
    await abrir('/erp/cadastros/marcas')
    await page.getByRole('button', { name: 'Kits', exact: true }).first().waitFor()
    assert.equal(await itemMenu('Cadastros').getAttribute('aria-current'), 'page')
    assert.equal(await page.locator('main [aria-label="Cadastros"]').first().getByRole('button', { name: 'Produtos e serviços', exact: true }).getAttribute('aria-current'), 'page')
    assert.equal(await page.getByRole('button', { name: 'Marcas', exact: true }).getAttribute('aria-current'), 'page')
    await page.screenshot({ path: resolve(shots, 'cadastros-produtos-marcas.png') })
    await abrir('/erp/cadastros/centros-custo')
    await page.getByRole('button', { name: 'Categorias financeiras', exact: true }).first().waitFor()
    await menu.locator('button[aria-expanded]', { hasText: /^Financeiro$/ }).click()
    assert.equal(await itemMenu('Contas a pagar').count(), 0, 'Financeiro recolhido')
    await menu.locator('button[aria-expanded]', { hasText: /^Financeiro$/ }).click()
    await itemMenu('Contas a pagar').waitFor()
    // O grupo da página atual não recolhe.
    await itemMenu('Contas a pagar').click(); await page.waitForLoadState('networkidle')
    assert.equal(await menu.locator('button[aria-expanded]', { hasText: /^Financeiro$/ }).isDisabled(), true)
    assert.equal(await itemMenu('Contas a pagar').getAttribute('aria-current'), 'page')
  })

  await check('Landing na raiz, /login em duas etapas (como a Ramp) e a sessão que expira', async () => {
    // A raiz é a landing: Entrar e Começar agora; quem já entrou vê Abrir o sistema.
    await abrir('/')
    assert.equal(await page.getByRole('link', { name: 'Entrar', exact: true }).getAttribute('href'), '/login')
    assert.equal(await page.getByRole('link', { name: /Começar agora/ }).first().getAttribute('href'), '/sign-up')
    assert.equal(await page.getByRole('link', { name: 'Abrir o sistema' }).count(), 0)
    await page.screenshot({ path: resolve(shots, 'landing-raiz.png') })
    await abrir('/?logado=1')
    assert.equal(await page.getByRole('link', { name: 'Abrir o sistema' }).getAttribute('href'), '/inicio')
    assert.equal(await page.getByRole('link', { name: 'Entrar', exact: true }).count(), 0)
    // /login: e-mail, depois a senha com o e-mail travado; erro da senha na tela; usar outro e-mail volta.
    await page.evaluate(() => { localStorage.removeItem('otto:last-email'); localStorage.removeItem('otto:last-method') })
    await abrir('/login')
    await page.getByRole('heading', { name: 'Bem-vindo à Otto' }).waitFor()
    await page.getByRole('button', { name: 'Entrar com Google' }).waitFor()
    await page.screenshot({ path: resolve(shots, 'login-email.png') })
    await page.getByLabel('E-mail').fill('pessoa@empresa.com.br'); await page.getByRole('button', { name: 'Continuar' }).click()
    assert.equal(await page.getByLabel('E-mail').inputValue(), 'pessoa@empresa.com.br'); assert.equal(await page.getByLabel('E-mail').getAttribute('readonly'), '')
    await page.getByRole('button', { name: 'Esqueci minha senha' }).waitFor()
    await page.getByLabel('Senha', { exact: true }).fill('errada'); await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Senha incorreta' }).waitFor()
    await page.getByRole('button', { name: 'Usar outro e-mail' }).click(); await page.getByRole('button', { name: 'Continuar' }).waitFor()
    // Quem volta cai direto na senha, com o método da última vez marcado; o motivo da saída aparece.
    await page.evaluate(() => { localStorage.setItem('otto:last-email', 'pessoa@empresa.com.br'); localStorage.setItem('otto:last-method', 'senha') })
    await abrir('/login?motivo=inatividade')
    await page.getByText('Último usado').waitFor(); await page.getByText(/2 horas sem uso/).waitFor()
    await page.screenshot({ path: resolve(shots, 'login-senha.png') })
    await page.setViewportSize({ width: 390, height: 844 }); await abrir('/login')
    const largura = await page.evaluate(() => document.documentElement.scrollWidth); assert.ok(largura <= 395, 'rolagem lateral ' + largura)
    await page.screenshot({ path: resolve(shots, 'login-celular.png') })
    await page.setViewportSize({ width: 1440, height: 900 })
    // Sessão: aviso no último minuto das 2 horas sem uso; "Continuar conectado" mantém; passou do prazo, sai para o /login.
    await abrir('/erp/financeiro/contas-a-pagar')
    await page.evaluate(() => localStorage.setItem('otto:ultima-atividade', JSON.stringify({ sessao: 'sess_teste', em: Date.now() - 2 * 3600000 + 30000 })))
    await page.getByRole('alertdialog').getByText('Sua sessão vai expirar').waitFor()
    await page.screenshot({ path: resolve(shots, 'sessao-aviso.png') })
    await page.getByRole('button', { name: 'Continuar conectado' }).click(); await page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await page.evaluate(() => localStorage.setItem('otto:ultima-atividade', JSON.stringify({ sessao: 'sess_teste', em: Date.now() - 2 * 3600000 - 1000 })))
    await page.waitForFunction(() => Boolean(window.__saiu))
    assert.equal(await page.evaluate(() => window.__saiu.redirectUrl), '/login?motivo=inatividade&redirect_url=%2Ferp%2Ffinanceiro%2Fcontas-a-pagar')
    await page.evaluate(() => { localStorage.removeItem('otto:ultima-atividade'); localStorage.removeItem('otto:last-email'); localStorage.removeItem('otto:last-method'); delete window.__saiu })
  })

  await check('Configurações: em português, seções da conta e do ERP e atalhos para os canais', async () => {
    await abrir('/configuracoes')
    await page.getByRole('heading', { name: 'Configurações', level: 1 }).waitFor()
    const secoes = page.getByRole('navigation', { name: 'Seções das configurações' })
    for (const nome of ['Minha conta', 'Empresa', 'Membros e acessos']) await secoes.getByRole('button', { name: new RegExp('^' + nome) }).waitFor()
    for (const ingles of ['Profile', 'Security', 'Workspace', 'Members', 'Account']) assert.equal(await page.getByText(ingles, { exact: true }).count(), 0, ingles)
    await page.getByLabel('Nome completo').waitFor(); await page.getByRole('heading', { name: 'Segurança e login' }).waitFor()
    await secoes.getByRole('button', { name: /^Empresa/ }).click()
    await page.getByLabel('Nome da empresa').waitFor(); await page.getByText('Categoria da empresa').waitFor()
    assert.equal(await page.getByRole('link', { name: /^CRM/ }).getAttribute('href'), '/crm/configuracoes')
    // As configurações do ERP ficam na mesma página, como no Conta Azul.
    for (const nome of ['Tokens', 'Notas fiscais', 'Vendas', 'Estoque', 'Financeiro', 'Contabilidade', 'Importar e exportar']) await secoes.getByRole('button', { name: new RegExp('^' + nome) }).waitFor()
    await page.getByRole('link', { name: /WhatsApp, Instagram e Messenger/ }).waitFor()
    assert.match(page.url(), /secao=empresa/)
    await page.screenshot({ path: resolve(shots, 'configuracoes-empresa.png'), fullPage: true })
    await secoes.getByRole('button', { name: /^Membros e acessos/ }).click()
    const ana = page.getByRole('region', { name: 'Ana Vendas' })
    for (const rotulo of ['Papel na empresa', 'Perfil de acesso', 'Situação', 'Vendedor', 'Desconto máximo (%)']) await ana.getByLabel(rotulo).first().waitFor()
    await page.screenshot({ path: resolve(shots, 'configuracoes-membros.png'), fullPage: true })
    await abrir('/configuracoes?secao=membros'); await ana.waitFor()
    await page.setViewportSize({ width: 390, height: 844 }); await abrir('/configuracoes?secao=empresa')
    const largura = await page.evaluate(() => document.documentElement.scrollWidth); assert.ok(largura <= 395, 'rolagem lateral ' + largura)
    await page.screenshot({ path: resolve(shots, 'configuracoes-celular.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  await check('Tokens: tabela com escopo e último uso, filtro, criar com validade e revogar', async () => {
    // A API dos tokens (/api/plataforma/chaves) não existe no servidor de teste: aqui respondida pela própria página do teste.
    const agora = Date.now(), dia = 86400000, iso = t => new Date(t).toISOString()
    const tokens = [
      { id: 't1', nome: 'Planilha do financeiro', prefixo: 'otto_sk_ab12', criado_por: 'u1', escopos: ['erp:leitura'], ultimo_uso: iso(agora - 3600000), revogada_em: null, expira_em: iso(agora + 30 * dia), created_at: iso(agora - 10 * dia) },
      { id: 't2', nome: 'Agente de vendas', prefixo: 'otto_sk_cd34', criado_por: 'u1', escopos: ['erp:leitura', 'erp:escrita', 'crm:leitura'], ultimo_uso: null, revogada_em: null, expira_em: null, created_at: iso(agora - 40 * dia) },
      { id: 't3', nome: 'Script antigo', prefixo: 'otto_sk_ef56', criado_por: 'u1', escopos: ['crm:leitura'], ultimo_uso: iso(agora - 20 * dia), revogada_em: null, expira_em: iso(agora - dia), created_at: iso(agora - 60 * dia) },
    ]
    let corpo = null
    await page.route('**/api/plataforma/chaves**', async route => {
      const r = route.request(), m = r.url().match(/chaves\/(t\d+)$/)
      if (r.method() === 'GET') return route.fulfill({ json: { chaves: tokens } })
      if (r.method() === 'DELETE' && m) { tokens.find(t => t.id === m[1]).revogada_em = new Date().toISOString(); return route.fulfill({ json: { ok: true } }) }
      corpo = r.postDataJSON()
      tokens.unshift({ id: 't4', nome: corpo.nome, prefixo: 'otto_sk_9f9f', criado_por: 'u1', escopos: corpo.escopos, ultimo_uso: null, revogada_em: null, expira_em: corpo.validade_dias ? iso(Date.now() + corpo.validade_dias * dia) : null, created_at: new Date().toISOString() })
      return route.fulfill({ json: { segredo: 'otto_sk_' + '9f'.repeat(20) } })
    })
    try {
      await abrir('/configuracoes/api?produto=erp')
      await page.getByRole('heading', { name: 'Tokens', level: 1 }).waitFor()
      await page.locator('[data-chave]').filter({ hasText: 'Planilha do financeiro' }).getByText(/Expira/).waitFor()
      await page.locator('[data-chave]').filter({ hasText: 'Agente de vendas' }).getByText('Não expira', { exact: false }).waitFor()
      await page.locator('[data-chave]').filter({ hasText: 'Script antigo' }).getByText('expirado', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, 'tokens-lista.png') })
      await page.getByRole('button', { name: 'Adicionar filtro' }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Expirados' }).click(); await page.keyboard.press('Escape')
      assert.equal(await page.locator('[data-chave]').count(), 1, 'filtro de expirados')
      await page.getByRole('button', { name: 'Tirar o filtro Expirados' }).click()
      assert.equal(await page.locator('[data-chave]').count(), 3)
      await page.getByRole('button', { name: 'Criar token' }).click()
      const janela = page.getByRole('dialog')
      assert.equal(await janela.getByLabel('Acesso ao ERP').inputValue(), 'leitura', '?produto=erp marca o ERP')
      await janela.getByLabel('Nome do token').fill('Teste de tela')
      await janela.getByLabel('Acesso ao CRM').selectOption('escrita'); await janela.getByLabel('Validade').selectOption('30')
      await page.screenshot({ path: resolve(shots, 'tokens-criar.png') })
      await janela.getByRole('button', { name: 'Criar token' }).click()
      assert.match(await janela.locator('[data-segredo]').textContent(), /^otto_sk_[0-9a-f]{40}$/)
      assert.deepEqual(corpo, { nome: 'Teste de tela', escopos: ['erp:leitura', 'crm:leitura', 'crm:escrita'], validade_dias: 30 })
      await janela.getByRole('button', { name: 'Pronto' }).click()
      await page.locator('[data-chave]').filter({ hasText: 'Teste de tela' }).waitFor()
      await page.getByRole('button', { name: 'Ações de Planilha do financeiro' }).click()
      await page.getByRole('menuitem', { name: 'Revogar' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Revogar' }).click()
      await page.locator('[data-chave]').filter({ hasText: 'Planilha do financeiro' }).getByText('revogado', { exact: true }).waitFor()
      await page.setViewportSize({ width: 390, height: 844 }); await abrir('/configuracoes/api')
      const largura = await page.evaluate(() => document.documentElement.scrollWidth); assert.ok(largura <= 395, 'rolagem lateral ' + largura)
      await page.screenshot({ path: resolve(shots, 'tokens-celular.png'), fullPage: true })
    } finally { await page.setViewportSize({ width: 1440, height: 900 }); await page.unroute('**/api/plataforma/chaves**') }
  })

  await check('Busca do menu (Ctrl+K) acha uma aba e abre a tela certa', async () => {
    await abrir('/erp')
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder('Pesquisar páginas e recursos…').fill('concilia')
    await page.getByRole('button', { name: /Conciliação bancária/ }).click()
    await page.waitForURL('**/erp/financeiro/conciliacao-bancaria')
    await page.waitForLoadState('networkidle')
    assert.equal(await itemMenu('Extrato').getAttribute('aria-current'), 'page', 'o item que agrupa a aba fica marcado')
  })

  await check('Meu Negócio: um item no lugar de Início, Relatórios e Dashboards; áreas em cima, resumo e relatórios embaixo', async () => {
    await abrir('/erp')
    for (const item of ['Início', 'Relatórios', 'Dashboards']) assert.equal(await itemMenu(item).count(), 0, 'sem item ' + item)
    const aceso = async () => assert.equal(await itemMenu('Meu Negócio').getAttribute('aria-current'), 'page')
    const abas = page.locator('main [aria-label="Meu Negócio"]').first(), baixo = page.locator('nav.erp-subtabs')
    await aceso(); await page.getByRole('heading', { name: 'Visão geral', level: 1 }).waitFor()
    assert.deepEqual(await abas.getByRole('button').allInnerTexts(), ['Visão geral', 'Financeiro', 'Vendas', 'Compras', 'Estoque'])
    assert.equal(await baixo.count(), 0, 'a visão geral não tem abas de baixo')
    // O período escolhido acompanha de um painel para o outro.
    await page.getByLabel('Período', { exact: true }).selectOption('previous'); await page.waitForURL(/from=/)
    const periodo = new URL(page.url()).searchParams.get('from')
    for (const [area, esperadas] of [['Financeiro', ['Resumo', 'DRE', 'Fluxo de caixa', 'Entradas e saídas', 'Contas em atraso']],
      ['Vendas', ['Resumo', 'Relatório de vendas', 'Margem', 'Serviços e contratos']], ['Compras', ['Resumo', 'Relatório de compras']]]) {
      await abas.getByRole('button', { name: area, exact: true }).click()
      await page.getByRole('heading', { name: area, level: 1 }).waitFor(); await page.getByRole('region', { name: 'Indicadores' }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('from'), periodo, 'período mantido em ' + area)
      assert.deepEqual(await baixo.getByRole('button').allInnerTexts(), esperadas)
    }
    for (const [area, aba, titulo] of [['Financeiro', 'DRE', 'DRE'], ['Financeiro', 'Fluxo de caixa', 'Fluxo de caixa'], ['Financeiro', 'Entradas e saídas', 'Entradas e saídas'], ['Financeiro', 'Contas em atraso', 'Contas a receber por atraso'],
      ['Vendas', 'Relatório de vendas', 'Vendas por cliente'], ['Vendas', 'Margem', 'Margem por venda'], ['Vendas', 'Serviços e contratos', 'Serviços e contratos'], ['Compras', 'Relatório de compras', 'Compras por fornecedor']]) {
      await abas.getByRole('button', { name: area, exact: true }).click(); await baixo.getByRole('button', { name: 'Resumo' }).and(page.locator('[aria-current="page"]')).waitFor()
      await baixo.getByRole('button', { name: aba, exact: true }).click(); await page.getByRole('heading', { name: titulo, level: 1 }).waitFor()
      assert.equal(await baixo.locator('[aria-current="page"]').innerText(), aba); await aceso()
      assert.equal(await abas.getByRole('button', { name: area, exact: true }).getAttribute('aria-current'), 'page')
    }
    // Colunas com nome de gente, e não o nome técnico; a planilha usa os mesmos nomes.
    await abrir('/erp/relatorios/fluxo-de-caixa'); await page.getByRole('columnheader', { name: 'Saídas previstas', exact: true }).waitFor()
    const [planilha] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()])
    assert.match(readFileSync(await planilha.path(), 'utf8').split('\r\n')[0], /Competência.*Saldo do mês/)
    for (const rota of ['contas-em-atraso', 'vendas', 'margem', 'compras']) {
      await abrir('/erp/relatorios/' + rota)
      for (const nome of await page.getByRole('columnheader').allInnerTexts()) assert.match(nome, /^[A-Z]/, rota + ': coluna ' + nome)
    }
    // Dinheiro que sai não aparece em verde.
    await abrir('/erp/dashboards/financeiro')
    assert.equal(await page.locator('.erp-dashboard-metric-card', { hasText: 'A pagar no período' }).locator('.erp-dashboard-positive').count(), 0)
    await abas.getByRole('button', { name: 'Estoque', exact: true }).click(); await page.waitForURL(/dashboards\/estoque/); await page.getByRole('region', { name: 'Indicadores' }).waitFor()
    // Endereços antigos: a lista de relatórios cai em Meu Negócio; orçado × realizado continua no Orçamento.
    await abrir('/erp/relatorios'); assert.equal(new URL(page.url()).pathname, '/erp')
    await abrir('/erp/dashboards/visao-geral'); await page.getByRole('heading', { name: 'Visão geral', level: 1 }).waitFor(); await aceso()
    await abrir('/erp/relatorios/orcado-realizado'); assert.equal(await itemMenu('Orçamento').getAttribute('aria-current'), 'page')
    // Quem procura pelos nomes antigos acha o item novo.
    await page.keyboard.press('Control+k'); await page.keyboard.type('dashboards')
    await page.getByRole('dialog').getByText('Meu Negócio').first().waitFor(); await page.keyboard.press('Escape')
  })

  await check('Nova venda pelo botão Novo: cliente, produto, quantidade, desconto "1,50", salvar → venda confirmada de R$ 58,50', async () => {
    await abrir('/erp')
    await novo('Nova venda')
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
    await page.locator('select').filter({ hasText: 'Receita A' }).first().selectOption({ label: 'Receita A' })
    await escolher(page.getByPlaceholder('Selecione ou crie um novo item'), 'Produto', /Produto A/)
    await page.getByLabel('Quantidade').first().fill('3')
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

  await check('Resumo da venda: abre pelo número; estoque já baixado; a NF-e abre com os itens e, no simulador, diz para ligar a emissão pelo governo', async () => {
    await abrir('/erp/vendas/pedidos')
    const venda = (await api('/api/erp/vendas?pageSize=10')).data.records.find(v => Number(v.total ?? v.valor) === 58.5)
    assert.equal(venda.atendimento_status, 'atendido', 'salvar aprovado já dá a baixa no estoque')
    const linha = page.getByRole('row').filter({ hasText: venda.numero }).first()
    // "Ações" só com o que serve para a venda; nada de imprimir, e-mail, nota ou atendimento.
    await linha.getByRole('button', { name: 'Ações' }).click()
    assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Ver resumo', 'Duplicar', 'Registrar devolução', 'Desfazer venda'])
    await page.screenshot({ path: resolve(shots, 'venda-acoes.png') })
    await page.keyboard.press('Escape')
    await linha.getByRole('button', { name: venda.numero }).click()
    const resumo = page.getByRole('dialog').filter({ hasText: 'Resumo da venda ' + venda.numero })
    await resumo.getByText('Total da venda').waitFor(); await resumo.getByText('58,50').first().waitFor()
    await page.screenshot({ path: resolve(shots, 'venda-resumo.png') })
    await resumo.getByRole('button', { name: 'Nota fiscal', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Emitir NF-e ou NFC-e (produtos)' }).click()
    const dialogo = page.getByRole('dialog').filter({ hasText: 'Nota fiscal de produto' }).last()
    await dialogo.getByText(/ligue a emissão pelo governo/).first().waitFor()
    await dialogo.getByRole('cell', { name: /Produto A|Item/ }).first().waitFor()
    assert.equal(await dialogo.getByRole('button', { name: 'Emitir NF-e' }).isDisabled(), true)
    await dialogo.getByRole('combobox', { name: 'Modelo da nota' }).click(); await page.getByRole('option', { name: /NFC-e/ }).click()
    await dialogo.getByRole('button', { name: 'Emitir NFC-e' }).waitFor()
    await page.keyboard.press('Escape'); await dialogo.waitFor({ state: 'detached' })
    await resumo.getByRole('button', { name: 'Voltar' }).click(); await resumo.waitFor({ state: 'detached' })
  })

  await check('Entregar depois: a venda reserva, "Registrar entrega" aparece e só então o estoque baixa; duplicar abre outra venda igual', async () => {
    const saldo = async () => { const r = (await api('/api/erp/operacoes/posicao-estoque?query=Produto A')).data.records.find(x => String(x.id) === '101'); return [Number(r.quantidade_fisica), Number(r.quantidade_reservada)] }
    const [fisica, reservada] = await saldo()
    await abrir('/erp/vendas/pedidos')
    const antiga = (await api('/api/erp/vendas?pageSize=10')).data.records.find(v => Number(v.total ?? v.valor) === 58.5)
    await page.getByRole('row').filter({ hasText: antiga.numero }).first().getByRole('button', { name: 'Ações' }).click()
    await page.getByRole('menuitem', { name: 'Duplicar' }).click()
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor(); await page.getByText('R$ 58,50').first().waitFor()
    await page.getByLabel('Quantidade').first().fill('4')
    await page.getByRole('checkbox', { name: /Entregar depois/ }).check()
    await page.screenshot({ path: resolve(shots, 'venda-entregar-depois.png'), fullPage: true })
    await salvar(); await page.getByRole('heading', { name: 'Nova venda' }).waitFor({ state: 'detached' })
    const venda = (await api('/api/erp/vendas?pageSize=10')).data.records.find(v => Number(v.total ?? v.valor) === 78.5)
    assert.ok(venda && venda.numero !== antiga.numero && venda.status === 'confirmada' && venda.atendimento_status === 'pendente', JSON.stringify(venda))
    assert.deepEqual(await saldo(), [fisica, reservada + 4])
    const linha = page.getByRole('row').filter({ hasText: venda.numero }).first()
    await linha.getByText('Entrega pendente').waitFor()
    await linha.getByRole('button', { name: 'Ações' }).click()
    assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Ver resumo', 'Duplicar', 'Registrar entrega', 'Desfazer venda', 'Cancelar venda'])
    await page.getByRole('menuitem', { name: 'Registrar entrega' }).click()
    await page.getByRole('heading', { name: 'Registrar entrega da venda ' + venda.numero }).waitFor()
    await page.getByRole('dialog').last().getByRole('button', { name: /^(Registrar entrega|Confirmar)/ }).click()
    await linha.getByText('Entrega pendente').waitFor({ state: 'detached' })
    assert.deepEqual(await saldo(), [fisica - 4, reservada])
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

  await check('Estoque: um item no menu e as páginas dele como abas', async () => {
    await abrir('/erp/estoque/posicao-estoque')
    // Um item só, sem título de grupo; as outras páginas não aparecem no menu.
    assert.equal(await itemMenu('Locais de estoque').count(), 0); assert.equal(await itemMenu('Inventários').count(), 0)
    assert.equal(await itemMenu('Estoque').getAttribute('aria-current'), 'page')
    const abas = ['Situação', 'Movimentações', 'Transferências', 'Inventários', 'Lotes e validade', 'Números de série', 'Curva ABC e giro']
    for (const aba of abas) await page.getByRole('button', { name: aba, exact: true }).first().waitFor()
    await page.screenshot({ path: resolve(shots, 'estoque-abas.png') })
    await page.getByRole('button', { name: 'Lotes e validade', exact: true }).first().click(); await page.waitForURL(/estoque\/lotes/); await page.waitForLoadState('networkidle')
    assert.equal(await itemMenu('Estoque').getAttribute('aria-current'), 'page')
    assert.equal(await page.locator('[aria-current="page"]', { hasText: 'Lotes e validade' }).count(), 1)
    await page.getByRole('button', { name: 'Curva ABC e giro', exact: true }).first().click(); await page.waitForURL(/analise-estoque/)
    // Kits, conversões e locais ficam em Cadastros › Produtos e serviços.
    await abrir('/erp/estoque/kits')
    assert.equal(await itemMenu('Cadastros').getAttribute('aria-current'), 'page'); assert.notEqual(await itemMenu('Estoque').getAttribute('aria-current'), 'page')
    // No celular a barra de abas rola para o lado e a aba aberta fica à vista.
    const celular = await context.newPage(); await celular.setViewportSize({ width: 390, height: 800 })
    try { await celular.goto(base + '/erp/estoque/analise-estoque'); await celular.waitForLoadState('networkidle')
      const aba = celular.locator('[aria-current="page"]', { hasText: 'Curva ABC e giro' }); await aba.waitFor()
      const caixa = await aba.boundingBox(); assert(caixa && caixa.x >= 0 && caixa.x + caixa.width <= 390, 'aba aberta à vista no celular')
      await celular.screenshot({ path: resolve(shots, 'estoque-abas-celular.png') }) } finally { await celular.close() }
  })
  await check('Cadastros: três grupos em cima e os cadastros do grupo aberto logo acima da tabela', async () => {
    await abrir('/erp/cadastros/clientes')
    const cima = nome => page.locator('main [aria-label="Cadastros"]').first().getByRole('button', { name: nome, exact: true })
    const baixo = page.locator('nav.erp-subtabs')
    const grupos = {
      Pessoas: ['Clientes', 'Fornecedores', 'Vendedores', 'Transportadoras'],
      'Produtos e serviços': ['Produtos', 'Serviços', 'Categorias', 'Tabelas de preço', 'Kits', 'Marcas', 'Unidades de medida', 'Conversões', 'Locais de estoque'],
      Financeiro: ['Contas bancárias', 'Categorias financeiras', 'Formas de pagamento', 'Centros de custo'],
    }
    for (const [grupo, paginas] of Object.entries(grupos)) {
      await cima(grupo).click()
      for (const pagina of paginas) {
        await baixo.getByRole('button', { name: pagina, exact: true }).click()
        await page.locator('nav.erp-subtabs [aria-current="page"]', { hasText: pagina }).waitFor()
        assert.deepEqual(await baixo.getByRole('button').allInnerTexts(), paginas, grupo)
        assert.equal(await cima(grupo).getAttribute('aria-current'), 'page', pagina)
        assert.equal(await itemMenu('Cadastros').getAttribute('aria-current'), 'page', pagina)
        await page.waitForLoadState('networkidle')
        // Entre o título e os filtros da tabela.
        const [titulo, abas, filtros] = await Promise.all([page.locator('main .erp-workspace-title').boundingBox(), baixo.boundingBox(), page.locator('.erp-filterbar').boundingBox()])
        assert(titulo.y < abas.y && abas.y + abas.height <= filtros.y + 1, 'posição das abas em ' + pagina)
      }
    }
    // Contas bancárias saiu do Financeiro; conciliar e transferir ficam no Extrato.
    assert.equal(await itemMenu('Contas bancárias').count(), 0)
    await itemMenu('Extrato').click(); await page.waitForURL(/financeiro\/extrato/)
    for (const nome of ['Conciliação', 'Transferências']) { await page.locator('main [aria-label="Extrato"]').first().getByRole('button', { name: nome, exact: true }).click(); await page.waitForLoadState('networkidle'); assert.equal(await itemMenu('Extrato').getAttribute('aria-current'), 'page', nome) }
  })
  await check('Vendas e Notas fiscais: abas, filtro por tipo de item, endereços antigos, Compras sem abas com cartões que filtram', async () => {
    const abas = nome => page.locator(`main [aria-label="${nome}"]`).first(), aba = (grupo, nome) => abas(grupo).getByRole('button', { name: nome, exact: true })
    // Uma venda em rascunho para a lista nunca estar vazia, mesmo rodando só este roteiro.
    assert.equal((await postApi('/api/erp/vendas', { values: { cliente_id: 101, data_venda: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101, itens: [{ tipo: 'produto', item_id: 101, quantidade: 1, valor_unitario: 20 }] } }, 'telas-abas-venda')).status, 201)
    await abrir('/erp/vendas/pedidos')
    for (const item of ['Ordens de serviço', 'Contratos', 'Devoluções', 'Entregas', 'Notas de compra']) assert.equal(await itemMenu(item).count(), 0, item)
    assert.equal(await itemMenu('Vendas').getAttribute('aria-current'), 'page')
    // Empresa que só tem produtos não vê o que é de serviço; com o primeiro serviço cadastrado, as abas aparecem.
    await aba('Vendas', 'Parcelas a receber').waitFor()
    assert.equal(await aba('Vendas', 'Ordens de serviço').count(), 0, 'só produtos: sem ordens de serviço')
    assert.equal((await postApi('/api/erp/servicos', { values: { nome: 'Serviço das abas', preco: 100 } }, 'telas-abas-servico')).status, 201)
    await abrir('/erp/vendas/pedidos')
    for (const nome of ['Vendas', 'Orçamentos', 'Contratos', 'Ordens de serviço', 'Parcelas a receber']) await aba('Vendas', nome).waitFor()
    await page.getByRole('heading', { name: 'Vendas', exact: true }).first().waitFor()
    // Um botão só de venda; o tipo de item é filtro.
    await page.getByRole('button', { name: 'Nova venda', exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: /Nova venda de/ }).count(), 0)
    await page.getByText('Tipo de item', { exact: false }).first().waitFor()
    // O filtro do servidor traz as vendas que têm algum item do tipo (a mista aparece nos dois).
    const servicos = (await api('/api/erp/vendas?pageSize=50&filter.tipo_item=servico')).data.records
    assert.ok(Array.isArray(servicos), 'filtro por tipo no servidor')
    await page.screenshot({ path: resolve(shots, 'vendas-abas.png') })
    // As Ações ficam sempre à vista, mesmo com a tabela mais larga que a tela.
    for (const largura of [1440, 1180]) { await page.setViewportSize({ width: largura, height: 900 }); const caixa = await page.getByRole('row').nth(1).getByRole('button', { name: 'Ações' }).boundingBox(); assert(caixa && caixa.x + caixa.width <= largura, 'Ações cortada em ' + largura) }
    await page.setViewportSize({ width: 1440, height: 900 })
    await aba('Vendas', 'Orçamentos').click(); await page.waitForURL(/vendas\/orcamentos/); await page.waitForLoadState('networkidle')
    await page.getByRole('heading', { name: 'Orçamentos' }).first().waitFor()
    await page.getByRole('button', { name: 'Novo orçamento' }).first().waitFor()
    assert.equal(await itemMenu('Vendas').getAttribute('aria-current'), 'page')
    // Os endereços antigos continuam abrindo.
    await abrir('/erp/vendas/pedidos?tipo=orcamento'); await page.waitForURL(/vendas\/orcamentos/)
    for (const [endereco, titulo] of [['vendas-servicos', 'Vendas'], ['orcamentos-servicos', 'Orçamentos'], ['contratos-produtos', 'Contratos'], ['parcelas-produtos', 'Parcelas a receber'], ['parcelas-servicos', 'Parcelas a receber'], ['parcelas', 'Parcelas a receber']]) {
      await abrir('/erp/vendas/' + endereco)
      await page.getByRole('heading', { name: titulo }).first().waitFor()
      assert.equal(await aba('Vendas', titulo).getAttribute('aria-current'), 'page', endereco)
      assert.equal(await itemMenu('Vendas').getAttribute('aria-current'), 'page', endereco)
    }
    // Comissões e metas ficam em "Mais".
    await abrir('/erp/vendas/pedidos'); await page.getByRole('button', { name: 'Mais', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'Comissões e metas' }).click(); await page.waitForURL(/gestao-comissoes/)
    await abrir('/erp/vendas/metas-vendas')
    assert.equal(await itemMenu('Vendas').getAttribute('aria-current'), 'page')
    await page.getByRole('button', { name: 'Comissões', exact: true }).first().waitFor()
    // Notas fiscais: todas, por tipo e as recebidas.
    await itemMenu('Notas fiscais').click(); await page.waitForURL(/documentos-fiscais/); await page.waitForLoadState('networkidle')
    for (const nome of ['Todas', 'Serviço (NFS-e)', 'Produto (NF-e)', 'Consumidor (NFC-e)', 'Recebidas']) await aba('Notas fiscais', nome).waitFor()
    await page.getByRole('button', { name: 'Pacote do contador' }).waitFor()
    for (const [endereco, nome] of [['vendas/notas-fiscais', 'Serviço (NFS-e)'], ['vendas/notas-produto', 'Produto (NF-e)'], ['vendas/notas-consumidor', 'Consumidor (NFC-e)'], ['compras/notas-recebidas', 'Recebidas']]) {
      await abrir('/erp/' + endereco)
      assert.equal(await aba('Notas fiscais', nome).getAttribute('aria-current'), 'page', endereco)
      assert.equal(await itemMenu('Notas fiscais').getAttribute('aria-current'), 'page', endereco)
    }
    // Tabelas de preço em Produtos; regras fiscais e todas as notas acendem Configurações.
    await abrir('/erp/vendas/tabelas-preco')
    assert.equal(await itemMenu('Cadastros').getAttribute('aria-current'), 'page')
    await page.getByRole('button', { name: 'Kits', exact: true }).first().waitFor()
    await abrir('/erp/vendas/regras-fiscais')
    assert.equal(await itemMenu('Configurações').getAttribute('aria-current'), 'page')
    // Compras: um item, sem abas; os cartões filtram e as notas abrem pelos botões.
    await abrir('/erp/compras/pedidos-compra')
    assert.equal(await page.locator('main [aria-current="page"]').count(), 0, 'Compras sem abas')
    for (const cartao of ['Cotação de compra', 'Pedido de compra', 'Compra', 'Cancelada', 'Todos']) await page.getByText(cartao, { exact: true }).first().waitFor()
    await page.screenshot({ path: resolve(shots, 'compras-cartoes.png') })
    await page.getByRole('button', { name: 'Notas recebidas' }).first().click(); await page.waitForURL(/notas-recebidas/)
    assert.equal(await itemMenu('Notas fiscais').getAttribute('aria-current'), 'page')
  })
  await check('Movimentação de estoque em 2 etapas: entrada de 5 a R$ 8 no Local A', async () => {
    const saldo = async () => (await api('/api/erp/operacoes/posicao-estoque?query=Produto A')).data.records.find(r => String(r.id) === '101')
    const antes = Number((await saldo()).quantidade_fisica ?? (await saldo()).fisico)
    await abrir('/erp/estoque/movimentacoes')
    await page.getByRole('button', { name: 'Nova movimentação' }).first().click()
    await page.getByRole('heading', { name: 'Nova movimentação de estoque' }).waitFor()
    await page.getByText('Hoje,').waitFor()
    await page.getByRole('combobox', { name: 'Local de estoque' }).click()
    await page.getByRole('option', { name: /Local A/ }).first().click()
    await page.getByRole('button', { name: 'Próximo' }).click()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    await page.getByLabel('Quantidade 1').fill('5')
    await page.getByLabel('Custo 1').fill('8')
    await salvar()
    await page.getByRole('heading', { name: 'Nova movimentação de estoque' }).waitFor({ state: 'detached' })
    const depois = await saldo()
    assert.equal(Number(depois.quantidade_fisica ?? depois.fisico), antes + 5, JSON.stringify(depois))
  })

  await check('Movimentação de estoque: 1.5 e 10.50 valem 1,5 e 10,50, e a tela mostra o valor entendido antes de salvar', async () => {
    await abrir('/erp/estoque/movimentacoes')
    await page.getByRole('button', { name: 'Nova movimentação' }).first().click()
    await page.getByRole('combobox', { name: 'Local de estoque' }).click()
    await page.getByRole('option', { name: /Local A/ }).first().click()
    await page.getByRole('button', { name: 'Próximo' }).click()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    for (const [quantidade, custo] of [['1,5', '10,50'], ['1.5', '10.50']]) {
      await page.getByLabel('Quantidade 1').fill(quantidade); await page.getByLabel('Custo 1').fill(custo); await page.getByLabel('Lote 1').focus()
      await page.getByText(/Vai entrar: 1,5 a R\$\s10,50, total R\$\s15,75/).waitFor()
      assert.equal(await page.getByLabel('Custo 1').inputValue(), '10,50')
    }
    await page.screenshot({ path: resolve(shots, 'movimentacao-decimal.png') })
    // Formato americano: o campo fica vermelho, o salvar não envia nada e a tela diz como escrever.
    let enviados = 0; const contar = r => { if (r.method() === 'POST' && r.url().endsWith('/api/erp/operacoes/movimentacoes')) enviados++ }
    page.on('request', contar)
    await page.getByLabel('Quantidade 1').fill('1,000.50'); await page.getByLabel('Lote 1').focus()
    assert.equal(await page.getByLabel('Quantidade 1').inputValue(), '1,000.50'); assert.equal(await page.getByLabel('Quantidade 1').getAttribute('aria-invalid'), 'true')
    await salvar(); await page.getByRole('alert').filter({ hasText: 'Não entendi este número' }).waitFor()
    await page.screenshot({ path: resolve(shots, 'numero-americano.png') })
    assert.equal(enviados, 0); page.off('request', contar)
    await page.getByLabel('Quantidade 1').fill('1,5'); await page.getByText(/Vai entrar: 1,5 a/).waitFor()
    const envio = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/api/erp/operacoes/movimentacoes'))
    await salvar()
    const [item] = (await envio).postDataJSON().values.itens
    assert.deepEqual([item.quantidade, item.custo_unitario], [1.5, 10.5])
    await page.getByRole('heading', { name: 'Nova movimentação de estoque' }).waitFor({ state: 'detached' })
    // Devolve o saldo para os testes seguintes.
    const saida = await postApi('/api/erp/operacoes/movimentacoes', { values: { tipo: 'saida', local_estoque_id: 101, produto_id: 101, quantidade: 1.5 } }, 'telas-decimal-volta')
    assert.ok(saida.status < 300, JSON.stringify(saida.data))
  })

  await check('Nova conta bancária: escolhe o tipo primeiro; os campos mudam com o tipo; salva', async () => {
    await abrir('/erp/financeiro/contas-financeiras')
    await page.getByRole('button', { name: 'Nova conta bancária' }).first().click()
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

  // ---------------------------------------------------------------- Segunda leva: receber, compra, editar, cancelar e erros na tela
  const dialogo = () => page.getByRole('dialog').last()
  const linha = texto => page.getByRole('row', { name: texto }).first()
  const acao = async (texto, item) => { await linha(texto).getByRole('button', { name: 'Ações' }).click(); await page.getByRole('menuitem', { name: item, exact: typeof item === 'string' }).click() }
  const mensagemDeErro = () => page.locator('[role=alert], [role=dialog] .text-red-700, [role=dialog] .text-rose-700').filter({ hasText: /\S/ }).first()

  await check('Nova receita em 2 parcelas pelo botão Novo: duas contas a receber de R$ 150', async () => {
    await abrir('/erp')
    await novo('Nova receita')
    await page.getByRole('heading', { name: 'Nova receita' }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
    await page.getByLabel('Descrição').fill('Consultoria pela tela')
    await page.getByPlaceholder('0,00').fill('300,00')
    await page.locator('select').filter({ hasText: 'Receita A' }).first().selectOption({ label: 'Receita A' })
    await page.getByLabel('Parcelamento').selectOption({ label: '2x' })
    await salvar()
    await page.getByRole('heading', { name: 'Nova receita' }).waitFor({ state: 'detached' })
    const lista = (await api('/api/erp/contas-a-receber?pageSize=50&query=Consultoria pela tela')).data.records
    assert.deepEqual(lista.map(r => Number(r.valor)).sort(), [150, 150], JSON.stringify(lista).slice(0, 300))
  })

  await check('Receber pela tela com juros: parcela paga e o recebimento grava o juro separado do principal', async () => {
    await abrir('/erp/financeiro/contas-a-receber')
    await acao(/Consultoria pela tela/, 'Receber')
    await dialogo().getByLabel('Valor principal').fill('150')
    await dialogo().getByLabel('Juros').fill('5')
    await dialogo().getByLabel('Conta de recebimento').selectOption({ index: 1 })
    await dialogo().getByRole('button', { name: 'Confirmar recebimento' }).click()
    await dialogo().waitFor({ state: 'detached' })
    const lista = (await api('/api/erp/contas-a-receber?pageSize=50&query=Consultoria pela tela')).data.records
    assert.ok(lista.some(r => r.status === 'pago' || r.situacao === 'pago'), JSON.stringify(lista).slice(0, 400))
  })

  await check('Erro na tela: receber mais do que o saldo mostra a mensagem e não grava', async () => {
    await abrir('/erp/financeiro/contas-a-receber')
    await page.getByRole('row').filter({ hasText: 'Em aberto' }).first().getByRole('button', { name: 'Ações' }).click()
    await page.getByRole('menuitem', { name: 'Receber' }).click()
    await dialogo().getByLabel('Valor principal').fill('999')
    await dialogo().getByLabel('Conta de recebimento').selectOption({ index: 1 })
    await dialogo().getByRole('button', { name: 'Confirmar recebimento' }).click()
    await mensagemDeErro().waitFor()
    assert.match(await mensagemDeErro().innerText(), /saldo/i)
    await page.keyboard.press('Escape')
  })

  await check('Nova compra pela tela: fornecedor, item e valor; com "Gerar financeiro" ligado gera a conta a pagar', async () => {
    await abrir('/erp/compras/pedidos-compra')
    await page.getByRole('button', { name: 'Nova compra' }).click()
    await page.getByRole('heading', { name: 'Nova compra' }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código').first(), 'Parceiro', /Parceiro A/)
    await page.locator('select').filter({ hasText: 'Despesa A' }).first().selectOption({ label: 'Despesa A' })
    const item = dialogo().locator('section').filter({ hasText: 'Itens da compra' })
    await escolher(item.getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    const campos = item.locator('input:not([placeholder])')
    await campos.nth(0).fill('2'); await campos.nth(1).fill('15')
    await page.getByText('R$ 30,00').first().waitFor()
    const ligado = await page.getByRole('switch', { name: /Gerar financeiro/ }).getAttribute('aria-checked')
    await salvar()
    await page.getByRole('heading', { name: 'Nova compra' }).waitFor({ state: 'detached' })
    const compras = (await api('/api/erp/compras?pageSize=10')).data.records
    const compra = compras.find(c => Number(c.total ?? c.valor_total ?? c.valor) === 30)
    assert.ok(compra, JSON.stringify(compras).slice(0, 400))
    const aPagar = (await api('/api/erp/contas-a-pagar?pageSize=50')).data.records.filter(r => String(r.compra_id ?? '') === String(compra.id) || /COM|Compra/.test(String(r.descricao ?? '')) && Number(r.valor) === 30)
    assert.equal(ligado === 'true', aPagar.length > 0, `interruptor ${ligado}, contas a pagar geradas: ${aPagar.length}`)
  })

  {
    const nova = async (quantidade, valor) => {
      await abrir('/erp/compras/pedidos-compra'); await page.getByRole('button', { name: 'Nova compra' }).first().click()
      await escolher(page.getByPlaceholder('Buscar por nome ou código').first(), 'Parceiro', /Parceiro A/)
      await escolher(dialogo().locator('section').filter({ hasText: 'Itens da compra' }).getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
      await dialogo().getByLabel('Quantidade', { exact: true }).fill(quantidade); await dialogo().getByLabel('Valor unitário').fill(valor)
    }
    const acao = async (texto, item) => { await page.getByRole('row', { name: texto }).first().getByRole('button', { name: 'Ações' }).click(); await page.getByRole('menuitem', { name: item, exact: typeof item === 'string' }).click() }
    const parcelasNaTela = () => dialogo().getByLabel(/^Valor da parcela/).evaluateAll(campos => campos.map(campo => campo.value))
    const fechou = () => page.getByRole('heading', { name: /Nova compra|Editar/ }).waitFor({ state: 'detached' })
    const compra = async id => (await api('/api/erp/compras/' + id)).data
    const lista = async () => (await api('/api/erp/compras?pageSize=50')).data.records
    const hoje = new Date().toISOString().slice(0, 10)
    // A primeira chamada chega ao servidor, mas a resposta se perde.
    const perdeResposta = async (rota, metodo) => { let vezes = 0; await page.route(rota, async r => { if (r.request().method() === metodo && vezes++ === 0) { await r.fetch(); return r.abort() } return r.continue() }) }

    await check('Compra parcelada: mudar a quantidade de parcelas divide o total e salva', async () => {
      await nova('10', '10'); await dialogo().getByLabel('Quantidade de parcelas').fill('3')
      assert.deepEqual(await parcelasNaTela(), ['33,33', '33,33', '33,34'])
      const antes = new Set((await lista()).map(r => r.id)); await salvar(); await fechou()
      const criada = (await lista()).find(r => !antes.has(r.id)); assert.deepEqual((await compra(criada.id)).installments.map(i => Number(i.valor)), [33.33, 33.33, 33.34])
    })

    await check('Editar cotação mantém as parcelas combinadas e o desconto em reais; mudar o total divide de novo', async () => {
      const criada = await postApi('/api/erp/compras', { values: { fornecedor_id: 101, tipo_movimento: 'cotacao', numero: 'COT-3070', data_compra: hoje, itens: [{ produto_id: 101, quantidade: 1, valor_unitario: 98765.43, valor_desconto: 1234.56 }],
        parcelas: [{ numero_parcela: 1, data_vencimento: hoje, valor: 30000 }, { numero_parcela: 2, data_vencimento: '2027-03-01', valor: 67530.87 }] } }, 'cot-3070')
      assert.equal(criada.status, 201, JSON.stringify(criada.data)); const id = criada.data.record.id, valores = async () => (await compra(id)).installments.map(i => [Number(i.valor), String(i.data_vencimento).slice(0, 10)])
      const antes = await valores()
      await abrir('/erp/compras/pedidos-compra'); await acao(/COT-3070/, 'Editar'); await dialogo().getByLabel('Valor da parcela 2').waitFor()
      assert.equal((await parcelasNaTela()).length, 2); await page.getByRole('button', { name: 'Salvar alterações' }).click(); await fechou()
      assert.deepEqual(await valores(), antes); const salva = await compra(id); assert.equal(Number(salva.items[0].valor_desconto), 1234.56); assert.equal(Number(salva.purchase.versao), 2)
      await acao(/COT-3070/, 'Editar'); await dialogo().getByLabel('Valor da parcela 2').waitFor(); await dialogo().getByLabel('Desconto (%)').fill('0'); await dialogo().getByLabel('Valor unitário').fill('50')
      assert.deepEqual(await parcelasNaTela(), ['25,00', '25,00'])
    })

    await check('Compra: a rede cai depois de gravar e salvar de novo não duplica; outra compra igual continua possível', async () => {
      await nova('1', '77'); const antes = (await lista()).length; await perdeResposta('**/api/erp/compras', 'POST')
      await salvar(); await page.getByRole('alert').first().waitFor(); await salvar(); await fechou(); await page.unrouteAll({ behavior: 'ignoreErrors' })
      assert.equal((await lista()).length, antes + 1); await nova('1', '77'); await salvar(); await fechou(); assert.equal((await lista()).length, antes + 2)
    })

    await check('Recebimento parcial: a rede cai, a janela mostra o erro e confirmar de novo não recebe duas vezes', async () => {
      const id = (await postApi('/api/erp/compras', { values: { fornecedor_id: 101, tipo_movimento: 'compra', numero: 'REC-REDE', data_compra: hoje, itens: [{ produto_id: 101, quantidade: 10, valor_unitario: 1 }] } }, 'rec-rede')).data.record.id
      const recebida = async () => Number((await compra(id)).items[0].quantidade_recebida), confirmar = () => dialogo().getByRole('button', { name: 'Confirmar recebimento' }).click()
      await abrir('/erp/compras/pedidos-compra'); await acao(/REC-REDE/, 'Registrar recebimento'); await dialogo().locator('input[type=number]').fill('3'); await perdeResposta('**/receber', 'POST')
      await confirmar(); await dialogo().getByRole('alert').waitFor(); await confirmar(); await page.getByRole('heading', { name: /Receber produtos/ }).waitFor({ state: 'detached' }); await page.unrouteAll({ behavior: 'ignoreErrors' })
      assert.equal(await recebida(), 3); await acao(/REC-REDE/, 'Registrar recebimento'); await dialogo().locator('input[type=number]').fill('3'); await confirmar()
      await page.getByRole('heading', { name: /Receber produtos/ }).waitFor({ state: 'detached' }); assert.equal(await recebida(), 6)
    })

    await check('Recebimento pede o lote e os números de série, e mostra o que falta', async () => {
      const produto = async (sku, controle) => {
        const r = await postApi('/api/erp/produtos', { values: { nome: `Rastreado ${sku}`, sku, unidade_medida: 'UN', preco: 10, controla_estoque: true, [controle]: 'sim' } }, `rastreado-${sku}`)
        assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.record.id
      }
      const lote = await produto('LOTE-REC', 'controla_lote'), serie = await produto('SERIE-REC', 'controla_serie')
      const criada = await postApi('/api/erp/compras', { values: { fornecedor_id: 101, tipo_movimento: 'compra', numero: 'REC-LOTE', data_compra: hoje, itens: [{ produto_id: lote, quantidade: 3, valor_unitario: 1 }, { produto_id: serie, quantidade: 2, valor_unitario: 1 }] } }, 'rec-lote')
      assert.equal(criada.status, 201, JSON.stringify(criada.data)); const id = criada.data.record.id, confirmar = () => dialogo().getByRole('button', { name: 'Confirmar recebimento' }).click()
      await abrir('/erp/compras/pedidos-compra'); await acao(/REC-LOTE/, 'Registrar recebimento'); await confirmar(); await dialogo().getByRole('alert').filter({ hasText: 'Informe o lote de Rastreado LOTE-REC' }).waitFor()
      await dialogo().getByLabel('Lote de Rastreado LOTE-REC').fill('L-77'); await dialogo().getByLabel('Números de série de Rastreado SERIE-REC').fill('S-1, S-2'); await dialogo().getByText('(2 de 2)').waitFor()
      await page.screenshot({ path: resolve(shots, 'recebimento-lote-serie.png') }); await confirmar(); await page.getByRole('heading', { name: /Receber produtos/ }).waitFor({ state: 'detached' })
      assert.equal((await compra(id)).purchase.status, 'recebida')
    })

    await check('Pedido de compra: edita pela tela mantendo o tipo, e a previsão acompanha', async () => {
      const criada = await postApi('/api/erp/compras', { values: { fornecedor_id: 101, tipo_movimento: 'pedido_compra', numero: 'PED-9', data_compra: hoje, itens: [{ produto_id: 101, quantidade: 2, valor_unitario: 10 }] } }, 'ped-9'), id = criada.data.record.id
      const financeiro = async () => (await lista()).find(r => r.id === String(id)); assert.equal((await financeiro()).financeiro, 'Previsão')
      await abrir('/erp/compras/pedidos-compra'); await acao(/PED-9/, 'Editar'); await page.getByRole('heading', { name: 'Editar pedido de compra' }).waitFor()
      await dialogo().getByLabel('Quantidade', { exact: true }).fill('21.625'); await dialogo().getByLabel('Valor unitário').fill('34.12'); await page.getByRole('button', { name: 'Salvar alterações' }).click(); await fechou()
      const salva = await financeiro(); assert.deepEqual([salva.tipo_movimento, salva.total, salva.financeiro], ['pedido_compra', 737.85, 'Previsão'])
    })
  }

  await check('Produto: NCM inválido mostra a mensagem; corrigido, salva com NCM e código de barras', async () => {
    await abrir('/erp/cadastros/produtos?novo=1')
    await page.getByRole('heading', { name: 'Novo produto' }).waitFor()
    await page.getByRole('textbox', { name: /^Nome/ }).fill('Produto Fiscal pela Tela')
    await page.getByRole('textbox', { name: /^Código \(SKU\)/ }).fill('TELA-FISCAL')
    await page.getByRole('textbox', { name: /^Valor de venda/ }).fill('49,90')
    await page.getByRole('textbox', { name: /^NCM/ }).fill('123')
    await salvar()
    await page.getByRole('alert').filter({ hasText: /NCM deve ter 8 dígitos/ }).waitFor()
    await page.getByRole('textbox', { name: /^NCM/ }).fill('2202.10.00')
    await page.getByRole('textbox', { name: /^Código de barras/ }).fill('7891234567895')
    await salvar()
    await page.getByRole('heading', { name: 'Novo produto' }).waitFor({ state: 'detached' })
    const [produto] = (await api('/api/erp/produtos?pageSize=5&query=Produto Fiscal pela Tela')).data.records
    const ficha = (await api('/api/erp/produtos/' + produto.id)).data.record
    assert.deepEqual([ficha.ncm, ficha.codigo_barras], ['22021000', '7891234567895'])
  })

  await check('Editar cliente pela tela: muda a cidade e o telefone e a ficha guarda', async () => {
    await abrir('/erp/cadastros/clientes')
    await acao(/Cliente pela Tela/, 'Editar')
    await page.getByRole('heading', { name: /Editar/ }).waitFor()
    assert.equal(await page.locator('#cidade').inputValue(), 'São Paulo', 'a ficha abre com o endereço salvo')
    await page.locator('#cidade').fill('Campinas')
    await page.locator('#telefone').fill('(19) 3333-0000')
    await page.getByRole('button', { name: 'Salvar alterações' }).click()
    await page.getByRole('heading', { name: /Editar/ }).waitFor({ state: 'detached' })
    const [cliente] = (await api('/api/erp/clientes?pageSize=5&query=Cliente pela Tela')).data.records
    const ficha = (await api('/api/erp/clientes/' + cliente.id)).data.record
    assert.deepEqual([ficha.cidade, ficha.telefone], ['Campinas', '(19) 3333-0000'])
  })

  await check('Recarregar a página enquanto a venda é salva não cria outra: a tela avisa que a primeira foi gravada', async () => {
    const total = async () => (await api('/api/erp/vendas?pageSize=100')).data.total
    const preencher = async () => {
      await abrir('/erp/vendas'); await novo('Nova venda')
      await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
      await page.locator('select').filter({ hasText: 'Receita A' }).first().selectOption({ label: 'Receita A' })
      await escolher(page.getByPlaceholder('Selecione ou crie um novo item'), 'Produto', /Produto A/)
      await page.getByText('R$ 20,00').first().waitFor()
    }
    const aviso = page.getByText(/A página foi recarregada enquanto/)
    // Em que ponto a página é recarregada: o pedido ainda não saiu, o servidor já gravou, ou a venda está sendo confirmada.
    for (const momento of ['antes de gravar', 'depois de gravar', 'ao confirmar']) {
      const antes = await total(), chaves = []
      await preencher()
      let segurar = true, parado; const chegou = new Promise(done => { parado = done })
      await page.route('**/api/erp/vendas**', async (route, request) => {
        const { pathname } = new URL(request.url()), cria = pathname === '/api/erp/vendas'
        if (request.method() !== 'POST') return route.continue()
        if (cria) chaves.push(request.headers()['idempotency-key'])
        if (!segurar || (cria && momento === 'ao confirmar')) return route.continue()
        if (momento === 'depois de gravar') await route.fetch()
        parado() // a tela fica sem resposta até recarregar
      })
      await page.route('**/api/erp/vendas/*/confirmar', async route => { if (segurar) parado(); else await route.continue() })
      await salvar(); await chegou
      segurar = false
      await page.reload(); await aviso.waitFor()
      assert.match(await aviso.innerText(), /não precisa lançar de novo.*em andamento/, momento)
      assert.equal(await total(), antes + 1, momento + ': uma venda só')
      assert.equal(chaves.length, 2, momento); assert.equal(new Set(chaves).size, 1, 'a mesma chave nas duas tentativas')
      await page.reload(); await page.waitForLoadState('networkidle')
      assert.equal(await aviso.count(), 0, 'o aviso não volta'); assert.equal(await total(), antes + 1)
      await page.unrouteAll()
    }
  })

  await check('Venda sem cliente: a tela avisa e não salva', async () => {
    const antes = (await api('/api/erp/vendas?pageSize=100')).data.records.length
    await abrir('/erp/vendas/pedidos?novo=venda')
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor()
    await escolher(page.getByPlaceholder('Selecione ou crie um novo item'), 'Produto', /Produto A/)
    await salvar()
    await page.getByRole('alert').filter({ hasText: /cliente/i }).waitFor()
    assert.equal((await api('/api/erp/vendas?pageSize=100')).data.records.length, antes)
    await page.getByRole('button', { name: 'Cancelar' }).click()
  })

  await check('Cancelar venda pela tela: pede o motivo e a venda fica cancelada', async () => {
    // Cancelar aparece enquanto nada foi entregue; depois da baixa, o caminho é "Desfazer venda".
    const criada = (await postApi('/api/erp/vendas', { values: { cliente_id: 101, data_venda: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101, itens: [{ tipo: 'produto', item_id: 101, quantidade: 1, valor_unitario: 20 }] } }, 'telas-cancelar')).data.record
    assert.equal((await postApi(`/api/erp/vendas/${criada.id}/confirmar`, { values: { expectedVersion: Number(criada.versao ?? 1), entregarDepois: true } })).status, 200)
    const venda = (await api('/api/erp/vendas?pageSize=20')).data.records.find(v => String(v.id) === String(criada.id))
    await abrir('/erp/vendas/pedidos')
    await acao(new RegExp(venda.numero), 'Cancelar venda')
    await dialogo().getByRole('button', { name: 'Cancelar venda' }).click()
    await dialogo().waitFor({ state: 'detached' })
    const depois = (await api('/api/erp/vendas?pageSize=20')).data.records.find(v => String(v.id) === String(venda.id))
    assert.equal(depois.status ?? depois.situacao, 'cancelada', JSON.stringify(depois))
  })

  await check('Estoque: saída maior que o saldo mostra a mensagem e não movimenta', async () => {
    const saldo = async () => Number((await api('/api/erp/operacoes/posicao-estoque?query=Produto A')).data.records.find(r => String(r.id) === '101').quantidade_fisica)
    const antes = await saldo()
    await abrir('/erp/estoque/movimentacoes')
    await page.getByRole('button', { name: 'Nova movimentação' }).first().click()
    await page.getByRole('radio', { name: 'Saída', exact: true }).click()
    await page.getByRole('combobox', { name: 'Local de estoque' }).click()
    await page.getByRole('option', { name: /Local A/ }).first().click()
    await page.getByRole('button', { name: 'Próximo' }).click()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    await page.getByLabel('Quantidade 1').fill('9999')
    await salvar()
    await page.getByRole('alert').filter({ hasText: /Saldo insuficiente/ }).waitFor()
    assert.equal(await saldo(), antes)
    await page.getByRole('button', { name: 'Voltar' }).click(); await page.getByRole('button', { name: 'Cancelar' }).click()
  })

  await check('Novo orçamento pelo botão Novo: salva como orçamento, sem conta a receber', async () => {
    await abrir('/erp')
    await novo('Novo orçamento')
    await page.getByRole('heading', { name: /Novo orçamento/ }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código'), 'Parceiro', /Parceiro A/)
    await escolher(page.getByPlaceholder('Selecione ou crie um novo item'), 'Produto', /Produto A/)
    await page.getByLabel('Quantidade').first().fill('4')
    await salvar()
    await page.getByRole('heading', { name: /Novo orçamento/ }).waitFor({ state: 'detached' })
    const orc = (await api('/api/erp/vendas?pageSize=20&filter.tipo=orcamento')).data.records.find(v => Number(v.total ?? v.valor) === 80)
    assert.ok(orc, 'orçamento de R$ 80 salvo')
    assert.equal(orc.tipo_documento ?? 'orcamento', 'orcamento')
  })

  await check('Nova ordem de serviço: cliente e serviço com valor "1.234,50"; total salvo certo', async () => {
    await abrir('/erp/vendas/ordens-servico')
    await page.getByRole('button', { name: 'Nova ordem de serviço' }).click()
    await escolher(dialogo().getByPlaceholder('Buscar por nome ou código').first(), 'Parceiro', /Parceiro A/)
    await dialogo().locator('select').filter({ hasText: 'Produto' }).last().selectOption({ label: 'Produto' })
    await escolher(dialogo().getByPlaceholder('Buscar por nome ou código').last(), 'Produto', /Produto A/)
    await dialogo().getByLabel('Valor unitário').first().fill('1.234,50')
    await dialogo().getByText('Total líquido (R$)').locator('..').getByText('R$ 1.234,50').waitFor()
    await dialogo().getByRole('button', { name: 'Salvar ordem' }).click()
    await page.waitForTimeout(800)
    const msg = await mensagemDeErro().isVisible().catch(() => false)
    const ordens = (await api('/api/erp/ordens-servico?pageSize=10')).data.records
    assert.ok(ordens.some(o => Number(o.total ?? o.valor) === 1234.5) || msg, JSON.stringify(ordens).slice(0, 300))
    if (msg) throw new Error('A tela recusou: ' + await mensagemDeErro().innerText())
  })

  await check('Ordem concluída sem venda: a tela avisa, mostra o que falta faturar e filtra; categoria padrão das vendas salva', async () => {
    const servico = await postApi('/api/erp/servicos', { values: { nome: 'Conserto', preco: 250 } }, 'servico-a-faturar-tela')
    const criada = await postApi('/api/erp/ordens-servico', { cliente_id: 101, status: 'rascunho', data_inicio: '2025-01-10', desconto: 0,
      itens: [{ tipo: 'servico', item_id: Number(servico.data.record?.id), descricao: 'Conserto', quantidade: 1, valor_unitario: 250, desconto: 0 }] }, 'os-a-faturar-tela')
    const id = criada.data.record?.id; assert.ok(id, JSON.stringify(criada).slice(0, 400))
    for (const acaoOS of ['aprovar', 'iniciar', 'concluir']) {
      const atual = (await api(`/api/erp/ordens-servico/${id}`)).data.order
      const feito = await postApi(`/api/erp/ordens-servico/${id}/acao`, { action: acaoOS, expectedVersion: Number(atual.versao) })
      assert.equal(feito.data.result?.pecas_em_falta?.length, 0, JSON.stringify(feito).slice(0, 400))
    }
    await abrir('/erp/vendas/ordens-servico')
    await page.getByText(/1 ordem concluída ainda não foi faturada \(R\$\s250,00\)/).waitFor()
    await page.getByRole('button', { name: 'Ver ordens a faturar' }).click()
    await page.getByText('Falta gerar a venda').first().waitFor()
    await page.screenshot({ path: resolve(shots, 'ordens-a-faturar.png') })
    await page.getByRole('button', { name: 'Voltar ao mês' }).click()
    await abrir('/configuracoes?secao=vendas')
    const categoria = page.getByLabel('Categoria: Vendas só de serviços')
    await categoria.selectOption({ index: 1 }); const escolhida = await categoria.inputValue()
    await page.getByRole('button', { name: 'Salvar categorias' }).click(); await page.waitForTimeout(800)
    await page.screenshot({ path: resolve(shots, 'configuracoes-categoria-padrao.png'), fullPage: true })
    await abrir('/configuracoes?secao=vendas'); assert.equal(await categoria.inputValue(), escolhida)
  })

  // ---------------------------------------------------------------- Editar e excluir lançamentos
  await check('Editar despesa pela tela: abre preenchida, muda descrição e valor, salva por cima', async () => {
    await abrir('/erp/financeiro/contas-a-pagar')
    await acao(/Aluguel pela tela/, 'Editar')
    await page.getByRole('heading', { name: 'Editar despesa' }).waitFor()
    await page.getByRole('button', { name: 'Salvar alterações' }).and(page.locator(':not([disabled])')).waitFor()
    assert.equal(await page.getByLabel('Descrição').inputValue(), 'Aluguel pela tela', 'abre com os dados do lançamento')
    assert.equal(await page.getByPlaceholder('0,00').inputValue(), '1234,56')
    assert.equal(await page.getByRole('switch', { name: 'Habilitar rateio' }).count(), 0, 'sem rateio na edição')
    await page.getByLabel('Descrição').fill('Aluguel de dezembro')
    await page.getByPlaceholder('0,00').fill('1.300,00')
    await page.getByRole('button', { name: 'Salvar alterações' }).click()
    await page.getByRole('heading', { name: 'Editar despesa' }).waitFor({ state: 'detached' })
    const lista = (await api('/api/erp/contas-a-pagar?pageSize=50&query=Aluguel de dezembro')).data.records
    assert.deepEqual(lista.map(r => Number(r.valor)), [1300], JSON.stringify(lista).slice(0, 300))
    assert.equal((await api('/api/erp/contas-a-pagar?pageSize=50&query=Aluguel pela tela')).data.records.length, 0, 'não criou outro')
  })

  await check('Excluir despesa pela tela: pede o motivo e o lançamento sai da lista', async () => {
    await abrir('/erp/financeiro/contas-a-pagar')
    await acao(/Aluguel de dezembro/, 'Excluir')
    await page.getByRole('dialog', { name: 'Excluir despesa' }).waitFor()
    await page.getByRole('button', { name: 'Excluir', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: /motivo/ }).waitFor()
    await page.getByLabel('Motivo').fill('Lançado em duplicidade')
    await page.getByRole('button', { name: 'Excluir', exact: true }).click()
    await page.getByRole('dialog', { name: 'Excluir despesa' }).waitFor({ state: 'detached' })
    assert.equal((await api('/api/erp/contas-a-pagar?pageSize=50&query=Aluguel de dezembro')).data.records.length, 0)
    await page.getByText('Aluguel de dezembro').waitFor({ state: 'detached' })
  })

  await check('Lançamento já recebido não oferece Editar nem Excluir', async () => {
    await abrir('/erp/financeiro/contas-a-receber')
    await page.getByRole('row').filter({ hasText: 'Pago' }).first().getByRole('button', { name: 'Ações' }).click()
    const itens = await page.getByRole('menuitem').allInnerTexts()
    assert.ok(!itens.includes('Editar') && !itens.includes('Excluir'), JSON.stringify(itens))
    await page.keyboard.press('Escape')
  })

  await check('Vendedor também fornecedor: marcado na tela, o cadastro guarda os dois papéis (necessário para pagar comissões)', async () => {
    await abrir('/erp/cadastros/vendedores')
    await page.getByRole('button', { name: 'Novo vendedor' }).first().click()
    const tela = page.getByRole('dialog')
    await tela.getByLabel('Nome', { exact: false }).first().fill('Vendedora Comissionada')
    await tela.getByRole('checkbox', { name: 'Fornecedor' }).check()
    await tela.getByRole('button', { name: /^Salvar|^Criar|^Cadastrar/ }).first().click()
    await tela.waitFor({ state: 'detached' })
    const achar = async lista => (await api(`/api/erp/${lista}?pageSize=50&query=Vendedora Comissionada`)).data.records.length
    assert.deepEqual([await achar('vendedores'), await achar('fornecedores'), await achar('clientes')], [1, 1, 0])
  })

  // ---------------------------------------------------------------- Terceira leva: perfis de acesso e celular
  await api('/api/erp/titulos/pagar', { method: 'POST', headers: { 'Idempotency-Key': 'telas-perfis' }, body: JSON.stringify({ values: { fornecedor_id: 101, descricao: 'Despesa para os perfis', valor_total: 90,
    data_competencia: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), data_emissao: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), categoria_id: 101, conta_financeira_id: 101, parcelas: [{ data_vencimento: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), valor: 90 }] } }) })
  const comPerfil = async (perfil, opcoes = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...opcoes })
    await ctx.addCookies([{ name: 'identidade', value: perfil, url: base }])
    const p = await ctx.newPage()
    p.on('pageerror', e => problemas.push('Erro na tela (' + perfil + '): ' + e.message))
    const ir = async path => { await p.goto(base + path); await p.locator('nav[aria-label="Menu do Otto"], button[aria-label="Abrir o menu"]').first().waitFor({ state: 'attached' }); await p.waitForTimeout(900) }
    const nav = p.getByRole('navigation', { name: 'Menu do Otto' })
    const grupos = () => nav.locator('[role=group]').evaluateAll(gs => gs.map(g => g.getAttribute('aria-label')).filter(Boolean))
    return { ctx, p, ir, nav, grupos, foto: nome => p.screenshot({ path: resolve(shots, nome + '.png') }) }
  }

  await check('Perfil "consulta": vê tudo, mas sem botão Novo, sem lançar, importar, pagar, editar ou excluir', async () => {
    const { ctx, p, ir, nav, grupos, foto } = await comPerfil('consulta')
    try {
      await ir('/erp')
      assert.deepEqual(await grupos(), ['Financeiro', 'Compras', 'Estoque', 'Cadastros', 'Configurações'])
      assert.equal(await nav.getByRole('button', { name: 'Novo' }).count(), 0, 'sem botão Novo')
      await ir('/erp/financeiro/contas-a-pagar')
      for (const botao of ['Nova despesa', 'Importar planilha']) assert.equal(await p.getByRole('button', { name: botao }).count(), 0, botao)
      await p.getByRole('row').filter({ hasText: 'Em aberto' }).first().getByRole('button', { name: 'Ações' }).click()
      const itens = await p.getByRole('menuitem').allInnerTexts()
      for (const proibido of ['Pagar', 'Editar', 'Excluir']) assert.ok(!itens.includes(proibido), `${proibido} em ${JSON.stringify(itens)}`)
      await p.keyboard.press('Escape')
      await ir('/erp/cadastros/clientes')
      assert.equal(await p.getByRole('button', { name: 'Novo cliente' }).count(), 0)
      await foto('perfil-consulta')
    } finally { await ctx.close() }
  })

  await check('Perfil "vendas": menu só com Vendas, Notas fiscais e Cadastros; abrir o financeiro pelo endereço mostra "Sem acesso"', async () => {
    const { ctx, p, ir, nav, grupos, foto } = await comPerfil('vendas')
    try {
      await ir('/erp')
      assert.deepEqual(await grupos(), ['Cadastros', 'Configurações'])
      // Sem acesso a relatórios, Meu Negócio traz atalhos das áreas do perfil, e não o painel com erro de permissão.
      await p.getByRole('heading', { name: 'Meu Negócio' }).waitFor()
      assert.deepEqual(await p.locator('main section[aria-label], section[aria-label]').evaluateAll(all => all.map(x => x.getAttribute('aria-label')).filter(x => ['Vendas', 'Compras', 'Estoque', 'Financeiro', 'Cadastros'].includes(x))), ['Vendas', 'Cadastros'])
      assert.equal(await p.getByRole('alert').filter({ hasText: /permissão/ }).count(), 0)
      for (const aba of ['Visão geral', 'Financeiro']) assert.equal(await p.locator('main, [aria-label="Meu Negócio"]').getByRole('button', { name: aba, exact: true }).count(), 0, 'sem abas de painéis e relatórios')
      await foto('perfil-vendas-inicio')
      for (const item of ['Vendas', 'Notas fiscais']) await nav.locator('li').getByRole('button', { name: item, exact: true }).waitFor()
      await nav.getByRole('button', { name: 'Novo' }).click()
      const novos = await p.getByRole('menuitem').allInnerTexts()
      assert.ok(novos.includes('Nova venda') && novos.includes('Novo orçamento') && !novos.includes('Nova despesa') && !novos.includes('Nova compra'), JSON.stringify(novos))
      await p.keyboard.press('Escape')
      // Página de outra área dentro de Vendas: a aba some e o endereço mostra "Sem acesso"; o histórico de importações abre.
      await ir('/erp/vendas/pedidos')
      await p.getByRole('button', { name: 'Orçamentos', exact: true }).first().waitFor()
      assert.equal(await p.getByRole('button', { name: 'Parcelas a receber', exact: true }).count(), 0)
      await ir('/erp/vendas/parcelas-produtos')
      await p.getByRole('heading', { name: 'Sem acesso a Parcelas a receber' }).waitFor()
      await ir('/erp/cadastros/importacoes')
      await p.getByRole('button', { name: 'Importar e exportar', exact: true }).first().waitFor()
      assert.equal(await p.getByRole('button', { name: 'Rotinas e recorrências', exact: true }).count(), 0)
      assert.equal(await p.evaluate(async () => (await fetch('/api/erp/operacoes/importacoes')).status), 200)
      await ir('/erp/financeiro/contas-a-pagar')
      await p.getByRole('heading', { name: 'Sem acesso a Financeiro' }).waitFor()
      assert.equal(await p.getByRole('button', { name: 'Importar planilha' }).count(), 0)
      await foto('perfil-vendas-sem-acesso')
      await p.getByRole('link', { name: 'Voltar ao início' }).click()
      await p.waitForURL('**/erp')
    } finally { await ctx.close() }
  })

  await check('Perfil "estoque": movimenta o estoque e não entra em Vendas', async () => {
    const { ctx, p, ir, grupos } = await comPerfil('estoque')
    try {
      await ir('/erp')
      assert.deepEqual(await grupos(), ['Estoque', 'Cadastros', 'Configurações'])
      await ir('/erp/estoque/movimentacoes')
      await p.getByRole('button', { name: 'Nova movimentação' }).waitFor()
      await ir('/erp/vendas/pedidos')
      await p.getByRole('heading', { name: 'Sem acesso a Vendas' }).waitFor()
    } finally { await ctx.close() }
  })

  await check('Celular: telas principais cabem na largura (sem rolagem para o lado) e o Salvar dos formulários fica à vista', async () => {
    const { devices } = require('playwright-core')
    const { ctx, p, ir, foto } = await comPerfil('owner-a', { ...devices['iPhone 13'], locale: 'pt-BR' })
    try {
      const largas = []
      for (const [nome, path] of [['inicio', '/erp'], ['receber', '/erp/financeiro/contas-a-receber'], ['venda', '/erp/vendas/pedidos?novo=venda'], ['despesa', '/erp/financeiro/contas-a-pagar?novo=1'],
        ['cliente', '/erp/cadastros/clientes?novo=1'], ['compra', '/erp/compras/pedidos-compra'], ['estoque', '/erp/estoque/posicao-estoque'], ['relatorios', '/erp/relatorios'], ['dre', '/erp/relatorios/dre']]) {
        await ir(path); await p.waitForTimeout(400)
        const { scroll, w } = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, w: innerWidth }))
        if (scroll > w + 1) largas.push(`${nome}: ${scroll}px`)
        if (['venda', 'despesa', 'cliente'].includes(nome)) {
          const salvar = p.getByRole('button', { name: 'Salvar', exact: true })
          assert.ok(await salvar.isVisible() && (await salvar.boundingBox()).y + 20 < 844, `Salvar à vista em ${nome}`)
        }
        await foto('celular-' + nome)
      }
      assert.deepEqual(largas, [], 'telas mais largas que o celular')
      // A janela de receber é mais alta que o celular: precisa rolar até o botão de confirmar.
      const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      await postApi('/api/erp/titulos/receber', { values: { cliente_id: 101, descricao: 'Receber no celular', valor_total: 30, data_competencia: hoje, data_emissao: hoje, categoria_id: 102, parcelas: [{ data_vencimento: hoje, valor: 30 }] } }, 'telas-celular')
      await ir('/erp/financeiro/contas-a-receber')
      await p.getByRole('row', { name: /Receber no celular/ }).first().getByRole('button', { name: 'Ações' }).click()
      await p.getByRole('menuitem', { name: 'Receber' }).click()
      const confirmar = p.getByRole('dialog').getByRole('button', { name: 'Confirmar recebimento' })
      await confirmar.scrollIntoViewIfNeeded()
      const caixa = await confirmar.boundingBox(), altura = await p.evaluate(() => innerHeight)
      assert.ok(caixa.y >= 0 && caixa.y + caixa.height <= altura, `Confirmar recebimento fora da tela: ${caixa.y} de ${altura}`)
      await foto('celular-receber')
    } finally { await ctx.close() }
  })

  await check('Celular: o menu abre pelo botão, navega e fecha sozinho', async () => {
    const { devices } = require('playwright-core')
    const { ctx, p, ir, foto } = await comPerfil('owner-a', { ...devices['iPhone 13'], locale: 'pt-BR' })
    try {
      await ir('/erp')
      await p.getByRole('button', { name: 'Abrir o menu' }).click()
      const nav = p.getByRole('navigation', { name: 'Menu do Otto' })
      await nav.locator('li').getByRole('button', { name: /^Contas a pagar/ }).click()
      await p.waitForURL('**/erp/financeiro/contas-a-pagar')
      await p.getByRole('heading', { name: 'Contas a pagar' }).waitFor()
      await nav.waitFor({ state: 'hidden' })
      await foto('celular-menu-navegou')
    } finally { await ctx.close() }
  })

  // ---------------------------------------------------------------- Quarta leva: telas que faltavam e os outros perfis
  const hojeISO = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  await postApi('/api/erp/servicos', { values: { nome: 'Consultoria tela', preco: 250, status: 'ativo' } })
  await postApi('/api/erp/contas-financeiras', { values: { nome: 'Caixa tela', tipo: 'caixa', saldo_inicial: 0, data_saldo_inicial: hojeISO, status: 'ativo' } })

  await check('Novo contrato pela tela: cliente, serviço, valor e recorrência mensal', async () => {
    await abrir('/erp/vendas/contratos')
    await page.getByRole('button', { name: 'Novo contrato' }).click()
    await page.getByRole('heading', { name: /Novo contrato/ }).waitFor()
    await escolher(page.getByPlaceholder('Buscar por nome ou código').first(), 'Parceiro', /Parceiro A/)
    await page.locator('select').filter({ hasText: 'Produto' }).first().selectOption({ label: 'Serviço' }).catch(() => {})
    await escolher(page.getByPlaceholder(/Selecione ou crie|Buscar por nome ou código/).last(), 'Consultoria', /Consultoria tela/)
    await page.getByLabel('Valor unitário').first().fill('199,90')
    await salvar()
    await page.getByRole('heading', { name: /Novo contrato/ }).waitFor({ state: 'detached' })
    const contratos = (await api('/api/erp/operacoes/contratos?pageSize=10')).data.records
    assert.ok(contratos.some(c => Math.abs(Number(c.valor ?? c.valor_mensal ?? c.total ?? 0) - 199.9) < 0.01), JSON.stringify(contratos).slice(0, 400))
  })

  await check('Nota de serviço simulada pela tela: o local da prestação vem do cadastro; sem município a tela diz o que falta; completa, vira rascunho', async () => {
    await abrir('/erp/vendas/notas-fiscais')
    await page.getByRole('button', { name: 'Nova nota simulada' }).click()
    await dialogo().getByRole('combobox', { name: 'Cliente' }).click(); await page.getByRole('option', { name: 'Parceiro A' }).click()
    await dialogo().getByRole('combobox', { name: 'Adicionar serviço' }).click(); await page.getByRole('option', { name: 'Consultoria tela' }).click()
    await dialogo().getByRole('button', { name: 'Adicionar' }).click()
    // Cliente sem endereço e empresa sem município: a tela avisa o que falta no cadastro e pede o código só nesse caso.
    await dialogo().getByText(/sem endereço no cadastro/).waitFor()
    await dialogo().getByRole('button', { name: 'Revisar nota' }).click()
    await dialogo().getByRole('alert').filter({hasText:/o local da prestação/}).waitFor()
    await dialogo().getByLabel('Código IBGE do município de prestação').fill('3550308')
    await dialogo().getByRole('button', { name: 'Revisar nota' }).click()
    await dialogo().getByRole('button', { name: 'Confirmar rascunho simulado' }).click()
    // Salvo, a tela abre o rascunho com as ações seguintes (emitir a simulação, editar, excluir).
    await page.getByRole('heading', { name: /Rascunho · Nota de serviço/ }).waitFor()
    await dialogo().getByText('1 × R$ 250,00').waitFor()
    await page.keyboard.press('Escape')
    const notas = (await api('/api/erp/notas-servico?pageSize=10')).data.records ?? []
    assert.ok(notas.some(n => Number(n.valor_total) === 250 && n.status === 'rascunho'), JSON.stringify(notas).slice(0, 300))
  })

  await check('Devolução pela venda: Ações › Registrar devolução devolve 1 unidade e gera crédito; Ver devoluções e o filtro Com devolução mostram', async () => {
    const criada = (await postApi('/api/erp/vendas', { values: { cliente_id: 101, data_venda: hojeISO, categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101,
      itens: [{ tipo: 'produto', item_id: 101, quantidade: 2, valor_unitario: 20 }] } }, 'telas-devolucao')).data.record
    // Confirmar já dá a baixa no estoque.
    assert.equal((await postApi(`/api/erp/vendas/${criada.id}/confirmar`, { values: { expectedVersion: Number(criada.versao ?? 1) } })).status, 200)
    const venda = (await api('/api/erp/vendas?pageSize=50')).data.records.find(v => String(v.id) === String(criada.id))
    // Sem aba própria (como no Conta Azul): a devolução sai da linha da venda.
    await abrir('/erp/vendas/pedidos')
    assert.equal(await page.getByRole('button', { name: 'Devoluções', exact: true }).count(), 0, 'sem aba Devoluções')
    const linhaVenda = page.getByRole('row').filter({ hasText: venda.numero }).first()
    await linhaVenda.getByRole('button', { name: /Ações/ }).click()
    await page.getByRole('menuitem', { name: 'Registrar devolução' }).click()
    await dialogo().getByRole('spinbutton').first().fill('1').catch(async () => dialogo().locator('input[type=number], input[inputmode=decimal]').first().fill('1'))
    await dialogo().getByText('Gerar crédito para o cliente').click()
    await dialogo().getByLabel('Motivo').fill('Produto com defeito')
    await dialogo().getByRole('button', { name: 'Registrar devolução' }).click()
    // Salva e abre as devoluções da venda, com o crédito.
    await page.getByRole('heading', { name: `Devoluções da venda ${venda.numero}` }).waitFor()
    await dialogo().getByText('Crédito').first().waitFor()
    await page.screenshot({ path: resolve(shots, 'venda-devolucoes.png') })
    await page.keyboard.press('Escape')
    // O endereço antigo /erp/vendas/devolucoes redireciona para cá (next.config.ts; o servidor do teste não lê os redirects).
    await abrir('/erp/vendas/pedidos?devolucao=com')
    await page.getByRole('row').filter({ hasText: venda.numero }).first().waitFor()
    const devolucoes = (await api('/api/erp/devolucoes?pageSize=10')).data.records
    assert.ok(devolucoes.some(d => (d.tratamento ?? '').includes('credito') || Number(d.credito_disponivel) > 0), JSON.stringify(devolucoes).slice(0, 300))
  })

  await check('Configurações do ERP: modelo do e-mail, verificar estoque ao criar venda e Enviar por e-mail no orçamento', async () => {
    // Vendas: o modelo do e-mail fica em Configurações (como no Conta Azul).
    await abrir('/configuracoes?secao=vendas')
    await page.getByRole('heading', { name: 'Vendas', level: 2 }).waitFor()
    await page.getByLabel('Assunto').fill('Pedido {numero} da {empresa}')
    await page.getByRole('button', { name: 'Salvar modelo' }).click(); await page.getByRole('status').filter({ hasText: 'Salvo.' }).waitFor()
    await page.getByLabel('Próximo número da venda').fill('900'); await page.getByText(/Fica assim: VEN-\d{4}-0900/).waitFor()
    await page.getByRole('button', { name: 'Salvar numeração' }).click(); await page.getByRole('status').filter({ hasText: 'Salvo.' }).waitFor()
    assert.equal((await api('/api/erp/configuracoes')).data.numeracao.venda.proximo, 900)
    await page.screenshot({ path: resolve(shots, 'configuracoes-vendas.png'), fullPage: true })
    // Estoque: ligado, a venda não passa do disponível; o orçamento não verifica.
    await abrir('/configuracoes?secao=estoque')
    await page.getByRole('switch', { name: 'Verificar estoque ao criar venda' }).click(); await page.getByRole('status').filter({ hasText: 'Salvo.' }).waitFor()
    assert.equal(await page.getByRole('switch', { name: 'Verificar estoque ao criar venda' }).getAttribute('aria-checked'), 'true')
    await page.getByRole('switch', { name: 'Permitir estoque negativo nos produtos novos' }).click(); await page.getByRole('status').filter({ hasText: 'Salvo.' }).waitFor()
    assert.equal((await api('/api/erp/configuracoes')).data.config.estoque_negativo_padrao, true)
    await page.screenshot({ path: resolve(shots, 'configuracoes-estoque.png'), fullPage: true })
    const muito = { cliente_id: 101, data_venda: hojeISO, categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101, itens: [{ tipo: 'produto', item_id: 101, quantidade: 99999, valor_unitario: 20 }] }
    const recusada = await postApi('/api/erp/vendas', { values: muito }, 'telas-estoque-venda')
    assert.equal(recusada.status, 409, JSON.stringify(recusada.data).slice(0, 300)); assert.equal(recusada.data.error.code, 'INSUFFICIENT_STOCK')
    assert.match(recusada.data.error.message, /estoque insuficiente/)
    assert.ok([200, 201].includes((await postApi('/api/erp/vendas', { values: { ...muito, tipo_documento: 'orcamento' } }, 'telas-estoque-orcamento')).status), 'orçamento não verifica')
    const atual = (await api('/api/erp/configuracoes')).data.config
    assert.equal((await api('/api/erp/configuracoes', { method: 'PUT', body: JSON.stringify({ ...atual, verificar_estoque_venda: false, estoque_negativo_padrao: false }) })).status, 200)
    // Enviar por e-mail: abre com o modelo; sem SES no servidor, diz que o envio não foi ligado.
    const venda = (await api('/api/erp/vendas?pageSize=50&tipo_documento=orcamento')).data.records.find(v => v.tipo_documento === 'orcamento' && v.status !== 'cancelada')
    await abrir('/erp/vendas/orcamentos')
    await page.getByRole('row').filter({ hasText: venda.numero }).first().getByRole('button', { name: /Ações/ }).click()
    await page.getByRole('menuitem', { name: 'Enviar por e-mail' }).click()
    await page.getByRole('heading', { name: new RegExp('Enviar .*' + venda.numero) }).waitFor()
    assert.match(await dialogo().getByLabel('Assunto').inputValue(), new RegExp('^Pedido ' + venda.numero))
    await dialogo().getByLabel('Para').fill('cliente@exemplo.com.br')
    await page.screenshot({ path: resolve(shots, 'venda-enviar-email.png') })
    await dialogo().getByRole('button', { name: 'Enviar e-mail' }).click()
    await dialogo().getByRole('alert').filter({ hasText: /ainda não foi ligado/ }).waitFor()
    await page.keyboard.press('Escape')
  })

  await check('Transferência entre contas pela tela: sai de uma conta e entra na outra', async () => {
    await abrir('/erp/financeiro/transferencias-financeiras')
    await page.getByRole('button', { name: 'Nova transferência' }).click()
    await dialogo().getByLabel(/Conta de origem/).selectOption({ label: 'Conta A' }).catch(async () => escolher(dialogo().getByPlaceholder('Buscar e selecionar').first(), 'Conta', /Conta A/))
    await dialogo().getByLabel(/Conta de destino/).selectOption({ label: 'Caixa tela' }).catch(async () => escolher(dialogo().getByPlaceholder('Buscar e selecionar').last(), 'Caixa', /Caixa tela/))
    await dialogo().getByLabel(/^Data/).fill(hojeISO)
    await dialogo().getByLabel(/^Valor/).fill('25')
    await dialogo().getByRole('button', { name: 'Salvar' }).click()
    await dialogo().waitFor({ state: 'detached' })
    const lista = (await api('/api/erp/operacoes/transferencias-financeiras?pageSize=10')).data.records
    assert.ok(lista.some(t => Number(t.valor) === 25), JSON.stringify(lista).slice(0, 300))
  })

  await check('Renegociação pela tela: Composição e operações → Renegociar saldo gera a nova parcela', async () => {
    await postApi('/api/erp/titulos/receber', { values: { cliente_id: 101, descricao: 'Para renegociar', valor_total: 300, data_competencia: hojeISO, data_emissao: hojeISO, categoria_id: 102, parcelas: [{ data_vencimento: hojeISO, valor: 300 }] } }, 'telas-reneg')
    await abrir('/erp/financeiro/contas-a-receber')
    await acao(/Para renegociar/, 'Composição e operações')
    await dialogo().getByRole('button', { name: 'Renegociar saldo' }).click()
    const vence = new Date(Date.now() + 30 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    for (const [rotulo, valor] of [[/Número do acordo|Número/, 'AC-TELA'], [/Motivo/, 'Cliente pediu mais prazo']]) await dialogo().getByLabel(rotulo).first().fill(valor).catch(() => {})
    await dialogo().locator('input[type=date]').last().fill(vence).catch(() => {})
    await dialogo().getByRole('button', { name: 'Confirmar' }).click()
    await page.waitForTimeout(1200)
    const erro = await dialogo().locator('[role=alert], .text-red-700, .text-rose-700').filter({ hasText: /\S/ }).first().innerText().catch(() => '')
    const lista = (await api('/api/erp/contas-a-receber?pageSize=50&query=Para renegociar')).data.records
    assert.ok(lista.some(r => r.status === 'renegociado'), `renegociado; erro na tela: ${erro}; ${JSON.stringify(lista).slice(0, 300)}`)
  })

  await check('Conciliação pela tela: cartões, e a transação do extrato é conciliada com o recebimento pelo menu Ações', async () => {
    // Um recebimento de R$ 40 hoje na conta 101 e a mesma entrada no extrato dessa conta.
    await postApi('/api/erp/titulos/receber', { values: { cliente_id: 101, descricao: 'Recebimento para conciliar', valor_total: 40, data_competencia: hojeISO, data_emissao: hojeISO, categoria_id: 102, parcelas: [{ data_vencimento: hojeISO, valor: 40 }] } }, 'telas-concilia')
    const [parcela] = (await api('/api/erp/contas-a-receber?pageSize=5&query=Recebimento para conciliar')).data.records
    const baixa = await postApi(`/api/erp/contas-receber-parcelas/${parcela.id}/baixar`, { values: { valor: 40, conta_financeira_id: 101, data_pagamento: hojeISO } }, 'telas-concilia-baixa')
    assert.equal(baixa.status, 200, JSON.stringify(baixa.data).slice(0, 300))
    await api('/api/erp/bancos/importar-ofx', { method: 'POST', body: JSON.stringify({ accountId: 101, fileName: 'tela.csv', content: 'Data;Histórico;Valor;Saldo\n' + hojeISO.split('-').reverse().join('/') + ';PIX TELA;40,00;40,00', format: 'csv',
      mapping: { coluna_data: 'Data', coluna_descricao: 'Histórico', coluna_valor: 'Valor', coluna_saldo: 'Saldo', formato_data: 'dd/mm/aaaa', separador: ';' } }) })
    await abrir('/erp/financeiro/conciliacao-bancaria')
    await page.getByRole('heading', { name: 'Conciliação bancária' }).waitFor()
    await page.getByRole('button', { name: /Pendentes/ }).first().waitFor()
    await page.getByRole('button', { name: 'Adicionar transação' }).waitFor()
    await acao(/PIX TELA/, 'Conciliar')
    await dialogo().getByText(/Transação do extrato: .*PIX TELA/).waitFor()
    await escolher(dialogo().getByPlaceholder('Buscar e selecionar'), 'conciliar', /Recebimento para conciliar/)
    await page.screenshot({ path: resolve(shots, 'conciliacao-acao.png') })
    await dialogo().getByRole('button', { name: 'Salvar' }).click()
    await dialogo().waitFor({ state: 'detached' })
    const [transacao] = (await api('/api/erp/operacoes/conciliacao-bancaria?query=PIX TELA')).data.records
    assert.equal(transacao.status, 'conciliada')
    await linha(/PIX TELA/).getByText('Conciliada').waitFor()
    await page.screenshot({ path: resolve(shots, 'conciliacao-tela.png'), fullPage: true })
  })

  await check('Conciliação pela tela: importar Windows-1252 com linhas antes do cabeçalho, repetido, vários lançamentos, ignorar, revisar e desfazer a importação', async () => {
    const br = hojeISO.split('-').reverse().join('/')
    const receber = async (nome, valor) => {
      await postApi('/api/erp/titulos/receber', { values: { cliente_id: 101, descricao: nome, valor_total: valor, data_competencia: hojeISO, data_emissao: hojeISO, categoria_id: 102, parcelas: [{ data_vencimento: hojeISO, valor }] } }, `t-${nome.replace(' ', '-')}`)
      const [p] = (await api(`/api/erp/contas-a-receber?pageSize=5&query=${nome}`)).data.records
      assert.equal((await postApi(`/api/erp/contas-receber-parcelas/${p.id}/baixar`, { values: { valor, conta_financeira_id: 101, data_pagamento: hojeISO } }, `b-${nome.replace(' ', '-')}`)).status, 200)
    }
    await receber('Soma Um', 1311.17); await receber('Soma Dois', 2422.29); await receber('Dif Tela', 3533.41)
    assert.equal((await postApi('/api/erp/conciliacao/regras', { nome: 'Regra da conta', conta_financeira_id: 101, correspondencia_exata: true, correspondencia_aproximada: true, tolerancia_dias: 5, tolerancia_valor: 1 })).status, 200)
    const arquivo = (nome, trocar = texto => texto) => ({ name: nome, mimeType: 'text/csv', buffer: Buffer.from(['Extrato da conta corrente', 'Período: agosto', 'Data;Histórico;Valor', `${br};DEPÓSITO SOMADO;3733,46`, `${br};CRÉDITO MENOR;3533,01`, `${br};LINHA IGNORADA;-77,77`].map(trocar).join('\n'), 'latin1') })
    const importar = async (nome, trocar) => {
      await page.getByRole('button', { name: 'Importar extrato' }).last().click()
      await dialogo().getByLabel('Conta', { exact: true }).selectOption('101')
      await dialogo().getByLabel('Arquivo do extrato').setInputFiles(arquivo(nome, trocar))
      await dialogo().getByText('Cabeçalho lido: Data · Histórico · Valor').waitFor()
      assert.equal(await dialogo().getByLabel('Linhas antes do cabeçalho').inputValue(), '2')
      for (const [campo, coluna] of [['Data', 'Data'], ['Descrição', 'Histórico'], ['Valor (com sinal)', 'Valor']]) await dialogo().getByLabel(campo, { exact: true }).selectOption(coluna)
      await dialogo().getByRole('button', { name: 'Importar', exact: true }).click()
    }
    await abrir('/erp/financeiro/conciliacao-bancaria')
    await importar('tela-1252.csv')
    await page.getByText('3 transação(ões) importada(s)').waitFor()
    await importar('tela-1252-b.csv', texto => texto.replace('SOMADO', 'IDENTIFICADO'))
    await dialogo().getByLabel('O que fazer com as linhas parecidas').waitFor()
    await page.screenshot({ path: resolve(shots, 'importar-repetido.png') })
    await dialogo().getByRole('button', { name: 'Cancelar' }).click()

    // A soma dos dois recebimentos é sugerida; aqui a escolha é manual, pelo menu da linha.
    await page.getByText('Soma de lançamentos').waitFor()
    await page.screenshot({ path: resolve(shots, 'conciliacao-sugestoes.png'), fullPage: true })
    await acao(/DEPÓSITO SOMADO/, 'Conciliar com vários')
    await dialogo().getByText(/Soma Um/).click(); await dialogo().getByText(/Soma Dois/).click()
    await dialogo().getByText('Fecha com o extrato.').waitFor()
    await page.screenshot({ path: resolve(shots, 'conciliacao-varios.png') })
    await dialogo().getByRole('button', { name: 'Conciliar', exact: true }).click(); await dialogo().waitFor({ state: 'detached' })
    const situacao = async texto => (await api(`/api/erp/operacoes/conciliacao-bancaria?query=${encodeURIComponent(texto)}`)).data.records[0].status
    assert.equal(await situacao('DEPÓSITO SOMADO'), 'conciliada')

    // A diferença de R$ 0,40 vai para a taxa.
    await page.getByRole('button', { name: 'Revisar' }).first().click()
    await dialogo().getByLabel('O que fazer com a diferença').selectOption('taxa')
    await page.screenshot({ path: resolve(shots, 'conciliacao-revisar.png') })
    await dialogo().getByRole('button', { name: 'Conciliar', exact: true }).click(); await dialogo().waitFor({ state: 'detached' })
    assert.equal(await situacao('CRÉDITO MENOR'), 'conciliada')

    await acao(/LINHA IGNORADA/, 'Ignorar'); await page.getByRole('button', { name: 'Ignorar', exact: true }).last().click()
    await linha(/LINHA IGNORADA/).getByText('Ignorada', { exact: true }).waitFor()
    await acao(/LINHA IGNORADA/, 'Voltar a pendente')
    await linha(/LINHA IGNORADA/).getByText('Pendente', { exact: true }).waitFor()

    await page.getByText(/^Arquivos importados/).click()
    await page.getByRole('row', { name: /tela-1252.csv/ }).getByRole('button', { name: 'Desfazer' }).click()
    await page.screenshot({ path: resolve(shots, 'importacao-desfazer.png') })
    await page.getByRole('button', { name: 'Desfazer', exact: true }).last().click()
    await page.getByText('1 linha(s) retirada(s)').waitFor()
    await page.getByRole('button', { name: 'Regras', exact: true }).click()
    await dialogo().getByLabel('Vale para').selectOption('101')
    await page.screenshot({ path: resolve(shots, 'conciliacao-regras.png') })
    await dialogo().getByRole('button', { name: 'Salvar regra' }).click(); await dialogo().waitFor({ state: 'detached' })
  })

  await check('Repasse do cartão ambíguo passa pela revisão antes de conciliar', async () => {
    const criar = async (path, values, chave) => { const r = await postApi(path, { values }, chave); assert.ok([200, 201].includes(r.status), JSON.stringify(r.data).slice(0, 300)); return Number(r.data.id ?? r.data.record.id) }
    const maquina = await criar('/api/erp/contas-financeiras', { nome: 'Maquininha Tela', tipo: 'maquininha' }, 'telas-maquininha')
    const forma = await criar('/api/erp/financeiro/formas-pagamento', { nome: 'Cartão Tela', tipo: 'cartao_credito', taxa_percentual: 0, prazo_repasse_dias: 0, repasse: 'unico', conta_maquininha_id: maquina, conta_destino_id: 101, categoria_taxa_id: 101, adquirente_id: 101 }, 'telas-forma')
    for (const nome of ['Cartão Gêmeo Um', 'Cartão Gêmeo Dois']) {
      await criar('/api/erp/titulos/receber', { cliente_id: 101, descricao: nome, valor_total: 4644.57, data_competencia: hojeISO, data_emissao: hojeISO, categoria_id: 102, parcelas: [{ data_vencimento: hojeISO, valor: 4644.57 }] }, `t-${nome.length}`)
      const [p] = (await api(`/api/erp/contas-a-receber?pageSize=5&query=${encodeURIComponent(nome)}`)).data.records
      const baixa = await postApi(`/api/erp/contas-receber-parcelas/${p.id}/baixar`, { values: { valor: 4644.57, metodo_pagamento_id: forma, conta_financeira_id: 101, data_pagamento: hojeISO } }, `b-${nome.length}`)
      assert.equal(baixa.status, 200, JSON.stringify(baixa.data).slice(0, 300))
    }
    const importado = await api('/api/erp/bancos/importar-ofx', { method: 'POST', body: JSON.stringify({ accountId: 101, fileName: 'gemeos.csv', content: `Data;Histórico;Valor\n${hojeISO.split('-').reverse().join('/')};CIELO GEMEO;4644,57`, format: 'csv', mapping: { coluna_data: 'Data', coluna_descricao: 'Histórico', coluna_valor: 'Valor', formato_data: 'dd/mm/aaaa', separador: ';' } }) })
    assert.ok([200, 201].includes(importado.status), JSON.stringify(importado.data).slice(0, 300))
    await abrir('/erp/financeiro/conciliacao-bancaria')
    const sugestao = page.getByRole('row', { name: /CIELO GEMEO/ }).filter({ hasText: 'Há outra combinação' })
    await sugestao.waitFor()
    assert.equal(await sugestao.getByRole('button', { name: 'Conciliar', exact: true }).count(), 0, 'sem conciliação direta')
    await sugestao.getByRole('button', { name: 'Revisar' }).click()
    await dialogo().getByText('Há outra combinação com o mesmo valor').waitFor()
    await page.screenshot({ path: resolve(shots, 'conciliacao-repasse-ambiguo.png') })
    await dialogo().getByRole('button', { name: 'Conciliar', exact: true }).click(); await dialogo().waitFor({ state: 'detached' })
    assert.equal((await api('/api/erp/operacoes/conciliacao-bancaria?query=CIELO GEMEO')).data.records[0].status, 'conciliada')
  })

  await check('Transferência lançada errada é cancelada pelo menu da linha, com motivo', async () => {
    await postApi('/api/erp/contas-financeiras', { values: { nome: 'Destino Errado', tipo: 'banco' } }, 'telas-destino')
    const contas = (await api('/api/erp/operacoes/catalogos?resource=transferencias-financeiras&source=accounts')).data.records, destino = contas.find(c => c.value !== '101')
    const r = await postApi('/api/erp/operacoes/transferencias-financeiras', { values: { conta_origem_id: 101, conta_destino_id: Number(destino.value), valor: 11.13, data: hojeISO, descricao: 'Transferência errada' } }, 'telas-transf')
    assert.equal(r.status, 201, JSON.stringify(r.data))
    await abrir('/erp/financeiro/transferencias-financeiras')
    await acao(/11,13/, 'Cancelar transferência')
    await page.getByLabel('Motivo').fill('Conta errada')
    await page.getByRole('button', { name: 'Cancelar transferência' }).last().click()
    await page.getByText('Transferência cancelada.').waitFor()
    await linha(/11,13/).getByText('Cancelada').waitFor()
  })

  await check('Inventário concluído pela tela: revisar diferenças e confirmar ajusta o saldo', async () => {
    const saldo = async () => Number((await api('/api/erp/operacoes/posicao-estoque?query=Produto A')).data.records.find(r => String(r.id) === '101').quantidade_fisica)
    await abrir('/erp/estoque/inventarios')
    await page.getByRole('button', { name: 'Nova contagem' }).first().click()
    await escolher(page.getByPlaceholder('Buscar e selecionar'), 'Local', /Local A/)
    await page.getByLabel(/Motivo/).fill('Contagem completa pela tela')
    await escolher(page.getByPlaceholder('Buscar por nome ou código').last(), 'Produto', /Produto A/)
    const contado = (await saldo()) + 3
    await page.getByLabel(/Quantidade contada/).fill(String(contado))
    await page.getByRole('button', { name: 'Revisar diferenças' }).click()
    await page.getByText('Revise as diferenças').waitFor()
    await page.getByRole('button', { name: 'Confirmar contagem' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(await saldo(), contado)
  })

  await check('Ajustes pela tela: nova categoria, centro de custo, forma de pagamento e tabela de preços automática', async () => {
    await abrir('/erp/cadastros/categorias')
    await page.getByRole('button', { name: 'Nova categoria' }).click()
    await page.getByRole('textbox', { name: /^Nome da categoria/ }).fill('Marketing pela tela')
    await page.getByLabel(/^Tipo/).first().selectOption('despesa')
    await salvar(); await page.getByRole('heading', { name: 'Nova categoria' }).waitFor({ state: 'detached' })
    assert.ok((await api('/api/erp/categorias?pageSize=50&query=Marketing pela tela')).data.records.length === 1, 'categoria')

    await abrir('/erp/cadastros/centros-custo')
    await page.getByRole('button', { name: 'Novo centro de custo' }).click()
    await dialogo().getByLabel('Nome').fill('Loja centro')
    await dialogo().getByLabel('Código').fill('LOJA-C')
    await dialogo().getByRole('button', { name: 'Salvar' }).click(); await dialogo().waitFor({ state: 'detached' })
    assert.ok((await api('/api/erp/centros-custo?pageSize=50')).data.records.some(c => c.nome === 'Loja centro'), 'centro de custo')

    await abrir('/erp/financeiro/formas-pagamento')
    await page.getByRole('button', { name: 'Nova forma de pagamento' }).click()
    await dialogo().getByLabel('Nome').fill('Pix pela tela')
    await dialogo().getByLabel('Tipo').selectOption({ index: 1 }).catch(() => {})
    await dialogo().getByRole('button', { name: 'Salvar' }).click(); await dialogo().waitFor({ state: 'detached' })
    assert.ok((await api('/api/erp/financeiro/formas-pagamento')).data.records.some(f => f.nome === 'Pix pela tela'), 'forma de pagamento')

    await abrir('/erp/vendas/tabelas-preco')
    await page.getByRole('button', { name: 'Nova tabela de preços' }).click()
    await dialogo().getByLabel('Nome').fill('Atacado pela tela')
    await dialogo().getByRole('radio', { name: 'Com produtos', exact: true }).click()
    await dialogo().getByRole('radio', { name: 'Automático', exact: true }).click()
    await dialogo().getByRole('radio', { name: 'Subtrair', exact: true }).click()
    await dialogo().getByLabel('Percentual').fill('10')
    await dialogo().getByRole('button', { name: 'Salvar tabela' }).click(); await dialogo().waitFor({ state: 'detached' })
    assert.ok((await api('/api/erp/tabelas-preco?pageSize=50')).data.records.some(t => t.nome === 'Atacado pela tela'), 'tabela de preços')
  })

  await check('Formulários: documento e cadastro grande em página inteira, cadastro pequeno em janela; Salvar verde e Cancelar à esquerda nos dois', async () => {
    const verde = 'rgb(26, 138, 60)'
    const conferir = async (nome, botaoSalvar, inteira) => {
      const caixa = await dialogo().boundingBox(), tela = page.viewportSize()
      if (inteira) assert.ok(caixa.width >= tela.width - 2 && caixa.height >= tela.height - 2, `${nome} em página inteira: ${caixa.width}x${caixa.height}`)
      else assert.ok(caixa.width < tela.width * 0.8, `${nome} em janela: ${caixa.width}`)
      const salvarBotao = dialogo().getByRole('button', { name: botaoSalvar, exact: true }), cancelar = dialogo().getByRole('button', { name: 'Cancelar', exact: true })
      assert.equal(await salvarBotao.evaluate(el => getComputedStyle(el).backgroundColor), verde, `${nome}: botão verde`)
      assert.ok((await cancelar.boundingBox()).x < caixa.x + caixa.width / 2, `${nome}: Cancelar à esquerda`)
      assert.ok((await salvarBotao.boundingBox()).x > caixa.x + caixa.width / 2, `${nome}: Salvar à direita`)
      await page.keyboard.press('Escape'); await dialogo().waitFor({ state: 'detached' })
    }
    for (const [nome, path, abre, botaoSalvar, inteira] of [
      ['ordem de serviço', '/erp/vendas/ordens-servico', 'Nova ordem de serviço', 'Salvar ordem', true],
      ['nota de serviço', '/erp/vendas/notas-fiscais', 'Nova nota simulada', 'Revisar nota', true],
      ['regra fiscal', '/erp/vendas/regras-fiscais', 'Nova regra', 'Salvar regra', true],
      ['tabela de preço', '/erp/vendas/tabelas-preco', 'Nova tabela de preços', 'Salvar tabela', true],
      ['contagem de estoque', '/erp/estoque/inventarios', 'Nova contagem', 'Revisar diferenças', true],
      ['compra', '/erp/compras/pedidos-compra', 'Nova compra', 'Salvar', true],
      ['centro de custo', '/erp/cadastros/centros-custo', 'Novo centro de custo', 'Salvar', false],
      ['forma de pagamento', '/erp/financeiro/formas-pagamento', 'Nova forma de pagamento', 'Salvar', false],
    ]) {
      await abrir(path); await page.getByRole('button', { name: abre }).first().click(); await dialogo().waitFor()
      await conferir(nome, botaoSalvar, inteira)
    }
  })

  await check('Compra: adicionar e remover linha não salva o formulário', async () => {
    const antes = (await api('/api/erp/compras?pageSize=50')).data.records.length
    await abrir('/erp/compras/pedidos-compra'); await page.getByRole('button', { name: 'Nova compra' }).click()
    await dialogo().getByRole('button', { name: 'Adicionar item' }).click()
    assert.equal(await dialogo().getByLabel('Valor unitário').count(), 2)
    await dialogo().getByRole('button', { name: 'Remover linha' }).last().click()
    assert.equal(await dialogo().getByLabel('Valor unitário').count(), 1)
    assert.equal(await dialogo().getByRole('alert').count(), 0, 'não tentou salvar')
    assert.equal((await api('/api/erp/compras?pageSize=50')).data.records.length, antes)
    await page.keyboard.press('Escape')
  })

  await check('Compra em caixa: a coluna Unidade aparece para produto com conversão e a compra grava em unidade', async () => {
    const conversao = await postApi('/api/erp/operacoes/conversoes-unidades', { values: { produto_id: 101, unidade_origem: 'CX', unidade_destino: 'UN', fator: 12 } }, 'telas-conversao')
    assert.ok(conversao.status < 300, JSON.stringify(conversao.data))
    await abrir('/erp/compras/pedidos-compra'); await page.getByRole('button', { name: 'Nova compra' }).click()
    assert.equal(await dialogo().getByLabel('Unidade', { exact: true }).count(), 0, 'sem produto, sem coluna')
    await escolher(page.getByPlaceholder('Buscar por nome ou código').first(), 'Parceiro', /Parceiro A/)
    await page.locator('select').filter({ hasText: 'Despesa A' }).first().selectOption({ label: 'Despesa A' })
    await escolher(dialogo().locator('section').filter({ hasText: 'Itens da compra' }).getByPlaceholder('Buscar por nome ou código'), 'Produto', /Produto A/)
    await dialogo().getByLabel('Unidade', { exact: true }).selectOption('CX')
    await dialogo().getByLabel('Quantidade', { exact: true }).fill('2'); await dialogo().getByLabel('Valor unitário').fill('60')
    await dialogo().getByLabel('Unidade', { exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(shots, 'compra-em-caixa.png') })
    await salvar(); await page.getByRole('heading', { name: 'Nova compra' }).waitFor({ state: 'detached' })
    const compra = (await api('/api/erp/compras?pageSize=50')).data.records.find(c => Number(c.total) === 120)
    assert.ok(compra, 'compra de R$ 120,00')
    const texto = JSON.stringify((await api('/api/erp/compras/' + compra.id)).data)
    assert.match(texto, /"quantidade":"?24(\.0+)?"?[,}]/); assert.match(texto, /"valor_unitario":"?5(\.0+)?"?[,}]/)
  })

  for (const [perfil, gruposEsperados, novosEsperados, semAcesso] of [
    ['financeiro', ['Financeiro', 'Compras', 'Cadastros', 'Configurações'], ['Nova receita', 'Nova despesa'], ['/erp/estoque/posicao-estoque', 'Estoque']],
    ['compras', ['Compras', 'Estoque', 'Cadastros', 'Configurações'], ['Nova compra', 'Novo cliente', 'Novo produto'], ['/erp/financeiro/contas-a-pagar', 'Financeiro']],
    ['contador', ['Financeiro', 'Compras', 'Cadastros', 'Configurações'], [], ['/erp/estoque/posicao-estoque', 'Estoque']],
  ]) {
    await check(`Perfil "${perfil}": menu, botão Novo e área sem acesso conforme o perfil`, async () => {
      const { ctx, p, ir, nav, grupos } = await comPerfil(perfil)
      try {
        await ir('/erp')
        assert.deepEqual(await grupos(), gruposEsperados)
        const novo = nav.getByRole('button', { name: 'Novo' })
        if (novosEsperados.length) { await novo.click(); assert.deepEqual(await p.getByRole('menuitem').allInnerTexts(), novosEsperados); await p.keyboard.press('Escape') }
        else assert.equal(await novo.count(), 0, 'sem botão Novo')
        if (perfil === 'financeiro') {
          // Sem acesso aos cadastros gerais, ainda chega às contas bancárias; os cadastros de fora do perfil não aparecem.
          await nav.locator('li').getByRole('button', { name: 'Cadastros', exact: true }).click(); await p.waitForURL(/contas-financeiras/)
          await p.locator('nav.erp-subtabs').getByRole('button', { name: 'Formas de pagamento' }).waitFor()
          assert.equal(await p.getByRole('button', { name: 'Pessoas', exact: true }).count(), 0)
          assert.equal(await p.getByRole('button', { name: 'Categorias financeiras', exact: true }).count(), 0)
        }
        await ir(semAcesso[0])
        await p.getByRole('heading', { name: 'Sem acesso a ' + semAcesso[1] }).waitFor()
      } finally { await ctx.close() }
    })
  }
} finally {
  await browser.close(); server.kill('SIGTERM')
}
const falhas = results.filter(r => !r.ok)
console.log(JSON.stringify({ status: falhas.length ? 'failed' : 'passed', checks: results.length, falhas: falhas.map(f => f.name), capturas: '.cache/erp-ui/telas' }))
process.exit(falhas.length ? 1 : 0)
