import type { PluginPrincipal } from '../../../shared/contracts'
import type { PluginConfig } from '../../../shared/config'
import type { Proposal } from '../schemas/actionContracts'
import { prepareDraft,getDraft } from './draftRepository'
import { proposalReferences } from './references'
import { proposalContext } from './context'
import { estimateReturn, fillSalePrices } from './pricing'
import { decideDraft } from './approvalRepository'
import { gravacaoPrecisaPrevia } from '../../../application/confirmacoes'

type DraftView = Awaited<ReturnType<typeof getDraft>>
// No chat a confirmação acontece na própria tool; o link da página do ERP não é oferecido.
function chatView({revisao_url:_url,...view}:DraftView) { return view }

export const actionDependencies = {
  prepare:async(principal:PluginPrincipal,tenantId:number,key:string,proposal:Proposal,config:PluginConfig)=>{
    const view=chatView(await prepareDraft(principal,tenantId,key,await estimateReturn(tenantId,await fillSalePrices(tenantId,proposal)),config))
    // Nomes de cliente, fornecedor e itens para o card de revisão; IDs continuam na proposta.
    const [referencias,contexto]=await Promise.all([proposalReferences(tenantId,proposal).catch(()=>null),proposalContext(tenantId,proposal).catch(()=>({nomes:{}}))])
    // Contexto (nomes no lugar de IDs e o documento afetado) é só para o card; a proposta continua com os IDs.
    return {...view,referencias:{...(referencias||{cliente:null,fornecedor:null,itens:[]}),...contexto}}
  },
  execute:async(principal:PluginPrincipal,tenantId:number,id:string,kinds:readonly Proposal['tipo'][],tool:string,config:PluginConfig)=>{
    const timeZone=principal.companies.find(company=>company.id===tenantId)?.timeZone
    await decideDraft(id,{integration:config.integration,tenantId,userId:principal.userId,clerkUserId:principal.clerkUserId,timeZone,oauthClientId:principal.clientId,kinds,tool},'save')
    const view=chatView(await getDraft(principal,tenantId,id,config))
    // O card do resultado também mostra nomes (contas, produtos) e o documento já atualizado.
    const proposta=(view as {proposta?:{tipo?:string;dados?:unknown}}).proposta
    const contexto=proposta?.tipo&&proposta.dados?await proposalContext(tenantId,proposta as Proposal).catch(()=>null):null
    return contexto?{...view,referencias:{cliente:null,fornecedor:null,itens:[],...contexto}}:view
  },
  // Configurações › IA e chat: se esta pessoa, nesta empresa, quer prévia antes desta gravação.
  precisaPrevia:(principal:PluginPrincipal,tenantId:number,tool:string,tipo:string|null)=>gravacaoPrecisaPrevia(tenantId,principal.userId,tool,tipo),
}
// Sem precisaPrevia (testes e fluxos antigos) toda gravação mostra a prévia.
export type ActionDependencies = Omit<typeof actionDependencies,'precisaPrevia'> & {precisaPrevia?:typeof actionDependencies.precisaPrevia}
