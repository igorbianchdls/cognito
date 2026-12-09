// API v1 das Notas com chave de API, contra o Postgres de verdade e a rota de verdade: páginas em Markdown (criar,
// ler, acrescentar, substituir, trocar), a edição que se funde com quem está escrevendo na tela, bases por nome de
// propriedade, comentários, histórico, compartilhamento, repetição segura, escopos e quem vê o quê (Particular,
// restrito, outra empresa). Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url

describe('API v1 das Notas', { skip: !url }, () => {
  let rota: typeof import('../../../app/api/notas/v1/[[...caminho]]/route')
  let chaves: typeof import('@/products/analytics/server/chaves'), paginas: typeof import('./paginas'), db: typeof import('./db'), apiV1: typeof import('./apiV1')
  const ana = { userId: 'ana', orgId: 'org_a' }, bia = { userId: 'bia', orgId: 'org_a' }, edu = { userId: 'edu', orgId: 'org_b' }
  let escrita = '', leitura = '', daBia = '', doEdu = ''

  const pedir = async (metodo: string, caminho: string, o: { chave?: string; corpo?: unknown; idem?: string } = {}) => {
    const [semQuery] = caminho.split('?')
    const req = new Request(`http://localhost/api/notas/v1${caminho}`, { method: metodo,
      headers: { ...(o.chave ? { authorization: `Bearer ${o.chave}` } : {}), 'content-type': 'application/json', ...(o.idem ? { 'idempotency-key': o.idem } : {}) },
      ...(o.corpo !== undefined ? { body: JSON.stringify(o.corpo) } : {}) })
    const fn = (rota as unknown as Record<string, (r: Request, c: { params: Promise<{ caminho?: string[] }> }) => Promise<Response>>)[metodo]
    const res = await fn(req, { params: Promise.resolve({ caminho: semQuery.split('/').filter(Boolean).map(decodeURIComponent) }) })
    return { status: res.status, corpo: await res.json() as Record<string, any>, cabecalhos: res.headers } // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  before(async () => {
    rota = await import('../../../app/api/notas/v1/[[...caminho]]/route')
    chaves = await import('@/products/analytics/server/chaves'); paginas = await import('./paginas'); db = await import('./db'); apiV1 = await import('./apiV1')
    escrita = (await chaves.criarChave(ana, 'Notas escrita', ['notas:leitura', 'notas:escrita'])).segredo
    leitura = (await chaves.criarChave(ana, 'Notas leitura', ['notas:leitura'])).segredo
    daBia = (await chaves.criarChave(bia, 'Notas Bia', ['notas:leitura', 'notas:escrita'])).segredo
    doEdu = (await chaves.criarChave(edu, 'Notas Edu', ['notas:leitura', 'notas:escrita'])).segredo
  })
  after(async () => { await db.encerrarConexoes() })

  let paginaId = ''
  test('criar página com Markdown e ler de volta (o mesmo Markdown, com link)', async () => {
    const md = '## Metas\n\n- [ ] Lançar a campanha\n- [x] Fechar o mês\n\nTexto com **negrito** e [site](https://otto.com.br).'
    const c = await pedir('POST', '/paginas', { chave: escrita, corpo: { titulo: 'Plano de dezembro', icone: '🎯', conteudo: md } })
    assert.equal(c.status, 200, JSON.stringify(c.corpo)); paginaId = c.corpo.pagina.id
    assert.match(c.corpo.pagina.link, new RegExp(`/notas/${paginaId}$`))
    const l = await pedir('GET', `/paginas/${paginaId}`, { chave: leitura })
    assert.equal(l.status, 200); assert.equal(l.corpo.markdown, md); assert.equal(l.corpo.titulo, 'Plano de dezembro')
    const b = await pedir('GET', `/paginas/${paginaId}?formato=blocos`, { chave: leitura })
    assert.ok(Array.isArray(b.corpo.blocos) && b.corpo.blocos[0].id, 'blocos com ids')
    const busca = await pedir('GET', '/busca?q=campanha', { chave: leitura })
    assert.ok(busca.corpo.resultados.some((r: { id: string }) => r.id === paginaId), 'o texto escrito pela API entra na busca')
  })

  test('acrescentar, substituir trecho e trocar tudo; o histórico guarda o antes', async () => {
    assert.equal((await pedir('POST', `/paginas/${paginaId}/acrescentar`, { chave: escrita, corpo: { conteudo: '> Nota final' } })).status, 200)
    assert.equal((await pedir('POST', `/paginas/${paginaId}/acrescentar`, { chave: escrita, corpo: { conteudo: 'Resumo no topo', onde: 'inicio' } })).status, 200)
    const s = await pedir('POST', `/paginas/${paginaId}/substituir`, { chave: escrita, corpo: { trecho: 'Lançar a campanha', conteudo: '- [ ] Lançar a campanha de Natal' } })
    assert.equal(s.status, 200, JSON.stringify(s.corpo))
    let md = (await pedir('GET', `/paginas/${paginaId}`, { chave: leitura })).corpo.markdown as string
    assert.ok(md.startsWith('Resumo no topo\n\n## Metas'), md); assert.ok(md.includes('- [ ] Lançar a campanha de Natal\n- [x] Fechar o mês'), md); assert.ok(md.endsWith('> Nota final'))
    assert.equal((await pedir('POST', `/paginas/${paginaId}/substituir`, { chave: escrita, corpo: { trecho: 'não existe', conteudo: 'x' } })).status, 404)
    assert.equal((await pedir('PUT', `/paginas/${paginaId}/conteudo`, { chave: escrita, corpo: { conteudo: 'Tudo novo' } })).status, 200)
    md = (await pedir('GET', `/paginas/${paginaId}`, { chave: leitura })).corpo.markdown
    assert.equal(md, 'Tudo novo')
    const h = await pedir('GET', `/paginas/${paginaId}/versoes`, { chave: leitura })
    assert.ok(h.corpo.versoes.length >= 1, 'o antes ficou no histórico')
    const antes = await pedir('GET', `/paginas/${paginaId}/versoes?versao_id=${h.corpo.versoes[0].id}`, { chave: leitura })
    assert.ok(antes.corpo.versao.markdown.includes('Nota final'), 'trocar tudo guarda o conteúdo de antes: ' + antes.corpo.versao.markdown)
  })

  test('ao mesmo tempo que alguém escreve na tela: os dois textos ficam e a tela não precisa recarregar', async () => {
    const p = (await pedir('POST', '/paginas', { chave: escrita, corpo: { titulo: 'Junto', conteudo: 'Comum' } })).corpo.pagina
    // A tela abre a página (estado do documento) e escreve…
    const aberta = await paginas.obterPagina(ana, p.id)
    const tela = new Y.Doc(); Y.applyUpdate(tela, Buffer.from(aberta.estado_yjs!, 'base64'))
    const t = (((tela.getXmlFragment('conteudo').get(0) as Y.XmlElement).get(0) as Y.XmlElement).get(0) as Y.XmlElement).get(0) as Y.XmlText
    tela.transact(() => t.insert(t.length, ' (da tela)'))
    // …a API acrescenta no meio tempo…
    assert.equal((await pedir('POST', `/paginas/${p.id}/acrescentar`, { chave: daBia, corpo: { conteudo: '- vindo da API' } })).status, 200)
    // …e a tela salva (como faz sozinha): o servidor funde e devolve o estado com os dois.
    const salva = await paginas.atualizarPagina(ana, p.id, null, { estado_yjs: Buffer.from(Y.encodeStateAsUpdate(tela)).toString('base64'), geracao_yjs: aberta.geracao_yjs, conteudo: [] })
    assert.equal(salva.geracao_yjs, aberta.geracao_yjs, 'a mesma geração: ninguém recarrega')
    Y.applyUpdate(tela, Buffer.from(salva.estado_yjs!, 'base64'))
    const md = (await pedir('GET', `/paginas/${p.id}`, { chave: leitura })).corpo.markdown
    assert.equal(md, 'Comum (da tela)\n\n- vindo da API')
  })

  test('bases por nome: criar (tarefas), itens com valores por nome, consultar com filtro, editar, alterar propriedades', async () => {
    const b = await pedir('POST', '/bases', { chave: escrita, corpo: { titulo: 'Tarefas da API', modelo: 'tarefas', propriedades: [{ nome: 'Cliente', tipo: 'texto' }] } })
    assert.equal(b.status, 200, JSON.stringify(b.corpo)); const base = b.corpo.base.id
    const c = await pedir('POST', `/bases/${base}/itens`, { chave: escrita, corpo: { itens: [
      { titulo: 'Proposta', propriedades: { Status: 'Em andamento', Cliente: 'ACME' }, conteudo: 'Detalhes **aqui**' },
      { titulo: 'Contrato', propriedades: { Status: 'Não iniciada', Cliente: 'Beta' } }] } })
    assert.equal(c.status, 200, JSON.stringify(c.corpo))
    const q = await pedir('POST', `/bases/${base}/consulta`, { chave: leitura, corpo: { filtros: [{ propriedade: 'Status', valor: 'Em andamento' }], agrupar_por: 'Status' } })
    assert.equal(q.status, 200, JSON.stringify(q.corpo)); const so = q.corpo.itens.filter((i: { titulo: string }) => ['Proposta', 'Contrato'].includes(i.titulo))
    assert.deepEqual(so.map((i: { titulo: string }) => i.titulo), ['Proposta']); assert.equal(so[0].propriedades.Status, 'Em andamento'); assert.equal(so[0].propriedades.Cliente, 'ACME')
    assert.ok(q.corpo.grupos.some((g: { grupo: string }) => g.grupo === 'Em andamento'))
    assert.ok(q.corpo.base.propriedades.some((p: { nome: string }) => p.nome === 'Cliente'))
    assert.equal((await pedir('POST', `/bases/${base}/consulta`, { chave: leitura, corpo: { filtros: [{ propriedade: 'Status', valor: 'Inexistente' }] } })).status, 400)
    const proposta = so[0].id
    assert.equal((await pedir('GET', `/paginas/${proposta}`, { chave: leitura })).corpo.markdown, 'Detalhes **aqui**')
    assert.equal((await pedir('PATCH', '/itens', { chave: escrita, corpo: { itens: [{ id: proposta, propriedades: { Status: 'Concluída' } }] } })).status, 200)
    const depois = await pedir('POST', `/bases/${base}/consulta`, { chave: leitura, corpo: { filtros: [{ propriedade: 'Título', valor: 'Proposta' }] } })
    assert.equal(depois.corpo.itens[0].propriedades.Status, 'Concluída')
    const alt = await pedir('PATCH', `/bases/${base}`, { chave: escrita, corpo: { adicionar: [{ nome: 'Valor', tipo: 'numero' }], renomear: [{ de: 'Cliente', para: 'Conta' }], remover: [] } })
    assert.equal(alt.status, 200, JSON.stringify(alt.corpo)); assert.ok(alt.corpo.propriedades.some((p: { nome: string }) => p.nome === 'Conta'))
  })

  test('comentários: comentar, responder, listar, resolver', async () => {
    const c = await pedir('POST', `/paginas/${paginaId}/comentarios`, { chave: daBia, corpo: { texto: 'Podemos revisar?' } })
    assert.equal(c.status, 200); const disc = c.corpo.comentario.id
    assert.equal((await pedir('POST', `/paginas/${paginaId}/comentarios`, { chave: escrita, corpo: { texto: 'Sim', responder_a: disc } })).status, 200)
    const l = await pedir('GET', `/paginas/${paginaId}/comentarios`, { chave: leitura })
    const d = l.corpo.discussoes.find((x: { id: string }) => x.id === disc); assert.equal(d.respostas.length, 1)
    assert.equal((await pedir('PATCH', `/comentarios/${disc}`, { chave: escrita, corpo: { resolvido: true } })).status, 200)
    assert.equal((await pedir('GET', `/paginas/${paginaId}/comentarios?abertas=true`, { chave: leitura })).corpo.discussoes.some((x: { id: string }) => x.id === disc), false)
  })

  test('quem vê o quê: Particular, restrito, outra empresa e escopos', async () => {
    const particular = (await pedir('POST', '/paginas', { chave: escrita, corpo: { titulo: 'Diário da Ana', espaco: 'particular', conteudo: 'segredo' } })).corpo.pagina.id
    assert.equal((await pedir('GET', `/paginas/${particular}`, { chave: daBia })).status, 404, 'o Particular da Ana não aparece para a Bia')
    assert.equal((await pedir('GET', `/paginas/${paginaId}`, { chave: doEdu })).status, 404, 'outra empresa não vê')
    const arv = (await pedir('GET', '/arvore', { chave: doEdu })).corpo
    assert.ok(!JSON.stringify(arv).includes(paginaId))
    const restrita = (await pedir('POST', '/paginas', { chave: escrita, corpo: { titulo: 'Só convidados', conteudo: 'x' } })).corpo.pagina.id
    const comp = await pedir('PUT', `/paginas/${restrita}/compartilhamento`, { chave: escrita, corpo: { acesso: 'restrito', convidados: [] } })
    assert.equal(comp.status, 200, JSON.stringify(comp.corpo))
    assert.equal((await pedir('GET', `/paginas/${restrita}`, { chave: daBia })).status, 404, 'restrita sem convite')
    assert.equal((await pedir('PUT', `/paginas/${restrita}/compartilhamento`, { chave: escrita, corpo: { convidados: [{ pessoa_id: 'bia', nivel: 'ver' }] } })).status, 200)
    assert.equal((await pedir('GET', `/paginas/${restrita}`, { chave: daBia })).status, 200, 'convidada passa a ver')
    assert.equal((await pedir('POST', `/paginas/${restrita}/acrescentar`, { chave: daBia, corpo: { conteudo: 'y' } })).status, 403, 'só ver: não edita')
    const r = await pedir('POST', '/paginas', { chave: leitura, corpo: { titulo: 'x' } })
    assert.equal(r.status, 403); assert.match(r.corpo.erro, /escopo notas:escrita/)
    assert.equal((await pedir('GET', '/arvore', { chave: 'otto_sk_' + '0'.repeat(40) })).status, 401)
  })

  test('repetição segura: o mesmo pedido com a mesma Idempotency-Key cria uma página só', async () => {
    const corpo = { titulo: 'Uma vez só', conteudo: 'oi' }
    const a = await pedir('POST', '/paginas', { chave: escrita, corpo, idem: 'notas-uma-vez' })
    const b = await pedir('POST', '/paginas', { chave: escrita, corpo, idem: 'notas-uma-vez' })
    assert.equal(b.cabecalhos.get('idempotent-replayed'), 'true'); assert.equal(b.corpo.pagina.id, a.corpo.pagina.id)
    assert.equal((await pedir('POST', '/paginas', { chave: escrita, corpo: { ...corpo, titulo: 'outro' }, idem: 'notas-uma-vez' })).status, 409)
    const busca = await pedir('GET', '/busca?q=Uma vez só', { chave: leitura })
    assert.equal(busca.corpo.resultados.filter((x: { titulo: string }) => x.titulo === 'Uma vez só').length, 1)
  })

  test('lixeira e mover; especificação com todas as operações e descrição em cada campo', async () => {
    const filha = (await pedir('POST', '/paginas', { chave: escrita, corpo: { titulo: 'Filha' } })).corpo.pagina.id
    assert.equal((await pedir('POST', `/paginas/${filha}/mover`, { chave: escrita, corpo: { pagina_mae_id: paginaId } })).status, 200)
    assert.ok((await pedir('GET', `/paginas/${paginaId}`, { chave: leitura })).corpo.subpaginas.some((s: { id: string }) => s.id === filha))
    assert.equal((await pedir('POST', `/paginas/${filha}/lixeira`, { chave: escrita, corpo: { acao: 'enviar' } })).status, 200)
    assert.ok((await pedir('GET', '/lixeira', { chave: leitura })).corpo.paginas.some((p: { id: string }) => p.id === filha))
    assert.equal((await pedir('POST', `/paginas/${filha}/lixeira`, { chave: escrita, corpo: { acao: 'restaurar' } })).status, 200)
    const spec = apiV1.especificacaoNotas()
    const ops = Object.values(spec.paths).flatMap(p => Object.values(p)) as { operationId: string; parameters: { name: string; description?: string }[]; requestBody?: { content: { 'application/json': { schema: { properties: Record<string, { description?: string }> } } } } }[]
    assert.ok(ops.length >= 35); assert.equal(new Set(ops.map(o => o.operationId)).size, ops.length)
    for (const o of ops) {
      for (const p of o.parameters) assert.ok(p.description, `${o.operationId}.${p.name}`)
      for (const [k, p] of Object.entries(o.requestBody?.content['application/json'].schema.properties ?? {})) assert.ok(p.description, `${o.operationId}.${k}`)
    }
  })
})
