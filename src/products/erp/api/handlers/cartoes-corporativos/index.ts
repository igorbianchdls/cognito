import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {cardSchema,listCards,saveCard} from '../../../server/financeiro/corporateCardsRepository'

// Cartões corporativos, lançamentos e faturas.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.visualizar')
 const month=new URL(request.url).searchParams.get('mes')
 return NextResponse.json(await listCards(ctx.tenantId,month&&/^\d{4}-\d{2}$/.test(month)?month:undefined))
},{operation:'GET /api/erp/cartoes-corporativos',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await saveCard(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,cardSchema)))
},{operation:'POST /api/erp/cartoes-corporativos',authentication:'session',maxBodyBytes:65536})
