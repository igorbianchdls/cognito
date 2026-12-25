// Configuração da clínica: primeiros passos, opções gerais, equipe e o que vem dos outros produtos (serviços e
// vendedores do ERP, modelos do WhatsApp do CRM).
import { chamar } from '@/products/crm/server/integracoes/erp'
import { PAPEIS, type Papel } from '../../shared/regras'
import { lerCampos, texto, type Corpo } from './campos'
import { ClinicaError, exigirGestor, type Banco, type Sessao } from './db'
import { inserir } from './registro'

/** O que toda tela precisa ao abrir. */
export async function inicio(b: Banco, s: Sessao) {
  return b.em(s, async q => {
    const lista = (t: string, cols: string) => q(`SELECT ${cols} FROM clinica.${t} WHERE empresa_id = $1 AND ativo ORDER BY nome`, [s.empresaId])
    const [config] = await q('SELECT duracao_padrao_min, permite_encaixe FROM clinica.configuracoes WHERE empresa_id = $1', [s.empresaId])
    return {
      eu: { nome: s.nome, papel: s.papel, prontuario: s.prontuario, profissional_id: s.profissionalId, admin: s.admin, somente_leitura: s.somenteLeitura }, empresa: s.empresa, fuso: s.fuso, configurada: Boolean(config), config: config ?? { duracao_padrao_min: 30, permite_encaixe: true },
      unidades: await lista('unidades', 'id, nome, fuso'), salas: await lista('salas', 'id, nome, unidade_id'), profissionais: await lista('profissionais', 'id, nome, cor, especialidade, link_video IS NOT NULL AS video'),
      procedimentos: await lista('procedimentos', 'id, nome, tipo, duracao_min, preco'), convenios: await lista('convenios', 'id, nome'),
      vinculos: await q('SELECT profissional_id, procedimento_id, duracao_min FROM clinica.profissional_procedimentos WHERE empresa_id = $1 AND ativo', [s.empresaId]),
    }
  })
}
/** Primeiro uso: a unidade, a configuração e, se a pessoa atende, o cadastro dela com acesso ao prontuário. */
export async function comecar(b: Banco, s: Sessao, corpo: Corpo) {
  exigirGestor(s)
  const v = lerCampos({ unidade: texto('Nome da unidade', 120, true), conselho: { tipo: 'opcao', rotulo: 'Conselho', valores: ['CRM', 'CRO', 'CRP', 'CRN', 'CREFITO', 'COREN', 'CRFa', 'CRBM', 'CREF', 'CRESS', 'OUTRO'] }, registro: texto('Registro', 20), especialidade: texto('Especialidade', 80) }, corpo, true)
  return b.em(s, async q => {
    if (!(await q('INSERT INTO clinica.configuracoes (empresa_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING empresa_id', [s.empresaId])).length) throw new ClinicaError('A clínica já foi configurada.', 409)
    const u = await inserir(q, s, 'unidades', { nome: v.unidade, fuso: s.fuso })
    if (corpo.atendo === true) {
      await q(`INSERT INTO clinica.membros (empresa_id, usuario_id, papel, acesso_prontuario, alterado_por) VALUES ($1, $2, 'gestor', true, $2) ON CONFLICT (empresa_id, usuario_id) DO UPDATE SET acesso_prontuario = true, alterado_por = excluded.alterado_por`, [s.empresaId, s.usuarioId])
      const p = await inserir(q, s, 'profissionais', { nome: s.nome, usuario_id: s.usuarioId, conselho: v.conselho ?? null, registro: v.registro ?? null, especialidade: v.especialidade ?? null })
      for (let d = 1; d <= 5; d++) for (const [i, f] of [['08:00', '12:00'], ['13:00', '18:00']]) await inserir(q, s, 'horarios', { profissional_id: p.id, unidade_id: u.id, dia_semana: d, inicio: i, fim: f })
    }
    return { ok: true }
  })
}
export async function lerConfiguracao(b: Banco, s: Sessao) {
  exigirGestor(s)
  const config = await b.em(s, async q => (await q('SELECT * FROM clinica.configuracoes WHERE empresa_id = $1', [s.empresaId]))[0] ?? null)
  const modelos = await b.servico(`SELECT id, name, body, variables FROM crm.wa_templates WHERE workspace_id = $1 AND status::text = 'aprovado' ORDER BY name`, [s.orgId])
  return { config, modelos }
}
export async function salvarConfiguracao(b: Banco, s: Sessao, corpo: Corpo) {
  exigirGestor(s)
  const v = lerCampos({ duracao_padrao_min: { tipo: 'inteiro', rotulo: 'Duração padrão', min: 5, max: 480, obrigatorio: true }, permite_encaixe: { tipo: 'sim_nao', rotulo: 'Encaixe', obrigatorio: true }, lembrete_ativo: { tipo: 'sim_nao', rotulo: 'Lembrete', obrigatorio: true },
    lembrete_horas: { tipo: 'inteiro', rotulo: 'Horas antes', min: 1, max: 168, obrigatorio: true }, lembrete_modelo_id: { tipo: 'uuid', rotulo: 'Modelo' }, descricao_venda: { ...texto('Texto da venda', 120, true) } }, corpo, false)
  if (v.lembrete_modelo_id && !(await b.servico(`SELECT 1 FROM crm.wa_templates WHERE id = $1 AND workspace_id = $2 AND status::text = 'aprovado'`, [v.lembrete_modelo_id, s.orgId])).length) throw new ClinicaError('Escolha um modelo de WhatsApp aprovado.')
  const k = Object.keys(v)
  if (!k.length) throw new ClinicaError('Nada para alterar.')
  return b.em(s, async q => {
    const [r] = await q<{ lembrete_ativo: boolean; lembrete_modelo_id: string | null }>(`INSERT INTO clinica.configuracoes (empresa_id, ${k.join(', ')}) VALUES ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')}) ON CONFLICT (empresa_id) DO UPDATE SET ${k.map(x => `${x} = excluded.${x}`).join(', ')} RETURNING *`, [s.empresaId, ...k.map(x => v[x])])
    if (r.lembrete_ativo && !r.lembrete_modelo_id) throw new ClinicaError('Escolha o modelo do WhatsApp para ligar os lembretes.')
    return r
  })
}

export async function listarEquipe(b: Banco, s: Sessao) {
  exigirGestor(s)
  return { itens: await b.servico(`SELECT u.id AS usuario_id, coalesce(u.full_name, u.email) AS nome, u.email, ue.role, coalesce(m.papel, CASE WHEN ue.role IN ('owner', 'admin') THEN 'gestor' END) AS papel, coalesce(m.acesso_prontuario, false) AS acesso_prontuario, coalesce(m.ativo, ue.role IN ('owner', 'admin')) AS ativo, p.nome AS profissional
    FROM shared.usuarios_empresas ue JOIN shared.usuarios u ON u.id = ue.usuario_id LEFT JOIN clinica.membros m ON m.empresa_id = ue.empresa_id AND m.usuario_id = u.id LEFT JOIN clinica.profissionais p ON p.empresa_id = ue.empresa_id AND p.usuario_id = u.id AND p.ativo
    WHERE ue.empresa_id = $1 AND ue.status = 'active' ORDER BY nome`, [s.empresaId]) }
}
export async function salvarMembro(b: Banco, s: Sessao, corpo: Corpo) {
  exigirGestor(s)
  const v = lerCampos({ usuario_id: { tipo: 'id', rotulo: 'Pessoa', obrigatorio: true }, papel: { tipo: 'opcao', rotulo: 'Papel', valores: Object.keys(PAPEIS), obrigatorio: true }, acesso_prontuario: { tipo: 'sim_nao', rotulo: 'Prontuário', obrigatorio: true }, ativo: { tipo: 'sim_nao', rotulo: 'Ativo', obrigatorio: true } }, { ativo: true, ...corpo }, true) as { usuario_id: number; papel: Papel; acesso_prontuario: boolean; ativo: boolean }
  if (v.papel === 'recepcao' && v.acesso_prontuario) throw new ClinicaError('A recepção não pode ter acesso ao prontuário.')
  if (!(await b.servico(`SELECT 1 FROM shared.usuarios_empresas WHERE empresa_id = $1 AND usuario_id = $2 AND status = 'active'`, [s.empresaId, v.usuario_id])).length) throw new ClinicaError('Esta pessoa não faz parte da empresa.', 404)
  if (v.usuario_id === s.usuarioId && !s.admin && (v.papel !== 'gestor' || !v.ativo)) throw new ClinicaError('Peça a outro gestor para mudar o seu próprio papel.', 409)
  return b.em(s, async q => (await q('INSERT INTO clinica.membros (empresa_id, usuario_id, papel, acesso_prontuario, ativo, alterado_por) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (empresa_id, usuario_id) DO UPDATE SET papel = excluded.papel, acesso_prontuario = excluded.acesso_prontuario, ativo = excluded.ativo, alterado_por = excluded.alterado_por RETURNING id, usuario_id, papel, acesso_prontuario, ativo',
    [s.empresaId, v.usuario_id, v.papel, v.acesso_prontuario, v.ativo, s.usuarioId]))[0])
}

/** Serviços e vendedores do ERP, para ligar aos procedimentos e profissionais. */
export async function opcoesDoErp(b: Banco, s: Sessao) {
  exigirGestor(s)
  return {
    servicos: await b.servico(`SELECT id, nome FROM erp.servicos WHERE empresa_id = $1 AND excluido_em IS NULL AND ativo ORDER BY nome LIMIT 1000`, [s.empresaId]),
    vendedores: await b.servico(`SELECT e.id, e.nome FROM erp.entidades e WHERE e.empresa_id = $1 AND e.excluido_em IS NULL AND e.ativo AND e.eh_vendedor ORDER BY e.nome LIMIT 1000`, [s.empresaId]),
  }
}
/** Um serviço neutro no ERP ("Serviços de saúde") para todos os procedimentos que ainda não têm serviço. */
export async function ligarServicoPadrao(b: Banco, s: Sessao) {
  exigirGestor(s)
  const [c] = await b.em(s, q => q<{ d: string }>('SELECT descricao_venda AS d FROM clinica.configuracoes WHERE empresa_id = $1', [s.empresaId]))
  const nome = c?.d ?? 'Serviços de saúde'
  let [sv] = await b.servico<{ id: number }>(`SELECT id FROM erp.servicos WHERE empresa_id = $1 AND lower(nome) = lower($2) AND excluido_em IS NULL AND ativo ORDER BY id LIMIT 1`, [s.empresaId, nome])
  if (!sv) {
    const r = await chamar({ userId: s.clerkUserId, orgId: s.orgId }, 'servicos.criar', {}, { values: { nome, preco: 0, status: 'ativo' } }, `clinica-servico-padrao-${s.empresaId}-${Date.now()}`)
    sv = { id: Number(r?.record?.id) }
    if (!sv.id) throw new ClinicaError('O ERP não devolveu o serviço criado.', 502, 'ERP')
  }
  const ligados = await b.em(s, q => q('UPDATE clinica.procedimentos SET servico_id = $2 WHERE empresa_id = $1 AND servico_id IS NULL RETURNING id', [s.empresaId, sv.id]))
  return { servico_id: sv.id, ligados: ligados.length }
}
