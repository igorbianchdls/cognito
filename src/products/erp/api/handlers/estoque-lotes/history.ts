import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {lotHistory} from '../../../server/estoque/lotsSerialsRepository'

type Context={params:Promise<{id:string}>}
// Movimentos de um lote (rastreabilidade: de que compra veio, em que venda saiu).
export const GET=withErpHttp(async(_request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.visualizar')
 const id=Number((await context.params).id);if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Lote inválido.',400)
 return NextResponse.json(await lotHistory(ctx.tenantId,id))
},{operation:'GET /api/erp/estoque/lotes/[id]/historico',authentication:'session',maxBodyBytes:65536})
