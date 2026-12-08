import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {parseErpBody,erpFailure} from '../../http/responses'
import {serviceInvoiceActionSchema,simulationScenarioSchema} from '../../../shared/serviceInvoiceContracts'
import {actOnServiceInvoice,validateServiceInvoice,validateServiceInvoiceAtProvider,getServiceInvoicePdf,getServiceInvoiceXml,getServiceInvoice} from '../../../server/fiscal/nfse/serviceInvoiceRepository'

type RouteContext={params:Promise<{id:string;operation?:string}>}
const access=async(manage=false)=>resolveErpApiAccess(manage?'erp.vendas.gerenciar':'erp.vendas.visualizar')
export const GET=withErpHttp(async(request:Request,route:RouteContext)=>{
 const ctx=await access();if(!ctx)return erpFailure('Acesso negado.',403)
 const {id,operation}=await route.params
 if(operation==='validar')return NextResponse.json(await validateServiceInvoice(ctx.tenantId,Number(id)))
 if(operation==='pdf'){
  const params=new URL(request.url).searchParams,requested=params.get('versao'),layout=params.get('layout'),version=requested?z.coerce.number().int().positive().parse(requested):undefined
  const file=await getServiceInvoicePdf(ctx.tenantId,Number(id),version,layout?z.coerce.number().int().positive().parse(layout):undefined)
  const mode=String((await getServiceInvoice(ctx.tenantId,Number(id))).record.modo_operacao)
  return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':`inline; filename="${file.name}"`,'X-Content-Type-Options':'nosniff','X-Fiscal-Mode':mode,'X-PDF-Layout-Version':String(file.layoutVersion),'X-PDF-Storage':file.source,'Cache-Control':'private, no-store'}})
 }
 if(operation==='xml'){
  const file=await getServiceInvoiceXml(ctx.tenantId,Number(id))
  const mode=String((await getServiceInvoice(ctx.tenantId,Number(id))).record.modo_operacao)
  return new Response(file.content,{headers:{'Content-Type':'application/xml; charset=utf-8','Content-Disposition':`attachment; filename="${file.name}"`,'X-Content-Type-Options':'nosniff','X-Fiscal-Mode':mode}})
 }
 return erpFailure('Operação não encontrada.',404)
},{"operation":"GET /api/erp/notas-servico/[id]/[operation]","authentication":"session","maxBodyBytes":65536})
export const POST=withErpHttp(async(request:Request,route:RouteContext)=>{
 const ctx=await access(true);if(!ctx)return erpFailure('Acesso negado.',403)
 const {id,operation}=await route.params
 // "Validar no provedor": confere a nota no provedor real sem emitir (sem certificado, sem crédito).
 if(operation==='validar-provedor')return NextResponse.json(await validateServiceInvoiceAtProvider(ctx.tenantId,ctx.sharedUserId,Number(id)))
 const action={simular:'emitir',emitir:'emitir',consultar:'consultar',cancelar:'cancelar',excluir:'excluir'}[operation||'']
 if(!action)return erpFailure('Operação não encontrada.',404)
 const body=await parseErpBody(request,z.object({chave_operacao:serviceInvoiceActionSchema.shape.chave_operacao,versao:serviceInvoiceActionSchema.shape.versao,cenario:simulationScenarioSchema.optional(),motivo:serviceInvoiceActionSchema.shape.motivo,codigo_motivo:serviceInvoiceActionSchema.shape.codigo_motivo}).strict())
 return NextResponse.json(await actOnServiceInvoice(ctx.tenantId,ctx.sharedUserId,Number(id),{...body,acao:action as 'emitir'}))
},{"operation":"POST /api/erp/notas-servico/[id]/[operation]","authentication":"session","maxBodyBytes":65536})
