import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {productInvoiceActionSchema} from '../../../shared/productInvoiceContracts'
import {getProductInvoiceFile} from '../../../server/fiscal/nfe/arquivosNota'
import {actOnProductInvoice} from '../../../server/fiscal/nfe/productInvoiceRepository'

type RouteContext={params:Promise<{id:string;operation?:string}>}
const FILES={danfe:'danfe','xml':'xml','xml-cancelamento':'xml-cancelamento','xml-correcao':'xml-correcao'} as const
export const GET=withErpHttp(async(request:Request,route:RouteContext)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const {id,operation}=await route.params
 const tipo=FILES[(operation||'') as keyof typeof FILES]
 if(!tipo)return erpFailure('Operação não encontrada.',404)
 const seq=new URL(request.url).searchParams.get('seq')
 const file=await getProductInvoiceFile(ctx.tenantId,Number(id),tipo,seq?z.coerce.number().int().min(1).max(20).parse(seq):undefined)
 const pdf=tipo==='danfe'
 return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':pdf?'application/pdf':'application/xml; charset=utf-8',
  'Content-Disposition':`${pdf?'inline':'attachment'}; filename="${file.name}"`,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}})
},{operation:'GET /api/erp/notas-produto/[id]/[operation]',authentication:'session',maxBodyBytes:65536})
export const POST=withErpHttp(async(request:Request,route:RouteContext)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.gerenciar');if(!ctx)return erpFailure('Acesso negado.',403)
 const {id,operation}=await route.params
 const action=(['emitir','consultar','cancelar','corrigir','excluir'] as const).find(item=>item===operation)
 if(!action)return erpFailure('Operação não encontrada.',404)
 const body=await parseErpBody(request,productInvoiceActionSchema.omit({acao:true}))
 return NextResponse.json(await actOnProductInvoice(ctx.tenantId,ctx.sharedUserId,Number(id),{...body,acao:action}))
},{operation:'POST /api/erp/notas-produto/[id]/[operation]',authentication:'session',maxBodyBytes:65536})
