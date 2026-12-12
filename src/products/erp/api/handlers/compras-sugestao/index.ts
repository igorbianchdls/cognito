import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {createPurchasesFromSuggestions,listPurchaseSuggestions,purchaseSuggestionOrderSchema} from '../../../server/compras/purchaseSuggestionsRepository'

// Sugestão de compra pelo estoque mínimo e geração dos pedidos em rascunho por fornecedor.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.compras.visualizar')
 return NextResponse.json(await listPurchaseSuggestions(ctx.tenantId))
},{operation:'GET /api/erp/compras/sugestao',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.compras.gerenciar')
 const body=await parseErpBody(request,purchaseSuggestionOrderSchema)
 return NextResponse.json(await createPurchasesFromSuggestions(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'POST /api/erp/compras/sugestao',authentication:'session',maxBodyBytes:262144})
