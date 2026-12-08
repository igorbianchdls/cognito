import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {fiscalProviderSchema,getFiscalProviderSettings,setFiscalProvider} from '../../../server/fiscal/settings'
import {credentialInputSchema,saveProviderCredential} from '../../../server/fiscal/credenciais'

// Provedor de emissão da empresa (simulador ou real), a chave do provedor (cifrada; a tela só vê os 4 últimos
// caracteres) e o cadastro do aviso (webhook) no provedor.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getFiscalProviderSettings(ctx.tenantId))
},{operation:'GET /api/erp/notas-servico/configuracao/provedor',authentication:'session'})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,fiscalProviderSchema)
 return NextResponse.json(await setFiscalProvider(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'PUT /api/erp/notas-servico/configuracao/provedor',authentication:'session',maxBodyBytes:4096})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,credentialInputSchema)
 return NextResponse.json(await saveProviderCredential(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'POST /api/erp/notas-servico/configuracao/provedor',authentication:'session',maxBodyBytes:4096})
