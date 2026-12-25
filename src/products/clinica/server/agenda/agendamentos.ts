// Agenda: os agendamentos do período, horários livres, marcar, remarcar, mudar a situação e iniciar o atendimento.
// Sobreposição e bloqueio quem garante é o banco; aqui a mensagem é melhor e as situações seguem shared/regras.ts.
import { dentroDaGrade, diaDaSemana, horariosLivres, instante, podeMudarStatus, somarDias, type Horario, type Intervalo, type StatusAgenda } from '../../shared/regras'
import { lerCampos, ref, texto, uuid, type Campos, type Corpo } from '../core/campos'
import { ClinicaError, exigirProfissional, type Banco, type Consulta, type Contexto, type Sessao } from '../core/db'
import { alterar, inserir, ler, registrarAcesso } from '../core/registro'
import { lerPaciente } from '../pacientes/pacientes'

const CAMPOS: Campos = { unidade_id: ref('Unidade', true), paciente_id: ref('Paciente', true), profissional_id: ref('Profissional', true), sala_id: ref('Sala'), procedimento_id: ref('Procedimento'), paciente_convenio_id: ref('Convênio'),
  inicio: { tipo: 'instante', rotulo: 'Início', obrigatorio: true }, fim: { tipo: 'instante', rotulo: 'Fim' }, encaixe: { tipo: 'sim_nao', rotulo: 'Encaixe', obrigatorio: true }, teleconsulta: { tipo: 'sim_nao', rotulo: 'Teleconsulta', obrigatorio: true }, observacoes: texto('Observações', 1000) }
type Agendamento = { id: string; status: StatusAgenda; versao: number; inicio: Date; fim: Date; paciente_id: string; profissional_id: string; procedimento_id: string | null; unidade_id: string; teleconsulta: boolean }

export const SELECIONA = `SELECT a.*, p.nome AS paciente, p.nome_social, p.numero AS paciente_numero, p.telefone, p.nascimento, pr.nome AS profissional, pr.cor, pc.nome AS procedimento, sl.nome AS sala, cv.nome AS convenio,
    at.id AS atendimento_id, at.status AS atendimento_status, t.link AS video
  FROM clinica.agendamentos a JOIN clinica.pacientes p ON p.empresa_id = a.empresa_id AND p.id = a.paciente_id JOIN clinica.profissionais pr ON pr.empresa_id = a.empresa_id AND pr.id = a.profissional_id
  LEFT JOIN clinica.procedimentos pc ON pc.empresa_id = a.empresa_id AND pc.id = a.procedimento_id LEFT JOIN clinica.salas sl ON sl.empresa_id = a.empresa_id AND sl.id = a.sala_id
  LEFT JOIN clinica.paciente_convenios pv ON pv.empresa_id = a.empresa_id AND pv.id = a.paciente_convenio_id LEFT JOIN clinica.convenios cv ON cv.empresa_id = a.empresa_id AND cv.id = pv.convenio_id
  LEFT JOIN clinica.atendimentos at ON at.empresa_id = a.empresa_id AND at.agendamento_id = a.id AND at.status <> 'cancelado' LEFT JOIN clinica.teleconsultas t ON t.empresa_id = a.empresa_id AND t.agendamento_id = a.id`

export async function agenda(b: Banco, s: Sessao, query: URLSearchParams) {
  const de = new Date(query.get('de') ?? ''), ate = new Date(query.get('ate') ?? '')
  if (Number.isNaN(de.getTime()) || Number.isNaN(ate.getTime()) || ate <= de || ate.getTime() - de.getTime() > 45 * 86400_000) throw new ClinicaError('Escolha um período de até 45 dias.')
  const prof = query.get('profissional_id') ? uuid(query.get('profissional_id'), 'Profissional') : null, uni = query.get('unidade_id') ? uuid(query.get('unidade_id'), 'Unidade') : null
  return b.em(s, async q => ({
    agendamentos: (await q(`${SELECIONA} WHERE a.empresa_id = $1 AND a.inicio < $3 AND a.fim > $2 AND ($4::uuid IS NULL OR a.profissional_id = $4) AND ($5::uuid IS NULL OR a.unidade_id = $5) ORDER BY a.inicio, a.id LIMIT 3000`, [s.empresaId, de, ate, prof, uni]))
      .map(({ token: _t, ...a }) => a),
    bloqueios: await q('SELECT * FROM clinica.bloqueios WHERE empresa_id = $1 AND ativo AND inicio < $3 AND fim > $2 AND ($4::uuid IS NULL OR profissional_id = $4 OR profissional_id IS NULL) ORDER BY inicio', [s.empresaId, de, ate, prof]),
    horarios: await q('SELECT * FROM clinica.horarios WHERE empresa_id = $1 AND ativo AND ($2::uuid IS NULL OR profissional_id = $2) AND ($3::uuid IS NULL OR unidade_id = $3)', [s.empresaId, prof, uni]),
  }))
}
export async function verAgendamento(b: Banco, s: Sessao, id: string) {
  return b.em(s, async q => {
    const [a] = await q(`${SELECIONA} WHERE a.empresa_id = $1 AND a.id = $2`, [s.empresaId, uuid(id)])
    if (!a) throw new ClinicaError('Agendamento não encontrado.', 404, 'NAO_ENCONTRADO')
    return { ...a, eventos: await q('SELECT evento, de, para, inicio_de, inicio_para, motivo, criado_em, criado_por FROM clinica.agendamento_eventos WHERE empresa_id = $1 AND agendamento_id = $2 ORDER BY id', [s.empresaId, id]) }
  })
}

const fusoDa = async (q: Consulta, c: Contexto, unidade: string) => {
  const [u] = await q<{ fuso: string }>('SELECT fuso FROM clinica.unidades WHERE empresa_id = $1 AND id = $2 AND ativo', [c.empresaId, unidade])
  if (!u) throw new ClinicaError('Unidade não encontrada.', 404, 'NAO_ENCONTRADO')
  return u.fuso
}
/** Duração do procedimento para o profissional; recusa o procedimento que ele não faz (quando ele tem uma lista). */
export async function duracaoDe(q: Consulta, c: Contexto, profissional: string, procedimento: string | null) {
  if (procedimento) {
    const [r] = await q<{ duracao: number; tem: boolean; faz: boolean }>(`SELECT coalesce(pp.duracao_min, p.duracao_min) AS duracao, pp.id IS NOT NULL AS faz,
        EXISTS (SELECT 1 FROM clinica.profissional_procedimentos x WHERE x.empresa_id = $1 AND x.profissional_id = $2 AND x.ativo) AS tem
      FROM clinica.procedimentos p LEFT JOIN clinica.profissional_procedimentos pp ON pp.empresa_id = p.empresa_id AND pp.procedimento_id = p.id AND pp.profissional_id = $2 AND pp.ativo WHERE p.empresa_id = $1 AND p.id = $3 AND p.ativo`, [c.empresaId, profissional, procedimento])
    if (!r) throw new ClinicaError('Procedimento não encontrado.', 404, 'NAO_ENCONTRADO')
    if (r.tem && !r.faz) throw new ClinicaError('Este profissional não faz o procedimento escolhido.', 409, 'NAO_FAZ')
    return r.duracao
  }
  return (await q<{ d: number }>('SELECT duracao_padrao_min AS d FROM clinica.configuracoes WHERE empresa_id = $1', [c.empresaId]))[0]?.d ?? 30
}
/** Os horários livres de um profissional numa unidade, por dia. */
export async function livres(q: Consulta, c: Contexto, o: { profissional: string; unidade: string; procedimento: string | null; dia: string; dias: number; aPartirDe?: Date }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.dia) || Number.isNaN(diaDaSemana(o.dia))) throw new ClinicaError('Data inválida.')
  const fuso = await fusoDa(q, c, o.unidade), duracao = await duracaoDe(q, c, o.profissional, o.procedimento)
  const horarios = await q<Horario>('SELECT dia_semana, inicio, fim, vale_de, vale_ate FROM clinica.horarios WHERE empresa_id = $1 AND profissional_id = $2 AND unidade_id = $3 AND ativo', [c.empresaId, o.profissional, o.unidade])
  const de = instante(o.dia, '00:00', fuso), ate = instante(somarDias(o.dia, o.dias), '00:00', fuso)
  const ocupados = await q<Intervalo>(`SELECT inicio, fim FROM clinica.agendamentos WHERE empresa_id = $1 AND profissional_id = $2 AND status NOT IN ('cancelado', 'faltou') AND inicio < $4 AND fim > $3
    UNION ALL SELECT inicio, fim FROM clinica.bloqueios WHERE empresa_id = $1 AND ativo AND profissional_id = $2 AND inicio < $4 AND fim > $3`, [c.empresaId, o.profissional, de, ate])
  return { duracao, fuso, dias: Array.from({ length: o.dias }, (_, i) => somarDias(o.dia, i)).map(dia => ({ dia, horarios: horariosLivres({ dia, fuso, duracao, horarios, ocupados, aPartirDe: o.aPartirDe ?? new Date() }) })) }
}
export async function consultarLivres(b: Banco, s: Sessao, query: URLSearchParams) {
  const dias = Math.min(31, Math.max(1, Number(query.get('dias')) || 1))
  return b.em(s, q => livres(q, s, { profissional: uuid(query.get('profissional_id'), 'Profissional'), unidade: uuid(query.get('unidade_id'), 'Unidade'), procedimento: query.get('procedimento_id') ? uuid(query.get('procedimento_id'), 'Procedimento') : null, dia: query.get('dia') ?? '', dias }))
}

async function avisoDeGrade(q: Consulta, s: Contexto, a: { unidade_id: string; profissional_id: string; inicio: Date; fim: Date }) {
  const fuso = await fusoDa(q, s, a.unidade_id)
  const horarios = await q<Horario>('SELECT dia_semana, inicio, fim, vale_de, vale_ate FROM clinica.horarios WHERE empresa_id = $1 AND profissional_id = $2 AND unidade_id = $3 AND ativo', [s.empresaId, a.profissional_id, a.unidade_id])
  return horarios.length && !dentroDaGrade({ inicio: new Date(a.inicio), fim: new Date(a.fim), fuso, horarios }) ? 'O horário fica fora da grade de atendimento do profissional.' : null
}
async function conferirEncaixe(q: Consulta, s: Sessao, encaixe: unknown) {
  if (encaixe !== true) return
  const [c] = await q<{ permite: boolean }>('SELECT permite_encaixe AS permite FROM clinica.configuracoes WHERE empresa_id = $1', [s.empresaId])
  if (c && !c.permite) throw new ClinicaError('A clínica não permite encaixes (Configurações › Geral).', 409, 'SEM_ENCAIXE')
}
/** Cria ou atualiza a teleconsulta do agendamento, com a sala de vídeo do profissional. */
async function prepararVideo(q: Consulta, s: Contexto, a: Agendamento) {
  if (!a.teleconsulta) return
  const [p] = await q<{ link: string | null }>('SELECT link_video AS link FROM clinica.profissionais WHERE empresa_id = $1 AND id = $2', [s.empresaId, a.profissional_id])
  if (!p?.link) throw new ClinicaError('Cadastre o link da sala de vídeo do profissional (Configurações › Profissionais) antes de marcar uma teleconsulta.', 409, 'SEM_VIDEO')
  await q('INSERT INTO clinica.teleconsultas (empresa_id, agendamento_id, link) VALUES ($1, $2, $3) ON CONFLICT (empresa_id, agendamento_id) DO UPDATE SET link = excluded.link WHERE teleconsultas.iniciada_em IS NULL', [s.empresaId, a.id, p.link])
}

export async function criarAgendamento(b: Banco, s: Sessao, corpo: Corpo) {
  return b.em(s, async q => {
    // Paciente novo direto da agenda: nome e telefone bastam.
    let pacienteId = corpo.paciente_id
    if (!pacienteId && corpo.paciente_novo && typeof corpo.paciente_novo === 'object') pacienteId = (await inserir(q, s, 'pacientes', lerPaciente(corpo.paciente_novo as Corpo, true))).id
    const v = lerCampos(CAMPOS, { encaixe: false, teleconsulta: false, ...corpo, paciente_id: pacienteId }, true)
    await conferirEncaixe(q, s, v.encaixe)
    const duracao = await duracaoDe(q, s, String(v.profissional_id), v.procedimento_id as string | null ?? null)
    if (!v.fim) v.fim = new Date(new Date(String(v.inicio)).getTime() + duracao * 60_000).toISOString()
    const esperaId = corpo.lista_espera_id ? uuid(corpo.lista_espera_id, 'Lista de espera') : null
    const a = await inserir<Agendamento>(q, s, 'agendamentos', { ...v, origem: esperaId ? 'espera' : 'recepcao' })
    await prepararVideo(q, s, a)
    if (esperaId) await alterar(q, s, 'lista_espera', esperaId, { situacao: 'agendado', agendamento_id: a.id })
    return { id: a.id, versao: a.versao, paciente_id: a.paciente_id, aviso: await avisoDeGrade(q, s, a) }
  })
}
const versaoCerta = (a: { versao: number }, v: unknown) => { if (Number(v) !== a.versao) throw new ClinicaError('O agendamento mudou enquanto você olhava. Atualize e tente de novo.', 409, 'VERSAO') }
export async function alterarAgendamento(b: Banco, s: Sessao, id: string, corpo: Corpo) {
  return b.em(s, async q => {
    const a = await ler<Agendamento>(q, s, 'agendamentos', uuid(id), true)
    versaoCerta(a, corpo.versao)
    const { status, motivo, ...resto } = corpo
    const v = lerCampos(Object.fromEntries(Object.entries(CAMPOS).filter(([k]) => k !== 'paciente_id')), resto, false)
    if (status !== undefined) {
      const para = String(status) as StatusAgenda
      if (!podeMudarStatus(a.status, para)) throw new ClinicaError('O agendamento não pode ir para esta situação.', 409, 'SITUACAO')
      v.status = para
      if (para === 'cancelado') v.motivo_cancelamento = String(motivo ?? '').trim().slice(0, 300) || null
      if (para === 'faltou' && a.inicio > new Date()) throw new ClinicaError('Só dá para marcar falta depois do horário.', 409, 'SITUACAO')
    } else if (!['agendado', 'confirmado', 'chegou'].includes(a.status)) throw new ClinicaError('Este agendamento já foi encerrado.', 409, 'SITUACAO')
    await conferirEncaixe(q, s, v.encaixe)
    if (v.inicio && !v.fim) v.fim = new Date(new Date(String(v.inicio)).getTime() + (a.fim.getTime() - a.inicio.getTime())).toISOString()
    const novo = { ...a, ...v } as Agendamento
    if (new Date(novo.fim) <= new Date(novo.inicio)) throw new ClinicaError('O fim precisa ser depois do início.')
    if (v.procedimento_id || v.profissional_id) await duracaoDe(q, s, novo.profissional_id, novo.procedimento_id)
    // Horário novo: o lembrete volta a valer e a confirmação do paciente era para o horário antigo.
    if (v.inicio && new Date(String(v.inicio)).getTime() !== a.inicio.getTime()) { v.lembrete_em = null; v.lembrete_erro = null; if (a.status === 'confirmado' && !v.status) v.status = 'agendado' }
    const r = await alterar<Agendamento>(q, s, 'agendamentos', id, v)
    if (v.teleconsulta || v.profissional_id) await prepararVideo(q, s, r)
    return { id, versao: r.versao, status: r.status, aviso: v.inicio ? await avisoDeGrade(q, s, r) : null }
  })
}

/** O profissional começa o atendimento: cria o registro (com o procedimento marcado para cobrar) e abre o prontuário. */
export async function iniciarAtendimento(b: Banco, s: Sessao, agendamentoId: string) {
  const profissional = exigirProfissional(s)
  return b.em(s, async q => {
    const a = await ler<Agendamento & { paciente_convenio_id: string | null }>(q, s, 'agendamentos', uuid(agendamentoId), true)
    const [aberto] = await q<{ id: string }>(`SELECT id FROM clinica.atendimentos WHERE empresa_id = $1 AND agendamento_id = $2 AND status <> 'cancelado'`, [s.empresaId, a.id])
    if (aberto) return { id: aberto.id, paciente_id: a.paciente_id }
    if (a.profissional_id !== profissional) throw new ClinicaError('Este agendamento é de outro profissional.', 403, 'SEM_ACESSO')
    if (!['agendado', 'confirmado', 'chegou'].includes(a.status)) throw new ClinicaError('Este agendamento já foi encerrado.', 409, 'SITUACAO')
    if (a.teleconsulta) {
      const [c] = await q<{ id: string }>(`SELECT id FROM clinica.consentimentos WHERE empresa_id = $1 AND paciente_id = $2 AND tipo = 'teleconsulta' AND revogado_em IS NULL ORDER BY aceito_em DESC LIMIT 1`, [s.empresaId, a.paciente_id])
      if (!c) throw new ClinicaError('Registre o consentimento do paciente para teleconsulta (ficha do paciente › Cadastro) antes de começar.', 409, 'SEM_CONSENTIMENTO')
      await q('UPDATE clinica.teleconsultas SET consentimento_id = $3, iniciada_em = now() WHERE empresa_id = $1 AND agendamento_id = $2 AND iniciada_em IS NULL', [s.empresaId, a.id, c.id])
    }
    const at = await inserir(q, s, 'atendimentos', { agendamento_id: a.id, paciente_id: a.paciente_id, profissional_id: profissional })
    if (a.procedimento_id) await incluirItem(q, s, at.id, { procedimento_id: a.procedimento_id, paciente_convenio_id: a.paciente_convenio_id })
    await q(`UPDATE clinica.agendamentos SET status = 'em_atendimento' WHERE empresa_id = $1 AND id = $2`, [s.empresaId, a.id])
    await registrarAcesso(q, s, a.paciente_id, 'abriu', 'atendimento', at.id)
    return { id: at.id, paciente_id: a.paciente_id }
  })
}
/** Item do atendimento com o preço de hoje: do convênio, do profissional ou da tabela da clínica. */
export async function incluirItem(q: Consulta, s: Sessao, atendimentoId: string, o: { procedimento_id: string; paciente_convenio_id?: string | null; quantidade?: number; valor?: number | null; desconto?: number; cobranca?: 'particular' | 'pacote' | 'cortesia' | 'convenio' }) {
  const [p] = await q<{ nome: string; preco: number; convenio: number | null; tem_convenio: boolean }>(`SELECT p.nome, coalesce(pp.preco, p.preco) AS preco, pv.valor AS convenio, pc.id IS NOT NULL AS tem_convenio FROM clinica.atendimentos at
      JOIN clinica.procedimentos p ON p.empresa_id = at.empresa_id AND p.id = $3
      LEFT JOIN clinica.profissional_procedimentos pp ON pp.empresa_id = at.empresa_id AND pp.profissional_id = at.profissional_id AND pp.procedimento_id = p.id AND pp.ativo
      LEFT JOIN clinica.paciente_convenios pc ON pc.empresa_id = at.empresa_id AND pc.id = $4 AND pc.paciente_id = at.paciente_id
      LEFT JOIN clinica.procedimento_precos pv ON pv.empresa_id = at.empresa_id AND pv.convenio_id = pc.convenio_id AND pv.procedimento_id = p.id AND pv.ativo
    WHERE at.empresa_id = $1 AND at.id = $2`, [s.empresaId, atendimentoId, o.procedimento_id, o.paciente_convenio_id ?? null])
  if (!p) throw new ClinicaError('Procedimento não encontrado.', 404, 'NAO_ENCONTRADO')
  const cobranca = o.cobranca ?? (o.paciente_convenio_id ? 'convenio' : 'particular')
  if (cobranca === 'convenio' && !p.tem_convenio) throw new ClinicaError('Escolha o convênio do paciente.')
  // Marcado pelo convênio, mas sem preço combinado: entra com valor zero e a guia pede o cadastro do preço.
  const valor = cobranca === 'convenio' ? p.convenio ?? 0 : cobranca === 'cortesia' || cobranca === 'pacote' ? 0 : o.valor ?? p.preco
  const quantidade = o.quantidade ?? 1, desconto = cobranca === 'particular' ? o.desconto ?? 0 : 0
  if (desconto > quantidade * valor) throw new ClinicaError('O desconto é maior que o valor.')
  return inserir(q, s, 'atendimento_itens', { atendimento_id: atendimentoId, procedimento_id: o.procedimento_id, descricao: p.nome, quantidade, valor_unitario: valor, desconto, cobranca })
}
export async function finalizarAtendimento(b: Banco, s: Sessao, id: string) {
  const profissional = exigirProfissional(s)
  return b.em(s, async q => {
    const at = await ler<{ id: string; status: string; profissional_id: string; paciente_id: string; agendamento_id: string | null }>(q, s, 'atendimentos', uuid(id), true)
    if (at.profissional_id !== profissional) throw new ClinicaError('Este atendimento é de outro profissional.', 403, 'SEM_ACESSO')
    if (at.status !== 'em_andamento') throw new ClinicaError('Este atendimento já foi encerrado.', 409, 'SITUACAO')
    const [r] = await q<{ n: number }>(`SELECT ((SELECT count(*) FROM clinica.evolucoes WHERE empresa_id = $1 AND atendimento_id = $2 AND assinada_em IS NULL) + (SELECT count(*) FROM clinica.fichas WHERE empresa_id = $1 AND atendimento_id = $2 AND assinada_em IS NULL)
      + (SELECT count(*) FROM clinica.documentos WHERE empresa_id = $1 AND atendimento_id = $2 AND assinada_em IS NULL) + (SELECT count(*) FROM clinica.prescricoes WHERE empresa_id = $1 AND atendimento_id = $2 AND assinada_em IS NULL))::int AS n`, [s.empresaId, id])
    if (r.n) throw new ClinicaError(`Assine os rascunhos antes de finalizar (${r.n} sem assinatura).`, 409, 'SEM_ASSINATURA')
    await q(`UPDATE clinica.atendimentos SET status = 'finalizado', finalizado_em = now() WHERE empresa_id = $1 AND id = $2`, [s.empresaId, id])
    if (at.agendamento_id) {
      await q(`UPDATE clinica.agendamentos SET status = 'concluido' WHERE empresa_id = $1 AND id = $2`, [s.empresaId, at.agendamento_id])
      await q('UPDATE clinica.teleconsultas SET encerrada_em = now() WHERE empresa_id = $1 AND agendamento_id = $2 AND iniciada_em IS NOT NULL', [s.empresaId, at.agendamento_id])
    }
    return { id, status: 'finalizado' }
  })
}

export async function listarEspera(b: Banco, s: Sessao) {
  return b.em(s, async q => ({ itens: await q(`SELECT e.*, coalesce(p.nome_social, p.nome) AS paciente, p.telefone FROM clinica.lista_espera e JOIN clinica.pacientes p ON p.empresa_id = e.empresa_id AND p.id = e.paciente_id WHERE e.empresa_id = $1 AND e.situacao IN ('aguardando', 'avisado') ORDER BY e.criado_em LIMIT 500`, [s.empresaId]) }))
}
