// Analytics de ponta a ponta: uma loja de teste (em outra porta) com o otto.js de verdade manda páginas, cliques,
// rolagem, identify, flags e a gravação da sessão; depois cada tela do Analytics mostra o que chegou.
// Uso: npm run analytics:ui (sobe o Next em modo de teste e o banco local). O navegador usa um user agent comum: o
// "HeadlessChrome" padrão é descartado como robô, como deve ser.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let chromium, executablePath
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); executablePath = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }

const URL_APP = process.env.ANALYTICS_UI_URL ?? 'http://localhost:3102'
const PORTA_LOJA = Number(process.env.ANALYTICS_UI_LOJA ?? 3299)
const LOJA = `http://localhost:${PORTA_LOJA}`
const FOTOS = process.env.ANALYTICS_UI_FOTOS
const api = async (caminho, init = {}) => {
  const r = await fetch(`${URL_APP}/api/analytics/${caminho}`, { method: init.json ? (init.method ?? 'POST') : (init.method ?? 'GET'), headers: { 'content-type': 'application/json' }, body: init.json ? JSON.stringify(init.json) : undefined })
  const corpo = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`${caminho}: ${r.status} ${corpo.erro}`)
  return corpo
}

let site, servidor, navegador
const pagina = (titulo, corpo, key) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title>
<style>body{font-family:sans-serif;margin:0}header{padding:24px;background:#f4f4f4}main{padding:24px}.alto{height:1800px;background:linear-gradient(#fff,#eef)}button{padding:12px 20px;font-size:16px}</style>
<script async src="${URL_APP}/otto.js" data-key="${key}"></script></head><body><header><a href="/">Início</a> · <a href="/precos">Preços</a></header><main>${corpo}</main></body></html>`

describe('Analytics na tela', () => {
  before(async () => {
    const sufixo = Date.now().toString(36)
    site = await api('dados/sites', { json: { name: `Loja ${sufixo}`, domains: ['localhost'], autocapture: true, replay_sample: 100, replay_mask_text: false } })
    await api('dados/pesquisas', { json: { property_id: site.id, name: 'NPS da loja', ativo: true, alvo: { paginas: ['/precos'], atraso_s: 0, amostra: 100, so_identificados: false },
      perguntas: [{ tipo: 'nps', texto: 'Recomendaria a loja?' }, { tipo: 'texto', texto: 'O que falta?' }] } })
    await api('dados/flags', { json: { property_id: site.id, key: 'nova-home', name: 'Home nova', enabled: true, rollout: 100, variants: [{ key: 'controle', peso: 50 }, { key: 'nova', peso: 50 }] } })
    servidor = createServer((req, res) => {
      const rotas = {
        '/': pagina('Início', '<h1>Loja de teste</h1><p id="flag">…</p><button class="ver-precos" onclick="location.href=\'/precos\'">Ver preços</button> <a class="zap" href="https://wa.me/5511999" onclick="return false">WhatsApp</a> <a class="pdf" href="/catalogo.pdf" onclick="return false">Catálogo</a><div class="alto"></div>', site.public_key),
        '/precos': pagina('Preços', '<h1>Preços</h1><button class="assinar" onclick="otto.track(\'assinou\', { plano: \'pro\', valor: 99 }); otto.compra({ pedido: String(Date.now()), valor: 99, itens: [{ id: \'pro\', nome: \'Plano Pro\', preco: 99, quantidade: 1 }] })">Assinar</button><button class="duvida">Dúvidas</button><div class="alto"></div>', site.public_key),
      }
      const html = rotas[req.url.split('?')[0]]
      res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); res.end(html ?? 'não')
    }).listen(PORTA_LOJA)
    navegador = await chromium.launch(executablePath ? { executablePath } : {})
  })
  after(async () => { await navegador?.close(); servidor?.close() })

  test('a loja manda páginas, cliques, rolagem, identify, flag e gravação', async () => {
    for (const [i, aparelho] of [[0, { viewport: { width: 1280, height: 800 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' }], [1, { viewport: { width: 390, height: 844 }, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }]]) {
      const ctx = await navegador.newContext(aparelho)
      const p = await ctx.newPage()
      await p.goto(`${LOJA}/?utm_source=${i ? 'instagram' : 'google'}&utm_campaign=natal`)
      await p.waitForFunction(() => window.otto && window.otto.__loaded)
      const flag = await p.evaluate(() => new Promise(ok => window.otto.onFlags(() => ok(window.otto.flag('nova-home')))))
      assert.ok(['controle', 'nova'].includes(flag), `flag com variante (${flag})`)
      await p.waitForTimeout(1500)
      await p.mouse.wheel(0, 900); await p.waitForTimeout(300)
      await p.click('a.zap'); await p.click('a.pdf')
      if (!i) { await p.evaluate(() => history.pushState(null, '', '/?q=plano+pro')); await p.waitForTimeout(300) }
      await p.click('button.ver-precos')
      await p.waitForURL(/precos/)
      await p.waitForFunction(() => window.otto && window.otto.__loaded)
      await p.click('button.assinar')
      if (!i) {
        // Pesquisa (aparece sozinha em /precos), conta B2B, erro de JS, console e rede com a gravação ligada.
        await p.locator('[data-otto-pesquisa] button[data-v="9"]').click()
        await p.locator('[data-otto-pesquisa] textarea').fill('Mais relatórios')
        await p.locator('[data-otto-pesquisa] button.e').click()
        await p.locator('[data-otto-pesquisa]').getByText('Obrigado').waitFor()
        await p.evaluate(() => window.otto.empresa('loja-teste', { nome: 'Loja Teste Ltda', plano: 'pro' }))
        await p.waitForFunction(() => window.rrwebRecord, null, { timeout: 15000 })
        await p.waitForTimeout(300)
        await p.evaluate(() => { console.error('Falha no pagamento'); fetch('/api-inexistente').catch(() => undefined); setTimeout(() => { throw new Error('quebrou no teste') }, 0) })
        await p.waitForTimeout(800)
      }
      if (i) for (let k = 0; k < 3; k++) await p.click('button.duvida', { delay: 10 })
      await p.evaluate(() => window.otto.identify('cliente-' + (navigator.userAgent.includes('iPhone') ? 'cel' : 'pc'), { plano: 'pro' }))
      await p.mouse.wheel(0, 1500); await p.waitForTimeout(6500) // a gravação manda a cada 5 s
      // O Chromium sem janela descarta os envios feitos no fechamento da página; aqui o "sair" é disparado antes.
      await p.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await p.waitForTimeout(800)
      await p.goto('about:blank')
      await ctx.close()
    }
    let inst
    for (let k = 0; k < 20; k++) { inst = await api(`catalogo?propriedade=${site.id}&tipo=instalacao`); if (inst.eventos_ultimo_dia >= 10) break; await new Promise(r => setTimeout(r, 500)) }
    assert.ok(inst.eventos_ultimo_dia >= 10, `eventos chegaram (${inst.eventos_ultimo_dia})`)
    const { eventos } = await api(`catalogo?propriedade=${site.id}&tipo=eventos`)
    const nomes = eventos.map(e => e.evento)
    for (const e of ['$pageview', '$autocapture', '$pageleave', '$identify', '$flag', 'assinou', '$rageclick', 'compra', '$link_externo', '$download']) assert.ok(nomes.includes(e), `chegou ${e} (${nomes.join(', ')})`)
    const g = await api(`gravacoes?propriedade=${site.id}`)
    assert.ok(g.gravacoes.length >= 2, `gravações (${g.gravacoes.length})`)
  })

  const tela = async (caminho, largura = 1360) => {
    const ctx = await navegador.newContext({ viewport: { width: largura, height: 900 } })
    const p = await ctx.newPage()
    const erros = []
    p.on('pageerror', e => erros.push(e.message))
    await p.addInitScript(id => localStorage.setItem('otto-analytics-property', id), site.id)
    await p.goto(`${URL_APP}${caminho}`)
    return { p, ctx, erros, foto: async nome => { if (FOTOS) await p.screenshot({ path: `${FOTOS}/${nome}.png`, fullPage: true }) } }
  }

  test('visão geral: agora, totais, origens e campanhas', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics')
    await p.getByText('Visitantes por dia').waitFor()
    await p.waitForFunction(() => [...document.querySelectorAll('[data-total]')].some(e => e.textContent === '2'))
    await p.locator('[data-tabela="canais"]').getByText('Social orgânico').waitFor()
    await p.locator('[data-tabela="canais"]').getByText('Busca orgânica').waitFor()
    assert.match(await p.locator('[data-agora]').innerText(), /pessoa/)
    await foto('1-visao-geral'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('insight: tendência com quebra, funil e salvar num painel', async () => {
    const painel = await api('dados/paineis', { json: { property_id: site.id, name: 'Marketing' } })
    const { p, ctx, erros, foto } = await tela('/analytics/insights/novo')
    await p.locator('[data-resultado] svg').first().waitFor()
    await p.getByLabel('Quebra').selectOption('aparelho')
    await p.getByText('Páginas vistas · mobile').first().waitFor()
    await foto('2-tendencia')
    await p.getByRole('tab', { name: 'Funil' }).click()
    const passos = p.locator('[data-passo-editor]')
    await passos.nth(0).getByLabel('Evento').selectOption('$pageview')
    await passos.nth(1).getByLabel('Evento').selectOption('assinou')
    await p.locator('[data-passo="2"]').getByText(/2 · 100%/).waitFor()
    await p.getByLabel('Nome do insight').fill('Home → assinatura')
    await p.getByLabel('Painel').selectOption(painel.id)
    await p.getByRole('button', { name: 'Adicionar' }).click()
    await p.getByText('Adicionado ao painel "Marketing".').waitFor()
    await p.waitForURL(/insights\/[0-9a-f-]{36}/)
    await foto('3-funil')
    await p.goto(`${URL_APP}/analytics/paineis/${painel.id}`)
    await p.locator('[data-cartao]').getByText('Home → assinatura').waitFor()
    await p.locator('[data-cartao] [data-passo="2"]').waitFor()
    await foto('4-painel'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('retenção e caminhos', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/insights/novo')
    await p.getByRole('tab', { name: 'Retenção' }).click()
    await p.getByLabel('Retenção por coorte').waitFor()
    await p.getByRole('tab', { name: 'Caminhos' }).click()
    await p.getByLabel('Página').fill('/')
    await p.locator('[data-ligacao]').filter({ hasText: '/precos' }).first().waitFor()
    await foto('5-caminhos'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('pessoas: identificadas, perfil com linha do tempo e gravação; coorte', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/pessoas')
    await p.getByRole('link', { name: 'cliente-cel' }).click()
    await p.getByText('Dados do identify').waitFor()
    await p.getByText('Clique de raiva').first().waitFor()
    await p.getByRole('link', { name: /Ver gravação/ }).first().waitFor()
    await foto('6-pessoa')
    await p.goto(`${URL_APP}/analytics/coortes`)
    await p.getByRole('button', { name: 'Nova coorte' }).click()
    await p.getByLabel('Nome da coorte').fill('Assinaram')
    await p.locator('[data-regra]').getByLabel('Evento').selectOption('assinou')
    await p.waitForFunction(() => document.querySelector('[data-contagem]')?.textContent?.includes('2 pessoas'))
    await p.getByRole('button', { name: 'Salvar coorte' }).click()
    await p.getByText('Assinaram').waitFor()
    await foto('7-coortes'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('mapa de calor: cliques por cima da página, rolagem e elementos', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/mapa')
    await p.getByLabel('Página', { exact: true }).selectOption('/precos')
    await p.locator('[data-mapa] canvas').waitFor()
    await p.locator('[data-elementos]').getByText('Assinar', { exact: true }).waitFor()
    await p.getByRole('button', { name: 'Celular' }).click()
    await p.locator('[data-elementos]').getByText(/raiva/).waitFor()
    await p.locator('[data-rolagem]').waitFor()
    await p.waitForTimeout(800)
    await foto('8-mapa'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('gravações: lista e reprodutor', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/gravacoes')
    await p.locator('[data-gravacao]').first().click()
    await p.locator('[data-palco] iframe').waitFor({ timeout: 20000 })
    await p.getByRole('button', { name: /Pausar|Tocar/ }).waitFor()
    await p.waitForTimeout(1500)
    await foto('9-gravacao'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('flags e experimento com resultado', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/flags')
    await p.locator('[data-flag]').getByText('nova-home').waitFor()
    await p.getByRole('tab', { name: 'Experimentos' }).click()
    await p.getByRole('button', { name: 'Novo experimento' }).click()
    await p.getByLabel('Nome do experimento').fill('Home nova')
    await p.getByLabel('Evento objetivo').selectOption('assinou')
    await p.getByRole('button', { name: 'Criar' }).click()
    await p.getByRole('button', { name: 'Começar' }).click()
    await p.locator('[data-resultado-exp]').waitFor()
    await p.getByText(/poucas pessoas/).waitFor()
    await foto('10-experimento'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('visão geral (GA): abas, segmento, anotação e loja', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics')
    await p.locator('[data-total]').first().waitFor()
    await p.waitForFunction(() => [...document.querySelectorAll('[data-total]')].some(e => e.textContent.includes('198,00')))
    await p.getByRole('button', { name: '+ Anotação' }).click()
    await p.getByLabel('Texto da anotação').fill('Campanha de Natal')
    await p.getByRole('button', { name: 'Anotar' }).click()
    await p.locator('[data-anotacao]').filter({ hasText: 'Campanha de Natal' }).waitFor()
    await foto('12-geral-ga')
    await p.getByRole('tab', { name: 'Aquisição' }).click()
    await p.locator('[data-tabela="canais"]').getByText('Busca orgânica').waitFor()
    await p.locator('[data-tabela="canais"]').getByText('Social orgânico').waitFor()
    await foto('13-aquisicao')
    await p.getByRole('tab', { name: 'Comportamento' }).click()
    await p.locator('[data-tabela="buscas"]').getByText('plano pro').waitFor()
    await p.locator('[data-tabela="saidas"]').getByText(/wa\.me/).waitFor()
    await p.locator('[data-tabela="saidas"]').getByText(/catalogo\.pdf/).waitFor()
    await foto('14-comportamento')
    await p.getByRole('tab', { name: 'Loja' }).click()
    await p.waitForFunction(() => [...document.querySelectorAll('[data-loja]')].some(e => e.textContent === '2'))
    await p.locator('[data-tabela="produtos"]').getByText('Plano Pro').waitFor()
    await foto('15-loja')
    await p.getByRole('tab', { name: 'Atribuição' }).click()
    await p.locator('[data-tabela="atribuicao-ultimo"]').getByText('Busca orgânica').waitFor()
    await p.getByRole('button', { name: 'Linear' }).click()
    await p.locator('[data-tabela="atribuicao-linear"]').waitFor()
    await foto('16-atribuicao')
    await p.getByRole('tab', { name: 'Público' }).click()
    await p.locator('[data-tabela="novos-recorrentes"]').waitFor()
    // Segmento: só celular.
    await p.getByRole('button', { name: /Segmento/ }).click()
    await p.getByRole('button', { name: '+ Filtro' }).click()
    await p.locator('[data-filtro]').getByLabel('Campo').selectOption('aparelho')
    await p.locator('[data-filtro]').getByLabel('Valor').fill('mobile')
    await p.locator('[data-tabela="aparelhos"]').getByText('desktop').waitFor({ state: 'detached' })
    await foto('17-segmento'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('tempo real, alertas e relatório da semana', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/tempo-real')
    await p.locator('[data-tempo-real]').waitFor()
    await p.getByText('/precos').first().waitFor()
    await foto('18-tempo-real')
    await p.goto(`${URL_APP}/analytics/alertas`)
    await p.getByRole('button', { name: 'Novo alerta' }).click()
    await p.getByLabel('Nome do alerta').fill('Poucas visitas')
    await p.getByLabel('Condição').selectOption('abaixo')
    await p.getByLabel('Valor').fill('100')
    await p.getByRole('button', { name: 'Salvar alerta' }).click()
    await p.locator('[data-alerta]').getByText('Poucas visitas').waitFor()
    await p.getByRole('button', { name: 'Verificar agora' }).click()
    await p.getByText(/conferido/).waitFor()
    await foto('19-alertas')
    await p.goto(`${URL_APP}/analytics/relatorio`)
    await p.locator('[data-relatorio]').getByText('Visitantes', { exact: true }).waitFor()
    await foto('20-relatorio'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('produto: pesquisa, conta, erros, SQL, explorações, novos insights e gravação com console e rede', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/pesquisas')
    await p.locator('[data-pesquisa]').getByRole('button', { name: 'Resultados' }).click()
    await p.locator('[data-nps]').filter({ hasText: '100' }).waitFor()
    await p.locator('[data-resultados]').getByText('Mais relatórios').waitFor()
    await foto('21-pesquisa')
    await p.goto(`${URL_APP}/analytics/contas`)
    await p.locator('[data-conta]').filter({ hasText: 'Loja Teste Ltda' }).click()
    await p.locator('[data-conta-nome]').filter({ hasText: 'Loja Teste Ltda' }).waitFor()
    await foto('22-conta')
    await p.goto(`${URL_APP}/analytics/erros`)
    await p.locator('[data-erro]').filter({ hasText: 'quebrou no teste' }).waitFor()
    await foto('23-erros')
    await p.goto(`${URL_APP}/analytics/sql`)
    await p.getByRole('button', { name: /Rodar/ }).click()
    await p.locator('[data-sql-status]').filter({ hasText: 'linha' }).waitFor()
    await foto('24-sql')
    await p.goto(`${URL_APP}/analytics/exploracoes`)
    await p.getByRole('button', { name: 'Cruzar' }).click()
    await p.locator('[data-sobreposicao]').waitFor()
    await foto('25-sobreposicao')
    await p.getByRole('tab', { name: 'Previsão de compra' }).click()
    await p.getByRole('button', { name: 'Calcular' }).click()
    await p.locator('[data-previsao]').first().waitFor()
    await p.goto(`${URL_APP}/analytics/insights/novo`)
    await p.getByRole('tab', { name: 'Ciclo de vida' }).click()
    await p.locator('[data-resultado] [aria-label="Ciclo de vida"]').waitFor()
    await p.getByRole('tab', { name: 'Frequência' }).click()
    await p.locator('[data-resultado] [aria-label="Frequência por dias"]').waitFor()
    await p.getByRole('tab', { name: 'Funil' }).click()
    await p.getByText('O que separa quem converte de quem desiste').waitFor()
    await foto('26-correlacao')
    // A gravação da sessão com console e rede.
    const lista = (await api(`gravacoes?propriedade=${site.id}`)).gravacoes
    let sessao = null
    for (const g of lista) { const c = await api(`gravacoes?propriedade=${site.id}&sessao=${encodeURIComponent(g.sessao)}`); if (c.eventos.some(e => e.type === 5 && e.data?.tag === 'console')) { sessao = g.sessao; break } }
    assert.ok(sessao, 'uma gravação com o console')
    await p.goto(`${URL_APP}/analytics/gravacoes?sessao=${encodeURIComponent(sessao)}`, { waitUntil: "domcontentloaded", timeout: 60000 })
    await p.getByRole('tab', { name: /Console/ }).click()
    await p.locator('[data-console]').getByText('Falha no pagamento').waitFor()
    await p.getByRole('tab', { name: /Rede/ }).click()
    await p.locator('[data-rede]').getByText(/api-inexistente/).waitFor()
    await foto('27-gravacao-console'); assert.deepEqual(erros, []); await ctx.close()
  })

  test('barra sobre o site (mapa e ação) e SDK de app', async () => {
    const { token } = await api('barra/token', { json: { propriedade: site.id } })
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' })
    const p = await ctx.newPage()
    await p.goto(`${LOJA}/precos#otto_barra=${token}`)
    await p.locator('#otto-barra button[data-a="mapa"]').click()
    await p.locator('body > canvas[data-otto-ignore]').waitFor({ state: 'attached' })
    p.once('dialog', d => d.accept('clicou_duvidas'))
    await p.locator('#otto-barra button[data-a="acao"]').click()
    await p.click('button.duvida')
    await p.waitForTimeout(800)
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/28-barra.png` })
    const acoes = (await api(`dados/acoes?propriedade=${site.id}`)).itens
    assert.ok(acoes.some(a => a.evento === 'clicou_duvidas' && a.seletor.includes('button.duvida')), JSON.stringify(acoes))
    await ctx.close()
    // App (React Native, Expo…): sem navegador e sem domínio; a chave basta.
    const app = await api('dados/sites', { json: { name: `App ${Date.now().toString(36)}`, kind: 'app' } })
    const { criarOtto } = await import(new URL('../../public/sdk/otto-app.mjs', import.meta.url).href)
    const otto = criarOtto({ chave: app.public_key, api: URL_APP, app: 'lojaapp', versao: '2.0.0', plataforma: 'android', intervaloMs: 50 })
    otto.tela('Carrinho'); otto.track('abriu_app'); otto.identify('cliente-app')
    await new Promise(r => setTimeout(r, 300)); await otto.enviar()
    let eventos = []
    for (let k = 0; k < 20 && eventos.length < 3; k++) { eventos = (await api(`catalogo?propriedade=${app.id}&tipo=eventos`)).eventos.map(e => e.evento); await new Promise(r => setTimeout(r, 300)) }
    assert.deepEqual(eventos.sort(), ['$identify', '$pageview', 'abriu_app'])
    const [ap] = (await api(`relatorios?propriedade=${app.id}&relatorio=aparelhos&de=${new Date(Date.now() - 86400000).toISOString()}&ate=${new Date(Date.now() + 60000).toISOString()}`)).linhas
    assert.equal(ap.nome, 'mobile')
  })

  test('sites: instalação confirmada e celular sem rolagem lateral', async () => {
    const { p, ctx, erros, foto } = await tela('/analytics/sites')
    await p.locator('[data-instalado]').filter({ hasText: 'Recebendo eventos' }).first().waitFor()
    await ctx.close()
    const cel = await tela('/analytics', 390)
    await cel.p.getByText('Visitantes por dia').waitFor()
    assert.ok(await cel.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sem rolagem lateral no celular')
    await cel.foto('11-celular'); assert.deepEqual([...erros, ...cel.erros], []); await cel.ctx.close(); void foto
  })

  test('Tokens: criar o token, usar na API e no CLI, revogar; documentação pública', async () => {
    const { p, ctx, erros, foto } = await tela('/configuracoes/api?produto=analytics')
    await p.getByRole('button', { name: 'Criar token' }).click()
    await p.getByRole('dialog').getByLabel('Nome do token').fill('Teste de tela')
    await p.getByRole('dialog').getByRole('button', { name: 'Criar token' }).click()
    const segredo = (await p.locator('[data-segredo]').textContent()).trim()
    await p.getByRole('dialog').getByRole('button', { name: 'Pronto' }).click()
    assert.match(segredo, /^otto_sk_[0-9a-f]{40}$/)
    await foto('12-chaves')
    const r = await fetch(`${URL_APP}/api/analytics/v1/sites/${site.id}/relatorios/totais`, { headers: { authorization: `Bearer ${segredo}` } })
    assert.equal(r.status, 200); assert.ok(Number((await r.json()).linhas[0].visitantes) >= 2)
    const escrita = await fetch(`${URL_APP}/api/analytics/v1/sites/${site.id}/anotacoes`, { method: 'POST', headers: { authorization: `Bearer ${segredo}`, 'content-type': 'application/json' }, body: '{"dia":"2026-11-20","texto":"x"}' })
    assert.equal(escrita.status, 403, 'chave só de leitura')
    // O CLI de verdade, lendo a especificação servida.
    const { execFileSync } = await import('node:child_process')
    const saida = execFileSync(process.execPath, ['public/sdk/otto-cli.mjs', 'relatorio', '--site', site.id, '--nome', 'canais'], { env: { ...process.env, OTTO_API_KEY: segredo, OTTO_API_URL: URL_APP }, encoding: 'utf8' })
    assert.ok(Array.isArray(JSON.parse(saida).linhas))
    assert.match(execFileSync(process.execPath, ['public/sdk/otto-cli.mjs', 'ajuda'], { env: { ...process.env, OTTO_API_URL: URL_APP }, encoding: 'utf8' }), /listar-sites/)
    await p.getByRole('button', { name: 'Ações de Teste de tela' }).click()
    await p.getByRole('menuitem', { name: 'Revogar' }).click()
    await p.getByRole('dialog').getByRole('button', { name: 'Revogar' }).click()
    await p.locator('[data-chave]').filter({ hasText: 'Teste de tela' }).getByText('revogado', { exact: true }).waitFor()
    assert.equal((await fetch(`${URL_APP}/api/analytics/v1/sites`, { headers: { authorization: `Bearer ${segredo}` } })).status, 401)
    await p.goto(`${URL_APP}/desenvolvedores/analytics`, { waitUntil: 'domcontentloaded' })
    await p.getByRole('heading', { name: /API do Analytics/ }).waitFor()
    assert.ok(await p.locator('[id="consultas.funil"]').count())
    await foto('13-documentacao'); assert.deepEqual(erros, []); await ctx.close()
  })
})
