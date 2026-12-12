import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {fiscalRuleSchema} from '../../../shared/fiscalRuleContracts'
import {listFiscalRules,saveFiscalRule} from '../../../server/fiscal/nfe/fiscalRulesRepository'

// Regras fiscais (cenários) da NF-e: CFOP, ICMS, ST, DIFAL, IPI, PIS/COFINS e IBS/CBS por operação, destino e produto.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 return NextResponse.json(await listFiscalRules(ctx.tenantId))
},{operation:'GET /api/erp/regras-fiscais',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,fiscalRuleSchema)
 return NextResponse.json(await saveFiscalRule(ctx.tenantId,ctx.sharedUserId,body),{status:201})
},{operation:'POST /api/erp/regras-fiscais',authentication:'session',maxBodyBytes:65536})
