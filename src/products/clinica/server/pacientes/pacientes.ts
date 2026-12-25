// Pacientes: busca, ficha administrativa, consentimentos. Nada clínico passa por aqui.
import { cpfValido, digitos } from '../../shared/regras'
import { ENDERECO, lerCampos, texto, uuid, type Campos, type Corpo } from '../core/campos'
import { ClinicaError, type Banco, type Consulta, type Sessao } from '../core/db'
import { alterar, inserir, ler, naoAchei } from '../core/registro'

export const CAMPOS_PACIENTE: Campos = {
  nome: texto('Nome', 160, true), nome_social: texto('Nome social', 160), nascimento: { tipo: 'data', rotulo: 'Nascimento' }, sexo: { tipo: 'opcao', rotulo: 'Sexo', valores: ['feminino', 'masculino', 'intersexo'] }, genero: texto('Gênero', 60),
  cpf: { tipo: 'digitos', rotulo: 'CPF', tamanhos: [11] }, rg: texto('RG', 30), cns: { tipo: 'digitos', rotulo: 'Cartão SUS', tamanhos: [15] }, nome_mae: texto('Nome da mãe', 160),
  telefone: { tipo: 'telefone', rotulo: 'Telefone' }, telefone2: { tipo: 'telefone', rotulo: 'Telefone 2' }, email: { tipo: 'texto', rotulo: 'E-mail', max: 200, formato: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ },
  ...ENDERECO, numero_endereco: texto('Número', 20), profissao: texto('Profissão', 80), como_conheceu: texto('Como conheceu', 80), observacoes: texto('Observações', 2000),
  aceita_mensagens: { tipo: 'sim_nao', rotulo: 'Aceita mensagens', obrigatorio: true }, ativo: { tipo: 'sim_nao', rotulo: 'Ativo', obrigatorio: true },
}
export function lerPaciente(corpo: Corpo, criando: boolean) {
  const v = lerCampos(CAMPOS_PACIENTE, criando ? { aceita_mensagens: false, ativo: true, ...corpo } : corpo, criando)
  if (v.cpf && !cpfValido(String(v.cpf))) throw new ClinicaError('CPF inválido.')
  if (v.nascimento && String(v.nascimento) > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) throw new ClinicaError('A data de nascimento está no futuro.')
  return v
}
/** Prováveis repetidos: mesmo telefone ou mesmo nome e nascimento (só avisa; o CPF repetido o banco recusa). */
async function parecidos(q: Consulta, s: Sessao, v: Record<string, unknown>) {
  return q<{ id: string; nome: string; numero: number }>(`SELECT id, nome, numero FROM clinica.pacientes WHERE empresa_id = $1 AND ativo
    AND ((lower(nome) = lower($2) AND ($3::date IS NULL OR nascimento IS NULL OR nascimento = $3::date)) OR ($4::text IS NOT NULL AND telefone = $4 AND nascimento = $3::date)) LIMIT 5`, [s.empresaId, v.nome, v.nascimento ?? null, v.telefone ?? null])
}
export async function listarPacientes(b: Banco, s: Sessao, query: URLSearchParams) {
  const busca = (query.get('busca') ?? '').trim().slice(0, 100), pagina = Math.max(1, Math.min(10000, Number(query.get('pagina')) || 1)), limite = Math.min(100, Math.max(1, Number(query.get('limite')) || 50))
  const d = digitos(busca), numero = /^\d{1,7}$/.test(busca) ? Number(busca) : null
  return b.em(s, async q => {
    const rows = await q<Record<string, unknown> & { total: number }>(`SELECT id, numero, nome, nome_social, nascimento, cpf, telefone, email, ativo, count(*) OVER ()::int AS total,
        (SELECT max(a.inicio) FROM clinica.agendamentos a WHERE a.empresa_id = p.empresa_id AND a.paciente_id = p.id AND a.status = 'concluido') AS ultima,
        (SELECT min(a.inicio) FROM clinica.agendamentos a WHERE a.empresa_id = p.empresa_id AND a.paciente_id = p.id AND a.inicio > now() AND a.status IN ('agendado', 'confirmado')) AS proxima
      FROM clinica.pacientes p WHERE empresa_id = $1 AND ($2 OR ativo)
        AND ($3 = '' OR strpos(lower(nome), lower($3)) > 0 OR strpos(lower(coalesce(nome_social, '')), lower($3)) > 0 OR ($4 <> '' AND length($4) >= 4 AND (cpf LIKE $4 || '%' OR telefone LIKE '%' || $4 || '%')) OR numero = $5)
      ORDER BY lower(nome), id LIMIT $6 OFFSET $7`, [s.empresaId, query.get('inativos') === '1', busca, d, numero, limite, (pagina - 1) * limite])
    return { itens: rows.map(({ total: _t, ...r }) => r), total: rows[0]?.total ?? 0, pagina, limite }
  })
}
export async function criarPaciente(b: Banco, s: Sessao, corpo: Corpo) {
  const v = lerPaciente(corpo, true)
  return b.em(s, async q => {
    if (corpo.confirmar_repetido !== true) {
      const iguais = await parecidos(q, s, v)
      if (iguais.length) throw new ClinicaError(`Já existe um paciente parecido: ${iguais.map(p => `${p.nome} (nº ${p.numero})`).join(', ')}. Confira antes de criar outro.`, 409, 'PARECIDO')
    }
    return inserir(q, s, 'pacientes', v)
  })
}
export async function alterarPaciente(b: Banco, s: Sessao, id: string, corpo: Corpo) {
  const v = lerPaciente(corpo, false)
  return b.em(s, q => alterar(q, s, 'pacientes', uuid(id, 'Paciente'), v))
}
export async function lerFicha(b: Banco, s: Sessao, id: string) {
  uuid(id, 'Paciente')
  return b.em(s, async q => {
    const [paciente] = await q('SELECT * FROM clinica.pacientes WHERE empresa_id = $1 AND id = $2', [s.empresaId, id])
    if (!paciente) throw naoAchei()
    const p = [s.empresaId, id]
    const responsaveis = await q('SELECT * FROM clinica.paciente_responsaveis WHERE empresa_id = $1 AND paciente_id = $2 AND ativo ORDER BY nome', p)
    const convenios = await q(`SELECT pc.*, c.nome AS convenio, pl.nome AS plano FROM clinica.paciente_convenios pc JOIN clinica.convenios c ON c.empresa_id = pc.empresa_id AND c.id = pc.convenio_id
      LEFT JOIN clinica.convenio_planos pl ON pl.empresa_id = pc.empresa_id AND pl.id = pc.plano_id WHERE pc.empresa_id = $1 AND pc.paciente_id = $2 AND pc.ativo ORDER BY pc.criado_em`, p)
    const consentimentos = await q('SELECT id, tipo, versao, aceito_por, origem, aceito_em, revogado_em FROM clinica.consentimentos WHERE empresa_id = $1 AND paciente_id = $2 ORDER BY aceito_em DESC', p)
    const agendamentos = await q(`SELECT a.id, a.inicio, a.fim, a.status, a.teleconsulta, pr.nome AS profissional, pc.nome AS procedimento FROM clinica.agendamentos a JOIN clinica.profissionais pr ON pr.empresa_id = a.empresa_id AND pr.id = a.profissional_id
      LEFT JOIN clinica.procedimentos pc ON pc.empresa_id = a.empresa_id AND pc.id = a.procedimento_id WHERE a.empresa_id = $1 AND a.paciente_id = $2 ORDER BY a.inicio DESC LIMIT 100`, p)
    return { paciente, responsaveis, convenios, consentimentos, agendamentos }
  })
}
export const TEXTOS_CONSENTIMENTO: Record<string, string> = {
  dados: 'Autorizo a clínica a registrar e tratar meus dados pessoais e de saúde para o meu atendimento, pelo prazo que a lei exige para a guarda do prontuário.',
  mensagens: 'Aceito receber mensagens da clínica sobre meus agendamentos.',
  teleconsulta: 'Concordo com o atendimento a distância, por vídeo. Fui informado de que ele tem limites, de que o profissional pode pedir uma consulta presencial e de que posso interromper a qualquer momento.',
}
export async function registrarConsentimento(b: Banco, s: Sessao, pacienteId: string, corpo: Corpo) {
  const v = lerCampos({ tipo: { tipo: 'opcao', rotulo: 'Tipo', valores: ['dados', 'tratamento', 'imagem', 'teleconsulta', 'mensagens'], obrigatorio: true }, texto: texto('Texto', 20000), aceito_por: texto('Aceito por', 160, true) }, corpo, true)
  v.texto = v.texto || TEXTOS_CONSENTIMENTO[String(v.tipo)]
  if (!v.texto) throw new ClinicaError('Escreva o texto do termo que a pessoa aceitou.')
  return b.em(s, async q => {
    const id = uuid(pacienteId, 'Paciente')
    const r = await inserir(q, s, 'consentimentos', { paciente_id: id, ...v })
    if (v.tipo === 'mensagens') await alterar(q, s, 'pacientes', id, { aceita_mensagens: true })
    return r
  })
}
export async function revogarConsentimento(b: Banco, s: Sessao, id: string) {
  return b.em(s, async q => {
    const c = await ler<{ id: string; paciente_id: string; tipo: string; revogado_em: Date | null }>(q, s, 'consentimentos', uuid(id), true)
    if (c.revogado_em) throw new ClinicaError('Este consentimento já foi revogado.', 409)
    if (c.tipo === 'mensagens') await alterar(q, s, 'pacientes', c.paciente_id, { aceita_mensagens: false })
    const [r] = await q('UPDATE clinica.consentimentos SET revogado_em = now() WHERE empresa_id = $1 AND id = $2 RETURNING id, revogado_em', [s.empresaId, id])
    return r
  })
}
