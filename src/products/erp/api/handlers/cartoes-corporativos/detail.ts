import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {cardSchema,saveCard} from '../../../server/financeiro/corporateCardsRepository'

type Context={params:Promise<{id:string}>}
export const PUT=withErpHttp(async(request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 const id=Number((await context.params).id);if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Cartão inválido.',400)
 return NextResponse.json(await saveCard(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,cardSchema),id))
},{operation:'PUT /api/erp/cartoes-corporativos/[id]',authentication:'session',maxBodyBytes:65536})
