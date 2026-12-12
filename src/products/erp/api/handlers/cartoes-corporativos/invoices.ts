import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {cardInvoiceCloseSchema,closeCardInvoice} from '../../../server/financeiro/corporateCardsRepository'

// Fecha a fatura do mês: cria a conta a pagar ao emissor com rateio por categoria.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await closeCardInvoice(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,cardInvoiceCloseSchema)))
},{operation:'POST /api/erp/cartoes-corporativos/faturas',authentication:'session',maxBodyBytes:65536})
