import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {listReminderQueue,reminderConfigSchema,saveReminderConfig} from '../../../server/financeiro/collectionReminders'

// Lembretes de cobrança: fila de hoje, parcelas em aberto, histórico e a configuração.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.visualizar')
 return NextResponse.json(await listReminderQueue(ctx.tenantId))
},{operation:'GET /api/erp/financeiro/lembretes',authentication:'session',maxBodyBytes:65536})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await saveReminderConfig(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,reminderConfigSchema)))
},{operation:'PUT /api/erp/financeiro/lembretes',authentication:'session',maxBodyBytes:65536})
