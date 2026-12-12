import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {projectedCashFlow,projectionSchema} from '../../../server/financeiro/projectedCashFlow'

// Fluxo de caixa projetado com cenários (atraso, inadimplência, despesas a mais).
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const input=projectionSchema.safeParse(params);if(!input.success)return erpFailure(input.error.issues[0]?.message??'Parâmetro inválido.',400)
 return NextResponse.json(await projectedCashFlow(ctx.tenantId,input.data))
},{operation:'GET /api/erp/financeiro/fluxo-projetado',authentication:'session',maxBodyBytes:65536})
