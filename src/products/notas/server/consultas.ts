// Bases das Notas para quem integra (API, CLI, conector): consultar com filtros, ordenação, agrupamento e visões
// salvas usando os nomes das propriedades e das opções (não os ids internos), e criar ou editar itens do mesmo jeito.
// As regras de valores, filtros, fórmulas e agregações são as mesmas da tela (shared/bases.ts).
import {
  agrupar, computar, filtrar, ordenar, operadoresDe, TITULO, textoDoValor,
  type BaseLigada, type Filtro, type Item, type Operador, type Ordenacao, type Propriedade, type Visao,
} from '../shared/bases'
import { alterarItem, criarItem, obterBase } from './bases'
import { comoPessoa, consultaDoServidor, NotasError, type Contexto } from './db'
import { exigirLeitura } from './paginas'

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

/** A propriedade pelo nome (sem diferença de acento ou maiúscula) ou pelo id; "título"/"nome" é o nome do item. */
function propriedade(esquema: Propriedade[], nome: string): Propriedade | typeof TITULO {
  const n = normal(nome)
  if (['titulo', 'título', 'nome', 'name', 'title'].map(normal).includes(n)) return TITULO
  const p = esquema.find(x => x.id === nome) ?? esquema.find(x => normal(x.nome) === n)
  if (!p) throw new NotasError(400, `A base não tem a propriedade “${nome}”. Propriedades: ${esquema.map(x => x.nome).join(', ')}.`)
  return p
}
/** Opção pelo nome (ou id). Com `criar`, o nome desconhecido vira erro com as opções existentes. */
function opcao(p: Propriedade, valor: unknown) {
  const v = String(valor)
  const o = p.opcoes?.find(x => x.id === v) ?? p.opcoes?.find(x => normal(x.nome) === normal(v))
  if (!o) throw new NotasError(400, `“${v}” não é opção de “${p.nome}”. Opções: ${(p.opcoes ?? []).map(x => x.nome).join(', ') || '(nenhuma)'}.`)
  return o.id
}

/** O valor de uma propriedade como quem lê espera: nomes das opções, números, datas, sim/não. */
function legivel(p: Propriedade, valor: unknown, ligadas: BaseLigada[]): unknown {
  if (valor === null || valor === undefined) return null
  switch (p.tipo) {
    case 'selecao': case 'status': return p.opcoes?.find(o => o.id === valor)?.nome ?? null
    case 'multisselecao': return Array.isArray(valor) ? valor.map(v => p.opcoes?.find(o => o.id === v)?.nome).filter(Boolean) : []
    case 'numero': case 'checkbox': return valor
    case 'relacao': {
      const outra = ligadas.find(b => b.id === p.baseRelacionada)
      return Array.isArray(valor) ? valor.map(id => ({ id, titulo: outra?.itens.find(i => i.id === id)?.titulo ?? '' })) : []
    }
    case 'formula': case 'agregacao': return typeof valor === 'object' ? textoDoValor(p, valor) : valor
    default: return valor
  }
}

export type Consulta = {
  visao?: string
  filtros?: { propriedade: string; operador?: Operador; valor?: unknown }[]
  juncao?: 'e' | 'ou'
  ordenacao?: { propriedade: string; direcao?: 'asc' | 'desc' }[]
  busca?: string
  agrupar_por?: string
  limite?: number
  cursor?: number
}

/** Os itens da base que passam nos filtros (da visão escolhida e os enviados), na ordem pedida, em páginas. */
export async function consultarBase(ctx: Contexto, id: string, q: Consulta) {
  const { base, itens, ligadas } = await obterBase(ctx, id)
  const esquema = base.esquema as Propriedade[]
  const visoes = (base.visoes ?? []) as Visao[]
  const visao = q.visao ? visoes.find(v => v.id === q.visao) ?? visoes.find(v => normal(v.nome) === normal(q.visao!)) : undefined
  if (q.visao && !visao) throw new NotasError(400, `A base não tem a visão “${q.visao}”. Visões: ${visoes.map(v => v.nome).join(', ')}.`)
  const filtros: Filtro[] = (q.filtros ?? []).map(f => {
    const p = propriedade(esquema, f.propriedade)
    const tipo = p === TITULO ? 'titulo' : p.tipo
    const operador = f.operador ?? operadoresDe(tipo)[0]
    if (!operadoresDe(tipo).includes(operador)) throw new NotasError(400, `Operador “${operador}” não serve para “${p === TITULO ? 'Título' : p.nome}”. Use: ${operadoresDe(tipo).join(', ')}.`)
    const valor = p !== TITULO && ['selecao', 'status', 'multisselecao'].includes(p.tipo) && f.valor !== undefined && f.valor !== null ? opcao(p, f.valor) : f.valor
    return { prop: p === TITULO ? TITULO : p.id, operador, valor }
  })
  const ordenacao: Ordenacao[] = (q.ordenacao ?? []).map(o => { const p = propriedade(esquema, o.propriedade); return { prop: p === TITULO ? TITULO : p.id, direcao: o.direcao ?? 'asc' } })
  let lista = computar(itens.filter(i => !i.e_modelo), esquema, ligadas)
  if (visao) lista = filtrar(lista, visao, esquema)
  if (filtros.length) lista = filtrar(lista, { filtros, juncao: q.juncao ?? 'e' }, esquema, q.busca ?? '')
  else if (q.busca) lista = filtrar(lista, { filtros: [], juncao: 'e' }, esquema, q.busca)
  lista = ordenar(lista, ordenacao.length ? ordenacao : visao?.ordenacao ?? [], esquema)
  const limite = Math.min(100, Math.max(1, q.limite ?? 50)), inicio = Math.max(0, q.cursor ?? 0)
  const pagina = lista.slice(inicio, inicio + limite)
  const itemLegivel = (i: Item) => ({
    id: i.id, titulo: i.titulo, icone: i.icone,
    propriedades: Object.fromEntries(esquema.map(p => [p.nome, legivel(p, i.propriedades[p.id] ?? null, ligadas)])),
    criado_em: i.created_at, editado_em: i.updated_at,
  })
  const grupos = q.agrupar_por ? (() => {
    const p = propriedade(esquema, q.agrupar_por!)
    if (p === TITULO) throw new NotasError(400, 'Agrupe por uma propriedade de seleção, status ou pessoa.')
    return agrupar(lista, p.id, esquema).map(g => ({ grupo: g.nome || '(sem valor)', total: g.itens.length }))
  })() : undefined
  return {
    base: { id: base.id, titulo: base.titulo, propriedades: esquema.map(p => ({ nome: p.nome, tipo: p.tipo, ...(p.opcoes?.length ? { opcoes: p.opcoes.map(o => o.nome) } : {}) })),
      visoes: visoes.map(v => ({ id: v.id, nome: v.nome, tipo: v.tipo })) },
    total: lista.length, itens: pagina.map(itemLegivel), ...(grupos ? { grupos } : {}),
    proximo_cursor: inicio + limite < lista.length ? inicio + limite : null,
  }
}

/** Valores por nome de propriedade (e nome de opção) nos ids que a base guarda. */
export function valoresPorId(esquema: Propriedade[], valores: Record<string, unknown>) {
  let titulo: string | undefined
  const saida: Record<string, unknown> = {}
  for (const [nome, valor] of Object.entries(valores)) {
    const p = propriedade(esquema, nome)
    if (p === TITULO) { titulo = String(valor ?? ''); continue }
    if (valor === null || valor === undefined || valor === '') { saida[p.id] = null; continue }
    if (p.tipo === 'selecao' || p.tipo === 'status') saida[p.id] = opcao(p, valor)
    else if (p.tipo === 'multisselecao') saida[p.id] = (Array.isArray(valor) ? valor : String(valor).split(',')).map(v => opcao(p, String(v).trim()))
    else if (p.tipo === 'pessoa' || p.tipo === 'relacao') saida[p.id] = Array.isArray(valor) ? valor.map(v => typeof v === 'object' && v ? (v as { id: string }).id : String(v)) : [String(valor)]
    else saida[p.id] = valor
  }
  return { titulo, valores: saida }
}

/** Itens novos numa base, com valores por nome (até 100 de uma vez). */
export async function criarItensPorNome(ctx: Contexto, baseId: string, itens: { titulo?: string; propriedades?: Record<string, unknown> }[]) {
  const { base } = await obterBase(ctx, baseId, true)
  const criados = []
  for (const it of itens) {
    const { titulo, valores } = valoresPorId(base.esquema as Propriedade[], it.propriedades ?? {})
    const c = await criarItem(ctx, baseId, { titulo: it.titulo ?? titulo ?? '', propriedades: valores })
    criados.push({ id: c.id, titulo: c.titulo })
  }
  return { criados }
}

/** Mudanças em itens (de uma ou mais bases), com valores por nome; só os campos enviados mudam. */
export async function editarItensPorNome(ctx: Contexto, mudancas: { id: string; titulo?: string; propriedades?: Record<string, unknown> }[]) {
  const esquemas = new Map<string, Propriedade[]>()
  const editados = []
  for (const m of mudancas) {
    const linha = await comoPessoa(ctx, async c => (await c.query('SELECT base_id FROM notas.paginas WHERE id = $1 AND workspace_id = $2', [m.id, ctx.orgId])).rows[0] as { base_id: string | null } | undefined)
    if (!linha?.base_id) throw new NotasError(404, `Item ${m.id} não encontrado numa base desta empresa.`)
    if (!esquemas.has(linha.base_id)) esquemas.set(linha.base_id, (await obterBase(ctx, linha.base_id, true)).base.esquema as Propriedade[])
    const { titulo, valores } = valoresPorId(esquemas.get(linha.base_id)!, m.propriedades ?? {})
    const salvo = await alterarItem(ctx, m.id, { titulo: m.titulo ?? titulo, propriedades: valores })
    editados.push({ id: salvo.id, titulo: salvo.titulo })
  }
  return { editados }
}

/** Pessoas da empresa (para convidar, mencionar e preencher propriedades de pessoa). */
export async function pessoasDaEmpresa(ctx: Contexto) {
  // Só para quem é da empresa (as regras de acesso conferem); os nomes vêm do cadastro, que a pessoa não lê direto.
  await comoPessoa(ctx, c => exigirLeitura(c, ctx))
  const rows = await consultaDoServidor<{ id: string; nome: string | null; email: string | null }>(`SELECT u.clerk_user_id AS id, to_jsonb(u) ->> 'full_name' AS nome, to_jsonb(u) ->> 'email' AS email
    FROM shared.usuarios_empresas m JOIN shared.usuarios u ON u.id = m.usuario_id JOIN shared.empresas e ON e.id = m.empresa_id
    WHERE e.clerk_organization_id = $1 AND m.status = 'active' AND NOT coalesce(m.suspenso_localmente, false) ORDER BY 2 NULLS LAST LIMIT 500`, [ctx.orgId])
  return { pessoas: rows.map(r => ({ id: r.id, nome: r.nome || r.email || 'Pessoa' })) }
}
