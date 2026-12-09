// Operações do CRM de relatórios. Formato e ajudantes em ../api/operacao.ts; a lista completa em ../api/operacoes.ts.
import { z } from 'zod'
import { period, report } from './reports'
import { type OperacaoCrm, op, dia, comoPessoa } from '../api/operacao'

export const OPERACOES_RELATORIOS: OperacaoCrm[] = [
  op({ id: 'relatorio', ferramenta: 'crm_relatorio', grupo: 'Relatórios', titulo: 'Relatório do CRM', metodo: 'GET', caminho: '/relatorio', escopo: 'leitura',
    descricao: 'Números do período: atendimento (conversas, 1ª resposta, avaliações, por responsável), vendas por origem do lead, funil de negócios (ganhos, perdidos, conversão, motivos de perda), atividades concluídas, automações/IA e disparos.',
    entrada: () => z.object({ de: dia('Início').optional(), ate: dia('Fim').optional() }).strict(),
    executar: x => comoPessoa(x, async q => {
      const per = period(x.e.de, x.e.ate)
      const base = await report(q, x.p.orgId, per)
      const motivos = await q<{ motivo: string; n: number; valor: string | null }>(`SELECT coalesce(nullif(d.lost_reason, ''), 'Sem motivo') AS motivo, count(*)::int AS n, sum(d.value)::text AS valor
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND s.kind = 'perdido' AND d.closed_at BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 2 DESC`, [x.p.orgId, per.from, per.to])
      const ativ = await q<{ kind: string; n: number }>(`SELECT kind, count(*)::int AS n FROM crm.tasks WHERE workspace_id = $1 AND done_at BETWEEN $2 AND $3 GROUP BY kind ORDER BY 2 DESC`, [x.p.orgId, per.from, per.to])
      return { ...base, motivos_de_perda: motivos.map(m => ({ motivo: m.motivo, negocios: m.n, valor: Number(m.valor ?? 0) })),
        atividades_concluidas: Object.fromEntries(ativ.map(a => [a.kind, a.n])), link: `${x.origem}/crm/relatorios` }
    }) }),
]
