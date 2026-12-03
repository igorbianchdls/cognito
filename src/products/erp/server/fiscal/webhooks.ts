import {runQuery} from '@/lib/postgres'
import {runWithErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {normalizeTimeZone} from '@/products/erp/shared/businessDate'
import {ErpDomainError} from '../../shared/erpErrors'
import {findFiscalProvider} from './providers/registry'
import {receiveFiscalReturn} from './nfse/providerReturns'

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
 const event=await provider.verifyWebhook({headers:input.headers,body:input.body})
 if(!event)throw new ErpDomainError('AUTH_REQUIRED','Notificação fiscal sem assinatura válida.',401)
 const actor=await tenantActor(input.empresa)
 if(!actor)throw new ErpDomainError('NOT_FOUND','Empresa não encontrada.',404)
 return runWithErpDatabaseContext({tenantId:input.empresa,userId:actor.actorId,timeZone:actor.timeZone},()=>receiveFiscalReturn(input.empresa,actor.actorId,{
  provedor:provider.id,ambiente:event.ambiente,referencia_externa:event.referencia_externa,
  ...(event.evento_externo_id?{evento_externo_id:event.evento_externo_id}:{}),resultado:event.resultado,payload:event.payload,
 }))
}
