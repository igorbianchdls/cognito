import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {productInvoiceCreateSchema,productInvoiceKeySchema} from '../../../shared/productInvoiceContracts'
import {createProductInvoice,listProductInvoices} from '../../../server/fiscal/nfe/productInvoiceRepository'

// NF-e e NFC-e de venda de produtos (provedor fiscal real).
const access=async(manage=false)=>resolveErpApiAccess(manage?'erp.vendas.gerenciar':'erp.vendas.visualizar')
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await access();if(!ctx)return erpFailure('Acesso negado.',403)
 const p=new URL(request.url).searchParams
 const input=z.object({venda_id:z.coerce.number().int().positive().optional(),busca:z.string().max(200).optional(),
  status:z.enum(['rascunho','aguardando_retorno','emitida','cancelada','falha']).optional(),pagina:z.coerce.number().int().min(1).max(10000),por_pagina:z.coerce.number().int().min(1).max(50)})
  .parse({venda_id:p.get('venda_id')||undefined,busca:p.get('busca')||undefined,status:p.get('status')||undefined,pagina:p.get('pagina')||1,por_pagina:p.get('por_pagina')||20})
 return NextResponse.json(await listProductInvoices(ctx.tenantId,input))
},{operation:'GET /api/erp/notas-produto',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await access(true);if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,z.object({chave_operacao:productInvoiceKeySchema,dados:productInvoiceCreateSchema}).strict())
 const result=await createProductInvoice(ctx.tenantId,ctx.sharedUserId,body.dados,body.chave_operacao)
 return NextResponse.json(result,{status:result.reused?200:201})
},{operation:'POST /api/erp/notas-produto',authentication:'session',maxBodyBytes:65536})
