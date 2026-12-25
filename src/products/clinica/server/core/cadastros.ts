// Os cadastros simples da clínica (listar, criar, alterar, desativar), descritos numa tabela só. Nada se apaga:
// "excluir" é ativo = false.
import { cpfValido, conferirCampos } from '../../shared/regras'
import { ativo, ENDERECO, lerCampos, ref, texto, uf, uuid, type Campos, type Corpo } from './campos'
import { ClinicaError, exigirGestor, exigirProntuario, type Banco, type Consulta, type Sessao } from './db'
import { alterar, inserir, ler, registrarAcesso } from './registro'

type Cadastro = {
  tabela: string; campos: Campos; ordem: string
  /** Quem grava: gestor (padrão), equipe (qualquer papel) ou prontuario (também para ler; cada gravação fica registrada). */
  grava?: 'gestor' | 'equipe' | 'prontuario'
  /** Colunas que filtram a lista (?coluna=valor). */
  filtros?: string[]
  /** Campos que não mudam depois de criados. */
  fixos?: string[]
  conferir?: (v: Record<string, unknown>, q: Consulta, s: Sessao, id?: string) => Promise<void> | void
}
const minutos = (rotulo: string, obrigatorio = false) => ({ tipo: 'inteiro' as const, rotulo, min: 5, max: 480, obrigatorio })
const valor = (rotulo: string, obrigatorio = false) => ({ tipo: 'numero' as const, rotulo, min: 0, max: 9_999_999, obrigatorio })
const paciente = ref('Paciente', true)
const tuss = { tipo: 'digitos' as const, rotulo: 'Código TUSS', tamanhos: [8] }
const conferirCpf = (v: Record<string, unknown>) => { if (v.cpf && !cpfValido(String(v.cpf))) throw new ClinicaError('CPF inválido.') }

export const CADASTROS: Record<string, Cadastro> = {
  unidades: { tabela: 'unidades', ordem: 'nome', campos: { nome: texto('Nome', 120, true), telefone: texto('Telefone', 30), cnes: { tipo: 'digitos', rotulo: 'CNES', tamanhos: [7] }, ...ENDERECO, numero: texto('Número', 20),
    fuso: { tipo: 'opcao', rotulo: 'Fuso', obrigatorio: true, valores: ['America/Sao_Paulo', 'America/Manaus', 'America/Cuiaba', 'America/Campo_Grande', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Bahia', 'America/Porto_Velho', 'America/Rio_Branco', 'America/Noronha'] }, ativo } },
  salas: { tabela: 'salas', ordem: 'nome', filtros: ['unidade_id'], campos: { unidade_id: ref('Unidade', true), nome: texto('Nome', 80, true), ativo } },
  profissionais: { tabela: 'profissionais', ordem: 'nome', campos: { nome: texto('Nome', 120, true), usuario_id: { tipo: 'id', rotulo: 'Pessoa da equipe' },
    conselho: { tipo: 'opcao', rotulo: 'Conselho', valores: ['CRM', 'CRO', 'CRP', 'CRN', 'CREFITO', 'COREN', 'CRFa', 'CRBM', 'CREF', 'CRESS', 'OUTRO'] }, registro: texto('Registro', 20), registro_uf: { ...uf, rotulo: 'UF do conselho' }, especialidade: texto('Especialidade', 80), rqe: texto('RQE', 20),
    cbo: { tipo: 'digitos', rotulo: 'CBO', tamanhos: [6] }, cor: { tipo: 'texto', rotulo: 'Cor', max: 7, formato: /^#[0-9a-f]{6}$/i, obrigatorio: true }, vendedor_id: { tipo: 'id', rotulo: 'Vendedor do ERP' },
    link_video: { tipo: 'texto', rotulo: 'Link da sala de vídeo', max: 500, formato: /^https:\/\/\S+$/ }, ativo },
    // Só entra quem é da equipe da clínica nesta empresa: ligar a conta de alguém de fora daria a ele a assinatura.
    conferir: async (v, q, s) => { if (v.usuario_id && !(await q('SELECT 1 FROM clinica.membros WHERE empresa_id = $1 AND usuario_id = $2 AND ativo', [s.empresaId, v.usuario_id])).length) throw new ClinicaError('Inclua a pessoa na equipe da clínica antes de ligá-la ao profissional.') } },
  procedimentos: { tabela: 'procedimentos', ordem: 'nome', campos: { nome: texto('Nome', 160, true), tipo: { tipo: 'opcao', rotulo: 'Tipo', valores: ['consulta', 'retorno', 'exame', 'procedimento', 'sessao'], obrigatorio: true }, duracao_min: minutos('Duração', true), preco: valor('Preço', true),
    preparo: texto('Preparo', 2000), retorno_dias: { tipo: 'inteiro', rotulo: 'Prazo de retorno', min: 0, max: 365 }, codigo_tuss: tuss, servico_id: { tipo: 'id', rotulo: 'Serviço do ERP' }, agenda_online: { tipo: 'sim_nao', rotulo: 'Agendamento online', obrigatorio: true }, ativo } },
  'profissional-procedimentos': { tabela: 'profissional_procedimentos', ordem: 'criado_em', filtros: ['profissional_id', 'procedimento_id'], fixos: ['profissional_id', 'procedimento_id'],
    campos: { profissional_id: ref('Profissional', true), procedimento_id: ref('Procedimento', true), duracao_min: minutos('Duração'), preco: valor('Preço'), ativo } },
  horarios: { tabela: 'horarios', ordem: 'dia_semana, inicio', filtros: ['profissional_id'], campos: { profissional_id: ref('Profissional', true), unidade_id: ref('Unidade', true), sala_id: ref('Sala'), dia_semana: { tipo: 'inteiro', rotulo: 'Dia da semana', min: 0, max: 6, obrigatorio: true },
    inicio: { tipo: 'hora', rotulo: 'Início', obrigatorio: true }, fim: { tipo: 'hora', rotulo: 'Fim', obrigatorio: true }, vale_de: { tipo: 'data', rotulo: 'Vale de' }, vale_ate: { tipo: 'data', rotulo: 'Vale até' }, ativo },
    conferir: v => { if (String(v.fim).slice(0, 5) <= String(v.inicio).slice(0, 5)) throw new ClinicaError('O fim precisa ser depois do início.') } },
  bloqueios: { tabela: 'bloqueios', ordem: 'inicio DESC', grava: 'equipe', filtros: ['profissional_id', 'sala_id'], campos: { profissional_id: ref('Profissional'), sala_id: ref('Sala'), inicio: { tipo: 'instante', rotulo: 'Início', obrigatorio: true }, fim: { tipo: 'instante', rotulo: 'Fim', obrigatorio: true }, motivo: texto('Motivo', 200), ativo },
    conferir: v => { if (new Date(v.fim as string) <= new Date(v.inicio as string)) throw new ClinicaError('O fim precisa ser depois do início.'); if (!v.profissional_id && !v.sala_id) throw new ClinicaError('Escolha o profissional ou a sala do bloqueio.') } },
  'lista-espera': { tabela: 'lista_espera', ordem: 'criado_em', grava: 'equipe', filtros: ['situacao', 'paciente_id'], campos: { paciente_id: paciente, profissional_id: ref('Profissional'), procedimento_id: ref('Procedimento'), periodo: { tipo: 'opcao', rotulo: 'Período', valores: ['qualquer', 'manha', 'tarde', 'noite'], obrigatorio: true }, observacoes: texto('Observações', 500),
    situacao: { tipo: 'opcao', rotulo: 'Situação', valores: ['aguardando', 'avisado', 'agendado', 'desistiu'], obrigatorio: true }, agendamento_id: ref('Agendamento') } },
  responsaveis: { tabela: 'paciente_responsaveis', ordem: 'nome', grava: 'equipe', filtros: ['paciente_id'], fixos: ['paciente_id'], conferir: conferirCpf,
    campos: { paciente_id: paciente, nome: texto('Nome', 160, true), parentesco: texto('Parentesco', 40), cpf: { tipo: 'digitos', rotulo: 'CPF', tamanhos: [11] }, telefone: { tipo: 'telefone', rotulo: 'Telefone' }, email: { tipo: 'texto', rotulo: 'E-mail', max: 200, formato: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }, financeiro: { tipo: 'sim_nao', rotulo: 'Responsável financeiro', obrigatorio: true }, ativo } },
  alergias: { tabela: 'alergias', ordem: 'substancia', grava: 'prontuario', filtros: ['paciente_id'], fixos: ['paciente_id'], campos: { paciente_id: paciente, substancia: texto('Substância', 160, true), reacao: texto('Reação', 500), gravidade: { tipo: 'opcao', rotulo: 'Gravidade', valores: ['leve', 'moderada', 'grave', 'desconhecida'], obrigatorio: true }, ativo } },
  medicamentos: { tabela: 'medicamentos_em_uso', ordem: 'nome', grava: 'prontuario', filtros: ['paciente_id'], fixos: ['paciente_id'], campos: { paciente_id: paciente, nome: texto('Medicamento', 200, true), posologia: texto('Posologia', 500), desde: { tipo: 'data', rotulo: 'Desde' }, ate: { tipo: 'data', rotulo: 'Até' }, ativo } },
  problemas: { tabela: 'problemas', ordem: 'criado_em DESC', grava: 'prontuario', filtros: ['paciente_id'], fixos: ['paciente_id'], campos: { paciente_id: paciente, cid: { tipo: 'texto', rotulo: 'CID', max: 7, formato: /^[A-Z][0-9]{2}(\.?[0-9A-Z]{1,2})?$/, maiusculas: true }, descricao: texto('Descrição', 300, true), desde: { tipo: 'data', rotulo: 'Desde' }, ativo } },
  medidas: { tabela: 'medidas', ordem: 'medida_em DESC', grava: 'prontuario', filtros: ['paciente_id'], fixos: ['paciente_id', 'atendimento_id'], campos: { paciente_id: paciente, atendimento_id: ref('Atendimento'), peso_kg: { tipo: 'numero', rotulo: 'Peso', min: 0.2, max: 699 }, altura_cm: { tipo: 'numero', rotulo: 'Altura (cm)', min: 11, max: 279 },
    pressao_sistolica: { tipo: 'inteiro', rotulo: 'Pressão sistólica', min: 30, max: 350 }, pressao_diastolica: { tipo: 'inteiro', rotulo: 'Pressão diastólica', min: 10, max: 250 }, freq_cardiaca: { tipo: 'inteiro', rotulo: 'Frequência cardíaca', min: 10, max: 350 }, freq_respiratoria: { tipo: 'inteiro', rotulo: 'Frequência respiratória', min: 1, max: 150 },
    temperatura: { tipo: 'numero', rotulo: 'Temperatura', min: 25, max: 46 }, saturacao: { tipo: 'inteiro', rotulo: 'Saturação', min: 20, max: 100 }, glicemia: { tipo: 'inteiro', rotulo: 'Glicemia', min: 5, max: 1500 } } },
  'ficha-modelos': { tabela: 'ficha_modelos', ordem: 'nome', campos: { nome: texto('Nome', 120, true), especialidade: texto('Especialidade', 80), ativo } },
  'documento-modelos': { tabela: 'documento_modelos', ordem: 'nome', campos: { tipo: { tipo: 'opcao', rotulo: 'Tipo', valores: ['atestado', 'declaracao', 'pedido_exame', 'encaminhamento', 'laudo', 'termo', 'orientacao'], obrigatorio: true }, nome: texto('Nome', 120, true), conteudo: texto('Texto', 20000, true), ativo } },
  'paginas-agendamento': { tabela: 'paginas_agendamento', ordem: 'criado_em', campos: { slug: { tipo: 'texto', rotulo: 'Endereço', max: 60, formato: /^[a-z0-9]([a-z0-9-]{1,58}[a-z0-9])$/, obrigatorio: true }, unidade_id: ref('Unidade', true), titulo: texto('Título', 120, true), descricao: texto('Descrição', 1000),
    antecedencia_min_horas: { tipo: 'inteiro', rotulo: 'Antecedência mínima', min: 0, max: 720, obrigatorio: true }, antecedencia_max_dias: { tipo: 'inteiro', rotulo: 'Antecedência máxima', min: 1, max: 180, obrigatorio: true }, ativo } },
  convenios: { tabela: 'convenios', ordem: 'nome', campos: { nome: texto('Nome', 120, true), registro_ans: { tipo: 'digitos', rotulo: 'Registro ANS', tamanhos: [6] }, codigo_prestador: texto('Código do prestador', 14), prazo_pagamento_dias: { tipo: 'inteiro', rotulo: 'Prazo de pagamento', min: 0, max: 365 }, ativo } },
  'convenio-planos': { tabela: 'convenio_planos', ordem: 'nome', filtros: ['convenio_id'], fixos: ['convenio_id'], campos: { convenio_id: ref('Convênio', true), nome: texto('Nome', 120, true), ativo } },
  'paciente-convenios': { tabela: 'paciente_convenios', ordem: 'criado_em', grava: 'equipe', filtros: ['paciente_id'], fixos: ['paciente_id'], campos: { paciente_id: paciente, convenio_id: ref('Convênio', true), plano_id: ref('Plano'), carteirinha: texto('Carteirinha', 20, true), validade: { tipo: 'data', rotulo: 'Validade' }, ativo } },
  'procedimento-precos': { tabela: 'procedimento_precos', ordem: 'criado_em', filtros: ['convenio_id', 'procedimento_id'], fixos: ['convenio_id', 'procedimento_id'], campos: { convenio_id: ref('Convênio', true), procedimento_id: ref('Procedimento', true), codigo_tuss: tuss, valor: valor('Valor', true), exige_autorizacao: { tipo: 'sim_nao', rotulo: 'Exige autorização', obrigatorio: true }, ativo } },
}
const PADRAO: Record<string, unknown> = { ativo: true, agenda_online: false, financeiro: false, exige_autorizacao: false, cor: '#2563eb', fuso: 'America/Sao_Paulo', periodo: 'qualquer', situacao: 'aguardando', gravidade: 'desconhecida', antecedencia_min_horas: 4, antecedencia_max_dias: 45 }

const achar = (nome: string) => { const c = Object.hasOwn(CADASTROS, nome) ? CADASTROS[nome] : undefined; if (!c) throw new ClinicaError('Página não encontrada.', 404, 'NAO_ENCONTRADO'); return c }
export const temCadastro = (nome: string) => Object.hasOwn(CADASTROS, nome)
function podeGravar(c: Cadastro, s: Sessao) {
  if (c.grava === 'prontuario') exigirProntuario(s)
  else if (c.grava !== 'equipe') exigirGestor(s)
}
export async function listarCadastro(b: Banco, s: Sessao, nome: string, query: URLSearchParams) {
  const c = achar(nome), params: unknown[] = [s.empresaId], onde = ['empresa_id = $1']
  if (c.grava === 'prontuario') { exigirProntuario(s); uuid(query.get('paciente_id'), 'Paciente') }
  for (const f of c.filtros ?? []) { const v = query.get(f); if (v) { params.push(c.campos[f].tipo === 'uuid' ? uuid(v, c.campos[f].rotulo) : v); onde.push(`${f} = $${params.length}`) } }
  if ('ativo' in c.campos && query.get('inativos') !== '1') onde.push('ativo')
  return b.em(s, async q => {
    const itens = await q(`SELECT * FROM clinica.${c.tabela} WHERE ${onde.join(' AND ')} ORDER BY ${c.ordem} LIMIT 1000`, params)
    if (c.grava === 'prontuario') await registrarAcesso(q, s, String(query.get('paciente_id')), 'abriu', nome)
    return { itens }
  })
}
export async function gravarCadastro(b: Banco, s: Sessao, nome: string, corpo: Corpo, id?: string) {
  const c = achar(nome)
  podeGravar(c, s)
  const entrada = id ? { ...corpo } : { ...Object.fromEntries(Object.entries(PADRAO).filter(([k]) => k in c.campos)), ...corpo }
  if (id) for (const f of c.fixos ?? []) delete entrada[f]
  const v = lerCampos(c.campos, entrada, !id)
  if (c.tabela === 'ficha_modelos' && ('campos' in corpo || !id)) {
    const r = conferirCampos(corpo.campos)
    if ('erro' in r) throw new ClinicaError(r.erro)
    v.campos = JSON.stringify(r.campos)
  }
  return b.em(s, async q => {
    await c.conferir?.(id ? { ...(await ler(q, s, c.tabela, id)), ...v } : v, q, s, id)
    const r = id ? await alterar(q, s, c.tabela, id, v) : await inserir(q, s, c.tabela, v)
    if (c.grava === 'prontuario') await registrarAcesso(q, s, String((r as Record<string, unknown>).paciente_id), id ? 'alterou' : 'criou', nome, r.id)
    return r
  })
}
