import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {addCardEntry,cardEntrySchema} from '../../../server/financeiro/corporateCardsRepository'

// Compra (ou estorno) no cartão; parcelada, cada parcela cai numa fatura.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await addCardEntry(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,cardEntrySchema)))
},{operation:'POST /api/erp/cartoes-corporativos/lancamentos',authentication:'session',maxBodyBytes:65536})
