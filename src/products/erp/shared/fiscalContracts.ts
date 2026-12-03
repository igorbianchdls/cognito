import { z } from 'zod'

export const fiscalEnvironmentSchema=z.enum(['homologacao','producao'])
export const fiscalModelSchema=z.enum(['nfe','nfce','nfse_municipal','nfse_nacional'])
export const fiscalActionSchema=z.enum(['emitir','consultar','cancelar','corrigir','substituir','inutilizar'])
const provider=z.string().regex(/^[a-z][a-z0-9_]{1,63}$/)
type JsonValue=string|number|boolean|null|JsonValue[]|{[key:string]:JsonValue}
const json:z.ZodType<JsonValue>=z.lazy(()=>z.union([
  z.string(),z.number().finite(),z.boolean(),z.null(),z.array(json),z.record(z.string(),json),
]))
const object=z.record(z.string(),json)
export const fiscalReturnSchema=z.object({
  provedor:provider,ambiente:fiscalEnvironmentSchema,
  referencia_externa:z.string().trim().min(1).max(200),
  evento_externo_id:z.string().trim().min(1).max(200).optional(),
  payload:object,
}).strict()
export const fiscalAttemptSchema=z.object({
  nota_fiscal_id:z.number().int().positive(),acao:fiscalActionSchema,
  chave_idempotencia:z.string().trim().min(1).max(200),
  numero_tentativa:z.number().int().positive().default(1),payload:object,
}).strict()
export type FiscalEnvironment=z.infer<typeof fiscalEnvironmentSchema>
export type FiscalModel=z.infer<typeof fiscalModelSchema>
export type FiscalReturn=z.infer<typeof fiscalReturnSchema>
export type FiscalAttempt=z.input<typeof fiscalAttemptSchema>

/** Each provider normalizes its own payloads inside its adapter (server/fiscal/providers). Nothing provider-specific
 * leaves the adapter. Accepted requests are not authorized notes. */
export interface FiscalProviderAdapter {
  readonly id:string
  readonly models:readonly FiscalModel[]
  /** True for providers that never transmit to a tax authority (no fiscal validity). */
  readonly simulated:boolean
  emit(request:FiscalProviderRequest):Promise<FiscalProviderResult>
  consult(request:Omit<FiscalProviderRequest,'payload'>):Promise<FiscalProviderResult>
  cancel(request:FiscalProviderRequest):Promise<FiscalProviderResult>
  /** Authenticates a provider notification. Returns null when the signature or format is not trusted. */
  verifyWebhook?(request:FiscalWebhookRequest):Promise<FiscalWebhookEvent|null>
}
export type FiscalProviderRequest={
  ambiente:FiscalEnvironment;referencia_externa:string;payload:Record<string,unknown>
  // Resolve this reference on the server; never store the resolved credential in requests/audit.
  token_secret_ref:string
}
export type FiscalProviderStatus='aguardando_retorno'|'emitida'|'falha'|'cancelada'|'resultado_desconhecido'
export type FiscalProviderError={codigo:string;campo:string;mensagem:string}
/** Dados da nota autorizada, já sem nomes de campo do provedor. */
export type FiscalAuthorization={numero?:string;chave_acesso?:string;codigo_verificacao?:string}
export type FiscalProviderResult={
  status:FiscalProviderStatus
  resposta:Record<string,unknown>;http_status?:number
  codigo?:string;mensagem?:string;protocolo?:string;erros?:FiscalProviderError[]
  autorizacao?:FiscalAuthorization
}
export type FiscalWebhookRequest={headers:Headers;body:string}
/** Normalized notification: what changed on which note, without any provider-specific field names. */
export type FiscalWebhookEvent={
  ambiente:FiscalEnvironment;referencia_externa:string;evento_externo_id?:string
  resultado:FiscalProviderResult;payload:Record<string,unknown>
}
