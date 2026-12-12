import {runQuery} from '@/lib/postgres'
import {runWithErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {normalizeTimeZone} from '@/products/erp/shared/businessDate'
import {ErpDomainError} from '../../shared/erpErrors'
import {findFiscalProvider} from './providers/registry'
import {receiveFiscalReturn} from './nfse/providerReturns'
import {fetchOfficialDocuments} from './nfse/serviceInvoiceRepository'
import {fetchProductInvoiceDocuments} from './nfe/productInvoiceRepository'
import {providerCredential} from './credenciais'

// Notificações dos provedores. A URL cadastrada no provedor leva a empresa (/api/erp/fiscal/webhooks/<provedor>/<empresa>);
// quem autentica a mensagem é o adapter (assinatura do provedor). Sem assinatura válida, nada é gravado.

/** Quem assina as mudanças feitas pelo retorno: o dono (ou um admin) ativo da empresa, como nas automações. */
async function tenantActor(company:number){
 const [row]=await runQuery<{actor_id:number;fuso_horario:string|null}>(
  `SELECT memberships.usuario_id AS actor_id,to_jsonb(tenants)->>'fuso_horario' AS fuso_horario
   FROM shared.usuarios_empresas memberships
   JOIN shared.empresas tenants ON tenants.id=memberships.empresa_id AND tenants.status='active'
   JOIN shared.usuarios users ON users.id=memberships.usuario_id AND users.clerk_user_id IS NOT NULL
   WHERE memberships.empresa_id=$1 AND memberships.status='active' AND memberships.role IN ('owner','admin')
   ORDER BY CASE memberships.role WHEN 'owner' THEN 0 ELSE 1 END,memberships.usuario_id LIMIT 1`,[company])
 return row?{actorId:Number(row.actor_id),timeZone:normalizeTimeZone(row.fuso_horario)}:null
}

export async function receiveFiscalWebhook(input:{provedor:string;empresa:number;headers:Headers;body:string}){
 const provider=findFiscalProvider(input.provedor)
 if(!provider?.verifyWebhook||provider.simulated)throw new ErpDomainError('NOT_FOUND','Provedor fiscal sem notificações.',404)
 const actor=await tenantActor(input.empresa)
 if(!actor)throw new ErpDomainError('NOT_FOUND','Empresa não encontrada.',404)
 return runWithErpDatabaseContext({tenantId:input.empresa,userId:actor.actorId,timeZone:actor.timeZone},async()=>{
  // O segredo do aviso é o da empresa (gerado pelo Otto ao cadastrar a chave). Sem assinatura válida, nada é gravado.
  const [credential]=await runQuery<{configuracao_fiscal_id:number}>(`SELECT configuracao_fiscal_id FROM erp.credenciais_fiscais
   WHERE empresa_id=$1 AND provedor=$2 AND ativo ORDER BY id DESC LIMIT 1`,[input.empresa,provider.id])
  const secret=credential?(await providerCredential(null,input.empresa,credential.configuracao_fiscal_id,provider.id))?.segredo:null
  const event=secret?await provider.verifyWebhook!({headers:input.headers,body:input.body,segredo:secret}):null
  if(!event)throw new ErpDomainError('AUTH_REQUIRED','Notificação fiscal sem assinatura válida.',401)
  // Provedor que só conhece o próprio id: a nota é achada por ele, e o retorno fica com a referência e o ambiente dela.
  let referencia=event.referencia_externa,ambiente=event.ambiente
  if(!referencia&&event.documento_provedor){
   const [note]=await runQuery<{referencia_externa:string;ambiente:'homologacao'|'producao'}>(`SELECT referencia_externa,ambiente FROM erp.notas_fiscais
    WHERE empresa_id=$1 AND provedor=$2 AND provedor_documento_id=$3 AND excluido_em IS NULL`,[input.empresa,provider.id,event.documento_provedor])
   referencia=note?.referencia_externa??`doc:${event.documento_provedor}`;ambiente=note?.ambiente??ambiente
  }
  const applied=await receiveFiscalReturn(input.empresa,actor.actorId,{
   provedor:provider.id,ambiente,referencia_externa:referencia,
   ...(event.documento_provedor?{documento_provedor:event.documento_provedor}:{}),
   ...(event.evento_externo_id?{evento_externo_id:event.evento_externo_id}:{}),resultado:event.resultado,payload:event.payload,
  })
  // Autorizada ou cancelada: os arquivos oficiais vêm do provedor (falha aqui não desfaz o retorno; a tela tenta de novo).
  if(applied.aplicado&&'nota_id' in applied&&applied.nota_id&&['emitida','cancelada'].includes(String(applied.status)))
   await (applied.tipo==='nfse'?fetchOfficialDocuments(input.empresa,Number(applied.nota_id)):fetchProductInvoiceDocuments(input.empresa,Number(applied.nota_id))).catch(()=>undefined)
  return applied
 })
}
