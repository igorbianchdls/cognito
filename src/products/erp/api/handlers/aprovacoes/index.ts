import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess,resolveErpApiAnyAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {approvalConfigSchema,approvalFiltersSchema,listApprovals,saveApprovalConfig} from '../../../server/core/approvalsRepository'

// Fila de aprovações (pagamento, compra, desconto) e os limites da empresa.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAnyAccess(['erp.financeiro.visualizar','erp.compras.visualizar','erp.vendas.visualizar','erp.configuracoes.gerenciar'])
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const filters=approvalFiltersSchema.safeParse(params)
 if(!filters.success)return erpFailure(filters.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json({...await listApprovals(ctx.tenantId,filters.data),pode_decidir:ctx.capabilities.includes('erp.configuracoes.gerenciar')})
},{operation:'GET /api/erp/aprovacoes',authentication:'session',maxBodyBytes:65536})
export const PUT=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.configuracoes.gerenciar')
 const body=await parseErpBody(request,approvalConfigSchema)
 return NextResponse.json(await saveApprovalConfig(ctx.tenantId,ctx.sharedUserId,body))
},{operation:'PUT /api/erp/aprovacoes',authentication:'session',maxBodyBytes:65536})
