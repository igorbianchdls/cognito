// Telas do ERP com uma empresa grande: abre as telas principais no navegador sobre o servidor de teste com volume
// sintético (api-http-smoke.mjs --serve-ui --volume N) e mede quanto cada tela e cada chamada da API demoram.
// Banco PGlite em memória (mais lento que o Postgres de produção): os números servem para comparar, não como absolutos.
// Uso: node tests/erp/volume-telas.mjs [N=20000] [--limite-ms 4000]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let chromium, launchOptions = {}
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); if (process.env.ERP_UI_CHROMIUM) launchOptions = { executablePath: process.env.ERP_UI_CHROMIUM } }
const N = Number(process.argv.find(a => /^\d+$/.test(a))) || 20000
const limitArg = process.argv.indexOf('--limite-ms'), limite = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 4000
const root = resolve('.')
execFileSync(process.execPath, ['tests/erp/telas-ui-build.mjs'], { cwd: root, stdio: 'inherit' })
const env = { ...process.env }; for (const k of ['PGHOST', 'INBOX_TEST_DB_URL', 'WORKSPACE_TEST_DB_URL']) delete env[k]
const server = spawn(process.execPath, ['tests/erp/api-http-smoke.mjs', '--serve-ui', '--volume', String(N)], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let volume
const base = await new Promise((done, fail) => {
  const timer = setTimeout(() => fail(new Error('O servidor de teste não subiu.')), 300000)
  createInterface({ input: server.stdout }).on('line', line => { try { const d = JSON.parse(line); if (d.volume) volume = d.volume; if (d.uiFixture) { clearTimeout(timer); done(d.uiFixture) } } catch { /* outras linhas */ } })
  server.once('exit', code => fail(new Error('O servidor de teste saiu com ' + code)))
})
const telas = ['/erp', '/erp/financeiro/contas-a-receber', '/erp/financeiro/contas-a-pagar', '/erp/financeiro/contas-financeiras', '/erp/financeiro/conciliacao-bancaria',
  '/erp/vendas/todas-vendas', '/erp/vendas/todas-ordens', '/erp/vendas/todos-contratos', '/erp/vendas/todas-notas?item=servico', '/erp/compras/pedidos-compra',
  '/erp/estoque/movimentacoes', '/erp/estoque/inventarios', '/erp/cadastros/clientes', '/erp/cadastros/produtos', '/erp/relatorios',
  ...['visao-geral', 'financeiro', 'vendas', 'compras', 'estoque', 'servicos', 'resultados'].map(id => '/erp/dashboards/' + id)]
const browser = await chromium.launch(launchOptions)
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })).newPage()
const chamadas = [], erros = []
page.on('pageerror', e => erros.push(e.message))
page.on('requestfinished', req => { if (!req.url().includes('/api/')) return; const t = req.timing(); chamadas.push({ tela: atual, url: req.url().replace(base, '').slice(0, 110), ms: Math.round(t.responseEnd) }) })
page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500) erros.push(r.status() + ' ' + r.url().replace(base, '')) })
let atual = ''
const resultado = []
try {
  for (const tela of telas) {
    atual = tela
    const inicio = performance.now()
    await page.goto(base + tela); await page.waitForLoadState('networkidle', { timeout: 120000 })
    resultado.push({ tela, ms: Math.round(performance.now() - inicio) })
  }
} finally { await browser.close(); server.kill('SIGTERM') }
const lentas = [...chamadas].sort((a, b) => b.ms - a.ms).filter(c => !c.url.startsWith('/api/erp/acesso')).slice(0, 15)
console.log(JSON.stringify({ volume, telas: resultado, chamadasMaisLentas: lentas, erros }, null, 1))
assert.deepEqual(erros, [], 'Erros nas telas com volume')
const acima = resultado.filter(r => r.ms > limite)
assert.equal(acima.length, 0, `Telas acima de ${limite} ms: ` + acima.map(r => r.tela + ' ' + r.ms).join(', '))
console.log(`Passou: ${resultado.length} telas com volume abriram em menos de ${limite} ms`)
