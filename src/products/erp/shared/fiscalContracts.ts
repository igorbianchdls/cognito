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
/** NF-e (55) e NFC-e (65) direto na SEFAZ: o ERP numera, monta e assina a nota (prepare), grava e só então envia
 * (transmit). Sem saber se a SEFAZ recebeu, nunca reenvia nem renumera: consulta pela chave. */
export type ProductInvoiceContext={ambiente:FiscalEnvironment;uf:string;cnpj:string
  /** Certificado A1 da empresa, aberto no servidor. Nunca vai para o banco, o histórico ou os logs. */
  certificado:{pfx:Buffer;senha:string}}
export type ProductInvoiceProblem={campo:string;mensagem:string}
/** Total da nota com os impostos que somam (IPI e ICMS-ST) e o que mais interessa à tela. */
export type ProductInvoiceTotals={produtos:number;frete:number;desconto:number;icms:number;st:number;ipi:number;pis:number;cofins:number;icmsDestino:number;nota:number}
export interface FiscalProductInvoiceAdapter {
  /** Confere emitente, estado e impostos, sem rede e sem certificado. */
  check(input:{payload:Record<string,unknown>;emitente:Record<string,unknown>;emissao:Date}):{problemas:ProductInvoiceProblem[];totais:ProductInvoiceTotals}
  /** Monta e assina o XML com o número dado. contingencia: servidor reserva da SEFAZ (NF-e) ou emissão sem a SEFAZ (NFC-e, offline). */
  prepare(input:{contexto:ProductInvoiceContext;payload:Record<string,unknown>;emitente:Record<string,unknown>;serie:number;numero:number;emissao:Date
    contingencia?:{offline:boolean;desde:Date;motivo:string}|null}):{chave:string;xml:string;total:number;qr_code:string|null}
  transmit(input:{contexto:ProductInvoiceContext;chave:string;xml:string}):Promise<FiscalProviderResult>
  /** O servidor reserva da SEFAZ está no ar? (só NF-e) */
  contingencyAvailable(contexto:ProductInvoiceContext):Promise<boolean>
  consult(input:{contexto:ProductInvoiceContext;chave:string;xml?:string|null}):Promise<FiscalProviderResult>
  cancel(input:{contexto:ProductInvoiceContext;chave:string;protocolo:string;motivo:string}):Promise<FiscalProviderResult>
  /** Carta de correção (NF-e only). */
  correct(input:{contexto:ProductInvoiceContext;chave:string;sequencial:number;correcao:string}):Promise<FiscalCorrectionResult>
  /** Inutilização de uma faixa de números na SEFAZ (síncrona). */
  disableNumbers(input:{contexto:ProductInvoiceContext;modelo:55|65;serie:number;ano:number;inicio:number;fim:number;justificativa:string}):Promise<FiscalNumberDisableResult>
  /** Notas emitidas contra o CNPJ da empresa (distribuição DF-e nacional), em lotes a partir do cursor (NSU). */
  listReceived(input:{contexto:ProductInvoiceContext;cursor?:string|null}):Promise<FiscalReceivedPage>
  /** XML completo de uma nota recebida (só depois da ciência ou confirmação; antes disso a SEFAZ só entrega o resumo). */
  receivedXml(input:{contexto:ProductInvoiceContext;chave:string}):Promise<{status:'ok';xml:string}|{status:'resumo'|'falha';mensagem:string}>
  /** Manifestação do destinatário na SEFAZ. */
  manifestReceived(input:{contexto:ProductInvoiceContext;chave:string;evento:FiscalManifestation;justificativa?:string}):Promise<FiscalManifestationResult>
}
/** XML oficial que o provedor devolve para o ERP guardar. */
export type FiscalNoteFile={tipo:'nfe_autorizada'|'cancelamento'|'carta_correcao';xml:string;sequencial?:number}
export type FiscalManifestation='ciencia'|'confirmada'|'desconhecida'|'nao_realizada'
export type FiscalManifestationResult={status:'registrada'|'falha'|'resultado_desconhecido';protocolo?:string;codigo_status?:string;codigo?:string;mensagem:string;http_status?:number}
export type FiscalReceivedInvoice={
  tipo:string;chave:string;papel_empresa:string|null;emitente_documento:string|null;emitente_nome:string|null;serie:string|null;numero:string|null
  data_emissao:string|null;valor_total:number|null;nsu:string|null;nivel_detalhe:'resumo'|'completo';tipo_operacao:string|null;finalidade:string|null
  situacao:'autorizada'|'cancelada';manifestacao:FiscalManifestation|null;dados:Record<string,unknown>
  /** XML completo, quando a SEFAZ já entregou. */
  xml:string|null
}
/** Evento de uma nota recebida: cancelamento pelo emitente (110111), carta de correção, manifestação (2102xx). */
export type FiscalReceivedEvent={chave:string;codigo:string;data:string|null;autor:string|null;nsu:string|null}
export type FiscalReceivedPage={status:'ok';itens:FiscalReceivedInvoice[];eventos:FiscalReceivedEvent[];cursor:string;
    /** Não há mais nada para ler: a SEFAZ pede uma hora até a próxima consulta. */
    fim:boolean}
  |{status:'falha';codigo:string;mensagem:string;aguardar?:boolean;cursor?:string}
export type FiscalNumberDisableResult={
  status:'concluida'|'falha'|'resultado_desconhecido'
  protocolo?:string;codigo_status?:string;mensagem:string;xml?:string;http_status?:number;codigo?:string
}
export type FiscalCorrectionResult={
  status:'registrada'|'aguardando_retorno'|'falha'|'resultado_desconhecido'
  sequencial?:number;protocolo?:string;codigo?:string;mensagem?:string;http_status?:number;erros?:FiscalProviderError[];arquivos?:FiscalNoteFile[]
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
  /** XML oficiais devolvidos junto (nota autorizada, cancelamento, cartas de correção). */
  arquivos?:FiscalNoteFile[]
  /** Cartas de correção registradas na nota (consulta da NF-e). */
  cartas?:{sequencial:number;protocolo:string|null;correcao:string}[]
  /** Certeza de que o documento não entrou na SEFAZ (dá para enviar de novo sem duplicar). */
  nao_recebida?:boolean
  /** O número da nota não pode mais ser usado (inutilizado ou de outra nota): a próxima emissão pega outro. */
  numero_perdido?:boolean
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
