import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {fiscalReadiness,fiscalReadinessSchema} from '../../../server/fiscal/readiness'

// O que falta para emitir nota real (empresa, provedor, cadastros e, com venda_id, a venda).
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const input=fiscalReadinessSchema.safeParse(params);if(!input.success)return erpFailure(input.error.issues[0]?.message??'Parâmetro inválido.',400)
 return NextResponse.json(await fiscalReadiness(ctx.tenantId,input.data))
},{operation:'GET /api/erp/fiscal/pendencias',authentication:'session',maxBodyBytes:65536})
