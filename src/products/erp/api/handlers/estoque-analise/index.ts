import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {stockAnalysis,stockAnalysisSchema} from '../../../server/estoque/stockAnalysis'

// Curva ABC, giro e cobertura por produto.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const filters=stockAnalysisSchema.safeParse(params);if(!filters.success)return erpFailure(filters.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await stockAnalysis(ctx.tenantId,filters.data))
},{operation:'GET /api/erp/estoque/analise',authentication:'session',maxBodyBytes:65536})
