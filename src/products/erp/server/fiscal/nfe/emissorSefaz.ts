import {runErpSystemEffects,runWithErpTransactionClient,withTransaction,type SQLClient} from '@/lib/postgres'
import {ErpDomainError} from '../../../shared/erpErrors'
import {limparDocumento} from '../../../shared/cpfCnpj'
import type {FiscalProductInvoiceAdapter,ProductInvoiceContext} from '../../../shared/fiscalContracts'
import {readFiscalConfig} from '../acesso'
import {openFiscalCertificate} from '../certificados'
import {findFiscalProvider} from '../providers/registry'

// Quem emite a nota de produto: os dados fiscais da empresa, o provedor ligado e o certificado aberto em memória.

type Row=Record<string,unknown>
export const SEM_EMISSAO_REAL='Para emitir nota de produto, ligue a emissão pelo governo em Configurações › Fiscal e certificado, passo 3. O simulador não emite NF-e nem NFC-e.'
export const ambienteDe=(row:Row)=>(row.ambiente==='producao'?'producao':'homologacao') as 'homologacao'|'producao'

/** Dados fiscais da empresa (colunas que a montagem da nota lê). */
export async function configEmissor(client:Pick<SQLClient,'query'>|null,company:number){
 return (await readFiscalConfig<Row>(client,`SELECT id,cnpj,razao_social,nome_fantasia,inscricao_estadual,regime_tributario,ambiente,provedor,endereco_logradouro,endereco_numero,endereco_bairro,
  endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,serie_nfe,proximo_numero_nfe,serie_nfce,proximo_numero_nfce,natureza_operacao_padrao,ibscbs_cst_padrao,ibscbs_classificacao_padrao,
  codigo_atividade_simples_padrao,ibscbs_regime_regular,aliquota_cbs,aliquota_ibs_estadual,aliquota_ibs_municipal,aliquota_ibs_simples,aliquota_cbs_simples,percentual_tributos_aproximado,documento_contador
  FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company]))[0]??null
}
export function emissorDeProdutos(provedor:unknown):FiscalProductInvoiceAdapter{
 const adapter=provedor?findFiscalProvider(String(provedor))?.productInvoices:undefined
 if(!adapter)throw new ErpDomainError('INVALID_STATE',SEM_EMISSAO_REAL,409)
 return adapter
}
/** Abre o certificado e junta o que a SEFAZ precisa saber da empresa. Lê o arquivo guardado: chame fora de transações longas.
 * `capacidade` é a de quem está agindo (vendas para emitir, compras para notas recebidas). */
export async function contextoSefaz(company:number,capacidade:'erp.vendas.gerenciar'|'erp.vendas.visualizar'|'erp.compras.gerenciar'):Promise<{contexto:ProductInvoiceContext;config:Row}>{
 return withTransaction(client=>runErpSystemEffects(client,capacidade,()=>runWithErpTransactionClient(client,async()=>{
  const config=await configEmissor(client,company)
  if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa antes.',422)
  return {config,contexto:{ambiente:ambienteDe(config),uf:String(config.endereco_uf??'').trim().toUpperCase(),cnpj:limparDocumento(config.cnpj),certificado:await openFiscalCertificate(company)}}
 })))
}
