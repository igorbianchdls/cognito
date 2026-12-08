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
  /** True when the provider numbers the DPS/RPS itself (the ERP stores the number it returns). */
  readonly numbersDocuments?:boolean
  /** Downloads the official XML or PDF of an authorized (or cancelled) note. */
  download?(request:Omit<FiscalProviderRequest,'payload'>,tipo:'xml'|'pdf'):Promise<FiscalProviderFile>
  /** Validates the note at the provider without issuing it (no certificate needed, no credits used). */
  validate?(request:FiscalProviderRequest):Promise<FiscalValidation>
  /** Registers (or updates) the notification endpoint for the company's account at the provider. */
  configureWebhook?(input:{credencial:string;url:string;segredo:string;id_existente?:string|null}):Promise<{id:string}>
}
export type FiscalProviderRequest={
  ambiente:FiscalEnvironment;referencia_externa:string;payload:Record<string,unknown>
  // Resolve this reference on the server; never store the resolved credential in requests/audit.
  token_secret_ref:string
  /** Credencial já resolvida no servidor (chave da empresa no provedor). Nunca vai para tentativas, retornos ou logs. */
  credencial?:string
  /** Id do documento no provedor, quando o provedor tem o próprio (emissão assíncrona). */
  documento_provedor?:string
  /** Chave de idempotência do envio: o mesmo pedido repetido não gera outra nota. */
  chave_idempotencia?:string
  /** Só valida no provedor, sem emitir nem consumir crédito. */
  somente_validar?:boolean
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
  /** Id do documento no provedor (devolvido na emissão assíncrona). */
  documento_provedor?:string
  /** Links dos arquivos oficiais no provedor, quando prontos. */
  documentos?:{xml_url?:string|null;pdf_url?:string|null}
}
/** Resultado da validação no provedor, sem emitir. */
export type FiscalValidation={
  valida:boolean;pronta_para_emitir:boolean;certificado_configurado:boolean|null
  ambiente?:FiscalEnvironment;municipio?:{codigo:string;nome:string}|null;sistema?:string|null
  iss_estimado?:number|null;avisos:string[];erros:FiscalProviderError[]
  codigo?:string;mensagem?:string
}
/** Arquivo oficial baixado do provedor (XML ou PDF da nota autorizada). */
export type FiscalProviderFile={bytes:Buffer;content_type:string}
export type FiscalWebhookRequest={headers:Headers;body:string;
  /** Segredo do aviso cadastrado para a empresa (resolvido no servidor). */
  segredo?:string}
/** Normalized notification: what changed on which note, without any provider-specific field names. When the provider
 * only knows its own id, referencia_externa is empty and documento_provedor identifies the note. */
export type FiscalWebhookEvent={
  ambiente:FiscalEnvironment;referencia_externa:string;evento_externo_id?:string;documento_provedor?:string
  resultado:FiscalProviderResult;payload:Record<string,unknown>
}
