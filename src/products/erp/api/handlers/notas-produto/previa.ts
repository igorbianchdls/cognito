import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {previewProductInvoice} from '../../../server/fiscal/nfe/productInvoiceRepository'

// Prévia da NF-e de uma venda (o que vai na nota e o que falta nos cadastros).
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
