import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {previewProductInvoice,validateProductInvoiceAtProvider} from '../../../server/fiscal/nfe/productInvoiceRepository'

// Prévia da NF-e de uma venda (o que vai na nota e o que falta nos cadastros) e validação no provedor sem emitir.
const query=(request:Request)=>{
 const p=new URL(request.url).searchParams
 return z.object({venda_id:z.coerce.number().int().positive(),modelo:z.coerce.number().int().refine(v=>v===55||v===65).default(55)})
  .parse({venda_id:p.get('venda_id'),modelo:p.get('modelo')||undefined}) as {venda_id:number;modelo:55|65}
}
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const input=query(request)
 return NextResponse.json(await previewProductInvoice(ctx.tenantId,input.venda_id,input.modelo))
},{operation:'GET /api/erp/notas-produto/previa',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,z.object({venda_id:z.number().int().positive(),modelo:z.union([z.literal(55),z.literal(65)]).default(55)}).strict())
 return NextResponse.json(await validateProductInvoiceAtProvider(ctx.tenantId,body.venda_id,body.modelo))
},{operation:'POST /api/erp/notas-produto/previa',authentication:'session',maxBodyBytes:65536})
