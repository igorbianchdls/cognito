import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {createLoan,listLoans,loanSchema} from '../../../server/financeiro/loansRepository'

// Empréstimos e financiamentos: lista com saldo devedor e contratação (gera as parcelas no contas a pagar).
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.visualizar')
 return NextResponse.json(await listLoans(ctx.tenantId))
},{operation:'GET /api/erp/emprestimos',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.financeiro.gerenciar')
 return NextResponse.json(await createLoan(ctx.tenantId,ctx.sharedUserId,await parseErpBody(request,loanSchema)))
},{operation:'POST /api/erp/emprestimos',authentication:'session',maxBodyBytes:65536})
