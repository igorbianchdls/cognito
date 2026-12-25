// O que abre sem login: a página de agendamento (/agendar/<endereço>) e o link de confirmação (/agendar/c/<token>).
// Nunca diz se a pessoa já é paciente, e só casa com um cadastro existente por CPF e nascimento juntos.
import { cpfValido } from '../../shared/regras'
import { livres } from '../agenda/agendamentos'
import { lerCampos, texto, uuid, type Corpo } from '../core/campos'
import { ClinicaError, type Banco, type Consulta, type Contexto } from '../core/db'
import { alterar, inserir } from '../core/registro'
import { TEXTOS_CONSENTIMENTO } from '../pacientes/pacientes'

type Pagina = { empresa_id: number; empresa: string; unidade_id: string; titulo: string; descricao: string | null; min: number; max: number }
async function achar(b: Banco, slug: string): Promise<{ p: Pagina; c: Contexto }> {
  const [p] = /^[a-z0-9-]{2,60}$/.test(slug) ? await b.servico<Pagina>(`SELECT a.empresa_id, e.name AS empresa, a.unidade_id, a.titulo, a.descricao, a.antecedencia_min_horas AS min, a.antecedencia_max_dias AS max
    FROM clinica.paginas_agendamento a JOIN shared.empresas e ON e.id = a.empresa_id AND e.status = 'active' JOIN clinica.unidades u ON u.empresa_id = a.empresa_id AND u.id = a.unidade_id AND u.ativo WHERE a.slug = $1 AND a.ativo`, [slug]) : []
  if (!p) throw new ClinicaError('Página não encontrada.', 404, 'NAO_ENCONTRADO')
  return { p, c: { empresaId: Number(p.empresa_id), usuarioId: null, prontuario: false } }
}
const OFERTA = `SELECT pr.id AS profissional_id, pr.nome AS profissional, pr.especialidade, concat_ws(' ', pr.conselho, pr.registro_uf, pr.registro) AS registro, p.id AS procedimento_id, p.nome AS procedimento, p.preparo, coalesce(pp.duracao_min, p.duracao_min) AS duracao
  FROM clinica.profissional_procedimentos pp JOIN clinica.profissionais pr ON pr.empresa_id = pp.empresa_id AND pr.id = pp.profissional_id AND pr.ativo JOIN clinica.procedimentos p ON p.empresa_id = pp.empresa_id AND p.id = pp.procedimento_id AND p.ativo AND p.agenda_online
  WHERE pp.empresa_id = $1 AND pp.ativo AND EXISTS (SELECT 1 FROM clinica.horarios h WHERE h.empresa_id = pp.empresa_id AND h.profissional_id = pr.id AND h.unidade_id = $2 AND h.ativo)`
export async function paginaPublica(b: Banco, slug: string) {
  const { p, c } = await achar(b, slug)
  return b.em(c, async q => {
    const [u] = await q('SELECT nome, telefone, logradouro, numero, bairro, cidade, uf FROM clinica.unidades WHERE empresa_id = $1 AND id = $2', [c.empresaId, p.unidade_id])
    return { clinica: p.empresa, titulo: p.titulo, descricao: p.descricao, unidade: u, oferta: await q(OFERTA + ' ORDER BY p.nome, pr.nome', [c.empresaId, p.unidade_id]) }
  })
}
async function vagas(q: Consulta, c: Contexto, p: Pagina, profissional: string, procedimento: string, dia: string, dias: number) {
  if (!(await q(OFERTA + ' AND pr.id = $3 AND p.id = $4', [c.empresaId, p.unidade_id, profissional, procedimento])).length) throw new ClinicaError('Este atendimento não está disponível para agendamento online.', 404, 'NAO_ENCONTRADO')
  const r = await livres(q, c, { profissional, unidade: p.unidade_id, procedimento, dia, dias, aPartirDe: new Date(Date.now() + p.min * 3600_000) })
  const limite = Date.now() + p.max * 86400_000
  return { ...r, dias: r.dias.map(d => ({ dia: d.dia, horarios: d.horarios.filter(h => new Date(h).getTime() <= limite) })) }
}
export async function vagasPublicas(b: Banco, slug: string, query: URLSearchParams) {
  const { p, c } = await achar(b, slug)
  return b.em(c, q => vagas(q, c, p, uuid(query.get('profissional_id'), 'Profissional'), uuid(query.get('procedimento_id'), 'Atendimento'), query.get('dia') ?? '', 7))
}
export async function agendarPublico(b: Banco, slug: string, corpo: Corpo) {
  const { p, c } = await achar(b, slug)
  if (corpo.site) throw new ClinicaError('Não foi possível agendar.') // campo escondido, que só robô preenche
  const v = lerCampos({ nome: texto('Nome completo', 160, true), cpf: { tipo: 'digitos', rotulo: 'CPF', tamanhos: [11], obrigatorio: true }, nascimento: { tipo: 'data', rotulo: 'Data de nascimento', obrigatorio: true }, telefone: { tipo: 'telefone', rotulo: 'Celular', obrigatorio: true },
    email: { tipo: 'texto', rotulo: 'E-mail', max: 200, formato: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }, inicio: { tipo: 'instante', rotulo: 'Horário', obrigatorio: true } }, corpo, true) as { nome: string; cpf: string; nascimento: string; telefone: string; email: string | null; inicio: string }
  if (!cpfValido(v.cpf)) throw new ClinicaError('CPF inválido.')
  if (v.nome.length < 2 || v.nascimento > new Date().toISOString().slice(0, 10) || v.nascimento < '1890-01-01') throw new ClinicaError('Confira o nome e a data de nascimento.')
  if (corpo.aceita_dados !== true) throw new ClinicaError('Para agendar, aceite o uso dos seus dados pela clínica.')
  const profissional = uuid(corpo.profissional_id, 'Profissional'), procedimento = uuid(corpo.procedimento_id, 'Atendimento')
  return b.em(c, async q => {
    // Um agendamento online por vez na clínica: o limite abaixo não é burlado por pedidos simultâneos.
    await q('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`clinica:online:${c.empresaId}`])
    const [u] = await q<{ fuso: string }>('SELECT fuso FROM clinica.unidades WHERE empresa_id = $1 AND id = $2', [c.empresaId, p.unidade_id])
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: u.fuso }).format(new Date(v.inicio))
    const r = await vagas(q, c, p, profissional, procedimento, dia, 1)
    if (!r.dias[0].horarios.includes(v.inicio)) throw new ClinicaError('Este horário não está mais disponível. Escolha outro.', 409, 'HORARIO_OCUPADO')
    const [igual] = await q<{ id: string; nascimento: string | null }>('SELECT id, nascimento FROM clinica.pacientes WHERE empresa_id = $1 AND cpf = $2 AND ativo', [c.empresaId, v.cpf])
    const mesmo = igual?.nascimento === v.nascimento ? igual.id : null
    const [n] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM clinica.agendamentos a JOIN clinica.pacientes x ON x.empresa_id = a.empresa_id AND x.id = a.paciente_id WHERE a.empresa_id = $1 AND a.origem = 'online' AND a.inicio > now() AND a.status IN ('agendado', 'confirmado') AND (x.id = $2 OR x.telefone = $3)`, [c.empresaId, mesmo, v.telefone])
    if (n.n >= 3) throw new ClinicaError('Você já tem o máximo de horários marcados pela internet. Fale com a clínica para marcar outro.', 409, 'LIMITE')
    // Homônimo de CPF com outro nascimento: entra sem o CPF, com um aviso para a recepção conferir. Quem agenda não fica sabendo.
    const [ocupado] = mesmo ? [] : await q('SELECT 1 FROM clinica.pacientes WHERE empresa_id = $1 AND cpf = $2', [c.empresaId, v.cpf])
    const paciente = mesmo ?? (await inserir(q, c, 'pacientes', { nome: v.nome, cpf: ocupado ? null : v.cpf, nascimento: v.nascimento, telefone: v.telefone, email: v.email, origem: 'online', aceita_mensagens: corpo.aceita_mensagens === true,
      observacoes: ocupado ? 'Agendou pela internet com um CPF que já está em outro cadastro. Confira o documento.' : null })).id
    await inserir(q, c, 'consentimentos', { paciente_id: paciente, tipo: 'dados', texto: TEXTOS_CONSENTIMENTO.dados, aceito_por: v.nome, origem: 'online' })
    if (!mesmo && corpo.aceita_mensagens === true) await inserir(q, c, 'consentimentos', { paciente_id: paciente, tipo: 'mensagens', texto: TEXTOS_CONSENTIMENTO.mensagens, aceito_por: v.nome, origem: 'online' })
    const a = await inserir<{ id: string; token: string }>(q, c, 'agendamentos', { unidade_id: p.unidade_id, paciente_id: paciente, profissional_id: profissional, procedimento_id: procedimento, inicio: v.inicio, fim: new Date(new Date(v.inicio).getTime() + r.duracao * 60_000), origem: 'online' })
    return { token: a.token }
  })
}

type PorToken = { id: string; empresa_id: number; status: string; inicio: Date; clinica: string; nome: string; profissional: string; procedimento: string | null; preparo: string | null; teleconsulta: boolean; video: string | null; unidade: string; telefone: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; fuso: string }
async function porToken(b: Banco, token: string) {
  const t = /^[0-9a-f-]{36}$/i.test(token) ? token : null
  const [a] = t ? await b.servico<PorToken>(`SELECT a.id, a.empresa_id, a.status, a.inicio, e.name AS clinica, split_part(coalesce(p.nome_social, p.nome), ' ', 1) AS nome, pr.nome AS profissional, pc.nome AS procedimento, pc.preparo, a.teleconsulta, t.link AS video,
      u.nome AS unidade, u.telefone, u.logradouro, u.numero, u.bairro, u.cidade, u.uf, u.fuso
    FROM clinica.agendamentos a JOIN shared.empresas e ON e.id = a.empresa_id AND e.status = 'active' JOIN clinica.pacientes p ON p.id = a.paciente_id JOIN clinica.profissionais pr ON pr.id = a.profissional_id JOIN clinica.unidades u ON u.id = a.unidade_id
      LEFT JOIN clinica.procedimentos pc ON pc.id = a.procedimento_id LEFT JOIN clinica.teleconsultas t ON t.agendamento_id = a.id WHERE a.token = $1`, [t]) : []
  // O link vale até dois dias depois da consulta.
  if (!a || a.inicio.getTime() < Date.now() - 2 * 86400_000) throw new ClinicaError('Este link não vale mais.', 404, 'NAO_ENCONTRADO')
  return a
}
const podeResponder = (a: PorToken) => a.inicio.getTime() > Date.now() && ['agendado', 'confirmado'].includes(a.status)
export async function verConfirmacao(b: Banco, token: string) {
  const { id: _i, empresa_id: _e, video, ...a } = await porToken(b, token)
  return { ...a, video: a.teleconsulta && ['agendado', 'confirmado', 'chegou', 'em_atendimento'].includes(a.status) ? video : null, pode_responder: podeResponder(a as PorToken) }
}
export async function responderConfirmacao(b: Banco, token: string, corpo: Corpo) {
  const a = await porToken(b, token), acao = corpo.acao
  if (acao !== 'confirmar' && acao !== 'cancelar') throw new ClinicaError('Escolha confirmar ou cancelar.')
  if (!podeResponder(a)) throw new ClinicaError('Este agendamento não pode mais ser alterado por aqui. Fale com a clínica.', 409, 'SITUACAO')
  const c = { empresaId: Number(a.empresa_id), usuarioId: null, prontuario: false }
  await b.em(c, q => alterar(q, c, 'agendamentos', a.id, acao === 'confirmar' ? { status: 'confirmado' } : { status: 'cancelado', motivo_cancelamento: 'Cancelado pelo paciente, pelo link' }))
  return verConfirmacao(b, token)
}
