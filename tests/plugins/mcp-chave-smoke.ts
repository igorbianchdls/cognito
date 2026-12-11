// Conector MCP com chave de API: as ferramentas vistas e executáveis seguem os escopos da chave; OAuth continua vendo tudo.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { handleClaudeRequest } from '../../src/products/mcpcore/hosts/claude/handleRequest'
import type { HttpDependencies } from '../../src/products/mcpcore/mcp/http'
import { PluginError, type PluginPrincipal } from '../../src/products/mcpcore/shared/contracts'
import type { PluginConfig } from '../../src/products/mcpcore/shared/config'
import { executeTool, type ExecutionDependencies } from '../../src/products/mcpcore/application/executeTool'
import { produtoDaFerramenta, ferramentaPermitida } from '../../src/products/mcpcore/auth/escoposChave'
import { domainForTool } from '../../src/products/mcpcore/application/domainRegistry'
import { isWorkspaceTool } from '../../src/products/mcpcore/domains/workspace/executeTool'
import { isWriteTool } from '../../src/products/mcpcore/hosts/shared/writeTools'
import { ERP_CAPABILITIES } from '../../src/products/erp/shared/professionalContracts'

const settings: PluginConfig = {integration:'claude',resource:'https://erp.example.invalid/api/claude/mcp',
  metadataUrl:'https://erp.example.invalid/.well-known/oauth-protected-resource/api/claude/mcp',issuer:'https://test.clerk.accounts.dev',
  scope:'erp:read',clientIds:['*'],origins:['https://erp.example.invalid'],toolTimeoutMs:1000,requestsPerMinute:60}
const company = {id:1,name:'Empresa um',profile:'administrador' as const,capabilities:[...ERP_CAPABILITIES]}
const oauth: PluginPrincipal = {userId:1,clerkUserId:'user_1',clientId:'dcr_1',scopes:['erp:read','erp:write'],companies:[company]}
const chave = (escopos: string[]): PluginPrincipal => ({...oauth,clientId:'chave:otto_sk_abcd',
  scopes:['erp:read',...(escopos.some(e=>e.endsWith(':escrita'))?['erp:write']:[])],chave:{id:randomUUID(),escopos}})

let atual = oauth
const execution: ExecutionDependencies = {reserve:async()=>randomUUID(),finish:async()=>undefined,
  queries:{} as ExecutionDependencies['queries'],actions:{} as ExecutionDependencies['actions']}
const deps: HttpDependencies = {config:()=>settings,execution,limit:async()=>undefined,
  resolve:async request=>{ if(!request.headers.get('authorization'))throw new PluginError('UNAUTHENTICATED','Conecte.',401); return atual }}
async function rpc(method: string, params: unknown = {}) {
  const response = await handleClaudeRequest(new Request(settings.resource,{method:'POST',
    headers:{authorization:'Bearer otto_sk_'+'0'.repeat(40),'content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),deps)
  return {response,body:await response.json()}
}
const nomes = async () => ((await rpc('tools/list')).body.result.tools as {name:string}[]).map(t=>t.name)

async function main() {
  assert.equal(produtoDaFerramenta('meu_acesso'),null)
  assert.equal(produtoDaFerramenta('crm_listar_conversas'),'crm')
  assert.equal(produtoDaFerramenta('anuncios_resumo'),'crm')
  assert.equal(produtoDaFerramenta('notas_buscar'),'notas')
  assert.equal(produtoDaFerramenta('analytics_tendencia'),'analytics')
  assert.equal(produtoDaFerramenta('drive_buscar'),'indisponivel')
  assert.equal(produtoDaFerramenta('listar_vendas'),'erp')
  assert.equal(ferramentaPermitida(oauth,'drive_buscar',true),true,'OAuth não é filtrado')
  console.log('Passed: produto de cada ferramenta')

  // As ferramentas de anúncios são do workspace (antes caíam no executor do ERP e davam UNKNOWN_TOOL).
  assert.equal(domainForTool('anuncios_resumo'),'workspace')
  assert.equal(isWorkspaceTool('anuncios_resumo'),true)
  assert.equal(isWriteTool('alterar_contrato'),true,'escritas do catálogo da API contam como escrita')
  console.log('Passed: anúncios vão para o workspace')

  const todas = await nomes()
  atual = chave(['crm:leitura','erp:leitura'])
  const leitura = await nomes()
  assert.ok(leitura.includes('meu_acesso') && leitura.includes('crm_listar_conversas') && leitura.includes('listar_vendas') && leitura.includes('anuncios_resumo'))
  for (const n of ['crm_responder','criar_venda','anuncios_criar_campanha','notas_buscar','analytics_tendencia','drive_buscar','video_ler_projeto'])
    assert.ok(!leitura.includes(n),`${n} não deveria aparecer`)
  assert.ok(leitura.length < todas.length)
  console.log(`Passed: chave de leitura vê ${leitura.length} de ${todas.length} ferramentas`)

  // Escrita fora do escopo: a ferramenta nem existe para esta chave, e não há desafio OAuth (uma chave não faz login).
  const recusa = await rpc('tools/call',{name:'criar_venda',arguments:{}})
  assert.equal(recusa.response.status,200)
  assert.equal(recusa.response.headers.get('www-authenticate'),null)
  assert.match(JSON.stringify(recusa.body),/criar_venda not found/)
  // E a execução também confere o escopo (defesa caso a ferramenta seja chamada por outro caminho).
  const direto = await executeTool(atual,'criar_venda',{},settings,execution)
  assert.equal(direto.isError,true)
  assert.match((direto.content[0] as {text:string}).text,/INSUFFICIENT_SCOPE.*erp:escrita/)
  console.log('Passed: escrita sem escopo é recusada sem pedir login')

  atual = chave(['crm:escrita'])
  const escrita = await nomes()
  assert.ok(escrita.includes('crm_responder') && !escrita.includes('crm_listar_conversas') && !escrita.includes('criar_venda'))
  const semLeitura = await executeTool(atual,'crm_listar_conversas',{},settings,execution)
  assert.match((semLeitura.content[0] as {text:string}).text,/crm:leitura/)
  console.log('Passed: escrita do CRM não abre o ERP nem a leitura')
  await banco()
  console.log('MCP com chave de API: ok')
}

// A chave vira o principal do conector: quem a criou, só na empresa da chave, com os escopos dela.
async function banco() {
  const url = process.env.INBOX_TEST_DB_URL
  if (!url) { console.log('Skipped: banco (INBOX_TEST_DB_URL não definido)'); return }
  process.env.SUPABASE_DB_URL = url
  const pg = (await import('pg')).default
  const { loadKeyPrincipal } = await import('../../src/products/mcpcore/auth/resolvePrincipal')
  const { novaChave } = await import('../../src/products/analytics/server/chaves')
  const { closePluginDatabase } = await import('../../src/products/mcpcore/shared/database')
  const pool = new pg.Pool({ connectionString: url, max: 2 })
  const sql = async (q: string, p: unknown[] = []) => (await pool.query(q, p)).rows
  const tag = randomUUID().slice(0, 8), user = 'u_mcp_' + tag
  const empresas = [7e9 + Math.floor(Math.random() * 1e9), 7e9 + Math.floor(Math.random() * 1e9)], u = 7e9 + Math.floor(Math.random() * 1e9)
  try {
    await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, user])
    for (const [i, e] of empresas.entries()) {
      await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [e, `org_mcp${i}_${tag}`])
      await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [u, e])
    }
    const k = novaChave()
    await sql(`INSERT INTO chaves.chaves_api (workspace_id, nome, prefixo, hash, criado_por, escopos) VALUES ($1, 'agente', $2, $3, $4, $5)`,
      [`org_mcp0_${tag}`, k.prefixo, k.hash, user, ['crm:leitura', 'erp:leitura']])
    // O perfil no ERP vem de loadPluginPrincipal (esquema do ERP, ausente neste banco): aqui ela devolve as duas empresas.
    const load = async (clerkUserId: string, clientId: string, scopes: string[]): Promise<PluginPrincipal> => {
      assert.equal(clerkUserId, user)
      return { userId: u, clerkUserId, clientId, scopes, companies: empresas.map(id => ({ ...company, id })) }
    }
    const p = await loadKeyPrincipal(k.chave, load)
    assert.deepEqual(p.companies.map(c => c.id), [empresas[0]], 'só a empresa da chave, mesmo com acesso a outras')
    assert.deepEqual(p.scopes, ['erp:read'])
    assert.deepEqual(p.chave?.escopos, ['crm:leitura', 'erp:leitura'])
    assert.equal(p.clientId, 'chave:' + k.prefixo)
    await assert.rejects(loadKeyPrincipal('otto_sk_' + 'f'.repeat(40), load), (e: PluginError) => e.status === 401)
    await sql('UPDATE chaves.chaves_api SET revogada_em = now() WHERE hash = $1', [k.hash])
    await assert.rejects(loadKeyPrincipal(k.chave, load), (e: PluginError) => e.status === 401 && /revogada/.test(e.message))
    console.log('Passed: chave no banco vira o principal certo; revogada é recusada')
  } finally {
    await sql('DELETE FROM chaves.chaves_api WHERE criado_por = $1', [user])
    await sql('DELETE FROM shared.usuarios_empresas WHERE usuario_id = $1', [u])
    await sql('DELETE FROM shared.usuarios WHERE id = $1', [u])
    await sql('DELETE FROM shared.empresas WHERE id = ANY($1)', [empresas])
    await pool.end(); await closePluginDatabase()
    await (await import('../../src/products/analytics/server/pg')).getPool().end()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
