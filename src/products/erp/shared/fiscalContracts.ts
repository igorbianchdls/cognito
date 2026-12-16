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
  /** True when the provider delivers only the XML: the ERP renders the auxiliary PDF (DANFSe) from it (NFS-e NT 008). */
  readonly rendersDanfseFromXml?:boolean
  /** Downloads the official XML or PDF of an authorized (or cancelled) note. */
  download?(request:Omit<FiscalProviderRequest,'payload'>,tipo:'xml'|'pdf'):Promise<FiscalProviderFile>
  /** Validates the note at the provider without issuing it (no certificate needed, no credits used). */
  validate?(request:FiscalProviderRequest):Promise<FiscalValidation>
  /** Registers (or updates) the notification endpoint for the company's account at the provider. */
  configureWebhook?(input:{credencial:string;url:string;segredo:string;id_existente?:string|null}):Promise<{id:string}>
  /** NF-e (modelo 55) and NFC-e (65) of products, when the provider issues them. */
  readonly productInvoices?:FiscalProductInvoiceAdapter
}
/** NF-e/NFC-e: the ERP sends the note already built (emitter comes from the provider account); the provider numbers,
 * signs and transmits to SEFAZ. Same rules as the NFS-e: async result, consult before any resend. */
export interface FiscalProductInvoiceAdapter {
  emit(input:{credencial:string;payload:Record<string,unknown>;chave_idempotencia:string}):Promise<FiscalProviderResult>
  validate(input:{credencial:string;payload:Record<string,unknown>}):Promise<FiscalValidation>
  consult(input:{credencial:string;documento_provedor:string}):Promise<FiscalProviderResult>
  cancel(input:{credencial:string;documento_provedor:string;motivo:string}):Promise<FiscalProviderResult>
  /** Carta de correção (NF-e only). */
  correct(input:{credencial:string;documento_provedor:string;correcao:string}):Promise<FiscalCorrectionResult>
  download(input:{credencial:string;documento_provedor:string},tipo:FiscalProductInvoiceFile,sequencial?:number):Promise<FiscalProviderFile>
  /** Inutilização de uma faixa de números na SEFAZ (síncrona). */
  disableNumbers?(input:{credencial:string;modelo:55|65;serie?:number|null;ano?:number|null;inicio:number;fim:number;justificativa:string}):Promise<FiscalNumberDisableResult>
  /** Notas emitidas contra o CNPJ da empresa (distribuição DF-e), em páginas com cursor. */
  listReceived?(input:{credencial:string;cursor?:string|null;limite?:number}):Promise<FiscalReceivedPage>
  /** XML completo de uma nota recebida (só depois da ciência ou confirmação; antes disso o provedor só tem o resumo). */
  receivedXml?(input:{credencial:string;tipo:string;chave:string}):Promise<{status:'ok';xml:string}|{status:'resumo'|'falha';mensagem:string}>
  /** Manifestação do destinatário na SEFAZ. */
  manifestReceived?(input:{credencial:string;tipo:string;chave:string;evento:FiscalManifestation;justificativa?:string}):Promise<FiscalManifestationResult>
}
export type FiscalManifestation='ciencia'|'confirmada'|'desconhecida'|'nao_realizada'
export type FiscalManifestationResult={status:'registrada'|'falha'|'resultado_desconhecido';protocolo?:string;codigo_status?:string;codigo?:string;mensagem:string;http_status?:number}
export type FiscalReceivedInvoice={
  tipo:string;chave:string;papel_empresa:string|null;emitente_documento:string|null;emitente_nome:string|null;serie:string|null;numero:string|null
  data_emissao:string|null;valor_total:number|null;nsu:string|null;nivel_detalhe:'resumo'|'completo';tipo_operacao:string|null;finalidade:string|null
  situacao:'autorizada'|'cancelada';manifestacao:FiscalManifestation|null;dados:Record<string,unknown>
}
export type FiscalReceivedPage={status:'ok';itens:FiscalReceivedInvoice[];proximo:string|null}|{status:'falha'|'resultado_desconhecido';codigo:string;mensagem:string}
export type FiscalNumberDisableResult={
  status:'concluida'|'falha'|'resultado_desconhecido'
  protocolo?:string;codigo_status?:string;mensagem:string;xml?:string;http_status?:number;codigo?:string
}
export type FiscalProductInvoiceFile='danfe'|'xml'|'xml_cancelamento'|'xml_correcao'
export type FiscalCorrectionResult={
  status:'registrada'|'aguardando_retorno'|'falha'|'resultado_desconhecido'
  sequencial?:number;protocolo?:string;codigo?:string;mensagem?:string;http_status?:number;erros?:FiscalProviderError[]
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
  /** Certificado A1 da empresa, aberto no servidor (provedor que assina e transmite com o certificado da empresa,
   * ex.: API do governo). Nunca vai para tentativas, retornos ou logs. */
  certificado?:{pfx:Buffer;senha:string}
}
export type FiscalProviderStatus='aguardando_retorno'|'emitida'|'falha'|'cancelada'|'resultado_desconhecido'
export type FiscalProviderError={codigo:string;campo:string;mensagem:string}
/** Dados da nota autorizada, já sem nomes de campo do provedor. */
export type FiscalAuthorization={numero?:string;serie?:string;chave_acesso?:string;codigo_verificacao?:string;protocolo?:string}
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
