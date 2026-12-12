import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {removeCardEntry} from '../../../server/financeiro/corporateCardsRepository'

type Context={params:Promise<{id:string}>}
export const DELETE=withErpHttp(async(_request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 const id=Number((await context.params).id);if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Lançamento inválido.',400)
 return NextResponse.json(await removeCardEntry(ctx.tenantId,ctx.sharedUserId,id))
},{operation:'DELETE /api/erp/cartoes-corporativos/lancamentos/[id]',authentication:'session',maxBodyBytes:65536})
