// Prontuário: evoluções, fichas, documentos e prescrições. Rascunho pode mudar; assinado, só adendo (o banco garante).
// Cada abertura e cada gravação entra no registro de acessos, na mesma transação.
import { createHash } from 'node:crypto'
import { conferirRespostas, diaLocal, idade, mostrarCpf, preencherModelo, TIPOS_DOCUMENTO, type CampoFicha } from '../../shared/regras'
import { lerCampos, texto, uuid, type Campos, type Corpo } from '../core/campos'
import { ClinicaError, exigirProfissional, exigirProntuario, type Banco, type Consulta, type Sessao } from '../core/db'
import { alterar, inserir, ler, naoAchei, registrarAcesso } from '../core/registro'

const EVOLUCAO: Campos = { queixa: texto('Queixa', 5000), historia: texto('História', 20000), exame_fisico: texto('Exame físico', 20000), hipotese: texto('Hipótese', 5000), conduta: texto('Conduta', 20000) }
const DOCUMENTO: Campos = { tipo: { tipo: 'opcao', rotulo: 'Tipo', valores: Object.keys(TIPOS_DOCUMENTO), obrigatorio: true }, titulo: texto('Título', 160, true), conteudo: texto('Texto', 20000, true) }
const PRESCRICAO: Campos = { tipo: { tipo: 'opcao', rotulo: 'Tipo', valores: ['simples', 'antimicrobiano', 'controle_especial'], obrigatorio: true }, orientacoes: texto('Orientações', 5000) }

export const REGISTROS = {
  evolucoes: { alvo: 'evolucao', colunas: ['queixa', 'historia', 'exame_fisico', 'hipotese', 'cid', 'conduta', 'adendo_de'] },
  fichas: { alvo: 'ficha', colunas: ['modelo_id', 'nome', 'campos', 'respostas'] },
  documentos: { alvo: 'documento', colunas: ['tipo', 'titulo', 'conteudo'] },
  prescricoes: { alvo: 'prescricao', colunas: ['tipo', 'itens', 'orientacoes'] },
} as const
export type TipoRegistro = keyof typeof REGISTROS
export const ehRegistro = (t: string): t is TipoRegistro => Object.hasOwn(REGISTROS, t)
type Linha = Record<string, unknown> & { id: string; paciente_id: string; atendimento_id: string | null; profissional_id: string; assinada_em: Date | null; hash: string | null }

/** Texto único do conteúdo (chaves em ordem), para o hash não depender de como o JSON foi escrito. */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`
  if (v && typeof v === 'object' && !(v instanceof Date)) return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => JSON.stringify(k) + ':' + canonico(x)).join(',')}}`
  return JSON.stringify(v ?? null)
}
export const hashDo = (tipo: TipoRegistro, r: Linha) => createHash('sha256').update(canonico({ tipo, id: r.id, paciente: r.paciente_id, atendimento: r.atendimento_id, profissional: r.profissional_id, ...Object.fromEntries(REGISTROS[tipo].colunas.map(c => [c, r[c]])) })).digest('hex')

function lerCid(v: unknown): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > 20) throw new ClinicaError('CID inválido.')
  return [...new Set(v.map(x => String(x).trim().toUpperCase()).filter(Boolean))].map(c => { if (!/^[A-Z]\d{2}(\.?[0-9A-Z]{1,2})?$/.test(c)) throw new ClinicaError(`CID "${c.slice(0, 10)}" inválido (ex.: J45 ou J45.0).`); return c })
}
function lerItens(v: unknown) {
  if (!Array.isArray(v) || !v.length || v.length > 30) throw new ClinicaError('A prescrição precisa de 1 a 30 medicamentos.')
  return v.map((x, i) => {
    const t = (k: string, max: number) => String((x as Corpo)?.[k] ?? '').trim().slice(0, max)
    const item = { medicamento: t('medicamento', 200), quantidade: t('quantidade', 100), posologia: t('posologia', 1000) }
    if (!item.medicamento || !item.posologia) throw new ClinicaError(`Preencha o medicamento e a posologia do item ${i + 1}.`)
    return item
  })
}
async function conteudo(q: Consulta, s: Sessao, tipo: TipoRegistro, corpo: Corpo, atual: Linha | null): Promise<Record<string, unknown>> {
  const criando = !atual
  if (tipo === 'evolucoes') {
    const v = lerCampos(EVOLUCAO, corpo, criando)
    if ('cid' in corpo) v.cid = lerCid(corpo.cid)
    return v
  }
  if (tipo === 'documentos') return lerCampos(DOCUMENTO, corpo, criando)
  if (tipo === 'prescricoes') return { ...lerCampos(PRESCRICAO, criando ? { tipo: 'simples', ...corpo } : corpo, criando), ...(criando || 'itens' in corpo ? { itens: JSON.stringify(lerItens(corpo.itens)) } : {}) }
  const base = atual ?? await (async () => {
    const m = await ler<{ id: string; nome: string; campos: CampoFicha[]; ativo: boolean }>(q, s, 'ficha_modelos', uuid(corpo.modelo_id, 'Modelo da ficha'))
    if (!m.ativo) throw new ClinicaError('Este modelo de ficha foi desativado.', 409)
    return { modelo_id: m.id, nome: m.nome, campos: m.campos }
  })()
  const r = conferirRespostas(base.campos as CampoFicha[], corpo.respostas ?? {}, false)
  if ('erro' in r) throw new ClinicaError(r.erro)
  return { ...(atual ? {} : { modelo_id: base.modelo_id, nome: base.nome, campos: JSON.stringify(base.campos) }), respostas: JSON.stringify(r.respostas) }
}

/** O paciente existe e, quando há atendimento, ele é deste paciente e deste profissional. */
async function conferirVinculo(q: Consulta, s: Sessao, pacienteId: string, atendimentoId: string | null, profissional: string) {
  await ler(q, s, 'pacientes', pacienteId)
  if (!atendimentoId) return
  const at = await ler<{ paciente_id: string; profissional_id: string; status: string }>(q, s, 'atendimentos', atendimentoId)
  if (at.paciente_id !== pacienteId || at.profissional_id !== profissional) throw new ClinicaError('O atendimento é de outro paciente ou profissional.', 409)
  if (at.status !== 'em_andamento') throw new ClinicaError('O atendimento já foi encerrado. Registre sem atendimento ou faça um adendo.', 409, 'SITUACAO')
}
export async function criarRegistro(b: Banco, s: Sessao, tipo: TipoRegistro, corpo: Corpo) {
  const profissional = exigirProfissional(s), paciente = uuid(corpo.paciente_id, 'Paciente'), atendimento = corpo.atendimento_id ? uuid(corpo.atendimento_id, 'Atendimento') : null
  return b.em(s, async q => {
    await conferirVinculo(q, s, paciente, atendimento, profissional)
    const v = await conteudo(q, s, tipo, corpo, null)
    if (tipo === 'evolucoes' && corpo.adendo_de) {
      const o = await ler<Linha>(q, s, 'evolucoes', uuid(corpo.adendo_de, 'Evolução'))
      if (o.paciente_id !== paciente || !o.assinada_em) throw new ClinicaError('O adendo é feito sobre uma evolução assinada deste paciente.', 409)
      v.adendo_de = o.id
    }
    const r = await inserir<Linha>(q, s, tipo, { paciente_id: paciente, atendimento_id: atendimento, profissional_id: profissional, ...v })
    await registrarAcesso(q, s, paciente, 'criou', REGISTROS[tipo].alvo, r.id)
    return r
  })
}
async function rascunhoMeu(q: Consulta, s: Sessao, tipo: TipoRegistro, id: string, profissional: string) {
  const r = await ler<Linha>(q, s, tipo, uuid(id), true)
  if (r.profissional_id !== profissional) throw new ClinicaError('Só quem escreveu pode alterar ou assinar este registro.', 403, 'SEM_ACESSO')
  if (r.assinada_em) throw new ClinicaError('Registro assinado não pode ser alterado. Faça um adendo.', 409, 'REGISTRO_ASSINADO')
  return r
}
export async function alterarRegistro(b: Banco, s: Sessao, tipo: TipoRegistro, id: string, corpo: Corpo) {
  const profissional = exigirProfissional(s)
  return b.em(s, async q => {
    const atual = await rascunhoMeu(q, s, tipo, id, profissional)
    const r = await alterar<Linha>(q, s, tipo, id, await conteudo(q, s, tipo, corpo, atual))
    await registrarAcesso(q, s, r.paciente_id, 'alterou', REGISTROS[tipo].alvo, id)
    return r
  })
}
export async function assinarRegistro(b: Banco, s: Sessao, tipo: TipoRegistro, id: string) {
  const profissional = exigirProfissional(s)
  return b.em(s, async q => {
    const r = await rascunhoMeu(q, s, tipo, id, profissional)
    if (tipo === 'evolucoes' && !['queixa', 'historia', 'exame_fisico', 'hipotese', 'conduta'].some(k => r[k])) throw new ClinicaError('A evolução está vazia.')
    if (tipo === 'fichas') { const c = conferirRespostas(r.campos as CampoFicha[], r.respostas, true); if ('erro' in c) throw new ClinicaError(c.erro) }
    const hash = hashDo(tipo, r)
    const [ok] = await q<Linha>(`UPDATE clinica.${tipo} SET assinada_em = now(), hash = $3 WHERE empresa_id = $1 AND id = $2 RETURNING *`, [s.empresaId, id, hash])
    await inserir(q, s, 'assinaturas', { alvo_tipo: REGISTROS[tipo].alvo, alvo_id: id, profissional_id: profissional, metodo: 'interna', hash })
    await registrarAcesso(q, s, r.paciente_id, 'assinou', REGISTROS[tipo].alvo, id)
    return ok
  })
}

export async function abrirProntuario(b: Banco, s: Sessao, pacienteId: string) {
  exigirProntuario(s)
  return b.em(s, async q => {
    const [paciente] = await q('SELECT id, numero, nome, nome_social, nascimento, sexo FROM clinica.pacientes WHERE empresa_id = $1 AND id = $2', [s.empresaId, uuid(pacienteId, 'Paciente')])
    if (!paciente) throw naoAchei()
    const p = [s.empresaId, pacienteId]
    // Rascunho só aparece para quem está escrevendo.
    const registros = async (t: TipoRegistro) => (await q<Linha>(`SELECT r.*, pr.nome AS profissional, concat_ws(' ', pr.conselho, pr.registro_uf, pr.registro) AS registro_profissional FROM clinica.${t} r JOIN clinica.profissionais pr ON pr.empresa_id = r.empresa_id AND pr.id = r.profissional_id
      WHERE r.empresa_id = $1 AND r.paciente_id = $2 AND (r.assinada_em IS NOT NULL OR r.profissional_id = $3) ORDER BY r.criado_em DESC LIMIT 500`, [...p, s.profissionalId])).map(r => ({ ...r, integro: r.hash ? hashDo(t, r) === r.hash : null }))
    const lista = (t: string, ordem: string, filtro = '') => q(`SELECT * FROM clinica.${t} WHERE empresa_id = $1 AND paciente_id = $2 ${filtro} ORDER BY ${ordem} LIMIT 300`, p)
    const r = {
      paciente, evolucoes: await registros('evolucoes'), fichas: await registros('fichas'), documentos: await registros('documentos'), prescricoes: await registros('prescricoes'),
      alergias: await lista('alergias', 'substancia', 'AND ativo'), medicamentos: await lista('medicamentos_em_uso', 'nome', 'AND ativo'), problemas: await lista('problemas', 'criado_em DESC', 'AND ativo'), medidas: await lista('medidas', 'medida_em DESC'),
      anexos: (await lista('anexos', 'criado_em DESC', 'AND ativo')).map(({ caminho: _c, ...a }) => a),
      atendimentos: await q(`SELECT a.id, a.status, a.iniciado_em, a.finalizado_em, a.profissional_id, pr.nome AS profissional FROM clinica.atendimentos a JOIN clinica.profissionais pr ON pr.empresa_id = a.empresa_id AND pr.id = a.profissional_id WHERE a.empresa_id = $1 AND a.paciente_id = $2 AND a.status <> 'cancelado' ORDER BY a.iniciado_em DESC LIMIT 200`, p),
    }
    await registrarAcesso(q, s, pacienteId, 'abriu', 'prontuario')
    return r
  })
}
/** O registro com o cabeçalho para imprimir. */
export async function paraImprimir(b: Banco, s: Sessao, tipo: TipoRegistro, id: string) {
  exigirProntuario(s)
  return b.em(s, async q => {
    const r = await ler<Linha>(q, s, tipo, uuid(id))
    if (!r.assinada_em && r.profissional_id !== s.profissionalId) throw naoAchei()
    const [c] = await q(`SELECT p.nome AS paciente, p.nome_social, p.cpf, p.nascimento, p.logradouro, p.numero_endereco, p.bairro, p.cidade AS cidade_paciente, p.uf AS uf_paciente, pr.nome AS profissional, pr.conselho, pr.registro, pr.registro_uf, pr.especialidade, pr.rqe,
        u.nome AS unidade, u.logradouro AS u_logradouro, u.numero AS u_numero, u.bairro AS u_bairro, u.cidade AS u_cidade, u.uf AS u_uf, u.telefone AS u_telefone, coalesce(u.fuso, 'America/Sao_Paulo') AS fuso
      FROM clinica.pacientes p JOIN clinica.profissionais pr ON pr.empresa_id = p.empresa_id AND pr.id = $3
      LEFT JOIN LATERAL (SELECT u.* FROM clinica.unidades u LEFT JOIN clinica.atendimentos at ON at.empresa_id = u.empresa_id AND at.id = $4 LEFT JOIN clinica.agendamentos ag ON ag.empresa_id = u.empresa_id AND ag.id = at.agendamento_id WHERE u.empresa_id = p.empresa_id ORDER BY (u.id = ag.unidade_id) DESC NULLS LAST, u.ativo DESC, u.criado_em LIMIT 1) u ON true
      WHERE p.empresa_id = $1 AND p.id = $2`, [s.empresaId, r.paciente_id, r.profissional_id, r.atendimento_id])
    await registrarAcesso(q, s, r.paciente_id, 'imprimiu', REGISTROS[tipo].alvo, id)
    return { tipo, registro: r, cabecalho: { empresa: s.empresa, ...c }, integro: r.hash ? hashDo(tipo, r) === r.hash : null }
  })
}
/** O texto de um modelo de documento com os dados do paciente. */
export async function documentoDoModelo(b: Banco, s: Sessao, modeloId: string, pacienteId: string) {
  exigirProfissional(s)
  return b.em(s, async q => {
    const m = await ler<{ id: string; tipo: string; nome: string; conteudo: string }>(q, s, 'documento_modelos', uuid(modeloId, 'Modelo'))
    const p = await ler<{ id: string; nome: string; nome_social: string | null; cpf: string | null; nascimento: string | null }>(q, s, 'pacientes', uuid(pacienteId, 'Paciente'))
    const hoje = diaLocal(new Date(), s.fuso), br = (d: string | null) => (d ? d.split('-').reverse().join('/') : '')
    return { tipo: m.tipo, titulo: m.nome, conteudo: preencherModelo(m.conteudo, { paciente: p.nome_social || p.nome, cpf: mostrarCpf(p.cpf), nascimento: br(p.nascimento), idade: idade(p.nascimento, hoje), data: br(hoje), profissional: s.nome, clinica: s.empresa }) }
  })
}
export async function verAcessos(b: Banco, s: Sessao, query: URLSearchParams) {
  if (s.papel !== 'gestor') throw new ClinicaError('Só um gestor da clínica pode ver os acessos.', 403, 'SEM_ACESSO')
  const paciente = query.get('paciente_id') ? uuid(query.get('paciente_id'), 'Paciente') : null
  return b.em(s, async q => {
    const itens = await q<{ criado_por: number | null }>(`SELECT a.id, a.criado_em, a.criado_por, a.acao, a.recurso, a.paciente_id, p.nome AS paciente FROM clinica.acessos_prontuario a JOIN clinica.pacientes p ON p.empresa_id = a.empresa_id AND p.id = a.paciente_id
      WHERE a.empresa_id = $1 AND ($2::uuid IS NULL OR a.paciente_id = $2) ORDER BY a.id DESC LIMIT 300`, [s.empresaId, paciente])
    return { itens }
  }).then(async r => {
    const nomes = new Map((await b.servico<{ id: number; nome: string }>('SELECT u.id, coalesce(u.full_name, u.email) AS nome FROM shared.usuarios u JOIN shared.usuarios_empresas ue ON ue.usuario_id = u.id WHERE ue.empresa_id = $1', [s.empresaId])).map(u => [u.id, u.nome]))
    return { itens: r.itens.map(i => ({ ...i, pessoa: i.criado_por ? nomes.get(i.criado_por) ?? 'Pessoa removida' : 'Sistema' })) }
  })
}
