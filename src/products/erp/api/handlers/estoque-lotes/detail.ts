import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {lotValiditySchema,updateLotValidity} from '../../../server/estoque/lotsSerialsRepository'

type Context={params:Promise<{id:string}>}
const lotId=async(context:Context)=>{const id=Number((await context.params).id);return Number.isSafeInteger(id)&&id>0?id:null}
// Validade e fabricação do lote.
export const PATCH=withErpHttp(async(request:Request,context:Context)=>{
 const ctx=await resolveErpApiAccess('erp.estoque.movimentar')
 const id=await lotId(context);if(!id)return erpFailure('Lote inválido.',400)
 return NextResponse.json(await updateLotValidity(ctx.tenantId,ctx.sharedUserId,id,await parseErpBody(request,lotValiditySchema)))
},{operation:'PATCH /api/erp/estoque/lotes/[id]',authentication:'session',maxBodyBytes:65536})
