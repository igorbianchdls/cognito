import {randomBytes} from 'node:crypto'
import {z} from 'zod'
import {runErpSystemEffects,runQuery,withTransaction,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../shared/erpErrors'
import {decryptText,encryptText} from './certificados'
import {findFiscalProvider} from './providers/registry'

// Credencial da empresa no provedor fiscal (chave de API e segredo do aviso). Cifradas com ERP_FISCAL_CERT_KEY (só no
// servidor); a tela vê apenas "configurada" e os 4 últimos caracteres. Ao salvar, o Otto cadastra o aviso (webhook)
// no provedor com um segredo novo; a chave só é aceita se o provedor a reconhecer.

type Row=Record<string,unknown>
export const PROVEDORES_REAIS=['notaas'] as const
export const credentialInputSchema=z.object({
 provedor:z.enum(PROVEDORES_REAIS),
 chave:z.string().trim().min(10,'Chave muito curta.').max(300).regex(/^[A-Za-z0-9_.-]+$/,'A chave só tem letras, números, ponto, hífen e sublinhado.'),
}).strict()

/** Endereço público do aviso desta empresa: /api/public/fiscal/webhooks/<provedor>/<empresa>. */
export function fiscalWebhookUrl(provedor:string,company:number){
 const base=(process.env.ERP_FISCAL_WEBHOOK_BASE_URL||process.env.NEXT_PUBLIC_SITE_URL||process.env.CHATGPT_PLUGIN_RESOURCE||'https://cognito-seven.vercel.app').replace(/\/+$/,'')
 return `${base}/api/public/fiscal/webhooks/${provedor}/${company}`
}

async function rows(client:SQLClient|null,sql:string,params:unknown[]){return client?(await client.query(sql,params)).rows as Row[]:await runQuery<Row>(sql,params)}

/** Credencial ativa, já decifrada (só para uso no servidor; nunca devolver à tela nem gravar em tentativas). */
export async function providerCredential(client:SQLClient|null,company:number,configId:unknown,provedor:string){
 const [row]=await rows(client,`SELECT id,chave_cifrada,webhook_segredo_cifrado,webhook_id FROM erp.credenciais_fiscais
  WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND provedor=$3 AND ativo`,[company,configId,provedor])
 if(!row)return null
 return {id:String(row.id),chave:decryptText(String(row.chave_cifrada)),segredo:row.webhook_segredo_cifrado?decryptText(String(row.webhook_segredo_cifrado)):null,webhookId:row.webhook_id?String(row.webhook_id):null}
}

/** Situação da credencial para a tela (sem segredos). */
export async function credentialStatus(company:number,configId:unknown,provedor:string){
 const [row]=await runQuery<Row>(`SELECT chave_final,webhook_id,validada_em,ultimo_teste,atualizado_em FROM erp.credenciais_fiscais
  WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND provedor=$3 AND ativo`,[company,configId,provedor])
 return row?{configurada:true,final:String(row.chave_final),aviso_cadastrado:Boolean(row.webhook_id),validada_em:row.validada_em??null,ultimo_teste:row.ultimo_teste??{},atualizada_em:row.atualizado_em}
  :{configurada:false,final:null,aviso_cadastrado:false,validada_em:null,ultimo_teste:{},atualizada_em:null}
}

/** Salva (ou troca) a chave: cadastra o aviso no provedor com segredo novo e só então grava, cifrado. */
export async function saveProviderCredential(company:number,actor:number,input:unknown,deps:{webhookUrl?:string}={}){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
 const data=credentialInputSchema.parse(input)
 // Permissão conferida antes de falar com o provedor (o cadastro do aviso é um efeito externo).
 const allowed=await withTransaction(client=>runErpSystemEffects(client,'erp.configuracoes.gerenciar',async()=>true)).catch(error=>{
  if((error as {code?:string}).code==='42501')return false
  throw error
 })
 if(!allowed)throw new ErpDomainError('FORBIDDEN','Só quem gerencia as configurações da empresa pode cadastrar a chave do provedor.',403)
 const provider=findFiscalProvider(data.provedor)
 if(!provider||provider.simulated||!provider.configureWebhook)throw new ErpDomainError('PROVIDER_UNAVAILABLE','Provedor fiscal indisponível.',503)
 const [config]=await runQuery<Row>('SELECT id FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1',[company])
 if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa antes da chave do provedor.',422)
 return registerProviderCredential(company,actor,config.id,data.provedor,data.chave,deps)
}

/** Cadastra o aviso (webhook) no provedor com segredo novo e grava a chave cifrada, trocando a anterior. Também usado
 * quando a chave vem da conta do Otto na Notaas (notaasConta.ts), em vez de ser colada pela empresa. */
export async function registerProviderCredential(company:number,actor:number,configId:unknown,provedor:string,chave:string,deps:{webhookUrl?:string}={}){
 const provider=findFiscalProvider(provedor)
 if(!provider||provider.simulated||!provider.configureWebhook)throw new ErpDomainError('PROVIDER_UNAVAILABLE','Provedor fiscal indisponível.',503)
 const previous=await providerCredential(null,company,configId,provedor).catch(()=>null)
 const segredo=randomBytes(32).toString('base64url')
 let webhook:{id:string}
 try{webhook=await provider.configureWebhook({credencial:chave,url:deps.webhookUrl??fiscalWebhookUrl(provedor,company),segredo,id_existente:previous?.chave===chave?previous.webhookId:null})}
 catch(error){throw new ErpDomainError('PROVIDER_REJECTED',error instanceof Error?error.message:'O provedor recusou a chave.',422)}
 return withTransaction(async client=>{
  await client.query(`UPDATE erp.credenciais_fiscais SET ativo=false,substituido_em=now(),atualizado_por=$4
   WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND provedor=$3 AND ativo`,[company,configId,provedor,actor])
  await client.query(`INSERT INTO erp.credenciais_fiscais(empresa_id,configuracao_fiscal_id,provedor,chave_cifrada,chave_final,webhook_id,webhook_segredo_cifrado,validada_em,criado_por,atualizado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8,$8)`,[company,configId,provedor,encryptText(chave),chave.slice(-4).replace(/[^A-Za-z0-9_-]/g,'0'),webhook.id,encryptText(segredo),actor])
  return {provedor,final:chave.slice(-4),aviso_cadastrado:true}
 })
}

/** Guarda o resultado do último "Validar sem emitir" (sem dados de cliente). */
export async function recordCredentialTest(client:SQLClient,company:number,configId:unknown,provedor:string,resultado:Row){
 await client.query(`UPDATE erp.credenciais_fiscais SET ultimo_teste=$4::jsonb WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND provedor=$3 AND ativo`,
  [company,configId,provedor,JSON.stringify({...resultado,em:new Date().toISOString()})]).catch(()=>undefined)
}
