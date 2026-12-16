// Onde ficam a escolha de cada pessoa e o mínimo da empresa sobre as prévias da IA (regras em shared/confirmacoes.ts).
import { pluginQuery } from '../shared/database'
import { classificarGravacao, normalizarPiso, normalizarPreferencia, precisaPrevia, type PisoEmpresa, type PreferenciaPessoa } from '../shared/confirmacoes'

export async function lerConfirmacoes(empresaId: number, userId: number | string): Promise<{ pessoa: PreferenciaPessoa; piso: PisoEmpresa; salva: boolean }> {
  const [pessoa, empresa] = await Promise.all([
    pluginQuery<{ nivel: string; areas: unknown }>('SELECT nivel, areas FROM plugin.confirmacoes_usuario WHERE empresa_id=$1 AND user_id=$2', [empresaId, userId]),
    pluginQuery<{ piso: unknown }>('SELECT piso FROM plugin.confirmacoes_empresa WHERE empresa_id=$1', [empresaId]),
  ])
  return { pessoa: normalizarPreferencia(pessoa[0] ?? null), piso: normalizarPiso(empresa[0]?.piso), salva: Boolean(pessoa[0]) }
}

export async function salvarPreferencia(empresaId: number, userId: number | string, valor: PreferenciaPessoa) {
  const v = normalizarPreferencia(valor)
  await pluginQuery(`INSERT INTO plugin.confirmacoes_usuario(empresa_id,user_id,nivel,areas) VALUES($1,$2,$3,$4::jsonb)
    ON CONFLICT(empresa_id,user_id) DO UPDATE SET nivel=EXCLUDED.nivel,areas=EXCLUDED.areas,updated_at=now()`, [empresaId, userId, v.nivel, JSON.stringify(v.areas)])
}

export async function salvarPiso(empresaId: number, userId: number | string, piso: PisoEmpresa) {
  await pluginQuery(`INSERT INTO plugin.confirmacoes_empresa(empresa_id,piso,updated_by) VALUES($1,$2::jsonb,$3)
    ON CONFLICT(empresa_id) DO UPDATE SET piso=EXCLUDED.piso,updated_by=EXCLUDED.updated_by,updated_at=now()`, [empresaId, JSON.stringify(normalizarPiso(piso)), userId])
}

/** Se a gravação pedida pelo chat precisa de prévia para esta pessoa nesta empresa. Na dúvida (banco fora), pede. */
export async function gravacaoPrecisaPrevia(empresaId: number, userId: number | string, ferramenta: string, tipo?: string | null): Promise<boolean> {
  const classe = classificarGravacao(ferramenta, tipo)
  if (!classe) return true
  try {
    const { pessoa, piso } = await lerConfirmacoes(empresaId, userId)
    return precisaPrevia(classe, pessoa, piso)
  } catch { return true }
}

/** As últimas gravações confirmadas pelo chat desta pessoa nesta empresa (para a tela de configurações). */
export async function ultimasAcoesDaIa(empresaId: number, userId: number | string) {
  const rows = await pluginQuery<{ tipo: string; registro_id: string | null; quando: string; integracao: string }>(
    `SELECT proposal->>'tipo' AS tipo, record_id AS registro_id, coalesce(decided_at,created_at) AS quando, integration AS integracao
       FROM plugin.drafts WHERE domain='erp' AND empresa_id=$1 AND user_id=$2 AND status='saved'
      ORDER BY coalesce(decided_at,created_at) DESC LIMIT 8`, [empresaId, userId])
  return rows.map(r => ({ ...r, quando: new Date(r.quando).toISOString() }))
}
