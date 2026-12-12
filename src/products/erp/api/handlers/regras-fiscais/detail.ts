import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {fiscalRuleSchema} from '../../../shared/fiscalRuleContracts'
import {deleteFiscalRule,saveFiscalRule} from '../../../server/fiscal/nfe/fiscalRulesRepository'

type Context={params:Promise<{id:string}>}
const ruleId=async(context:Context)=>{const id=Number((await context.params).id);return Number.isSafeInteger(id)&&id>0?id:null}
export const PUT=withErpHttp(async(request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const id=await ruleId(context);if(!id)return erpFailure('Regra inválida.',400)
 const body=await parseErpBody(request,z.object({versao:z.number().int().positive().optional(),dados:fiscalRuleSchema}).strict())
 return NextResponse.json(await saveFiscalRule(ctx.tenantId,ctx.sharedUserId,body.dados,id,body.versao))
},{operation:'PUT /api/erp/regras-fiscais/[id]',authentication:'session',maxBodyBytes:65536})
export const DELETE=withErpHttp(async(_request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const id=await ruleId(context);if(!id)return erpFailure('Regra inválida.',400)
 return NextResponse.json(await deleteFiscalRule(ctx.tenantId,ctx.sharedUserId,id))
},{operation:'DELETE /api/erp/regras-fiscais/[id]',authentication:'session',maxBodyBytes:65536})
