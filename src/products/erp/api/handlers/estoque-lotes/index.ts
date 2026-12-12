import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {listLots,lotFiltersSchema,lotReclassifySchema,reclassifyLot} from '../../../server/estoque/lotsSerialsRepository'

const query=(request:Request)=>Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
// Lotes com saldo, validade e avisos de vencimento.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.visualizar')
 const filters=lotFiltersSchema.safeParse(query(request));if(!filters.success)return erpFailure(filters.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await listLots(ctx.tenantId,filters.data))
},{operation:'GET /api/erp/estoque/lotes',authentication:'session',maxBodyBytes:65536})
// Identificar lote: passa quantidade de um lote (ex.: SEM LOTE) para outro, sem mexer no saldo.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.ajustar')
 return NextResponse.json(await reclassifyLot(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,lotReclassifySchema)))
},{operation:'POST /api/erp/estoque/lotes',authentication:'session',maxBodyBytes:65536})
