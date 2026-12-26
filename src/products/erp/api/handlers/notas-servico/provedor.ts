import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {fiscalProviderSchema,getFiscalProviderSettings,setFiscalProvider} from '../../../server/fiscal/settings'

// Como a empresa emite: simulador (sem validade) ou governo (NFS-e pela API nacional, NF-e e NFC-e pela SEFAZ).
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getFiscalProviderSettings(ctx.tenantId))
},{operation:'GET /api/erp/notas-servico/configuracao/provedor',authentication:'session'})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,fiscalProviderSchema)
 return NextResponse.json(await setFiscalProvider(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'PUT /api/erp/notas-servico/configuracao/provedor',authentication:'session',maxBodyBytes:4096})
