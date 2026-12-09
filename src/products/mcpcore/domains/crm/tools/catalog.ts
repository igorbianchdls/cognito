// Ferramentas crm_ do conector do Claude/ChatGPT: uma para cada operação de src/products/crm/server/api/operacoes.ts com
// ferramenta (a mesma lista da API v1 e do CLI). Aqui só a ponte: a pessoa da conexão, a confirmação antes de mandar
// mensagem ao cliente e de gravações difíceis de desfazer, e os erros no formato do conector. Rodam como a pessoa.
import { z } from 'zod'
import { PluginError } from '../../../shared/contracts'
import { documentarTudo } from '@/lib/api/documentar'
import { appDb, InboxError, type Db, type Query } from '@/products/crm/server/core/db'
import type { OperacaoCrm } from '@/products/crm/server/api/operacoes'
import { OPERACOES } from '@/products/plataforma/server/apiV1'
import { removeObjects } from '../../workspace/server/media'
import { company, tool, type ToolContext, type WorkspaceTool } from '../../workspace/context'

const pessoa = (ctx: ToolContext) => ctx.as(async m => ({ userId: m.userId, orgId: m.ws }))
/** O banco das operações: o dos testes (ctx.inbox) ou a própria conexão do conector como a pessoa, mais a do servidor. */
const banco = (ctx: ToolContext): Db => ctx.inbox?.db ?? { service: appDb.service, asPerson: (_p, fn) => ctx.as(m => fn(((sql: string, params?: unknown[]) => m.db.query(sql, params)) as Query)) }
function codigo(e: InboxError) {
  if (e.code === 'DUPLICATE') return 'ALREADY_EXISTS'
  if (e.code === 'WINDOW_CLOSED' || e.status === 409) return 'INVALID_STATE'
  if (e.status === 403 || e.code === 'FORBIDDEN') return 'ACCESS_DENIED'
  if (e.status === 404) return 'NOT_FOUND'
  if (e.code === 'SEND_FAILED') return 'SEND_FAILED'
  if (e.status >= 500) return 'UNAVAILABLE'
  return 'INVALID_INPUT'
}

function ferramenta(op: OperacaoCrm): WorkspaceTool {
  const schema = documentarTudo(op.entrada().extend({ empresa_id: company(),
    ...(op.impacto ? { confirmado: z.boolean().optional().describe('true somente depois que a pessoa viu a prévia e confirmou.') } : {}) }).strict())
  return tool({
    name: op.ferramenta!, title: op.titulo, write: op.escopo === 'escrita', destructive: op.metodo === 'DELETE' || op.id === 'contatos.mesclar', openWorld: op.externo,
    description: op.descricao + (op.impacto ? ' Pede confirmação: mostre a prévia à pessoa e chame de novo com os mesmos dados e confirmado: true.' : ''),
    schema,
    run: async (input, ctx) => {
      const { empresa_id: _e, confirmado, ...e } = input as Record<string, unknown>
      try {
        const dados = op.entrada().parse(e)
        const previa = op.impacto?.(dados)
        if (previa && confirmado !== true) return { precisa_confirmar: true, previa, como_confirmar: 'Mostre a prévia à pessoa e, se ela aceitar, chame de novo com os mesmos dados e confirmado: true.' }
        return await op.executar({ p: await pessoa(ctx), e: dados, origem: ctx.origin, d: { db: banco(ctx), send: ctx.inbox?.send, removeMedia: paths => removeObjects(paths) } })
      } catch (error) {
        if (error instanceof InboxError) throw new PluginError(codigo(error), error.message, error.status)
        if (error instanceof z.ZodError) throw new PluginError('INVALID_INPUT', 'Dados inválidos.', 400, undefined, error.issues.slice(0, 6).map(i => ({ campo: i.path.join('.') || 'entrada', motivo: i.message })))
        if ((error as { code?: string }).code === '42501') throw new PluginError('ACCESS_DENIED', 'Seu perfil nesta empresa só pode visualizar.', 403)
        throw error
      }
    },
  })
}

export const crmTools: WorkspaceTool[] = OPERACOES.filter(o => o.ferramenta).map(ferramenta)
