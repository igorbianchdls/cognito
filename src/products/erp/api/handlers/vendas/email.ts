import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {ErpDomainError} from '../../../shared/erpErrors'
import {saleEmailDraft,saleEmailSchema,sendSaleEmail} from '../../../server/vendas/saleEmail'

type RouteContext={params:Promise<{id:string}>}
async function saleId(context:RouteContext){
 const id=Number((await context.params).id)
 if(!Number.isInteger(id)||id<=0)throw new ErpDomainError('VALIDATION_ERROR','Venda inválida.',400)
 return id
}
// Prévia do e-mail da venda/orçamento (destinatário, assunto e mensagem do modelo de Configurações › Vendas).
export const GET=withErpHttp(async(_request:Request,context:RouteContext)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await saleEmailDraft(ctx.tenantId,await saleId(context)))
},{operation:'GET /api/erp/vendas/[id]/email',authentication:'session',maxBodyBytes:65536})
// Envia a venda (resumo) ou o orçamento (PDF anexo) por e-mail ao cliente.
export const POST=withErpHttp(async(request:Request,context:RouteContext)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar')
 return NextResponse.json(await sendSaleEmail(ctx.tenantId,ctx.sharedUserId,await saleId(context),await parseErpBody(request,saleEmailSchema)))
},{operation:'POST /api/erp/vendas/[id]/email',authentication:'session',maxBodyBytes:65536})
