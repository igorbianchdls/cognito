// Cobrança: os itens do atendimento e a venda no ERP. A venda leva só o texto neutro (Configurações › Geral), nunca o
// nome do procedimento nem o do paciente quando quem paga é outra pessoa. O ERP confere o acesso da pessoa a cada passo.
import { createHash, randomUUID } from 'node:crypto'
import { ponteErpPadrao, chamar } from '@/products/crm/server/integracoes/erp'
import { InboxError } from '@/products/crm/server/core/db'
import { centavos, diaLocal } from '../../shared/regras'
import { incluirItem } from '../agenda/agendamentos'
import { lerCampos, ref, texto, uuid, type Corpo } from '../core/campos'
import { ClinicaError, type Banco, type Consulta, type Sessao } from '../core/db'
import { alterar, inserir, ler, naoAchei } from '../core/registro'

export type ItemVenda = { servico_id: number; valor_unitario: number; descricao: string }
export type VendaClinica = { cliente_id: number; vendedor_id?: number; data_vencimento: string; itens: ItemVenda[] }
export type ErpClinica = {
  criarCliente(s: Sessao, dados: { nome: string; documento: string; email: string | null; telefone: string | null }, chave: string): Promise<number>
  criarVenda(s: Sessao, dados: VendaClinica, chave: string): Promise<number>
  confirmarVenda(s: Sessao, id: number): Promise<{ confirmada: boolean; aviso?: string }>
}
const pessoa = (s: Sessao) => ({ userId: s.clerkUserId, orgId: s.orgId })
const hoje = (s: Sessao) => diaLocal(new Date(), s.fuso)
export const erpPadrao: ErpClinica = {
  async criarCliente(s, d, chave) { return (await ponteErpPadrao.criarCliente(pessoa(s), { nome: d.nome, documento: d.documento, tipo: 'PF', ...(d.email ? { email: d.email } : {}), ...(d.telefone ? { telefone: d.telefone } : {}) } as Parameters<typeof ponteErpPadrao.criarCliente>[1], chave)).id },
  async criarVenda(s, d, chave) {
    const r = await chamar(pessoa(s), 'vendas.criar', {}, { values: { tipo_documento: 'venda', data_venda: hoje(s), cliente_id: d.cliente_id, data_vencimento: d.data_vencimento, ...(d.vendedor_id ? { vendedor_id: d.vendedor_id } : {}),
      itens: d.itens.map(i => ({ tipo: 'servico', item_id: i.servico_id, quantidade: 1, valor_unitario: i.valor_unitario, desconto: 0, descricao: i.descricao })) } }, chave)
    const id = Number(r?.record?.id)
    if (!id) throw new ClinicaError('O ERP não devolveu a venda criada. Confira no ERP antes de tentar de novo.', 502, 'ERP')
    return id
  },
  async confirmarVenda(s, id) {
    // Regra do ERP (limite de crédito, período fechado…): a venda fica em rascunho lá, já ligada ao atendimento.
    try {
      const v = (await chamar(pessoa(s), 'vendas.ler', { id: String(id) }, undefined))?.sale
      if (!v) return { confirmada: false, aviso: 'A venda não está mais no ERP.' }
      if (v.status === 'rascunho') await chamar(pessoa(s), 'vendas.confirmar', { id: String(id) }, { values: { expectedVersion: Number(v.versao) } })
      return { confirmada: true }
    } catch (e) { if (!(e instanceof InboxError)) throw e; return { confirmada: false, aviso: e.status === 403 ? 'A venda ficou em rascunho: o seu perfil no ERP não pode gerar a conta a receber. Peça a alguém com acesso ao financeiro para confirmar.' : e.message } }
  },
}

type Item = { id: string; atualizado_em: Date; atendimento_id: string; procedimento_id: string; quantidade: number; valor_unitario: number; total: number; cobranca: string; venda_id: number | null }
const LISTA = `SELECT i.*, at.paciente_id, at.iniciado_em, at.status AS atendimento_status, p.nome AS paciente, pr.nome AS profissional FROM clinica.atendimento_itens i JOIN clinica.atendimentos at ON at.empresa_id = i.empresa_id AND at.id = i.atendimento_id
  JOIN clinica.pacientes p ON p.empresa_id = at.empresa_id AND p.id = at.paciente_id JOIN clinica.profissionais pr ON pr.empresa_id = at.empresa_id AND pr.id = at.profissional_id`

/** Situação das vendas ligadas à clínica, lida como serviço: o papel da clínica não enxerga o schema do ERP. */
async function vendasDe(b: Banco, s: Sessao, ids: number[]) {
  if (!ids.length) return new Map<number, { numero: string | null; status: string; recebido: number; total: number }>()
  const r = await b.servico<{ id: number; numero: string | null; status: string; recebido: number; total: number }>(`SELECT v.id, v.numero::text AS numero, v.status::text AS status, v.total,
      coalesce((SELECT sum(cp.valor_pago) FROM erp.contas_receber c JOIN erp.contas_receber_parcelas cp ON cp.empresa_id = c.empresa_id AND cp.conta_receber_id = c.id WHERE c.empresa_id = v.empresa_id AND c.venda_id = v.id AND c.excluido_em IS NULL AND cp.excluido_em IS NULL), 0) AS recebido
    FROM erp.vendas v WHERE v.empresa_id = $1 AND v.id = ANY($2::bigint[]) AND v.excluido_em IS NULL`, [s.empresaId, ids])
  return new Map(r.map(v => [Number(v.id), { numero: v.numero, status: v.status, total: Number(v.total), recebido: Number(v.recebido) }]))
}
export async function listarItens(b: Banco, s: Sessao, query: URLSearchParams) {
  const situacao = query.get('situacao') ?? 'a_cobrar', paciente = query.get('paciente_id') ? uuid(query.get('paciente_id'), 'Paciente') : null, atendimento = query.get('atendimento_id') ? uuid(query.get('atendimento_id'), 'Atendimento') : null
  const itens = await b.em(s, q => q<Item & Record<string, unknown>>(LISTA + ` WHERE i.empresa_id = $1 AND i.ativo AND ($2::uuid IS NULL OR at.paciente_id = $2) AND ($3::uuid IS NULL OR i.atendimento_id = $3)
    AND ($4 = 'todos' OR ($4 = 'a_cobrar' AND i.cobranca = 'particular' AND i.venda_id IS NULL AND i.total > 0) OR ($4 = 'cobrados' AND i.venda_id IS NOT NULL)) ORDER BY at.iniciado_em DESC, i.criado_em LIMIT 500`, [s.empresaId, paciente, atendimento, situacao]))
  const vendas = await vendasDe(b, s, [...new Set(itens.filter(i => i.venda_id).map(i => Number(i.venda_id)))])
  return { itens: itens.map(i => ({ ...i, venda: i.venda_id ? vendas.get(Number(i.venda_id)) ?? null : null })) }
}
const atendimentoAberto = async (q: Consulta, s: Sessao, id: string) => { const a = await ler<{ id: string; status: string; paciente_id: string }>(q, s, 'atendimentos', id); if (a.status === 'cancelado') throw new ClinicaError('O atendimento foi cancelado.', 409); return a }
export async function criarItem(b: Banco, s: Sessao, corpo: Corpo) {
  const v = lerCampos({ atendimento_id: ref('Atendimento', true), procedimento_id: ref('Procedimento', true), paciente_convenio_id: ref('Convênio'), paciente_pacote_id: ref('Pacote'), quantidade: { tipo: 'inteiro', rotulo: 'Quantidade', min: 1, max: 100 }, valor: { tipo: 'numero', rotulo: 'Valor', min: 0, max: 9_999_999 }, desconto: { tipo: 'numero', rotulo: 'Desconto', min: 0, max: 9_999_999 },
    cobranca: { tipo: 'opcao', rotulo: 'Cobrança', valores: ['particular', 'pacote', 'convenio', 'cortesia'] } }, corpo, true) as { atendimento_id: string; procedimento_id: string; paciente_convenio_id?: string; paciente_pacote_id?: string; quantidade?: number; valor?: number | null; desconto?: number; cobranca?: 'particular' }
  return b.em(s, async q => {
    await atendimentoAberto(q, s, v.atendimento_id)
    const cobranca = v.paciente_pacote_id ? 'pacote' as const : v.cobranca
    if (cobranca === 'pacote' as string && !v.paciente_pacote_id) throw new ClinicaError('Escolha o pacote do paciente.')
    const item = await incluirItem(q, s, v.atendimento_id, { ...v, quantidade: v.quantidade ?? 1, desconto: v.desconto ?? 0, cobranca })
    if (v.paciente_pacote_id) await inserir(q, s, 'pacote_sessoes', { paciente_pacote_id: v.paciente_pacote_id, procedimento_id: v.procedimento_id, atendimento_item_id: item.id, quantidade: v.quantidade ?? 1 })
    return item
  })
}
/** Tira o item (ainda não cobrado nem em guia); a sessão do pacote volta. */
export async function removerItem(b: Banco, s: Sessao, id: string) {
  return b.em(s, async q => {
    const i = await ler<Item>(q, s, 'atendimento_itens', uuid(id), true)
    if (i.venda_id) throw new ClinicaError('Este item já foi cobrado. Cancele a venda no ERP e use "Desfazer cobrança".', 409, 'COBRADO')
    if ((await q('SELECT 1 FROM clinica.guia_itens WHERE empresa_id = $1 AND atendimento_item_id = $2 AND ativo', [s.empresaId, id])).length) throw new ClinicaError('Este item está numa guia de convênio.', 409, 'EM_GUIA')
    await q('UPDATE clinica.pacote_sessoes SET estornada_em = now() WHERE empresa_id = $1 AND atendimento_item_id = $2 AND estornada_em IS NULL', [s.empresaId, id])
    await alterar(q, s, 'atendimento_itens', id, { ativo: false })
    return { id }
  })
}

type Pagador = { nome: string; cpf: string | null; email: string | null; telefone: string | null; cliente_id: number | null; responsavel_id: string | null }
async function pagador(q: Consulta, s: Sessao, pacienteId: string): Promise<Pagador> {
  const [r] = await q<Pagador>(`SELECT coalesce(r.nome, p.nome) AS nome, CASE WHEN r.id IS NULL THEN p.cpf ELSE r.cpf END AS cpf, CASE WHEN r.id IS NULL THEN p.email ELSE r.email END AS email, CASE WHEN r.id IS NULL THEN p.telefone ELSE r.telefone END AS telefone,
      CASE WHEN r.id IS NULL THEN p.cliente_id ELSE r.cliente_id END AS cliente_id, r.id AS responsavel_id
    FROM clinica.pacientes p LEFT JOIN clinica.paciente_responsaveis r ON r.empresa_id = p.empresa_id AND r.paciente_id = p.id AND r.financeiro AND r.ativo WHERE p.empresa_id = $1 AND p.id = $2`, [s.empresaId, pacienteId])
  if (!r) throw naoAchei()
  return r
}
const vencimento = (s: Sessao, v: unknown) => { const d = lerCampos({ vencimento: { tipo: 'data', rotulo: 'Vencimento' } }, { vencimento: v }, true).vencimento as string | null; return d ?? hoje(s) }
async function clienteDoPagador(b: Banco, s: Sessao, erp: ErpClinica, pacienteId: string) {
  const p = await b.em(s, q => pagador(q, s, pacienteId))
  if (p.cliente_id) return p.cliente_id
  if (!p.cpf) throw new ClinicaError(p.responsavel_id ? 'Informe o CPF do responsável financeiro antes de cobrar.' : 'Informe o CPF do paciente (ou cadastre um responsável financeiro) antes de cobrar.', 409, 'SEM_CPF')
  const id = await erp.criarCliente(s, { nome: p.nome, documento: p.cpf, email: p.email, telefone: p.telefone ? p.telefone.replace(/^55/, '') : null }, `clinica-cliente-${randomUUID()}`)
  await b.em(s, q => p.responsavel_id ? alterar(q, s, 'paciente_responsaveis', p.responsavel_id, { cliente_id: id }) : alterar(q, s, 'pacientes', pacienteId, { cliente_id: id }))
  return id
}
const descricaoNeutra = async (q: Consulta, s: Sessao) => (await q<{ d: string }>('SELECT descricao_venda AS d FROM clinica.configuracoes WHERE empresa_id = $1', [s.empresaId]))[0]?.d ?? 'Serviços de saúde'
const podeCobrar = (s: Sessao) => { if (s.papel === 'profissional' && !s.admin) throw new ClinicaError('A cobrança é feita pela recepção ou por um gestor.', 403, 'SEM_ACESSO') }

/** Uma venda para os itens escolhidos (do mesmo paciente). Repetir o pedido não cobra de novo. */
export async function cobrar(b: Banco, s: Sessao, corpo: Corpo, erp: ErpClinica = erpPadrao) {
  podeCobrar(s)
  const ids = Array.isArray(corpo.itens) ? [...new Set(corpo.itens.map(i => uuid(i, 'Item')))].sort() : []
  if (!ids.length || ids.length > 100) throw new ClinicaError('Escolha o que vai ser cobrado.')
  const data_vencimento = vencimento(s, corpo.vencimento)
  const base = await b.em(s, async q => {
    const itens = await q<Item & { paciente_id: string; servico_id: number | null; nome: string; vendedor_id: number | null }>(`SELECT i.*, at.paciente_id, p.servico_id, p.nome, pr.vendedor_id FROM clinica.atendimento_itens i JOIN clinica.atendimentos at ON at.empresa_id = i.empresa_id AND at.id = i.atendimento_id AND at.status <> 'cancelado'
      JOIN clinica.procedimentos p ON p.empresa_id = i.empresa_id AND p.id = i.procedimento_id JOIN clinica.profissionais pr ON pr.empresa_id = at.empresa_id AND pr.id = at.profissional_id WHERE i.empresa_id = $1 AND i.id = ANY($2::uuid[]) AND i.ativo ORDER BY i.id`, [s.empresaId, ids])
    return { itens, descricao: await descricaoNeutra(q, s) }
  })
  if (base.itens.length !== ids.length) throw new ClinicaError('Um dos itens não existe mais. Atualize a tela.', 409)
  if (base.itens.some(i => i.venda_id)) throw new ClinicaError('Um dos itens já foi cobrado. Atualize a tela.', 409, 'COBRADO')
  if (base.itens.some(i => i.cobranca !== 'particular' || Number(i.total) <= 0)) throw new ClinicaError('Só itens particulares com valor podem ser cobrados.', 409)
  const paciente = base.itens[0].paciente_id
  if (base.itens.some(i => i.paciente_id !== paciente)) throw new ClinicaError('Cobre um paciente de cada vez.')
  const sem = base.itens.find(i => !i.servico_id)
  if (sem) throw new ClinicaError(`Ligue o procedimento "${sem.nome}" a um serviço do ERP (Configurações › Procedimentos) antes de cobrar.`, 409, 'SEM_SERVICO')
  const cliente_id = await clienteDoPagador(b, s, erp, paciente)
  const vendedores = new Set(base.itens.map(i => i.vendedor_id))
  // Valor já com o desconto: uma linha por item, para o total bater centavo a centavo.
  const itens = base.itens.map(i => ({ servico_id: i.servico_id!, valor_unitario: centavos(Number(i.total)), descricao: base.descricao }))
  // A última alteração dos itens entra na chave: repetir o pedido devolve a mesma venda; cobrar de novo depois de desfazer cria outra.
  const chave = `clinica-${createHash('sha256').update(base.itens.map(i => i.id + new Date(i.atualizado_em).toISOString()).join()).digest('hex').slice(0, 48)}`
  const venda = await erp.criarVenda(s, { cliente_id, data_vencimento, itens, ...(vendedores.size === 1 && base.itens[0].vendedor_id ? { vendedor_id: base.itens[0].vendedor_id } : {}) }, chave).catch(async e => {
    // Recusa do ERP: nada foi criado. O ERP repete a mesma recusa para a mesma chave, então a próxima tentativa usa outra.
    if (e instanceof InboxError && [400, 403].includes(e.status)) await b.em(s, q => q('UPDATE clinica.atendimento_itens SET ativo = ativo WHERE empresa_id = $1 AND id = ANY($2::uuid[])', [s.empresaId, ids]))
    throw e
  })
  const ligados = await b.em(s, q => q('UPDATE clinica.atendimento_itens SET venda_id = $3 WHERE empresa_id = $1 AND id = ANY($2::uuid[]) AND (venda_id IS NULL OR venda_id = $3) RETURNING id', [s.empresaId, ids, venda]))
  if (ligados.length !== ids.length) throw new ClinicaError(`Outra pessoa cobrou parte destes itens ao mesmo tempo. Confira a venda ${venda} no ERP e exclua o rascunho.`, 409, 'COBRADO')
  return { venda_id: venda, ...(await erp.confirmarVenda(s, venda)) }
}
/** Confirma a venda que ficou em rascunho (quem pode, o ERP decide). */
export async function confirmarCobranca(b: Banco, s: Sessao, vendaId: number, erp: ErpClinica = erpPadrao) {
  podeCobrar(s)
  const nossa = await b.em(s, q => q('SELECT 1 FROM clinica.atendimento_itens WHERE empresa_id = $1 AND venda_id = $2 UNION ALL SELECT 1 FROM clinica.paciente_pacotes WHERE empresa_id = $1 AND venda_id = $2 LIMIT 1', [s.empresaId, vendaId]))
  if (!nossa.length) throw naoAchei()
  return { venda_id: vendaId, ...(await erp.confirmarVenda(s, vendaId)) }
}

/** Solta os itens de uma venda que foi cancelada (ou excluída) no ERP, para cobrar de novo. */
export async function desfazerCobranca(b: Banco, s: Sessao, vendaId: number) {
  podeCobrar(s)
  if (!Number.isSafeInteger(vendaId) || vendaId <= 0) throw new ClinicaError('Venda inválida.')
  const v = (await vendasDe(b, s, [vendaId])).get(vendaId)
  if (v && !v.status.startsWith('cancelad')) throw new ClinicaError('Cancele a venda no ERP primeiro.', 409, 'VENDA_ATIVA')
  return b.em(s, async q => {
    const itens = await q('UPDATE clinica.atendimento_itens SET venda_id = NULL WHERE empresa_id = $1 AND venda_id = $2 RETURNING id', [s.empresaId, vendaId])
    // Pacote de venda cancelada deixa de valer.
    const pacotes = await q(`UPDATE clinica.paciente_pacotes SET status = 'cancelado' WHERE empresa_id = $1 AND venda_id = $2 AND status = 'ativo' RETURNING id`, [s.empresaId, vendaId])
    if (!itens.length && !pacotes.length) throw naoAchei()
    return { itens: itens.length, pacotes: pacotes.length }
  })
}

// ---------- Pacotes ----------
export async function listarPacotes(b: Banco, s: Sessao) {
  return b.em(s, async q => ({ itens: await q(`SELECT p.*, coalesce((SELECT jsonb_agg(jsonb_build_object('procedimento_id', i.procedimento_id, 'nome', pr.nome, 'sessoes', i.sessoes) ORDER BY pr.nome) FROM clinica.pacote_itens i JOIN clinica.procedimentos pr ON pr.empresa_id = i.empresa_id AND pr.id = i.procedimento_id
    WHERE i.empresa_id = p.empresa_id AND i.pacote_id = p.id AND i.ativo), '[]') AS itens FROM clinica.pacotes p WHERE p.empresa_id = $1 AND p.ativo ORDER BY p.nome`, [s.empresaId]) }))
}
export async function salvarPacote(b: Banco, s: Sessao, corpo: Corpo, id?: string) {
  if (s.papel !== 'gestor') throw new ClinicaError('Só um gestor da clínica pode fazer isso.', 403, 'SEM_ACESSO')
  const v = lerCampos({ nome: texto('Nome', 160, true), preco: { tipo: 'numero', rotulo: 'Preço', min: 0, max: 9_999_999, obrigatorio: true }, validade_dias: { tipo: 'inteiro', rotulo: 'Validade', min: 1, max: 3650 }, ativo: { tipo: 'sim_nao', rotulo: 'Ativo', obrigatorio: true } }, id ? corpo : { ativo: true, ...corpo }, !id)
  const itens = 'itens' in corpo || !id ? (Array.isArray(corpo.itens) ? corpo.itens as Corpo[] : []).map(i => lerCampos({ procedimento_id: ref('Procedimento', true), sessoes: { tipo: 'inteiro', rotulo: 'Sessões', min: 1, max: 500, obrigatorio: true } }, i, true)) : null
  if (itens && (!itens.length || itens.length > 50 || new Set(itens.map(i => i.procedimento_id)).size !== itens.length)) throw new ClinicaError('Escolha os procedimentos do pacote, sem repetir.')
  return b.em(s, async q => {
    const p = id ? (Object.keys(v).length ? await alterar(q, s, 'pacotes', uuid(id), v) : await ler(q, s, 'pacotes', uuid(id))) : await inserir(q, s, 'pacotes', v)
    if (itens) {
      await q('UPDATE clinica.pacote_itens SET ativo = false WHERE empresa_id = $1 AND pacote_id = $2', [s.empresaId, p.id])
      for (const i of itens) await q('INSERT INTO clinica.pacote_itens (empresa_id, pacote_id, procedimento_id, sessoes) VALUES ($1, $2, $3, $4) ON CONFLICT (empresa_id, pacote_id, procedimento_id) DO UPDATE SET sessoes = excluded.sessoes, ativo = true', [s.empresaId, p.id, i.procedimento_id, i.sessoes])
    }
    return p
  })
}
export async function pacotesDoPaciente(b: Banco, s: Sessao, pacienteId: string) {
  const itens = await b.em(s, q => q<Record<string, unknown> & { venda_id: number | null }>(`SELECT pp.*, (SELECT coalesce(jsonb_object_agg(x.procedimento_id, x.n), '{}') FROM (SELECT procedimento_id, sum(quantidade)::int AS n FROM clinica.pacote_sessoes WHERE empresa_id = pp.empresa_id AND paciente_pacote_id = pp.id AND estornada_em IS NULL GROUP BY 1) x) AS usadas
    FROM clinica.paciente_pacotes pp WHERE pp.empresa_id = $1 AND pp.paciente_id = $2 ORDER BY pp.criado_em DESC`, [s.empresaId, uuid(pacienteId, 'Paciente')]))
  const vendas = await vendasDe(b, s, itens.filter(i => i.venda_id).map(i => Number(i.venda_id)))
  return { itens: itens.map(i => ({ ...i, venda: i.venda_id ? vendas.get(Number(i.venda_id)) ?? null : null })) }
}
/** Vende um pacote: a venda no ERP divide o preço entre os serviços do pacote pelo número de sessões. */
export async function venderPacote(b: Banco, s: Sessao, pacienteId: string, corpo: Corpo, erp: ErpClinica = erpPadrao) {
  podeCobrar(s)
  const paciente = uuid(pacienteId, 'Paciente'), pacote = uuid(corpo.pacote_id, 'Pacote'), chave = uuid(corpo.chave, 'Chave'), data_vencimento = vencimento(s, corpo.vencimento)
  const r = await b.em(s, async q => {
    const [ja] = await q<{ id: string; venda_id: number | null }>('SELECT id, venda_id FROM clinica.paciente_pacotes WHERE empresa_id = $1 AND id = $2', [s.empresaId, chave])
    const p = await ler<{ id: string; nome: string; preco: number; validade_dias: number | null; ativo: boolean }>(q, s, 'pacotes', pacote)
    if (!p.ativo) throw new ClinicaError('Este pacote foi desativado.', 409)
    const itens = await q<{ procedimento_id: string; nome: string; sessoes: number; servico_id: number | null; preco: number }>('SELECT i.procedimento_id, i.sessoes, pr.nome, pr.servico_id, pr.preco FROM clinica.pacote_itens i JOIN clinica.procedimentos pr ON pr.empresa_id = i.empresa_id AND pr.id = i.procedimento_id WHERE i.empresa_id = $1 AND i.pacote_id = $2 AND i.ativo ORDER BY i.id', [s.empresaId, pacote])
    if (!itens.length) throw new ClinicaError('Este pacote não tem procedimentos.', 409)
    return { ja, p, itens, descricao: await descricaoNeutra(q, s) }
  })
  if (r.ja?.venda_id) return { id: r.ja.id, venda_id: Number(r.ja.venda_id), ...(await erp.confirmarVenda(s, Number(r.ja.venda_id))) }
  let venda: number | null = null
  if (Number(r.p.preco) > 0) {
    const sem = r.itens.find(i => !i.servico_id)
    if (sem) throw new ClinicaError(`Ligue o procedimento "${sem.nome}" a um serviço do ERP (Configurações › Procedimentos) antes de vender.`, 409, 'SEM_SERVICO')
    const cliente_id = await clienteDoPagador(b, s, erp, paciente)
    venda = await erp.criarVenda(s, { cliente_id, data_vencimento, itens: dividir(Number(r.p.preco), r.itens.map(i => i.sessoes)).map((valor, n) => ({ servico_id: r.itens[n].servico_id!, valor_unitario: valor, descricao: r.descricao })).filter(i => i.valor_unitario > 0) }, `clinica-pacote-${chave}`)
  }
  await b.em(s, q => q(`INSERT INTO clinica.paciente_pacotes (id, empresa_id, paciente_id, pacote_id, nome, preco, itens, valido_ate, venda_id) VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE (now() AT TIME ZONE $9)::date + $8::int END, $10) ON CONFLICT (id) DO NOTHING`,
    [chave, s.empresaId, paciente, pacote, r.p.nome, r.p.preco, JSON.stringify(r.itens.map(({ procedimento_id, nome, sessoes }) => ({ procedimento_id, nome, sessoes }))), r.p.validade_dias, s.fuso, venda]))
  return { id: chave, venda_id: venda, ...(venda ? await erp.confirmarVenda(s, venda) : { confirmada: true }) }
}
/** Divide um valor em partes proporcionais que somam exatamente o total. */
export function dividir(total: number, pesos: number[]) {
  const c = Math.round(total * 100), soma = pesos.reduce((a, b) => a + b, 0), partes = pesos.map(p => Math.floor(c * p / soma))
  partes[0] += c - partes.reduce((a, b) => a + b, 0)
  return partes.map(p => p / 100)
}
