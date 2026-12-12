import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {actOnReceivedInvoice,receivedActionSchema} from '../../../server/fiscal/nfe/receivedInvoicesRepository'

// Manifestação do destinatário e importação como compra de uma nota recebida.
export const POST=withErpHttp(async(request:Request,context:{params:Promise<{id:string}>})=>{
 const ctx=await resolveErpApiAccess('erp.compras.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const id=Number((await context.params).id)
 if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Nota recebida inválida.',400)
 const body=await parseErpBody(request,receivedActionSchema)
 return NextResponse.json(await actOnReceivedInvoice(ctx.tenantId,ctx.sharedUserId,id,body))
},{operation:'POST /api/erp/notas-recebidas/[id]',authentication:'session',maxBodyBytes:65536})
