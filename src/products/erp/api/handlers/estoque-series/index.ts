import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {listSerials,registerSerials,serialFiltersSchema,serialRegisterSchema} from '../../../server/estoque/lotsSerialsRepository'

// Números de série: lista por situação e cadastro das unidades que já estão no estoque.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.visualizar')
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const filters=serialFiltersSchema.safeParse(params);if(!filters.success)return erpFailure(filters.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await listSerials(ctx.tenantId,filters.data))
},{operation:'GET /api/erp/estoque/series',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.movimentar')
 return NextResponse.json(await registerSerials(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,serialRegisterSchema)))
},{operation:'POST /api/erp/estoque/series',authentication:'session',maxBodyBytes:262144})
