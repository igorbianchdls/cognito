// Inclusão e alteração de uma linha com os campos já conferidos, e o registro de acesso ao prontuário.
import { ClinicaError, type Consulta, type Sessao } from './db'

const nome = (n: string) => { if (!/^[a-z][a-z0-9_]*$/.test(n)) throw new Error(`nome ${n}`); return n }
export async function inserir<T = Record<string, unknown> & { id: string }>(q: Consulta, s: { empresaId: number }, tabela: string, v: Record<string, unknown>): Promise<T> {
  const k = Object.keys(v)
  const [r] = await q<T>(`INSERT INTO clinica.${nome(tabela)} (empresa_id${k.map(x => ', ' + nome(x)).join('')}) VALUES ($1${k.map((_, i) => `, $${i + 2}`).join('')}) RETURNING *`, [s.empresaId, ...k.map(x => v[x])])
  return r
}
export async function alterar<T = Record<string, unknown> & { id: string }>(q: Consulta, s: { empresaId: number }, tabela: string, id: string, v: Record<string, unknown>): Promise<T> {
  const k = Object.keys(v)
  if (!k.length) throw new ClinicaError('Nada para alterar.')
  const [r] = await q<T>(`UPDATE clinica.${nome(tabela)} SET ${k.map((x, i) => `${nome(x)} = $${i + 3}`).join(', ')} WHERE empresa_id = $1 AND id = $2 RETURNING *`, [s.empresaId, id, ...k.map(x => v[x])])
  if (!r) throw naoAchei()
  return r
}
export async function ler<T = Record<string, unknown> & { id: string }>(q: Consulta, s: { empresaId: number }, tabela: string, id: string, travar = false): Promise<T> {
  const [r] = await q<T>(`SELECT * FROM clinica.${nome(tabela)} WHERE empresa_id = $1 AND id = $2${travar ? ' FOR UPDATE' : ''}`, [s.empresaId, id])
  if (!r) throw naoAchei()
  return r
}
export const naoAchei = () => new ClinicaError('Registro não encontrado.', 404, 'NAO_ENCONTRADO')

export type Acao = 'abriu' | 'criou' | 'alterou' | 'assinou' | 'baixou' | 'imprimiu'
export const registrarAcesso = (q: Consulta, s: Sessao, pacienteId: string, acao: Acao, recurso: string, recursoId?: string) =>
  q('INSERT INTO clinica.acessos_prontuario (empresa_id, paciente_id, acao, recurso, recurso_id) VALUES ($1, $2, $3, $4, $5)', [s.empresaId, pacienteId, acao, recurso, recursoId ?? null])
