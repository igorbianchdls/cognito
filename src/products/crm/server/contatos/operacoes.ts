// Operações do CRM de contatos, empresas, campos personalizados, pontuação e segmentos. Formato e ajudantes em ../api/operacao.ts; a lista completa em ../api/operacoes.ts.
import { z } from 'zod'
import { CHANNEL_LABEL, type ChannelKind } from '../../shared/rules'
import { camposLegiveis, chaveDe, ENTIDADES, TIPOS_CAMPO, type DefCampo } from '../../shared/campos'
import { describeCondition, parseRules } from '../../shared/segments'
import { deleteContact } from '../atendimento/actions'
import { InboxError, type Person, type Query } from '../core/db'
import { recalcularPontuacao } from './pontuacao'
import { compileSegment, segmentContacts } from './segments'
import { type OperacaoCrm, op, uuid, limite, pagina, quando, pessoa, campos, telefone, CICLOS, comoPessoa, escrevendo, naoAchou, invalido, num, semVazios, limparTelefone, limparDocumento, quem, montarUpdate, definicoes, camposConferidos, linkContato, linkEmpresa, linkNegocio, ConvRow, CONV_SQL, conversa, precisaContato } from '../api/operacao'

// ---------------------------------------------------------------- contatos

type ContatoLinha = { id: string; name: string; phone: string | null; email: string | null; job_title: string | null; owner: string | null; lifecycle: string; score: number
  source: string | null; company_id: string | null; company: string | null; created_at: string; tags: string[] | null; kinds: ChannelKind[] | null; last_at: string | null }
const CONTATO_SQL = `SELECT k.id, k.name, k.phone, k.email, k.job_title, k.owner, k.lifecycle, k.score, k.source, k.company_id, co.name AS company, k.created_at,
    (SELECT array_agg(t.name ORDER BY t.name) FROM crm.contact_tags x JOIN crm.tags t ON t.id = x.tag_id WHERE x.contact_id = k.id) AS tags,
    (SELECT array_agg(DISTINCT ch.kind::text) FROM crm.contact_identities i JOIN crm.channels ch ON ch.id = i.channel_id WHERE i.contact_id = k.id) AS kinds,
    (SELECT max(v.last_message_at) FROM crm.conversations v WHERE v.contact_id = k.id) AS last_at
  FROM crm.contacts k LEFT JOIN crm.companies co ON co.id = k.company_id`
const contatoResumo = (k: ContatoLinha, o: string) => semVazios({
  id: k.id, nome: k.name, telefone: k.phone, email: k.email, cargo: k.job_title, empresa: k.company, empresa_id: k.company_id, responsavel_id: k.owner,
  ciclo: k.lifecycle, pontuacao: k.score, origem: k.source, etiquetas: k.tags, canais: k.kinds?.map(c => CHANNEL_LABEL[c]), ultima_conversa_em: k.last_at, criado_em: k.created_at, link: linkContato(o, k.id),
})

/** Acha a empresa pelo id ou pelo nome (cria se não existir e `criar`). */
export async function empresaPorNomeOuId(q: Query, ws: string, v: { empresa_id?: string | null; empresa?: string | null }, criar = true) {
  if (v.empresa_id !== undefined) {
    if (v.empresa_id === null) return null
    const [c] = await q<{ id: string }>('SELECT id FROM crm.companies WHERE id = $1 AND workspace_id = $2', [v.empresa_id, ws])
    if (!c) throw naoAchou('Empresa')
    return c.id
  }
  if (v.empresa === undefined) return undefined
  if (v.empresa === null || !v.empresa.trim()) return null
  const [c] = await q<{ id: string }>('SELECT id FROM crm.companies WHERE workspace_id = $1 AND lower(name) = lower($2) ORDER BY created_at LIMIT 1', [ws, v.empresa.trim()])
  if (c) return c.id
  if (!criar) return null
  const [n] = await q<{ id: string }>('INSERT INTO crm.companies (workspace_id, name) VALUES ($1, $2) RETURNING id', [ws, v.empresa.trim().slice(0, 160)])
  return n.id
}
async function etiquetar(q: Query, ws: string, contato: string, colocar: string[], tirar: string[], criarFaltando = false) {
  const nomes = [...colocar, ...tirar]
  if (!nomes.length) return
  let tags = await q<{ id: string; name: string }>('SELECT id, name FROM crm.tags WHERE workspace_id = $1 AND lower(name) = ANY($2)', [ws, nomes.map(n => n.toLowerCase())])
  const faltam = colocar.filter(n => !tags.some(t => t.name.toLowerCase() === n.toLowerCase()))
  if (faltam.length && criarFaltando) {
    for (const n of faltam) await q('INSERT INTO crm.tags (workspace_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ws, n.slice(0, 40)])
    tags = await q<{ id: string; name: string }>('SELECT id, name FROM crm.tags WHERE workspace_id = $1 AND lower(name) = ANY($2)', [ws, nomes.map(n => n.toLowerCase())])
  }
  const por = new Map(tags.map(t => [t.name.toLowerCase(), t.id]))
  const naoExiste = [...colocar, ...tirar].filter(n => !por.has(n.toLowerCase()))
  if (naoExiste.length) throw new InboxError('NOT_FOUND', `Etiqueta não existe: ${naoExiste.join(', ')}. Crie com crm_criar_etiqueta.`, 404)
  for (const n of colocar) await q('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [ws, contato, por.get(n.toLowerCase())])
  for (const n of tirar) await q('DELETE FROM crm.contact_tags WHERE contact_id = $1 AND tag_id = $2', [contato, por.get(n.toLowerCase())])
}

const entradaContato = () => ({
  nome: z.string().trim().min(1).max(120).describe('Nome.'), telefone: telefone().nullable(), email: z.string().email().max(200).nullable().describe('E-mail.'),
  cargo: z.string().max(120).nullable().describe('Cargo.'), empresa_id: uuid('Empresa (de crm_listar_empresas).').nullable(),
  empresa: z.string().max(160).nullable().describe('Nome da empresa: liga à existente com esse nome ou cria uma nova.'),
  responsavel: pessoa(), ciclo: z.enum(CICLOS).describe('Fase: lead, oportunidade, cliente ou inativo.'), origem: z.string().max(120).nullable().describe('De onde veio (ex.: Instagram, indicação).'),
  campos: campos(),
})

const filtrosContato = () => ({
  busca: z.string().max(80).optional().describe('Parte do nome, telefone ou e-mail.'), etiqueta: z.string().max(40).optional().describe('Nome da etiqueta.'),
  empresa_id: uuid('Só desta empresa.').optional(), responsavel: pessoa().optional(), ciclo: z.enum(CICLOS).optional().describe('Fase.'),
  pontuacao_minima: z.number().int().optional().describe('Só com pontuação a partir de.'), segmento_id: uuid('Só quem está neste segmento.').optional(),
  campo: z.string().max(60).optional().describe('Campo personalizado (chave) para filtrar.'), campo_valor: z.string().max(200).optional().describe('Valor do campo (vazio = campo preenchido).'),
  canal: z.enum(['whatsapp', 'instagram', 'messenger', 'teste']).optional().describe('Só quem fala por este canal.'),
})
type FiltroContato = { busca?: string; etiqueta?: string; empresa_id?: string; responsavel?: string; ciclo?: string; pontuacao_minima?: number; segmento_id?: string; campo?: string; campo_valor?: string; canal?: string }
/** O WHERE (alias k) dos filtros de contatos, com os parâmetros. */
async function filtroContatos(q: Query, p: Person, e: FiltroContato) {
  const where = ['k.workspace_id = $1'], params: unknown[] = [p.orgId]
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replaceAll('?', '$' + params.length)) }
  if (e.busca) {
    const digitos = e.busca.replace(/\D/g, '')
    params.push(`%${e.busca}%`); const b = '$' + params.length
    where.push(`(k.name ILIKE ${b} OR k.email ILIKE ${b}${digitos.length >= 3 ? ` OR k.phone LIKE '%${digitos}%'` : ''})`)
  }
  if (e.etiqueta) add('EXISTS (SELECT 1 FROM crm.contact_tags x JOIN crm.tags t ON t.id = x.tag_id WHERE x.contact_id = k.id AND lower(t.name) = lower(?))', e.etiqueta)
  if (e.empresa_id) add('k.company_id = ?', e.empresa_id)
  if (e.responsavel) { const r = quem(p, e.responsavel); if (r === null) where.push('k.owner IS NULL'); else add('k.owner = ?', r) }
  if (e.ciclo) add('k.lifecycle = ?', e.ciclo)
  if (e.pontuacao_minima !== undefined) add('k.score >= ?', e.pontuacao_minima)
  if (e.canal) add('EXISTS (SELECT 1 FROM crm.contact_identities i JOIN crm.channels ch ON ch.id = i.channel_id WHERE i.contact_id = k.id AND ch.kind::text = ?)', e.canal)
  if (e.campo) {
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(e.campo)) throw invalido('Campo inválido: use a chave do campo (crm_listar_campos).')
    if (e.campo_valor) add(`(k.fields ->> '${e.campo}') ILIKE ?`, `%${e.campo_valor}%`)
    else where.push(`coalesce(k.fields ->> '${e.campo}', '') <> ''`)
  }
  if (e.segmento_id) {
    const [sg] = await q<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [e.segmento_id, p.orgId])
    if (!sg) throw naoAchou('Segmento')
    where.push(compileSegment(parseRules(sg.rules), params).replaceAll(/\bc\./g, 'k.'))
  }
  return { where: where.join(' AND '), params }
}

export const OPERACOES_CONTATOS: OperacaoCrm[] = [
  op({ id: 'contatos.listar', ferramenta: 'crm_buscar_contatos', grupo: 'Contatos', titulo: 'Buscar contatos', metodo: 'GET', caminho: '/contatos', escopo: 'leitura',
    descricao: 'Contatos por nome, telefone, e-mail, etiqueta, empresa, responsável, fase, pontuação, segmento ou campo personalizado, com canais e última conversa. Traz o total para paginar.',
    entrada: () => z.object({ ...filtrosContato(), ordenar: z.enum(['recentes', 'nome', 'pontuacao', 'ultima_conversa']).default('recentes').describe('Ordem.'),
      limite: limite(200, 50), pagina: pagina() }).strict(),
    executar: x => comoPessoa(x, async q => {
      const { where, params } = await filtroContatos(q, x.p, x.e)
      const [{ total }] = await q<{ total: number }>(`SELECT count(*)::int AS total FROM crm.contacts k WHERE ${where}`, params)
      const ordem = { recentes: 'k.created_at DESC', nome: 'lower(k.name)', pontuacao: 'k.score DESC, k.created_at DESC', ultima_conversa: 'last_at DESC NULLS LAST' }[x.e.ordenar]
      const rows = await q<ContatoLinha>(`${CONTATO_SQL} WHERE ${where} ORDER BY ${ordem}, k.id LIMIT ${x.e.limite} OFFSET ${(x.e.pagina - 1) * x.e.limite}`, params)
      return { contatos: rows.map(k => contatoResumo(k, x.origem)), total, pagina: x.e.pagina, tem_mais: x.e.pagina * x.e.limite < total }
    }) }),

  op({ id: 'contatos.massa', ferramenta: 'crm_contatos_em_massa', grupo: 'Contatos', titulo: 'Ação em massa nos contatos', metodo: 'POST', caminho: '/contatos/em-massa', escopo: 'escrita',
    descricao: 'Aplica uma ação a vários contatos de uma vez — os ids escolhidos ou todos os que um filtro da busca encontra (até 10 mil): colocar ou tirar etiqueta, definir responsável, mudar a fase ou excluir.',
    entrada: () => z.object({ ids: z.array(z.string().uuid()).min(1).max(1000).optional().describe('Os contatos escolhidos.'),
      filtro: z.object(filtrosContato()).strict().optional().describe('Ou: todos os contatos que este filtro encontra (os mesmos filtros da busca).'),
      acao: z.enum(['etiquetar', 'tirar_etiqueta', 'atribuir', 'fase', 'excluir']).describe('O que fazer.'),
      valor: z.string().max(80).optional().describe('A etiqueta, o responsável ("eu", "ninguem" ou id) ou a fase (lead, oportunidade, cliente, inativo).') }).strict(),
    impacto: e => e.acao === 'excluir' ? 'Excluir os contatos escolhidos com conversas, negócios e atividades. Não dá para desfazer.' : (e.filtro ? 'Aplicar a todos os contatos do filtro.' : null),
    executar: async x => {
      const e = x.e
      if (!e.ids && !e.filtro) throw invalido('Envie os ids ou um filtro.')
      if (e.acao !== 'excluir' && !e.valor) throw invalido('Informe o valor da ação.')
      if (e.acao === 'fase' && !(CICLOS as readonly string[]).includes(e.valor!)) throw invalido('Fase: lead, oportunidade, cliente ou inativo.')
      const ids = await escrevendo(x, async q => {
        const f = e.filtro ? await filtroContatos(q, x.p, e.filtro) : { where: 'k.workspace_id = $1 AND k.id = ANY($2)', params: [x.p.orgId, e.ids] }
        const r = await q<{ id: string }>(`SELECT k.id FROM crm.contacts k WHERE ${f.where} LIMIT 10001`, f.params)
        if (r.length > 10000) throw invalido('O filtro encontra mais de 10 mil contatos. Refine a busca.')
        const lista = r.map(c => c.id)
        if (!lista.length || e.acao === 'excluir') return lista
        if (e.acao === 'etiquetar' || e.acao === 'tirar_etiqueta') {
          let [t] = await q<{ id: string }>('SELECT id FROM crm.tags WHERE workspace_id = $1 AND lower(name) = lower($2)', [x.p.orgId, e.valor])
          if (!t && e.acao === 'etiquetar') [t] = await q<{ id: string }>('INSERT INTO crm.tags (workspace_id, name) VALUES ($1, $2) RETURNING id', [x.p.orgId, e.valor!.slice(0, 40)])
          if (!t) throw new InboxError('NOT_FOUND', `Etiqueta não existe: ${e.valor}.`, 404)
          if (e.acao === 'etiquetar') await q('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) SELECT $1, unnest($2::uuid[]), $3 ON CONFLICT DO NOTHING', [x.p.orgId, lista, t.id])
          else await q('DELETE FROM crm.contact_tags WHERE tag_id = $1 AND contact_id = ANY($2)', [t.id, lista])
        } else if (e.acao === 'atribuir') await q('UPDATE crm.contacts SET owner = $2 WHERE id = ANY($1)', [lista, quem(x.p, e.valor)])
        else await q('UPDATE crm.contacts SET lifecycle = $2 WHERE id = ANY($1)', [lista, e.valor])
        return lista
      })
      if (e.acao === 'excluir') for (const id of ids) await deleteContact(x.p, id, { db: x.d.db, removeMedia: x.d.removeMedia })
      return { acao: e.acao, contatos: ids.length }
    } }),

  op({ id: 'visoes.listar', grupo: 'Contatos', titulo: 'Visões salvas', metodo: 'GET', caminho: '/visoes', escopo: 'leitura',
    descricao: 'Filtros salvos das listas de contatos e negócios: os seus e os compartilhados com a equipe.',
    entrada: () => z.object({ entidade: z.enum(['contatos', 'negocios']).optional().describe('De qual lista.') }).strict(),
    executar: x => comoPessoa(x, async q => ({ visoes: (await q<{ id: string; entity: string; name: string; filters: Record<string, unknown>; shared: boolean; user_id: string }>(
      `SELECT id, entity, name, filters, shared, user_id FROM crm.views WHERE workspace_id = $1 AND (user_id = $2 OR shared) ${x.e.entidade ? 'AND entity = $3' : ''} ORDER BY name`,
      x.e.entidade ? [x.p.orgId, x.p.userId, x.e.entidade] : [x.p.orgId, x.p.userId])).map(v => ({ id: v.id, entidade: v.entity, nome: v.name, filtros: v.filters, compartilhada: v.shared, sua: v.user_id === x.p.userId })) })) }),

  op({ id: 'visoes.salvar', grupo: 'Contatos', titulo: 'Salvar visão', metodo: 'PUT', caminho: '/visoes', escopo: 'escrita',
    descricao: 'Salva (ou atualiza, pelo id) uma visão: nome e os filtros da lista; compartilhada aparece para toda a equipe.',
    entrada: () => z.object({ id: uuid('Visão a alterar.').optional(), entidade: z.enum(['contatos', 'negocios']).describe('De qual lista.'), nome: z.string().trim().min(1).max(60).describe('Nome.'),
      filtros: z.record(z.unknown()).describe('Os filtros, como na busca.'), compartilhada: z.boolean().default(false).describe('Para toda a equipe.') }).strict(),
    executar: x => comoPessoa(x, async q => {
      if (JSON.stringify(x.e.filtros).length > 4000) throw invalido('Filtros grandes demais.')
      const r = x.e.id ? await q<{ id: string }>('UPDATE crm.views SET name = $3, filters = $4, shared = $5 WHERE id = $1 AND workspace_id = $2 AND user_id = $6 RETURNING id', [x.e.id, x.p.orgId, x.e.nome, x.e.filtros, x.e.compartilhada, x.p.userId])
        : await q<{ id: string }>('INSERT INTO crm.views (workspace_id, user_id, entity, name, filters, shared) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [x.p.orgId, x.p.userId, x.e.entidade, x.e.nome, x.e.filtros, x.e.compartilhada])
      if (!r.length) throw naoAchou('Visão')
      return { visao_id: r[0].id }
    }) }),

  op({ id: 'visoes.excluir', grupo: 'Contatos', titulo: 'Excluir visão', metodo: 'DELETE', caminho: '/visoes/{id}', escopo: 'escrita', descricao: 'Apaga uma visão sua.',
    entrada: () => z.object({ id: uuid('Visão.') }).strict(),
    executar: x => comoPessoa(x, async q => { const r = await q('DELETE FROM crm.views WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING id', [x.e.id, x.p.orgId, x.p.userId]); if (!r.length) throw naoAchou('Visão'); return { excluida: true } }) }),

  op({ id: 'contatos.ler', ferramenta: 'crm_ler_contato', grupo: 'Contatos', titulo: 'Ficha do contato', metodo: 'GET', caminho: '/contatos/{id}', escopo: 'leitura',
    descricao: 'A ficha completa: dados, empresa, campos personalizados, etiquetas, canais, conversas, negócios, atividades em aberto, compras, avaliações e o vínculo com o ERP.',
    entrada: () => z.object({ id: uuid('Contato, de crm_buscar_contatos.') }).strict(),
    executar: x => comoPessoa(x, async q => {
      const ws = x.p.orgId
      const [k] = await q<ContatoLinha & { fields: Record<string, unknown>; erp_cliente_id: string | null; avatar_url: string | null }>(
        `SELECT * FROM (${CONTATO_SQL.replace('k.created_at,', 'k.created_at, k.fields, k.erp_cliente_id::text, k.avatar_url,')} WHERE k.id = $1 AND k.workspace_id = $2) z`, [x.e.id, ws])
      if (!k) throw new InboxError('NOT_FOUND', 'Contato não encontrado nesta empresa. Use crm_buscar_contatos.', 404)
      const defs = await definicoes(q, ws, 'contato')
      const convs = await q<ConvRow>(`${CONV_SQL} WHERE c.contact_id = $1 ORDER BY c.last_message_at DESC`, [k.id])
      const negocios = await q<{ id: string; title: string; value: string | null; stage: string; kind: string; pipeline: string; expected_close: string | null }>(`SELECT d.id, d.title, d.value::text, s.name AS stage, s.kind, p.name AS pipeline, d.expected_close
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id JOIN crm.pipelines p ON p.id = d.pipeline_id WHERE d.contact_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [k.id])
      const atividades = await q<{ id: string; kind: string; title: string; due_at: string | null; assignee: string | null }>(`SELECT id, kind, title, due_at, assignee FROM crm.tasks
        WHERE contact_id = $1 AND done_at IS NULL ORDER BY due_at NULLS LAST LIMIT 50`, [k.id])
      const [compras] = await q<{ n: number; total: string | null; ultima: string | null }>(`SELECT count(*)::int AS n, sum(amount) FILTER (WHERE status = 'aprovada')::text AS total, max(occurred_at) AS ultima
        FROM crm.purchases WHERE contact_id = $1`, [k.id])
      const [aval] = await q<{ n: number; media: string | null }>('SELECT count(*)::int AS n, avg(score)::text AS media FROM crm.ratings WHERE contact_id = $1', [k.id])
      return { ...contatoResumo(k, x.origem), foto: k.avatar_url ?? undefined, campos: camposLegiveis(defs, k.fields), campos_chaves: k.fields,
        cliente_erp_id: num(k.erp_cliente_id),
        conversas: convs.map(c => conversa(c, x.p, x.origem)),
        negocios: negocios.map(d => semVazios({ id: d.id, titulo: d.title, funil: d.pipeline, etapa: d.stage, situacao: d.kind, valor: num(d.value), previsao: d.expected_close, link: linkNegocio(x.origem, d.id) })),
        atividades_abertas: atividades.map(a => semVazios({ id: a.id, tipo: a.kind, titulo: a.title, quando: a.due_at, responsavel_id: a.assignee })),
        compras: { quantidade: compras.n, total_gasto: Number(compras.total ?? 0), ultima_em: compras.ultima ?? undefined },
        avaliacoes: aval.n ? { quantidade: aval.n, media: Math.round(Number(aval.media) * 10) / 10 } : undefined }
    }) }),

  op({ id: 'contatos.linha_do_tempo', ferramenta: 'crm_linha_do_tempo', grupo: 'Contatos', titulo: 'Linha do tempo do contato', metodo: 'GET', caminho: '/contatos/{id}/linha-do-tempo', escopo: 'leitura',
    descricao: 'Tudo o que aconteceu com o contato, do mais novo ao mais antigo: mensagens, notas internas, negócios criados e movidos, atividades, compras, avaliações e mesclagens.',
    entrada: () => z.object({ id: uuid('Contato.'), antes_de: quando('Só eventos antes deste momento (para paginar)').optional(), limite: limite(200, 50),
      tipos: z.array(z.enum(['mensagem', 'nota', 'negocio', 'atividade', 'compra', 'avaliacao', 'contato'])).optional().describe('Só estes tipos.') }).strict(),
    executar: x => comoPessoa(x, async q => {
      await precisaContato(q, x.p.orgId, x.e.id)
      const antes = x.e.antes_de ?? '9999-12-31T00:00:00Z'
      const partes: Record<string, string> = {
        mensagem: `SELECT 'mensagem' AS tipo, m.created_at AS em, CASE m.direction WHEN 'entrada' THEN 'Cliente' ELSE 'Equipe' END || ' · ' || ch.name AS titulo, coalesce(m.body, '[' || m.kind || ']') AS detalhe, v.id::text AS ref, m.sent_by AS por
          FROM crm.messages m JOIN crm.conversations v ON v.id = m.conversation_id JOIN crm.channels ch ON ch.id = v.channel_id WHERE v.contact_id = $1 AND m.created_at < $2`,
        nota: `SELECT 'nota', n.created_at, 'Nota interna', n.body, n.conversation_id::text, n.author FROM crm.notes n JOIN crm.conversations v ON v.id = n.conversation_id WHERE v.contact_id = $1 AND n.created_at < $2`,
        negocio: `SELECT 'negocio', e.at, d.title, CASE WHEN e.from_stage IS NULL THEN 'Criado em ' ELSE coalesce(sf.name, '?') || ' → ' END || st.name, d.id::text, e.by
          FROM crm.deal_events e JOIN crm.deals d ON d.id = e.deal_id JOIN crm.pipeline_stages st ON st.id = e.to_stage LEFT JOIN crm.pipeline_stages sf ON sf.id = e.from_stage WHERE d.contact_id = $1 AND e.at < $2`,
        atividade: `SELECT 'atividade', coalesce(t.done_at, t.created_at), t.title, CASE WHEN t.done_at IS NOT NULL THEN 'Concluída' || coalesce(': ' || t.outcome, '') ELSE 'Agendada' || coalesce(' para ' || to_char(t.due_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI'), '') END, t.id::text, coalesce(t.assignee, t.created_by)
          FROM crm.tasks t WHERE t.contact_id = $1 AND coalesce(t.done_at, t.created_at) < $2`,
        compra: `SELECT 'compra', p.occurred_at, coalesce(p.product, 'Compra'), p.status::text || coalesce(' · R$ ' || to_char(p.amount, 'FM999G999G990D00'), ''), p.id::text, NULL FROM crm.purchases p WHERE p.contact_id = $1 AND p.occurred_at < $2`,
        avaliacao: `SELECT 'avaliacao', r.created_at, 'Avaliação do atendimento', r.score || ' de 5', r.conversation_id::text, NULL FROM crm.ratings r WHERE r.contact_id = $1 AND r.created_at < $2`,
        contato: `SELECT 'contato', c.created_at, 'Contato criado', coalesce('Origem: ' || c.source, ''), c.id::text, NULL FROM crm.contacts c WHERE c.id = $1 AND c.created_at < $2
          UNION ALL SELECT 'contato', m.at, 'Contato mesclado', 'Juntou ' || (m.removed ->> 'name'), m.removed_id::text, m.by FROM crm.contact_merges m WHERE m.kept_id = $1 AND m.at < $2`,
      }
      const tipos = x.e.tipos?.length ? x.e.tipos : Object.keys(partes)
      const rows = await q<{ tipo: string; em: string; titulo: string; detalhe: string | null; ref: string | null; por: string | null }>(
        `SELECT * FROM (${tipos.map(t => partes[t]).join(' UNION ALL ')}) z (tipo, em, titulo, detalhe, ref, por) ORDER BY em DESC LIMIT $3`, [x.e.id, antes, x.e.limite])
      return { eventos: rows.map(r => semVazios({ tipo: r.tipo, em: r.em, titulo: r.titulo, detalhe: r.detalhe?.slice(0, 500), referencia_id: r.ref, por_id: r.por })),
        proximo_antes_de: rows.length === x.e.limite ? rows[rows.length - 1].em : undefined }
    }) }),

  op({ id: 'contatos.criar', ferramenta: 'crm_criar_contato', grupo: 'Contatos', titulo: 'Criar contato', metodo: 'POST', caminho: '/contatos', escopo: 'escrita',
    descricao: 'Cria um contato (lead, cliente…) com empresa, campos personalizados e etiquetas. Se já existir um com o mesmo telefone ou e-mail, avisa em vez de duplicar. Contato novo só recebe mensagem depois que escrever (regra da Meta).',
    entrada: () => { const c = entradaContato(); return z.object({ ...c, telefone: c.telefone.optional(), email: c.email.optional(), cargo: c.cargo.optional(), empresa_id: c.empresa_id.optional(),
      empresa: c.empresa.optional(), responsavel: c.responsavel.optional(), ciclo: c.ciclo.default('lead'), origem: c.origem.optional(), campos: c.campos.optional(),
      etiquetas: z.array(z.string().min(1).max(40)).max(20).optional().describe('Etiquetas (criadas se não existirem).'),
      mesmo_se_duplicado: z.boolean().default(false).describe('Criar mesmo havendo outro contato com o mesmo telefone ou e-mail.') }).strict() },
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId, e = x.e
      const fone = limparTelefone(e.telefone) ?? null, email = e.email?.toLowerCase() ?? null
      if (!e.mesmo_se_duplicado && (fone || email)) {
        const [dup] = await q<{ id: string; name: string }>('SELECT id, name FROM crm.contacts WHERE workspace_id = $1 AND (phone = $2 OR lower(email) = $3) LIMIT 1', [ws, fone, email])
        if (dup) throw new InboxError('DUPLICATE', `Já existe ${dup.name} com este telefone ou e-mail (id ${dup.id}). Altere esse contato ou envie mesmo_se_duplicado: true.`, 409)
      }
      const empresa = await empresaPorNomeOuId(q, ws, e)
      const fields = await camposConferidos(q, ws, 'contato', {}, e.campos, true)
      const [k] = await q<{ id: string }>(`INSERT INTO crm.contacts (workspace_id, name, phone, email, job_title, company_id, owner, lifecycle, source, fields)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [ws, e.nome, fone, email, e.cargo ?? null, empresa ?? null, quem(x.p, e.responsavel ?? 'eu'), e.ciclo, e.origem ?? null, fields])
      await etiquetar(q, ws, k.id, e.etiquetas ?? [], [], true)
      return { contato_id: k.id, criado: true, link: linkContato(x.origem, k.id) }
    }) }),

  op({ id: 'contatos.alterar', ferramenta: 'crm_alterar_contato', grupo: 'Contatos', titulo: 'Alterar contato', metodo: 'PATCH', caminho: '/contatos/{id}', escopo: 'escrita',
    descricao: 'Altera nome, telefone, e-mail, cargo, empresa, responsável, fase, origem e campos personalizados; coloca ou tira etiquetas. Só o que for enviado muda; null apaga.',
    entrada: () => { const c = entradaContato(); return z.object({ id: uuid('Contato.'), ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> },
      colocar_etiquetas: z.array(z.string().min(1).max(40)).max(20).optional().describe('Etiquetas a colocar (criadas se não existirem).'),
      tirar_etiquetas: z.array(z.string().min(1).max(40)).max(20).optional().describe('Etiquetas a tirar.') }).strict() },
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId, e = x.e
      const atual = await precisaContato(q, ws, e.id)
      const empresa = await empresaPorNomeOuId(q, ws, { empresa_id: e.empresa_id, empresa: e.empresa })
      const fields = e.campos ? await camposConferidos(q, ws, 'contato', atual.fields, e.campos) : undefined
      const { sets, vals } = montarUpdate([['name', e.nome], ['phone', limparTelefone(e.telefone)], ['email', e.email === undefined ? undefined : e.email?.toLowerCase() ?? null],
        ['job_title', e.cargo], ['company_id', empresa], ['owner', quem(x.p, e.responsavel)], ['lifecycle', e.ciclo], ['source', e.origem], ['fields', fields]])
      if (sets.length) await q(`UPDATE crm.contacts SET ${sets.join(', ')} WHERE id = $1`, [e.id, ...vals])
      await etiquetar(q, ws, e.id, e.colocar_etiquetas ?? [], e.tirar_etiquetas ?? [], true)
      if (!sets.length && !e.colocar_etiquetas?.length && !e.tirar_etiquetas?.length) throw invalido('Nada para alterar.')
      return { contato_id: e.id, alterado: true, link: linkContato(x.origem, e.id) }
    }) }),

  op({ id: 'contatos.excluir', ferramenta: 'crm_excluir_contato', grupo: 'Contatos', titulo: 'Excluir contato', metodo: 'DELETE', caminho: '/contatos/{id}', escopo: 'escrita',
    descricao: 'Apaga o contato, as conversas, mensagens, notas, negócios e atividades dele e os arquivos que enviou (LGPD). Não dá para desfazer.',
    entrada: () => z.object({ id: uuid('Contato.') }).strict(),
    impacto: () => 'Apagar o contato com conversas, mensagens, negócios, atividades e arquivos. Não dá para desfazer.',
    executar: async x => ({ ...(await deleteContact(x.p, x.e.id, { db: x.d.db, removeMedia: x.d.removeMedia })), excluido: true }) }),

  op({ id: 'contatos.etiquetas', ferramenta: 'crm_etiquetar', grupo: 'Contatos', titulo: 'Etiquetar contato', metodo: 'PUT', caminho: '/contatos/{id}/etiquetas', escopo: 'escrita',
    descricao: 'Coloca ou tira etiquetas de um contato, pelo nome (crie antes com crm_criar_etiqueta).',
    entrada: () => z.object({ id: uuid('Contato.'), colocar: z.array(z.string().min(1).max(40)).max(20).default([]).describe('Etiquetas a colocar.'),
      tirar: z.array(z.string().min(1).max(40)).max(20).default([]).describe('Etiquetas a tirar.') }).strict(),
    executar: x => escrevendo(x, async q => {
      await precisaContato(q, x.p.orgId, x.e.id)
      await etiquetar(q, x.p.orgId, x.e.id, x.e.colocar, x.e.tirar)
      const agora = await q<{ name: string }>('SELECT t.name FROM crm.contact_tags x JOIN crm.tags t ON t.id = x.tag_id WHERE x.contact_id = $1 ORDER BY t.name', [x.e.id])
      return { contato_id: x.e.id, etiquetas: agora.map(t => t.name) }
    }) }),

  op({ id: 'contatos.duplicados', ferramenta: 'crm_contatos_duplicados', grupo: 'Contatos', titulo: 'Possíveis duplicados', metodo: 'GET', caminho: '/contatos/duplicados', escopo: 'leitura',
    descricao: 'Grupos de contatos que parecem a mesma pessoa: mesmo telefone, mesmo e-mail ou mesmo nome (ex.: a pessoa chegou pelo WhatsApp e pelo Instagram). Junte com crm_mesclar_contatos.',
    entrada: () => z.object({ limite: limite(100, 30) }).strict(),
    executar: x => comoPessoa(x, async q => {
      const grupos = await q<{ motivo: string; valor: string; ids: string[] }>(`SELECT * FROM (
          SELECT 'telefone' AS motivo, phone AS valor, array_agg(id ORDER BY created_at) AS ids FROM crm.contacts WHERE workspace_id = $1 AND phone IS NOT NULL GROUP BY phone HAVING count(*) > 1
          UNION ALL SELECT 'email', lower(email), array_agg(id ORDER BY created_at) FROM crm.contacts WHERE workspace_id = $1 AND email IS NOT NULL GROUP BY lower(email) HAVING count(*) > 1
          UNION ALL SELECT 'nome', lower(trim(name)), array_agg(id ORDER BY created_at) FROM crm.contacts WHERE workspace_id = $1 AND name <> 'Sem nome' AND char_length(trim(name)) >= 5 GROUP BY lower(trim(name)) HAVING count(*) BETWEEN 2 AND 10
        ) g ORDER BY cardinality(ids) DESC LIMIT $2`, [x.p.orgId, x.e.limite])
      const ids = [...new Set(grupos.flatMap(g => g.ids))]
      const rows = ids.length ? await q<ContatoLinha>(`${CONTATO_SQL} WHERE k.id = ANY($1)`, [ids]) : []
      const por = new Map(rows.map(r => [r.id, contatoResumo(r, x.origem)]))
      return { grupos: grupos.map(g => ({ motivo: g.motivo, valor: g.valor, contatos: g.ids.map(i => por.get(i)).filter(Boolean) })) }
    }) }),

  op({ id: 'contatos.mesclar', ferramenta: 'crm_mesclar_contatos', grupo: 'Contatos', titulo: 'Mesclar contatos', metodo: 'POST', caminho: '/contatos/{id}/mesclar', escopo: 'escrita',
    descricao: 'Junta outro contato neste: conversas, mensagens, canais, etiquetas, negócios, atividades e compras passam para este; os dados vazios deste são preenchidos com os do outro; o outro é apagado (fica registrado na linha do tempo).',
    entrada: () => z.object({ id: uuid('Contato que fica.'), com: uuid('Contato que será juntado neste e apagado.') }).strict(),
    impacto: () => 'Juntar os dois contatos num só. O segundo deixa de existir (o histórico dele passa para o primeiro).',
    executar: x => escrevendo(x, async q => {
      await precisaContato(q, x.p.orgId, x.e.id); await precisaContato(q, x.p.orgId, x.e.com)
      try { await q('SELECT crm.merge_contacts($1, $2)', [x.e.id, x.e.com]) } catch (err) {
        if ((err as { code?: string }).code === '22023') throw invalido((err as Error).message)
        throw err
      }
      return { contato_id: x.e.id, juntado: x.e.com, link: linkContato(x.origem, x.e.id) }
    }) }),

  op({ id: 'contatos.importar', ferramenta: 'crm_importar_contatos', grupo: 'Contatos', titulo: 'Importar contatos', metodo: 'POST', caminho: '/contatos/importar', escopo: 'escrita',
    descricao: 'Cria ou atualiza até 1.000 contatos de uma vez (ex.: de uma planilha). Quem já existe (mesmo telefone ou e-mail) é atualizado só nos campos enviados; a empresa é ligada pelo nome (criada se não existir).',
    entrada: () => z.object({ contatos: z.array(z.object({ nome: z.string().trim().min(1).max(120).describe('Nome.'), telefone: telefone().optional(), email: z.string().email().max(200).optional().describe('E-mail.'),
      empresa: z.string().max(160).optional().describe('Nome da empresa.'), cargo: z.string().max(120).optional().describe('Cargo.'), origem: z.string().max(120).optional().describe('Origem.'),
      campos: campos().optional(), etiquetas: z.array(z.string().min(1).max(40)).max(20).optional().describe('Etiquetas.') }).strict()).min(1).max(1000).describe('Os contatos.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId
      let criados = 0, atualizados = 0
      const erros: { linha: number; erro: string }[] = []
      for (const [i, c] of x.e.contatos.entries()) {
        try {
          const fone = limparTelefone(c.telefone) ?? null, email = c.email?.toLowerCase() ?? null
          const [existe] = fone || email ? await q<{ id: string; fields: Record<string, unknown> }>('SELECT id, fields FROM crm.contacts WHERE workspace_id = $1 AND (phone = $2 OR lower(email) = $3) ORDER BY created_at LIMIT 1', [ws, fone, email]) : []
          const empresa = await empresaPorNomeOuId(q, ws, { empresa: c.empresa })
          const fields = await camposConferidos(q, ws, 'contato', existe?.fields ?? {}, c.campos, !existe)
          let id: string
          if (existe) {
            id = existe.id
            await q(`UPDATE crm.contacts SET name = $2, phone = coalesce($3, phone), email = coalesce($4, email), company_id = coalesce($5, company_id), job_title = coalesce($6, job_title),
              source = coalesce(source, $7), fields = $8 WHERE id = $1`, [id, c.nome, fone, email, empresa ?? null, c.cargo ?? null, c.origem ?? null, fields])
            atualizados++
          } else {
            const [k] = await q<{ id: string }>(`INSERT INTO crm.contacts (workspace_id, name, phone, email, company_id, job_title, source, fields) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
              [ws, c.nome, fone, email, empresa ?? null, c.cargo ?? null, c.origem ?? null, fields])
            id = k.id; criados++
          }
          await etiquetar(q, ws, id, c.etiquetas ?? [], [], true)
        } catch (err) {
          if (!(err instanceof InboxError)) throw err
          erros.push({ linha: i + 1, erro: err.message })
        }
      }
      return { criados, atualizados, erros, link: `${x.origem}/crm/contatos` }
    }) }),

  op({ id: 'etiquetas.listar', ferramenta: 'crm_listar_etiquetas', grupo: 'Contatos', titulo: 'Etiquetas', metodo: 'GET', caminho: '/etiquetas', escopo: 'leitura',
    descricao: 'As etiquetas de contatos da empresa, com quantos contatos têm cada uma.', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ etiquetas: (await q<{ id: string; name: string; color: string; n: number }>(`SELECT t.id, t.name, t.color, (SELECT count(*) FROM crm.contact_tags x WHERE x.tag_id = t.id)::int AS n
      FROM crm.tags t WHERE t.workspace_id = $1 ORDER BY t.name`, [x.p.orgId])).map(t => ({ id: t.id, nome: t.name, cor: t.color, contatos: t.n })) })) }),

  op({ id: 'etiquetas.criar', ferramenta: 'crm_criar_etiqueta', grupo: 'Contatos', titulo: 'Criar etiqueta', metodo: 'POST', caminho: '/etiquetas', escopo: 'escrita',
    descricao: 'Cria uma etiqueta para separar contatos (ex.: Lead quente, Cliente, Suporte).',
    entrada: () => z.object({ nome: z.string().trim().min(1).max(40).describe('Nome.'), cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6b7280').describe('Cor em hexadecimal, ex.: #ef4444.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const [t] = await q<{ id: string }>('INSERT INTO crm.tags (workspace_id, name, color) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id', [x.p.orgId, x.e.nome, x.e.cor])
      if (!t) throw new InboxError('DUPLICATE', `Já existe a etiqueta "${x.e.nome}".`, 409)
      return { etiqueta_id: t.id, nome: x.e.nome }
    }) }),
]

// ---------------------------------------------------------------- empresas

type EmpresaLinha = { id: string; name: string; document: string | null; domain: string | null; phone: string | null; email: string | null; industry: string | null; size: string | null
  city: string | null; state: string | null; owner: string | null; erp_cliente_id: string | null; created_at: string; contatos: number; abertos: number; valor_aberto: string | null }
const EMPRESA_SQL = `SELECT co.id, co.name, co.document, co.domain, co.phone, co.email, co.industry, co.size, co.city, co.state, co.owner, co.erp_cliente_id::text, co.created_at,
    (SELECT count(*) FROM crm.contacts k WHERE k.company_id = co.id)::int AS contatos,
    (SELECT count(*) FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND s.kind = 'aberto')::int AS abertos,
    (SELECT sum(d.value) FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND s.kind = 'aberto')::text AS valor_aberto
  FROM crm.companies co`
const empresaResumo = (c: EmpresaLinha, o: string) => semVazios({
  id: c.id, nome: c.name, cnpj_cpf: c.document, dominio: c.domain, telefone: c.phone, email: c.email, setor: c.industry, porte: c.size, cidade: c.city, uf: c.state,
  responsavel_id: c.owner, cliente_erp_id: num(c.erp_cliente_id), contatos: c.contatos, negocios_abertos: c.abertos, valor_aberto: num(c.valor_aberto), criada_em: c.created_at, link: linkEmpresa(o, c.id),
})
const entradaEmpresa = () => ({
  nome: z.string().trim().min(1).max(160).describe('Nome (razão social ou fantasia).'), cnpj_cpf: z.string().max(20).nullable().describe('CNPJ ou CPF (só números ou com pontuação).'),
  dominio: z.string().max(200).nullable().describe('Site ou domínio, ex.: empresa.com.br.'), telefone: telefone().nullable(), email: z.string().email().max(200).nullable().describe('E-mail.'),
  setor: z.string().max(80).nullable().describe('Setor, ex.: Varejo.'), porte: z.enum(['1-10', '11-50', '51-200', '201-1000', '1000+']).nullable().describe('Funcionários.'),
  cidade: z.string().max(80).nullable().describe('Cidade.'), uf: z.string().max(40).nullable().describe('Estado.'), anotacoes: z.string().max(4000).nullable().describe('Anotações.'),
  responsavel: pessoa(), campos: campos(),
})
const colunasEmpresa = (p: Person, e: Partial<Record<string, unknown>>) => [
  ['name', e.nome], ['document', limparDocumento(e.cnpj_cpf as string | null | undefined)],
  ['domain', e.dominio === undefined ? undefined : (e.dominio as string | null)?.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase() ?? null],
  ['phone', limparTelefone(e.telefone as string | null | undefined)], ['email', e.email === undefined ? undefined : (e.email as string | null)?.toLowerCase() ?? null],
  ['industry', e.setor], ['size', e.porte], ['city', e.cidade], ['state', e.uf], ['notes', e.anotacoes], ['owner', quem(p, e.responsavel as string | undefined)],
] as [string, unknown][]

export const OPERACOES_EMPRESAS: OperacaoCrm[] = [
  op({ id: 'empresas.listar', ferramenta: 'crm_listar_empresas', grupo: 'Empresas', titulo: 'Empresas', metodo: 'GET', caminho: '/empresas', escopo: 'leitura',
    descricao: 'As empresas (clientes B2B) com quantos contatos e negócios abertos têm e o valor em aberto.',
    entrada: () => z.object({ busca: z.string().max(80).optional().describe('Parte do nome, domínio ou CNPJ.'), responsavel: pessoa().optional(),
      ordenar: z.enum(['nome', 'recentes', 'valor_aberto']).default('nome').describe('Ordem.'), limite: limite(200, 50), pagina: pagina() }).strict(),
    executar: x => comoPessoa(x, async q => {
      const where = ['co.workspace_id = $1'], params: unknown[] = [x.p.orgId]
      if (x.e.busca) { params.push(`%${x.e.busca}%`, x.e.busca.replace(/\D/g, '') || null); where.push(`(co.name ILIKE $2 OR co.domain ILIKE $2 OR ($3::text IS NOT NULL AND co.document LIKE '%' || $3 || '%'))`) }
      if (x.e.responsavel) { params.push(quem(x.p, x.e.responsavel)); where.push(`co.owner IS NOT DISTINCT FROM $${params.length}`) }
      const [{ total }] = await q<{ total: number }>(`SELECT count(*)::int AS total FROM crm.companies co WHERE ${where.join(' AND ')}`, params)
      const ordem = { nome: 'lower(co.name)', recentes: 'co.created_at DESC', valor_aberto: 'valor_aberto DESC NULLS LAST' }[x.e.ordenar]
      const rows = await q<EmpresaLinha>(`SELECT * FROM (${EMPRESA_SQL} WHERE ${where.join(' AND ')}) z ORDER BY ${ordem.replace('co.', '')}, id LIMIT ${x.e.limite} OFFSET ${(x.e.pagina - 1) * x.e.limite}`, params)
      return { empresas: rows.map(c => empresaResumo(c, x.origem)), total, pagina: x.e.pagina, tem_mais: x.e.pagina * x.e.limite < total }
    }) }),

  op({ id: 'empresas.ler', ferramenta: 'crm_ler_empresa', grupo: 'Empresas', titulo: 'Ficha da empresa', metodo: 'GET', caminho: '/empresas/{id}', escopo: 'leitura',
    descricao: 'A empresa com campos personalizados, contatos, negócios e atividades em aberto.',
    entrada: () => z.object({ id: uuid('Empresa, de crm_listar_empresas.') }).strict(),
    executar: x => comoPessoa(x, async q => {
      const [c] = await q<EmpresaLinha & { notes: string | null; fields: Record<string, unknown> }>(`SELECT * FROM (${EMPRESA_SQL.replace('co.created_at,', 'co.created_at, co.notes, co.fields,')} WHERE co.id = $1 AND co.workspace_id = $2) z`, [x.e.id, x.p.orgId])
      if (!c) throw naoAchou('Empresa')
      const defs = await definicoes(q, x.p.orgId, 'empresa')
      const pessoas = await q<ContatoLinha>(`${CONTATO_SQL} WHERE k.company_id = $1 ORDER BY lower(k.name) LIMIT 200`, [c.id])
      const negocios = await q<{ id: string; title: string; value: string | null; stage: string; kind: string; expected_close: string | null }>(`SELECT d.id, d.title, d.value::text, s.name AS stage, s.kind, d.expected_close
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = $1 OR d.contact_id IN (SELECT id FROM crm.contacts WHERE company_id = $1) ORDER BY d.created_at DESC LIMIT 100`, [c.id])
      const atividades = await q<{ id: string; kind: string; title: string; due_at: string | null }>(`SELECT id, kind, title, due_at FROM crm.tasks WHERE done_at IS NULL AND
        (company_id = $1 OR contact_id IN (SELECT id FROM crm.contacts WHERE company_id = $1)) ORDER BY due_at NULLS LAST LIMIT 50`, [c.id])
      return { ...empresaResumo(c, x.origem), anotacoes: c.notes ?? undefined, campos: camposLegiveis(defs, c.fields), campos_chaves: c.fields,
        pessoas: pessoas.map(k => contatoResumo(k, x.origem)),
        negocios: negocios.map(d => semVazios({ id: d.id, titulo: d.title, etapa: d.stage, situacao: d.kind, valor: num(d.value), previsao: d.expected_close, link: linkNegocio(x.origem, d.id) })),
        atividades_abertas: atividades.map(a => semVazios({ id: a.id, tipo: a.kind, titulo: a.title, quando: a.due_at })) }
    }) }),

  op({ id: 'empresas.criar', ferramenta: 'crm_criar_empresa', grupo: 'Empresas', titulo: 'Criar empresa', metodo: 'POST', caminho: '/empresas', escopo: 'escrita',
    descricao: 'Cadastra uma empresa (cliente B2B). Avisa se já existir uma com o mesmo CNPJ ou nome.',
    entrada: () => { const c = entradaEmpresa(); return z.object({ nome: c.nome, ...Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'nome').map(([k, v]) => [k, v.optional()])) as Omit<{ [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> }, 'nome'>,
      mesmo_se_duplicada: z.boolean().default(false).describe('Criar mesmo havendo outra com o mesmo nome ou CNPJ.') }).strict() },
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId, cols = colunasEmpresa(x.p, x.e)
      const doc = cols.find(c => c[0] === 'document')?.[1] as string | null | undefined
      if (!x.e.mesmo_se_duplicada) {
        const [dup] = await q<{ id: string; name: string }>('SELECT id, name FROM crm.companies WHERE workspace_id = $1 AND (lower(name) = lower($2) OR ($3::text IS NOT NULL AND document = $3)) LIMIT 1', [ws, x.e.nome, doc ?? null])
        if (dup) throw new InboxError('DUPLICATE', `Já existe a empresa ${dup.name} (id ${dup.id}). Altere essa ou envie mesmo_se_duplicada: true.`, 409)
      }
      const fields = await camposConferidos(q, ws, 'empresa', {}, x.e.campos, true)
      const usados = cols.filter(c => c[1] !== undefined)
      if (!usados.some(c => c[0] === 'owner')) usados.push(['owner', x.p.userId])
      const [c] = await q<{ id: string }>(`INSERT INTO crm.companies (workspace_id, fields, ${usados.map(c => c[0]).join(', ')}) VALUES ($1, $2, ${usados.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
        [ws, fields, ...usados.map(c => c[1])])
      return { empresa_id: c.id, criada: true, link: linkEmpresa(x.origem, c.id) }
    }) }),

  op({ id: 'empresas.alterar', ferramenta: 'crm_alterar_empresa', grupo: 'Empresas', titulo: 'Alterar empresa', metodo: 'PATCH', caminho: '/empresas/{id}', escopo: 'escrita',
    descricao: 'Altera os dados e os campos personalizados da empresa. Só o que for enviado muda; null apaga.',
    entrada: () => { const c = entradaEmpresa(); return z.object({ id: uuid('Empresa.'), ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> } }).strict() },
    executar: x => escrevendo(x, async q => {
      const [atual] = await q<{ fields: Record<string, unknown> }>('SELECT fields FROM crm.companies WHERE id = $1 AND workspace_id = $2', [x.e.id, x.p.orgId])
      if (!atual) throw naoAchou('Empresa')
      const fields = x.e.campos ? await camposConferidos(q, x.p.orgId, 'empresa', atual.fields, x.e.campos) : undefined
      const { sets, vals } = montarUpdate([...colunasEmpresa(x.p, x.e), ['fields', fields]])
      if (!sets.length) throw invalido('Nada para alterar.')
      await q(`UPDATE crm.companies SET ${sets.join(', ')} WHERE id = $1`, [x.e.id, ...vals])
      return { empresa_id: x.e.id, alterada: true, link: linkEmpresa(x.origem, x.e.id) }
    }) }),

  op({ id: 'empresas.excluir', ferramenta: 'crm_excluir_empresa', grupo: 'Empresas', titulo: 'Excluir empresa', metodo: 'DELETE', caminho: '/empresas/{id}', escopo: 'escrita',
    descricao: 'Apaga a empresa e as atividades ligadas só a ela. Os contatos e negócios continuam, sem empresa.',
    entrada: () => z.object({ id: uuid('Empresa.') }).strict(),
    impacto: () => 'Apagar a empresa. Contatos e negócios continuam, sem empresa.',
    executar: x => escrevendo(x, async q => {
      const r = await q('DELETE FROM crm.companies WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId])
      if (!r.length) throw naoAchou('Empresa')
      return { empresa_id: x.e.id, excluida: true }
    }) }),
]

// ---------------------------------------------------------------- campos personalizados

export const OPERACOES_CAMPOS: OperacaoCrm[] = [
  op({ id: 'campos.listar', ferramenta: 'crm_listar_campos', grupo: 'Campos personalizados', titulo: 'Campos personalizados', metodo: 'GET', caminho: '/campos', escopo: 'leitura',
    descricao: 'Os campos personalizados de contatos, empresas e negócios: chave, nome, tipo, opções e se é obrigatório. Use a chave ou o nome em "campos" ao criar e alterar.',
    entrada: () => z.object({ entidade: z.enum(ENTIDADES).optional().describe('Só de contato, empresa ou negocio.') }).strict(),
    executar: x => comoPessoa(x, async q => ({ campos: (await q<DefCampo>(`SELECT id, entity, key, label, type, options, required, position FROM crm.field_defs WHERE workspace_id = $1 ${x.e.entidade ? 'AND entity = $2' : ''}
      ORDER BY entity, position, label`, x.e.entidade ? [x.p.orgId, x.e.entidade] : [x.p.orgId])).map(d => semVazios({ id: d.id, entidade: d.entity, chave: d.key, nome: d.label, tipo: d.type, opcoes: d.options, obrigatorio: d.required || undefined, posicao: d.position })) })) }),

  op({ id: 'campos.salvar', ferramenta: 'crm_salvar_campo', grupo: 'Campos personalizados', titulo: 'Criar ou alterar campo', metodo: 'PUT', caminho: '/campos', escopo: 'escrita',
    descricao: 'Cria um campo personalizado (ou altera o que tiver a mesma chave): tipos texto, numero, moeda, data, opcao, multipla, sim_nao, url, email, telefone.',
    entrada: () => z.object({ entidade: z.enum(ENTIDADES).describe('contato, empresa ou negocio.'), nome: z.string().trim().min(1).max(60).describe('Nome que aparece, ex.: Data de aniversário.'),
      chave: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional().describe('Chave (minúsculas e _); padrão: gerada do nome.'), tipo: z.enum(TIPOS_CAMPO).describe('Tipo.'),
      opcoes: z.array(z.string().trim().min(1).max(80)).max(50).optional().describe('Opções (para opcao e multipla).'), obrigatorio: z.boolean().default(false).describe('Exigir ao criar.'),
      posicao: z.number().int().min(0).max(1000).optional().describe('Ordem na ficha.') }).strict(),
    executar: x => escrevendo(x, async q => {
      if (['opcao', 'multipla'].includes(x.e.tipo) && !x.e.opcoes?.length) throw invalido('Informe as opções do campo.')
      const chave = x.e.chave ?? chaveDe(x.e.nome)
      const [d] = await q<{ id: string }>(`INSERT INTO crm.field_defs (workspace_id, entity, key, label, type, options, required, position)
        VALUES ($1, $2, $3, $4, $5, $6, $7, coalesce($8, (SELECT count(*) FROM crm.field_defs WHERE workspace_id = $1 AND entity = $2)))
        ON CONFLICT (workspace_id, entity, key) DO UPDATE SET label = excluded.label, type = excluded.type, options = excluded.options, required = excluded.required,
          position = coalesce($8, crm.field_defs.position) RETURNING id`, [x.p.orgId, x.e.entidade, chave, x.e.nome, x.e.tipo, x.e.opcoes ?? [], x.e.obrigatorio, x.e.posicao ?? null])
      return { campo_id: d.id, chave }
    }) }),

  op({ id: 'campos.excluir', grupo: 'Campos personalizados', titulo: 'Excluir campo', metodo: 'DELETE', caminho: '/campos/{id}', escopo: 'escrita',
    descricao: 'Tira o campo das fichas. Os valores já preenchidos continuam guardados como campo livre.',
    entrada: () => z.object({ id: uuid('Campo.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const r = await q('DELETE FROM crm.field_defs WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId])
      if (!r.length) throw naoAchou('Campo')
      return { campo_id: x.e.id, excluido: true }
    }) }),
]

// ---------------------------------------------------------------- pontuação e segmentos

const regraEntrada = () => z.object({ nome: z.string().trim().min(1).max(80).describe('Nome, ex.: Comprou.'), pontos: z.number().int().min(-1000).max(1000).describe('Pontos (negativos tiram).'),
  regras: z.object({ modo: z.enum(['todas', 'qualquer']).default('todas'), condicoes: z.array(z.record(z.unknown())).min(1).max(20) })
    .describe('As mesmas condições dos segmentos, ex.: {"modo": "todas", "condicoes": [{"campo": "comprou", "op": "sim"}]}. Campos: etiqueta, origem, canal, comprou, reembolsou, total_gasto, ultima_mensagem, criado, negocio, etapa, campo, telefone, email.') }).strict()

export const OPERACOES_PONTUACAO: OperacaoCrm[] = [
  op({ id: 'pontuacao.ler', ferramenta: 'crm_regras_pontuacao', grupo: 'Pontuação', titulo: 'Regras de pontuação', metodo: 'GET', caminho: '/pontuacao', escopo: 'leitura',
    descricao: 'As regras que dão pontos aos contatos (lead scoring), em texto, e quando foi o último cálculo.', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => {
      const rows = await q<{ id: string; name: string; rules: unknown; points: number }>('SELECT id, name, rules, points FROM crm.score_rules WHERE workspace_id = $1 ORDER BY created_at', [x.p.orgId])
      const tags = new Map((await q<{ id: string; name: string }>('SELECT id, name FROM crm.tags WHERE workspace_id = $1', [x.p.orgId])).map(t => [t.id, t.name]))
      const [s] = await q<{ scored_at: string | null }>('SELECT scored_at FROM crm.settings WHERE workspace_id = $1', [x.p.orgId])
      return { regras: rows.map(r => { let texto: string[] = []; try { const p = parseRules(r.rules); texto = p.condicoes.map(c => describeCondition(c, { tags })) } catch { /* regra antiga inválida */ }
        return { id: r.id, nome: r.name, pontos: r.points, condicoes: texto, regras: r.rules } }), calculado_em: s?.scored_at ?? undefined }
    }) }),

  op({ id: 'pontuacao.salvar', ferramenta: 'crm_definir_pontuacao', grupo: 'Pontuação', titulo: 'Definir regras de pontuação', metodo: 'PUT', caminho: '/pontuacao', escopo: 'escrita',
    descricao: 'Troca as regras de pontuação e recalcula todos os contatos. Ex.: comprou +50, etiqueta Lead quente +30, sem mensagem há mais de 30 dias −20.',
    entrada: () => z.object({ regras: z.array(regraEntrada()).max(50).describe('A lista completa de regras.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const limpas = x.e.regras.map((r, i) => { try { return { ...r, regras: parseRules(r.regras) } } catch (e) { throw invalido(`Regra ${i + 1} (${r.nome}): ${(e as Error).message}`) } })
      await q('DELETE FROM crm.score_rules WHERE workspace_id = $1', [x.p.orgId])
      for (const r of limpas) await q('INSERT INTO crm.score_rules (workspace_id, name, rules, points) VALUES ($1, $2, $3, $4)', [x.p.orgId, r.nome, r.regras, r.pontos])
      return { ...(await recalcularPontuacao(q, x.p.orgId)), link: `${x.origem}/crm/configuracoes` }
    }) }),

  op({ id: 'pontuacao.recalcular', grupo: 'Pontuação', titulo: 'Recalcular pontuação', metodo: 'POST', caminho: '/pontuacao/recalcular', escopo: 'escrita',
    descricao: 'Recalcula a pontuação de todos os contatos agora (o relógio recalcula sozinho a cada hora).', entrada: () => z.object({}).strict(),
    executar: x => escrevendo(x, q => recalcularPontuacao(q, x.p.orgId)) }),

]

export const OPERACOES_SEGMENTOS: OperacaoCrm[] = [
  op({ id: 'segmentos.listar', ferramenta: 'crm_listar_segmentos', grupo: 'Segmentos', titulo: 'Segmentos', metodo: 'GET', caminho: '/segmentos', escopo: 'leitura',
    descricao: 'Segmentos de contatos (listas por regras: etiqueta, compra, origem, negócio…) com as regras em texto e quantos contatos cada um tem hoje.', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => {
      const segs = await q<{ id: string; name: string; rules: unknown }>('SELECT id, name, rules FROM crm.segments WHERE workspace_id = $1 ORDER BY name', [x.p.orgId])
      const tags = new Map((await q<{ id: string; name: string }>('SELECT id, name FROM crm.tags WHERE workspace_id = $1', [x.p.orgId])).map(t => [t.id, t.name]))
      const out = []
      for (const s of segs) {
        let r; try { r = parseRules(s.rules) } catch { continue }
        out.push({ id: s.id, nome: s.name, regras: r.condicoes.map(c => describeCondition(c, { tags })), combina: r.modo === 'qualquer' ? 'qualquer regra' : 'todas as regras',
          contatos: (await segmentContacts(q, x.p.orgId, r, { limit: 0 })).total })
      }
      return { segmentos: out, link: `${x.origem}/automacoes/publicos` }
    }) }),

  op({ id: 'segmentos.contatos', grupo: 'Segmentos', titulo: 'Contatos do segmento', metodo: 'GET', caminho: '/segmentos/{id}/contatos', escopo: 'leitura',
    descricao: 'Quem está no segmento agora.', entrada: () => z.object({ id: uuid('Segmento.'), limite: limite(1000, 100), pagina: pagina() }).strict(),
    executar: x => comoPessoa(x, async q => {
      const [s] = await q<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [x.e.id, x.p.orgId])
      if (!s) throw naoAchou('Segmento')
      const r = await segmentContacts(q, x.p.orgId, parseRules(s.rules), { limit: x.e.limite, offset: (x.e.pagina - 1) * x.e.limite })
      return { total: r.total, contatos: r.contatos.map(c => semVazios({ id: c.id, nome: c.name, telefone: c.phone, email: c.email, origem: c.source, link: linkContato(x.origem, c.id) })) }
    }) }),

]
