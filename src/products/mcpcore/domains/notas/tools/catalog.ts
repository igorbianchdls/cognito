// Ferramentas das Notas no conector do Claude/ChatGPT: uma para cada operação de src/products/notas/server/operacoes.ts
// com ferramenta (a mesma lista da API v1 e do CLI). Aqui só a ponte: a pessoa da conexão, a confirmação nas
// gravações difíceis de desfazer e os erros no formato do conector. Rodam como a pessoa (as permissões das Notas valem).
import { z } from 'zod'
import { PluginError } from '../../../shared/contracts'
import { documentarTudo } from '@/lib/api/documentar'
import { NotasError, type Contexto } from '@/products/notas/server/db'
import { OPERACOES_NOTAS, type OperacaoNotas } from '@/products/notas/server/operacoes'
import { company, tool, type ToolContext, type WorkspaceTool } from '../../workspace/context'

/** A pessoa conectada como contexto das Notas (confere que ela é da empresa; escrever exige perfil que edita). */
const pessoa = (ctx: ToolContext) => ctx.as(async m => ({ userId: m.userId, orgId: m.ws }) satisfies Contexto)
const CODIGO: Record<number, string> = { 400: 'INVALID_INPUT', 403: 'ACCESS_DENIED', 404: 'NOT_FOUND', 409: 'VERSION_CONFLICT', 413: 'INVALID_INPUT' }

function ferramenta(op: OperacaoNotas): WorkspaceTool {
  const schema = documentarTudo(op.entrada().extend({ empresa_id: company(),
    ...(op.impacto ? { confirmado: z.boolean().optional().describe('true somente depois que a pessoa viu a prévia e confirmou.') } : {}) }).strict())
  return tool({
    name: op.ferramenta!, title: op.titulo, write: op.escopo === 'escrita', destructive: op.id === 'paginas.lixeira',
    description: op.descricao + (op.impacto ? ' Pede confirmação: mostre a prévia à pessoa e chame de novo com os mesmos dados e confirmado: true.' : ''),
    schema,
    run: async (input, ctx) => {
      const { empresa_id: _e, confirmado, ...e } = input as Record<string, unknown>
      try {
        const dados = op.entrada().parse(e)
        const previa = op.impacto?.(dados)
        if (previa && confirmado !== true) return { precisa_confirmar: true, previa, como_confirmar: 'Mostre a prévia à pessoa e, se ela aceitar, chame de novo com os mesmos dados e confirmado: true.' }
        return await op.executar({ ctx: await pessoa(ctx), e: dados, origem: ctx.origin })
      } catch (error) {
        if (error instanceof NotasError) throw new PluginError(CODIGO[error.status] ?? 'UNAVAILABLE', error.message, error.status)
        if (error instanceof z.ZodError) throw new PluginError('INVALID_INPUT', 'Dados inválidos.', 400, undefined, error.issues.slice(0, 6).map(i => ({ campo: i.path.join('.') || 'entrada', motivo: i.message })))
        throw error
      }
    },
  })
}

export const notasTools: WorkspaceTool[] = OPERACOES_NOTAS.filter(o => o.ferramenta).map(ferramenta)
