import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {productInvoiceKeySchema,returnInvoiceCreateSchema} from '../../../shared/productInvoiceContracts'
import {createReturnInvoice,previewReturnInvoice} from '../../../server/fiscal/nfe/productInvoiceRepository'

// NF-e de devolução (de venda ou de compra). GET: prévia da origem (?devolucao_id= ou ?compra_id=, com &parcial= na devolução de parte). POST: cria o rascunho;
// emitir, consultar, cancelar e baixar arquivos são as ações de /api/erp/notas-produto/[id].
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const p=new URL(request.url).searchParams
 const origem=p.get('compra_id')?{tipo:'devolucao_compra',compra_id:p.get('compra_id'),...(p.get('parcial')?{parcial:p.get('parcial')}:{})}:{tipo:'devolucao_venda',devolucao_id:p.get('devolucao_id')}
 return NextResponse.json(await previewReturnInvoice(ctx.tenantId,origem))
},{operation:'GET /api/erp/notas-devolucao',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const body=await parseErpBody(request,z.object({chave_operacao:productInvoiceKeySchema,dados:returnInvoiceCreateSchema}).strict())
 const result=await createReturnInvoice(ctx.tenantId,ctx.sharedUserId,body.dados,body.chave_operacao)
 return NextResponse.json(result,{status:result.reused?200:201})
},{operation:'POST /api/erp/notas-devolucao',authentication:'session',maxBodyBytes:65536})
