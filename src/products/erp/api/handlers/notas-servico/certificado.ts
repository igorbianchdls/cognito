import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {certificateUploadSchema,getFiscalCertificate,saveFiscalCertificate} from '../../../server/fiscal/certificados'

// Certificado digital A1 da empresa: consulta da situação (sem nada secreto) e envio do .pfx com a senha.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getFiscalCertificate(ctx.tenantId))
},{operation:'GET /api/erp/notas-servico/configuracao/certificado',authentication:'session'})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,certificateUploadSchema)
 return NextResponse.json(await saveFiscalCertificate(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'PUT /api/erp/notas-servico/configuracao/certificado',authentication:'session',maxBodyBytes:131072})
