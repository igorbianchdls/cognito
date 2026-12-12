import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {approvalDecisionSchema,decideApproval} from '../../../server/core/approvalsRepository'

type Context={params:Promise<{id:string}>}
// Aprovar ou recusar um pedido pendente (quem pediu não decide o próprio).
export const POST=withErpHttp(async(request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const id=Number((await context.params).id);if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Pedido inválido.',400)
 const body=await parseErpBody(request,approvalDecisionSchema)
 return NextResponse.json(await decideApproval(ctx.tenantId,ctx.sharedUserId,id,body))
},{operation:'POST /api/erp/aprovacoes/[id]',authentication:'session',maxBodyBytes:65536})
