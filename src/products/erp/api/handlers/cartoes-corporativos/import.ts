import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {cardImportSchema,importCardInvoice} from '../../../server/financeiro/corporateCardsRepository'

// Importa a fatura do cartão do arquivo do banco (OFX ou CSV) na competência aberta; simular:true só mostra o que entraria.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await importCardInvoice(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,cardImportSchema)))
},{operation:'POST /api/erp/cartoes-corporativos/importar',authentication:'session',maxBodyBytes:2_500_000})
