import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody} from '../../http/responses'
import {loanPreviewSchema,loanSchedule} from '../../../server/financeiro/loansRepository'

// Simula o cronograma (Price ou SAC) antes de contratar.
export const POST=withErpHttp(async(request:Request)=>{
 await resolveErpApiAccess('erp.financeiro.visualizar')
 const body=await parseErpBody(request,loanPreviewSchema)
 const rows=loanSchedule(body)
 return NextResponse.json({cronograma:rows,total_juros:Math.round(rows.reduce((sum,row)=>sum+row.juros,0)*100)/100,total_pago:Math.round(rows.reduce((sum,row)=>sum+row.parcela,0)*100)/100})
},{operation:'POST /api/erp/emprestimos/simular',authentication:'session',maxBodyBytes:65536})
