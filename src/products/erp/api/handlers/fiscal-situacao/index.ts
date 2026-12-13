import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {fiscalSituation} from '../../../server/fiscal/readiness'

// Dados fiscais da empresa e provedor (simulado ou real, ambiente e se a chave está salva).
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar')
 return NextResponse.json(await fiscalSituation(ctx.tenantId))
},{operation:'GET /api/erp/fiscal/situacao',authentication:'session',maxBodyBytes:65536})
