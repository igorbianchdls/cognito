// Rotas de API sem login: o proxy (src/proxy.ts) pede login do Clerk em tudo, menos nas rotas públicas e nas internas.
// Cada uma dessas precisa estar nesta lista, revisada, e conferir alguma coisa por conta própria (assinatura do
// webhook, token do link, segredo do relógio, chave do site). Uma rota nova aberta sem estar aqui faz o teste falhar.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

/** Rota → o que o código da rota precisa conferir (todos os trechos têm que aparecer). */
const ABERTAS: Record<string, { confere: string[]; por: string }> = {
  '/api/analytics/eventos': { confere: ['originAllowed'], por: 'eventos dos sites: só de domínios cadastrados, com limite por lote' },
  '/api/analytics/decidir': { confere: ['entrada('], por: 'flags e pesquisas do otto.js: chave do site e domínio' },
  '/api/analytics/gravacoes': { confere: ['entrada(', 'comPropriedade('], por: 'envio pelo otto.js (chave do site); leitura confere a sessão' },
  '/api/analytics/barra': { confere: ['token'], por: 'barra do Otto nos sites: token assinado' },
  '/api/clerk/webhooks': { confere: ['verifyWebhook'], por: 'webhook do Clerk: assinatura svix' },
  '/api/crm/webhook/meta': { confere: ['signature'], por: 'webhook do Meta: assinatura X-Hub-Signature-256' },
  '/api/crm/webhook/evolution': { confere: ['assinaturaValida'], por: 'webhook da Evolution API: assinatura HMAC por número, posta pelo Otto' },
  '/api/crm/vendas/x': { confere: ['token'], por: 'webhooks de plataformas de venda: token do link' },
  '/api/crm/formulario/x': { confere: ['token'], por: 'formulário público: token do formulário' },
  '/api/crm/sair': { confere: ['verifyOptoutToken'], por: 'descadastro de e-mail: token assinado' },
  '/api/marketing/e/a': { confere: ['verifyTrackToken'], por: 'pixel de abertura do e-mail: token assinado do envio' },
  '/api/marketing/e/c': { confere: ['verifyClick'], por: 'clique no e-mail: token e destino assinados (sem redirecionamento aberto)' },
  '/api/marketing/ses/eventos': { confere: ['SES_EVENTOS_SEGREDO', 'timingSafeEqual'], por: 'avisos do Amazon SES pelo SNS: segredo no endereço' },
  '/api/marketing/anuncios/webhook': { confere: ['validSignature', 'INBOX_META_VERIFY_TOKEN'], por: 'leads dos formulários da Meta: assinatura X-Hub-Signature-256' },
  '/api/notas/publico/x': { confere: ['token'], por: 'página publicada: token do link' },
  '/api/notas/publico/x/arquivos/x/y': { confere: ['arquivoPublico(token'], por: 'arquivo de página publicada: token do link' },
  '/api/clinica/publico/x/y': { confere: ['demais(', 'verConfirmacao(', 'agendarPublico('], por: 'agendamento da clínica: página publicada (limite por endereço) e link com token aleatório' },
  // Internas (relógios e manutenção): o segredo do cron no cabeçalho Authorization.
  '/api/clerk/reconcile': { confere: ['CRON_SECRET'], por: 'relógio' },
  '/api/chatgptplugin/internal/maintenance': { confere: ['CRON_SECRET'], por: 'relógio' },
  '/api/erp/internal/automacoes': { confere: ['CRON_SECRET'], por: 'relógio' },
  '/api/crm/internal/tick': { confere: ['tickAllowed'], por: 'relógio de um minuto' },
  '/api/notas/internal/tarefas': { confere: ['CRON_SECRET'], por: 'relógio' },
  '/api/analytics/internal/limpeza': { confere: ['CRON_SECRET'], por: 'relógio' },
  // MCP: o handler confere o token OAuth.
  '/api/mcp': { confere: ['handlePluginRequest'], por: 'conector do ChatGPT: OAuth' },
  '/api/claude/mcp': { confere: ['handleClaudeRequest'], por: 'conector do Claude: OAuth' },
  '/api/agentes/mcp': { confere: ['pareceChave', 'handleClaudeRequest'], por: 'conector para agentes: chave de API (Bearer otto_sk_…), conferida no banco' },
}

const proxy = readFileSync('src/proxy.ts', 'utf8')
const publicas = [.../isPublicRoute = createRouteMatcher\(\[([\s\S]*?)\]\)/.exec(proxy)![1].matchAll(/'([^']+)'/g)].map(m => m[1])
const internas = [.../\[('\/api\/mcp'[\s\S]*?)\]\s*\.includes\(request\.nextUrl\.pathname\)/.exec(proxy)![1].matchAll(/'([^']+)'/g)].map(m => m[1])
const padrao = (p: string) => new RegExp('^' + p.replace(/:path\*/g, '.*').replace(/\(\.\*\)/g, '.*') + '$')
const rotas = (readdirSync('src/app/api', { recursive: true }) as string[]).filter(f => f.endsWith('route.ts')).map(f => 'src/app/api/' + f.split('\\').join('/')).map(arquivo => ({
  arquivo,
  url: '/' + arquivo.slice('src/app/'.length, -'/route.ts'.length).replace(/\[\[?\.\.\.[^\]]+\]?\]/g, 'x/y').replace(/\[[^\]]+\]/g, 'x'),
}))
const aberta = (url: string) => internas.includes(url) || publicas.some(p => padrao(p).test(url))

/** O código da rota e, se ela só reexporta, o do módulo de onde vem. */
function codigo(arquivo: string) {
  let texto = readFileSync(arquivo, 'utf8')
  for (const m of texto.matchAll(/export \{[^}]*\} from ['"]@\/([^'"]+)['"]/g)) {
    const base = 'src/' + m[1]
    const alvo = ['.ts', '.tsx', '/index.ts'].map(e => base + e).find(existsSync)
    if (alvo) texto += readFileSync(alvo, 'utf8')
  }
  return texto
}

test('toda rota de API aberta sem login está na lista revisada', () => {
  assert.ok(publicas.length >= 10 && internas.length >= 5, 'não consegui ler as listas do src/proxy.ts')
  const novas = rotas.filter(r => aberta(r.url) && !ABERTAS[r.url]).map(r => `${r.url} (${r.arquivo})`)
  assert.deepEqual(novas, [], 'rota aberta sem login que ninguém revisou: inclua em ABERTAS com o que ela confere')
})

test('cada rota aberta confere o que deve (assinatura, token ou segredo)', () => {
  const falta: string[] = []
  for (const r of rotas.filter(x => ABERTAS[x.url])) {
    const texto = codigo(r.arquivo)
    for (const trecho of ABERTAS[r.url].confere) if (!texto.includes(trecho)) falta.push(`${r.url}: não achei "${trecho}"`)
  }
  assert.deepEqual(falta, [])
})

test('a lista não tem rotas que já não existem', () => {
  const existentes = new Set(rotas.map(r => r.url))
  assert.deepEqual(Object.keys(ABERTAS).filter(u => !existentes.has(u)), [])
})

test('o atalho dos testes de tela (sem login) só vale fora de produção', () => {
  const linha = proxy.split('\n').findIndex(l => l.includes('process.env.NOTAS_TESTE_USUARIO'))
  assert.ok(linha >= 0)
  assert.match(proxy.split('\n')[linha], /process\.env\.NODE_ENV !== 'production'/)
})
