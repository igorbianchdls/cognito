import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {moveSerials,serialExitSchema} from '../../../server/estoque/lotsSerialsRepository'

// Liga números de série a uma venda, dá baixa ou devolve ao estoque.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.movimentar')
 return NextResponse.json(await moveSerials(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,serialExitSchema)))
},{operation:'POST /api/erp/estoque/series/movimentar',authentication:'session',maxBodyBytes:65536})
