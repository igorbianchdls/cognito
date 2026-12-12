import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {emailFiscalDocument,fiscalEmailSchema} from '../../../server/fiscal/fiscalDocumentsRepository'

// Envia o PDF (DANFE) e o XML da nota emitida por e-mail.
export const POST=withErpHttp(async(request:Request,context:{params:Promise<{id:string}>})=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const id=Number((await context.params).id)
 if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Nota inválida.',400)
 const body=await parseErpBody(request,fiscalEmailSchema)
 return NextResponse.json(await emailFiscalDocument(ctx.tenantId,ctx.sharedUserId,id,body))
},{operation:'POST /api/erp/documentos-fiscais/[id]/email',authentication:'session',maxBodyBytes:65536})
