import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {getProductInvoice} from '../../../server/fiscal/nfe/productInvoiceRepository'

type RouteContext={params:Promise<{id:string}>}
export const GET=withErpHttp(async(_request:Request,route:RouteContext)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const {id}=await route.params
 return NextResponse.json(await getProductInvoice(ctx.tenantId,Number(id)))
},{operation:'GET /api/erp/notas-produto/[id]',authentication:'session',maxBodyBytes:65536})
