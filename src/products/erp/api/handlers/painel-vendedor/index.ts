import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {sellerDashboard,sellerDashboardSchema} from '../../../server/vendas/sellerDashboard'

// Painel do vendedor: meta, vendido, comissão prevista e ranking do mês.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const input=sellerDashboardSchema.safeParse(params);if(!input.success)return erpFailure(input.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await sellerDashboard(ctx.tenantId,input.data))
},{operation:'GET /api/erp/vendas/painel-vendedor',authentication:'session',maxBodyBytes:65536})
