import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {checkCardInvoice} from '../../../server/financeiro/corporateCardsRepository'

type Context={params:Promise<{id:string}>}
// Confere a fatura com o total informado pelo banco.
export const PATCH=withErpHttp(async(request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 const id=Number((await context.params).id);if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Fatura inválida.',400)
 const body=await parseErpBody(request,z.object({total_banco:z.number().min(0).nullable()}).strict())
 return NextResponse.json(await checkCardInvoice(ctx.tenantId,ctx.sharedUserId,id,body.total_banco))
},{operation:'PATCH /api/erp/cartoes-corporativos/faturas/[id]',authentication:'session',maxBodyBytes:65536})
