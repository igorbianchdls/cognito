// API v1 do CRM: montar a entrada (caminho, consulta e corpo) e executar como a pessoa. A lista completa (CRM, Automações e
// Anúncios), achar a operação pelo caminho e a especificação OpenAPI ficam em plataforma/server/apiV1.ts.
import { z } from 'zod'
import { documentarTudo } from '@/lib/api/documentar'
import { valoresDaUrl } from '@/lib/api/esquemas'
import { InboxError, type Person } from '../core/db'
import type { DepsCrm, OperacaoCrm } from './operacoes'

export const VERSAO_CRM = '1.0.0'
export const BASE_CRM = '/api/crm/v1'
/** Comando do CLI: o nome da ferramenta sem crm_ (ou o id da operação), com hífens. */
export const comandoCliCrm = (op: Pick<OperacaoCrm, 'id' | 'ferramenta'>) => (op.ferramenta?.replace(/^crm_/, '') ?? op.id).replace(/[._]/g, '-')

/** Valida a entrada (caminho + consulta + corpo) e executa como a pessoa. */
export async function executarOperacaoCrm(op: OperacaoCrm, p: Person, bruto: { caminho: Record<string, string>; query?: URLSearchParams; corpo?: Record<string, unknown> }, origem: string, d: DepsCrm) {
  const esquema = op.entrada()
  let entrada: Record<string, unknown>
  try { entrada = { ...(bruto.query ? valoresDaUrl(esquema, bruto.query) : {}), ...(bruto.corpo ?? {}), ...bruto.caminho } }
  catch (e) { throw new InboxError('INVALID', (e as Error).message, 400) }
  return op.executar({ p, e: esquema.parse(entrada), origem, d })
}

export const entradaDocumentadaCrm = (op: OperacaoCrm) => documentarTudo(op.entrada()) as z.AnyZodObject
