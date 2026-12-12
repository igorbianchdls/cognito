import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {getNumberDisableXml} from '../../../server/fiscal/nfe/numberDisableRepository'

// XML da inutilização homologada pela SEFAZ.
export const GET=withErpHttp(async(_request:Request,context:{params:Promise<{id:string}>})=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const id=Number((await context.params).id)
 if(!Number.isSafeInteger(id)||id<=0)return erpFailure('Inutilização inválida.',400)
 const file=await getNumberDisableXml(ctx.tenantId,id)
 return new Response(file.xml,{headers:{'content-type':'application/xml; charset=utf-8','content-disposition':`attachment; filename="${file.nome}"`,'cache-control':'no-store'}})
},{operation:'GET /api/erp/inutilizacoes-nfe/[id]',authentication:'session',maxBodyBytes:65536})
