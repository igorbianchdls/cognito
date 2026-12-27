// Operações das Automações na API v1 (/api/crm/v1), no CLI e no conector: as mesmas regras das operações do CRM (rodam
// como a pessoa; as regras de acesso do banco decidem o que ela vê). Os nomes das ferramentas continuam crm_… para não
// quebrar quem já usa o conector.
import { z } from 'zod'
import type { Query } from '@/products/crm/server/core/db'
import type { OperacaoCrm } from '@/products/crm/server/api/operacoes'

type Exec<E> = Omit<Parameters<OperacaoCrm['executar']>[0], 'e'> & { e: E }
function op<S extends z.AnyZodObject>(o: Omit<OperacaoCrm, 'entrada' | 'executar'> & { entrada: () => S; executar: (x: Exec<z.infer<S>>) => Promise<unknown> }): OperacaoCrm {
  return o as unknown as OperacaoCrm
}
const comoPessoa = <T>(x: Exec<unknown>, fn: (q: Query) => Promise<T>) => x.d.db.asPerson(x.p, fn)
const limite = (max = 200, padrao = 50) => z.number().int().min(1).max(max).default(padrao).describe(`Quantos trazer (até ${max}).`)
const semVazios = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length))) as Partial<T>

export const OPERACOES_AUTOMACOES: OperacaoCrm[] = [
  op({ id: 'disparos.listar', ferramenta: 'crm_listar_disparos', grupo: 'Automações', titulo: 'Disparos', metodo: 'GET', caminho: '/disparos', escopo: 'leitura',
    descricao: 'Disparos em massa (WhatsApp com modelo aprovado ou e-mail): situação, segmento, enviados, falhas e ignorados.', entrada: () => z.object({ limite: limite(100, 20) }).strict(),
    executar: x => comoPessoa(x, async q => ({ disparos: (await q<{ id: string; name: string; kind: string; status: string; segment: string | null; scheduled_at: string | null; started_at: string | null; total: number; sent: number; failed: number; skipped: number; error: string | null }>(
      `SELECT b.id, b.name, b.kind, b.status, s.name AS segment, b.scheduled_at, b.started_at, b.total, b.sent, b.failed, b.skipped, b.error FROM crm.broadcasts b LEFT JOIN crm.segments s ON s.id = b.segment_id
       WHERE b.workspace_id = $1 ORDER BY b.created_at DESC LIMIT ${x.e.limite}`, [x.p.orgId])).map(b => semVazios({ id: b.id, nome: b.name, tipo: b.kind === 'email' ? 'e-mail' : 'WhatsApp', situacao: b.status, segmento: b.segment,
      agendado_para: b.scheduled_at, iniciado_em: b.started_at, no_segmento: b.total, enviados: b.sent, falhas: b.failed, ignorados: b.skipped, erro: b.error })), link: `${x.origem}/automacoes/whatsapp` })) }),

  op({ id: 'automacoes.listar', ferramenta: 'crm_listar_automacoes', grupo: 'Automações', titulo: 'Automações', metodo: 'GET', caminho: '/automacoes', escopo: 'leitura',
    descricao: 'Automações (fluxos estilo ManyChat): situação, gatilhos e quantas vezes rodaram nos últimos 30 dias.', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ automacoes: (await q<{ id: string; name: string; status: string; published_at: string | null; triggers: string[] | null; runs: number; done: number }>(
      `SELECT f.id, f.name, f.status, f.published_at, (SELECT array_agg(t.kind::text ORDER BY t.kind) FROM crm.triggers t WHERE t.flow_id = f.id AND t.active) AS triggers,
         (SELECT count(*) FROM crm.flow_events e WHERE e.flow_id = f.id AND e.kind = 'iniciou' AND e.created_at > now() - interval '30 days')::int AS runs,
         (SELECT count(*) FROM crm.flow_events e WHERE e.flow_id = f.id AND e.kind = 'concluiu' AND e.created_at > now() - interval '30 days')::int AS done
       FROM crm.flows f WHERE f.workspace_id = $1 ORDER BY f.updated_at DESC`, [x.p.orgId])).map(f => semVazios({ id: f.id, nome: f.name, situacao: f.status, publicada_em: f.published_at, gatilhos: f.triggers ?? [],
      execucoes_30d: f.runs, concluidas_30d: f.done, link: `${x.origem}/automacoes/jornadas/${f.id}` })) })) }),
]
