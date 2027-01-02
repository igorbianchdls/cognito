// Banco da Clínica. Toda consulta às tabelas da clínica roda numa transação com o papel clinica_runtime e o contexto da
// pessoa (empresa, usuário e se vê o prontuário): as regras de acesso do banco conferem cada linha, então um filtro
// esquecido no código não mostra dados de outra empresa nem o prontuário para quem não pode.
import { Pool, types } from 'pg'
import { buildPostgresPoolConfig, watchPool } from '@/lib/postgres'
import type { Papel } from '../../shared/regras'

export class ClinicaError extends Error {
  constructor(message: string, readonly status = 400, readonly codigo = 'INVALIDO') { super(message) }
}
export type Consulta = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>
export type Contexto = { empresaId: number; usuarioId: number | null; prontuario: boolean }
export type Sessao = Contexto & {
  usuarioId: number; clerkUserId: string; orgId: string; empresa: string; nome: string; papel: Papel
  /** O cadastro de profissional ligado a esta pessoa (quem assina). */
  profissionalId: string | null
  somenteLeitura: boolean; admin: boolean; fuso: string
}
export type Banco = { servico: Consulta; em: <T>(c: Contexto, fn: (q: Consulta) => Promise<T>) => Promise<T> }

// Datas sem hora ficam como texto (o driver as leria no fuso do servidor); numeric e bigint viram número.
const LER: Record<number, (v: string) => unknown> = { 20: Number, 1700: Number, 1082: v => v }
const tipos = { getTypeParser: ((oid: number, formato?: 'text') => LER[oid] ?? types.getTypeParser(oid, formato)) as typeof types.getTypeParser }

export function criarBanco(getPool: () => InstanceType<typeof Pool>): Banco {
  return {
    servico: async (sql, params = []) => (await getPool().query(sql, params)).rows,
    async em(c, fn) {
      const client = await getPool().connect()
      try {
        await client.query('BEGIN')
        await client.query(`SELECT set_config('app.clinica_empresa_id', $1, true), set_config('app.clinica_usuario_id', $2, true),
          set_config('app.clinica_prontuario', $3, true), set_config('role', 'clinica_runtime', true)`, [String(c.empresaId), c.usuarioId ? String(c.usuarioId) : '', c.prontuario ? 'sim' : ''])
        const r = await fn(async (sql, params = []) => (await client.query(sql, params)).rows)
        await client.query('COMMIT')
        return r
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw traduzir(e)
      } finally { client.release() }
    },
  }
}

const MENSAGENS: Record<string, [string, number, string]> = {
  agenda_profissional_livre: ['O profissional já tem um agendamento neste horário. Marque como encaixe para continuar.', 409, 'HORARIO_OCUPADO'],
  agenda_sala_livre: ['A sala já está ocupada neste horário. Escolha outra ou marque como encaixe.', 409, 'HORARIO_OCUPADO'],
  agenda_bloqueada: ['A agenda está bloqueada neste horário.', 409, 'HORARIO_BLOQUEADO'],
  pacientes_cpf: ['Já existe um paciente com este CPF.', 409, 'CPF_REPETIDO'],
  profissionais_usuario: ['Esta pessoa já está ligada a outro profissional.', 409, 'REPETIDO'],
  responsavel_financeiro: ['O paciente já tem um responsável financeiro.', 409, 'REPETIDO'],
  atendimentos_agendamento: ['Este agendamento já tem um atendimento.', 409, 'REPETIDO'],
  paginas_agendamento_slug_key: ['Este endereço já está em uso. Escolha outro.', 409, 'REPETIDO'],
  guia_itens_unico: ['Este item já está em outra guia.', 409, 'REPETIDO'],
}
/** Erro do banco → mensagem para a pessoa. Nada do conteúdo da linha vai para a mensagem nem para o registro. */
export function traduzir(e: unknown): unknown {
  if (e instanceof ClinicaError || !e || typeof e !== 'object' || !('code' in e)) return e
  const { code, constraint, message } = e as { code: string; constraint?: string; message: string }
  const m = constraint ? MENSAGENS[constraint] : undefined
  if (m) return new ClinicaError(...m)
  if (constraint === 'registro_assinado' || constraint === 'pacote_sessao') return new ClinicaError(message, 409, constraint.toUpperCase())
  if (code === '23505') return new ClinicaError('Já existe um registro igual.', 409, 'REPETIDO')
  if (code === '23503') return new ClinicaError('Um dos registros escolhidos não existe mais. Atualize a tela.', 400, 'REFERENCIA')
  if (code === '23514' || code === '23502' || code.startsWith('22')) return new ClinicaError('Um dos campos tem um valor inválido.', 400, 'VALOR_INVALIDO')
  if (code === '42501') return new ClinicaError('Seu acesso não permite esta ação.', 403, 'SEM_ACESSO')
  return e
}

let pool: InstanceType<typeof Pool> | undefined
export const banco = criarBanco(() => {
  if (!process.env.SUPABASE_DB_URL) throw new ClinicaError('Banco de dados indisponível.', 503, 'BANCO')
  pool ??= watchPool(new Pool({ ...buildPostgresPoolConfig(process.env.SUPABASE_DB_URL), max: 3, connectionTimeoutMillis: 8000, types: tipos }))
  return pool
})
/** Só para testes: fecha as conexões. */
export async function fecharBanco() { await pool?.end(); pool = undefined }

/** A pessoa na clínica da empresa ativa. Dono e administrador entram como gestores, sem prontuário, até serem marcados. */
export async function sessaoClinica(b: Banco, clerkUserId: string, orgId: string): Promise<Sessao> {
  const [r] = await b.servico<{ empresa_id: number; empresa: string; fuso: string; usuario_id: number; nome: string | null; role: string; papel: Papel | null; prontuario: boolean | null; ativo: boolean | null; profissional_id: string | null }>(`
    SELECT e.id AS empresa_id, e.name AS empresa, e.fuso_horario AS fuso, u.id AS usuario_id, coalesce(u.full_name, u.email) AS nome, ue.role,
      m.papel, m.acesso_prontuario AS prontuario, m.ativo, p.id AS profissional_id
    FROM shared.usuarios u
    JOIN shared.usuarios_empresas ue ON ue.usuario_id = u.id AND ue.status = 'active' AND NOT coalesce(ue.suspenso_localmente, false)
    JOIN shared.empresas e ON e.id = ue.empresa_id AND e.status = 'active'
    LEFT JOIN clinica.membros m ON m.empresa_id = e.id AND m.usuario_id = u.id
    LEFT JOIN clinica.profissionais p ON p.empresa_id = e.id AND p.usuario_id = u.id AND p.ativo
    WHERE u.clerk_user_id = $1 AND u.status = 'active' AND e.clerk_organization_id = $2`, [clerkUserId, orgId])
  if (!r) throw new ClinicaError('Você não tem acesso a esta empresa.', 403, 'SEM_ACESSO')
  const admin = r.role === 'owner' || r.role === 'admin'
  if (!r.ativo && !admin) throw new ClinicaError('Você ainda não tem acesso à clínica. Peça a um gestor para incluir você na equipe.', 403, 'SEM_CLINICA')
  return {
    empresaId: r.empresa_id, empresa: r.empresa, fuso: r.fuso || 'America/Sao_Paulo', usuarioId: r.usuario_id, nome: r.nome ?? 'Pessoa', clerkUserId, orgId,
    papel: r.ativo && r.papel ? r.papel : 'gestor', prontuario: Boolean(r.ativo && r.prontuario), profissionalId: r.profissional_id, somenteLeitura: r.role === 'viewer', admin,
  }
}
export const exigirGestor = (s: Sessao) => { if (s.papel !== 'gestor') throw new ClinicaError('Só um gestor da clínica pode fazer isso.', 403, 'SEM_ACESSO') }
export const exigirProntuario = (s: Sessao) => { if (!s.prontuario) throw new ClinicaError('Seu acesso não inclui o prontuário.', 403, 'SEM_PRONTUARIO') }
/** Quem registra e assina: tem o prontuário e está ligado a um profissional ativo. */
export function exigirProfissional(s: Sessao): string {
  exigirProntuario(s)
  if (!s.profissionalId) throw new ClinicaError('Para registrar no prontuário, sua conta precisa estar ligada a um profissional (Clínica › Configurações › Profissionais).', 403, 'SEM_PROFISSIONAL')
  return s.profissionalId
}
