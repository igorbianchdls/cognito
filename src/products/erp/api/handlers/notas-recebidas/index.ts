import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {listReceivedInvoices,syncReceivedInvoices} from '../../../server/fiscal/nfe/receivedInvoicesRepository'

// Notas recebidas (NF-e emitidas contra o CNPJ da empresa), lidas do provedor fiscal.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.compras.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const params=new URL(request.url).searchParams
 const pagina=Number(params.get('pagina')||1)
 return NextResponse.json(await listReceivedInvoices(ctx.tenantId,{situacao:params.get('situacao')||undefined,pagina:Number.isSafeInteger(pagina)&&pagina>0?pagina:1}))
},{operation:'GET /api/erp/notas-recebidas',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.compras.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 await parseErpBody(request,z.object({acao:z.literal('sincronizar')}).strict())
 return NextResponse.json(await syncReceivedInvoices(ctx.tenantId,ctx.sharedUserId))
},{operation:'POST /api/erp/notas-recebidas',authentication:'session',maxBodyBytes:65536})
