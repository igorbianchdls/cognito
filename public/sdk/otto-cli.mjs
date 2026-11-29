#!/usr/bin/env node
// CLI do Otto Analytics. Um arquivo, Node 18+, sem dependências. Os comandos saem da especificação da API
// (/api/analytics/v1/openapi.json), então ficam sempre iguais à API e às ferramentas do conector.
//   export OTTO_API_KEY=otto_sk_…        (Analytics → API e chaves)
//   node otto-cli.mjs ajuda
//   node otto-cli.mjs relatorio --site SITE_ID --nome canais --de 2026-11-01      (Analytics)
//   node otto-cli.mjs erp clientes-listar --query silva --tabela                  (ERP)
//   node otto-cli.mjs notas buscar --q reunião                                     (Notas)
//   node otto-cli.mjs crm buscar-contatos --busca maria --tabela                   (CRM)
// Opções gerais: --tabela (listas como tabela), --url https://… (outro endereço; ou OTTO_API_URL).
import process from 'node:process'
import { randomUUID } from 'node:crypto'

const argv = process.argv.slice(2)
// Produto: analytics (padrão), erp, notas ou crm, como primeiro argumento.
const produto = ['erp', 'analytics', 'notas', 'crm'].includes(argv[0]) ? argv.shift() : 'analytics'
const pegar = (nome) => { const i = argv.indexOf(nome); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v }
const origem = (pegar('--url') ?? process.env.OTTO_API_URL ?? 'https://ottogestao.com.br').replace(/\/$/, '')
const tabela = argv.includes('--tabela'); if (tabela) argv.splice(argv.indexOf('--tabela'), 1)
const chave = process.env.OTTO_API_KEY
const BASE = `${origem}/api/${produto}/v1`

const sair = (msg, codigo = 1) => { process.stderr.write(msg + '\n'); process.exit(codigo) }

async function especificacao() {
  const r = await fetch(`${BASE}/openapi.json`).catch(e => sair(`Não consegui falar com ${origem}: ${e.message}`))
  if (!r.ok) sair(`A especificação respondeu ${r.status}.`)
  const spec = await r.json().catch(() => null)
  if (!spec?.paths) sair(`${BASE}/openapi.json não é uma especificação da API do Otto.`)
  return spec
}

function comandos(spec) {
  const lista = []
  for (const [caminho, metodos] of Object.entries(spec.paths)) for (const [metodo, op] of Object.entries(metodos)) {
    const corpo = op.requestBody?.content?.['application/json']?.schema
    const campos = {}
    for (const p of op.parameters ?? []) campos[p.name] = { ...p.schema, description: p.description, onde: p.in, obrigatorio: p.required }
    for (const [k, s] of Object.entries(corpo?.properties ?? {})) campos[k] = { ...s, onde: 'corpo', obrigatorio: (corpo.required ?? []).includes(k) }
    lista.push({ nome: op['x-cli'], metodo: metodo.toUpperCase(), caminho, titulo: op.summary, descricao: op.description, grupo: op.tags?.[0] ?? '', escopo: op['x-escopo'], campos, temCorpo: Boolean(corpo) })
  }
  return lista
}

const tipoDe = (s) => s.enum ? s.enum.join('|') : s.type === 'array' ? 'JSON (lista)' : s.type === 'object' ? 'JSON' : s.type ?? 'texto'

function ajuda(lista, nome) {
  if (nome) {
    const c = lista.find(x => x.nome === nome) ?? sair(`Comando desconhecido: ${nome}.`)
    const linhas = [`${c.nome} — ${c.titulo}`, '', c.descricao, '', `${c.metodo} ${c.caminho} (${c.escopo})`, '']
    for (const [k, s] of Object.entries(c.campos)) linhas.push(`  --${k} <${tipoDe(s)}>${s.obrigatorio ? ' (obrigatório)' : ''}${s.default !== undefined ? ` [padrão ${JSON.stringify(s.default)}]` : ''}\n      ${s.description ?? ''}`)
    return console.log(linhas.join('\n'))
  }
  const grupos = {}
  for (const c of lista) (grupos[c.grupo] ??= []).push(c)
  const p = produto === 'analytics' ? '' : `${produto} `
  console.log(`Otto ${{ erp: 'ERP', notas: 'Notas', crm: 'CRM', analytics: 'Analytics' }[produto]} CLI. Uso: node otto-cli.mjs ${p}<comando> [--campo valor …] [--tabela]\nDetalhes de um comando: node otto-cli.mjs ${p}ajuda <comando>\n${produto === 'analytics' ? 'Comandos do ERP, das Notas e do CRM: node otto-cli.mjs erp ajuda · notas ajuda · crm ajuda\n' : ''}`)
  for (const [g, cs] of Object.entries(grupos)) { console.log(g); for (const c of cs) console.log(`  ${c.nome.padEnd(28)} ${c.titulo}`); console.log('') }
  if (!chave) console.log('Defina OTTO_API_KEY com uma chave de Analytics → API e chaves.')
}

function converter(s, v, k) {
  if (v === undefined) return true
  if (s.type === 'integer' || s.type === 'number') { const n = Number(v); if (!Number.isFinite(n)) sair(`--${k} precisa ser um número.`); return n }
  if (s.type === 'boolean') return v === 'true' || v === '1' || v === 'sim'
  if (s.type === 'array' || s.type === 'object' || (!s.type && /^[[{]/.test(v))) { try { return JSON.parse(v) } catch { sair(`--${k} precisa ser JSON, ex.: '[{"evento":"compra"}]'.`) } }
  return v
}

async function rodar(c, args) {
  if (!chave) sair('Defina OTTO_API_KEY (crie em Analytics → API e chaves).')
  const valores = {}
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) sair(`Não entendi "${args[i]}". Use --campo valor.`)
    const k = args[i].slice(2), s = c.campos[k] ?? sair(`${c.nome} não tem --${k}. Veja: node otto-cli.mjs ajuda ${c.nome}`)
    const prox = args[i + 1], semValor = s.type === 'boolean' && (prox === undefined || prox.startsWith('--'))
    valores[k] = converter(s, semValor ? undefined : prox, k); if (!semValor) i++
  }
  for (const [k, s] of Object.entries(c.campos)) if (s.obrigatorio && valores[k] === undefined) sair(`Falta --${k}. Veja: node otto-cli.mjs ajuda ${c.nome}`)
  let caminho = c.caminho; const query = new URLSearchParams(), corpo = {}, extras = {}
  for (const [k, v] of Object.entries(valores)) {
    const s = c.campos[k]
    if (s.onde === 'path') caminho = caminho.replace(`{${k}}`, encodeURIComponent(String(v)))
    else if (s.onde === 'query') query.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
    else if (s.onde === 'header') extras[k] = String(v)
    else corpo[k] = v
  }
  // Gravações levam uma Idempotency-Key (se a rede cair e o comando for repetido com a mesma chave, nada é gravado duas vezes).
  if (c.campos['Idempotency-Key'] && !extras['Idempotency-Key']) extras['Idempotency-Key'] = `cli-${randomUUID()}`
  const comCorpo = c.metodo !== 'GET' && (Object.keys(corpo).length || c.temCorpo)
  const r = await fetch(`${BASE}${caminho}${query.size ? `?${query}` : ''}`, { method: c.metodo,
    headers: { authorization: `Bearer ${chave}`, ...extras, ...(comCorpo ? { 'content-type': 'application/json' } : {}) },
    ...(comCorpo ? { body: JSON.stringify(corpo) } : {}) }).catch(e => sair(`Não consegui falar com ${origem}: ${e.message}`))
  const tipo = r.headers.get('content-type') ?? ''
  if (r.ok && !tipo.includes('json')) { process.stdout.write(Buffer.from(await r.arrayBuffer())); return }
  const dados = await r.json().catch(() => ({}))
  if (!r.ok) sair(`Erro ${r.status}: ${dados.erro ?? (dados.error ? `${dados.error.code}: ${dados.error.message}` : 'sem mensagem')}`, r.status === 429 ? 3 : 2)
  if (tabela) { const lista = Array.isArray(dados) ? dados : Object.values(dados).find(Array.isArray); if (lista) return console.table(lista) }
  console.log(JSON.stringify(dados, null, 2))
}

const lista = comandos(await especificacao())
const [cmd, ...resto] = argv
if (!cmd || cmd === 'ajuda' || cmd === '--help' || cmd === '-h') ajuda(lista, resto[0])
else await rodar(lista.find(x => x.nome === cmd) ?? sair(`Comando desconhecido: ${cmd}. Veja: node otto-cli.mjs ajuda`), resto)
