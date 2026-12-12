import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {reminderSendSchema,sendReminderNow} from '../../../server/financeiro/collectionReminders'

// Envia agora o lembrete de uma parcela: e-mail, ou registra e devolve o link do WhatsApp.
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await sendReminderNow(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,reminderSendSchema)))
},{operation:'POST /api/erp/financeiro/lembretes/enviar',authentication:'session',maxBodyBytes:65536})
