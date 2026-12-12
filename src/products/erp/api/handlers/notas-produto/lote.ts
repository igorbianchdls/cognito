import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {emitProductInvoiceBatch,listBatchEligibleSales,productInvoiceBatchSchema} from '../../../server/fiscal/nfe/productInvoiceBatch'

// Emissão de NF-e/NFC-e em lote a partir de vendas confirmadas.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 return NextResponse.json(await listBatchEligibleSales(ctx.tenantId))
},{operation:'GET /api/erp/notas-produto/lote',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,productInvoiceBatchSchema)
 return NextResponse.json(await emitProductInvoiceBatch(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'POST /api/erp/notas-produto/lote',authentication:'session',maxBodyBytes:65536})
