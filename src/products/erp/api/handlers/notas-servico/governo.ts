import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {getGovernoConfig,governoConfigSchema,saveGovernoConfig} from '../../../server/fiscal/governo/configuracao'

// NFS-e pela API do governo: rota (automática, sempre governo, sempre provedor), séries, inscrição municipal,
// percentual de tributos e a situação da empresa (certificado, município, homologação, notas do mês).
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await getGovernoConfig(ctx.tenantId))
},{operation:'GET /api/erp/notas-servico/configuracao/governo',authentication:'session'})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,governoConfigSchema)
 return NextResponse.json(await saveGovernoConfig(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'PUT /api/erp/notas-servico/configuracao/governo',authentication:'session',maxBodyBytes:4096})
