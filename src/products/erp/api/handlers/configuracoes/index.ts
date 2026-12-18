import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {companySettingsSchema,getCompanySettings,saveCompanySettings} from '../../../server/core/companySettings'

// Configurações gerais do ERP (Estoque › verificar estoque ao criar venda; Vendas › modelo do e-mail).
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getCompanySettings(ctx.tenantId))
},{operation:'GET /api/erp/configuracoes',authentication:'session',maxBodyBytes:65536})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 return NextResponse.json(await saveCompanySettings(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,companySettingsSchema)))
},{operation:'PUT /api/erp/configuracoes',authentication:'session',maxBodyBytes:65536})
