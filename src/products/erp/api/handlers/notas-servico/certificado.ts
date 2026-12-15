import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {certificateUploadSchema,getFiscalCertificate,saveFiscalCertificate} from '../../../server/fiscal/certificados'
import {sincronizarCertificadoNaNotaas} from '../../../server/fiscal/notaasConta'

// Certificado digital A1 da empresa: consulta da situação (sem nada secreto) e envio do .pfx com a senha.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getFiscalCertificate(ctx.tenantId))
},{operation:'GET /api/erp/notas-servico/configuracao/certificado',authentication:'session'})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,certificateUploadSchema)
 const saved=await saveFiscalCertificate(ctx.tenantId,ctx.sharedUserId,body)
 // Empresa já na Notaas do Otto: leva o certificado novo para lá. Se falhar, a próxima ativação reenvia.
 const notaas=saved.reused?null:await sincronizarCertificadoNaNotaas(ctx.tenantId).then(()=>null).catch((error:unknown)=>error instanceof Error?error.message:'Não foi possível enviar o certificado à Notaas.')
 return NextResponse.json(notaas?{...saved,aviso_notaas:notaas}:saved)
},{operation:'PUT /api/erp/notas-servico/configuracao/certificado',authentication:'session',maxBodyBytes:131072})
