// Ferramentas do Analytics no conector do Claude/ChatGPT: uma para cada operação de
// src/products/analytics/server/operacoes.ts, a mesma lista da API v1 e do CLI. Aqui só a ponte: empresa, site,
// confirmação nas escritas de impacto e os erros no formato do conector. A lógica fica toda nas operações.
import { z } from 'zod'
import { PluginError } from '../../../shared/contracts'
import { entradaCompleta, executarOperacao } from '@/products/analytics/server/api'
import { OPERACOES, type Operacao } from '@/products/analytics/server/operacoes'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { company, tool, type WorkspaceTool } from '../../workspace/context'

const CODIGO: Record<number, string> = { 400: 'INVALID_INPUT', 401: 'ACCESS_DENIED', 403: 'ACCESS_DENIED', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'RATE_LIMITED', 504: 'TIMEOUT' }

function ferramenta(op: Operacao): WorkspaceTool {
  const extra = { empresa_id: company(), ...(op.impacto ? { confirmado: z.boolean().optional().describe('true somente depois que a pessoa viu a prévia e confirmou.') } : {}) }
  const schema = entradaCompleta(op).extend(extra).strict()
  return tool({
    name: op.ferramenta, title: op.titulo, write: op.escopo === 'escrita', destructive: op.metodo === 'DELETE',
    description: op.descricao + (op.porSite ? ' Use site_id de analytics_listar_sites.' : '') + (op.impacto ? ' Pede confirmação: mostre a prévia à pessoa e chame de novo com confirmado: true.' : ''),
    schema,
    run: async (input, ctx) => {
      const { empresa_id: _e, confirmado, ...entrada } = input as Record<string, unknown>
      try {
        const previa = op.impacto?.(op.entrada().parse(Object.fromEntries(Object.entries(entrada).filter(([k]) => k !== 'site_id'))))
        if (previa && confirmado !== true) return { precisa_confirmar: true, previa, como_confirmar: 'Mostre a prévia à pessoa e, se ela aceitar, chame de novo com os mesmos dados e confirmado: true.' }
        return await ctx.as(async m => {
          await m.db.query("SET LOCAL statement_timeout = '20s'")
          return executarOperacao(op, m.db, { userId: m.userId, orgId: m.ws }, entrada, ctx.origin)
        })
      } catch (error) {
        if (error instanceof AnalyticsError) throw new PluginError(CODIGO[error.status] ?? 'INVALID_INPUT', error.message, error.status)
        if (error instanceof z.ZodError) throw new PluginError('INVALID_INPUT', 'Dados inválidos.', 400, undefined, error.issues.slice(0, 6).map(i => ({ campo: i.path.join('.') || 'entrada', motivo: i.message })))
        throw error
      }
    },
  })
}

export const analyticsTools: WorkspaceTool[] = OPERACOES.map(ferramenta)
