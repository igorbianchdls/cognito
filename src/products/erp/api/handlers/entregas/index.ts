import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {deliveryFiltersSchema,deliveryUpdateSchema,listDeliveries,updateDeliveries} from '../../../server/vendas/deliveriesRepository'

// Separação e entrega das vendas confirmadas.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const input=deliveryFiltersSchema.safeParse(params);if(!input.success)return erpFailure(input.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await listDeliveries(ctx.tenantId,input.data))
},{operation:'GET /api/erp/vendas/entregas',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar')
 return NextResponse.json(await updateDeliveries(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,deliveryUpdateSchema)))
},{operation:'POST /api/erp/vendas/entregas',authentication:'session',maxBodyBytes:65536})
