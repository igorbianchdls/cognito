// Consulta de CNPJ e CEP com a internet simulada: identificação própria, serviço de reserva e mensagens.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { lookupCep, lookupCnpj } from './publicLookups'

const empresa = { razao_social: 'EMPRESA FICTICIA LTDA', nome_fantasia: null, data_inicio_atividade: '2020-01-02', opcao_pelo_simples: true, opcao_pelo_mei: false,
  descricao_situacao_cadastral: 'ATIVA', email: 'A@EXAMPLE.INVALID', ddd_telefone_1: '8133334444', cep: '50010000', descricao_tipo_de_logradouro: 'RUA', logradouro: 'A',
  numero: '10', complemento: '', bairro: 'CENTRO', municipio: 'RECIFE', uf: 'PE', codigo_municipio_ibge: 2611606 }
const realFetch = globalThis.fetch, realWarn = console.warn
let pedidos: { host: string; agente: string }[] = [], respostas: Record<string, () => Response> = {}, avisos: string[] = []
beforeEach(() => {
  pedidos = []; avisos = []
  console.warn = (linha: string) => { avisos.push(linha) }
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const host = new URL(input).hostname
    pedidos.push({ host, agente: new Headers(init?.headers).get('user-agent') ?? '' })
    return respostas[host]()
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch; console.warn = realWarn })
const hosts = () => pedidos.map(p => p.host)
const erro = (status: number) => (error: unknown) => (error as { status?: number }).status === status

test('a consulta se identifica (a BrasilAPI recusa o padrão do Node) e preenche os campos', async () => {
  respostas = { 'brasilapi.com.br': () => Response.json(empresa) }
  const r = await lookupCnpj('11.222.333/0001-81')
  assert.deepEqual(hosts(), ['brasilapi.com.br'])
  assert.match(pedidos[0].agente, /^[a-z-]+\/\d/)
  assert.deepEqual([r.nome, r.logradouro, r.codigo_municipio_ibge, r.email, r.optante_simples], ['EMPRESA FICTICIA LTDA', 'RUA A', '2611606', 'a@example.invalid', 'sim'])
})
test('BrasilAPI recusou ou não respondeu: usa a Minha Receita e registra o motivo sem o CNPJ', async () => {
  for (const falha of [() => new Response('', { status: 403 }), () => { throw new TypeError('fetch failed') }, () => new Response('<html>', { status: 200 })]) {
    pedidos = []; avisos = []
    respostas = { 'brasilapi.com.br': falha, 'minhareceita.org': () => Response.json(empresa) }
    assert.equal((await lookupCnpj('11222333000181')).cidade, 'RECIFE')
    assert.deepEqual(hosts(), ['brasilapi.com.br', 'minhareceita.org'])
    assert.equal(avisos.length, 1); assert.doesNotMatch(avisos[0], /11222333/)
  }
})
test('CNPJ não encontrado encerra; os dois fora do ar pedem para preencher à mão; inválido nem consulta', async () => {
  respostas = { 'brasilapi.com.br': () => new Response('{}', { status: 404 }) }
  await assert.rejects(lookupCnpj('11222333000181'), erro(404)); assert.equal(pedidos.length, 1)
  respostas = { 'brasilapi.com.br': () => new Response('', { status: 403 }), 'minhareceita.org': () => new Response('', { status: 500 }) }
  await assert.rejects(lookupCnpj('11222333000181'), erro(503))
  pedidos = []; await assert.rejects(lookupCnpj('11222333000100'), erro(422)); assert.equal(pedidos.length, 0)
})
test('o CEP também se identifica', async () => {
  respostas = { 'brasilapi.com.br': () => Response.json({ street: 'Rua A', neighborhood: 'Centro', city: 'Recife', state: 'pe' }) }
  assert.equal((await lookupCep('50010-000')).uf, 'PE'); assert.ok(pedidos[0].agente)
})
