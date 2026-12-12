import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {productInvoiceKeySchema} from '../../../shared/productInvoiceContracts'
import {disableNumbers,listNumberDisables,numberDisableSchema} from '../../../server/fiscal/nfe/numberDisableRepository'

// Inutilização de numeração da NF-e/NFC-e na SEFAZ, pelo provedor fiscal.
export const GET=withErpHttp(async()=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 return NextResponse.json(await listNumberDisables(ctx.tenantId))
},{operation:'GET /api/erp/inutilizacoes-nfe',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,z.object({chave_operacao:productInvoiceKeySchema,dados:numberDisableSchema}).strict())
 return NextResponse.json(await disableNumbers(ctx.tenantId,ctx.sharedUserId,body.dados,body.chave_operacao))
},{operation:'POST /api/erp/inutilizacoes-nfe',authentication:'session',maxBodyBytes:65536})
