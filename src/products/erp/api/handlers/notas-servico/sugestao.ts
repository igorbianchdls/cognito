import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {suggestServiceInvoiceFields} from '../../../server/fiscal/nfse/serviceInvoiceRepository'

// Preenchimento do formulário da NFS-e a partir dos cadastros (município do cliente e ISS da configuração) ou da venda, que
// traz também o cliente e os serviços com o desconto já dividido.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const params=new URL(request.url).searchParams,id=(name:string)=>z.coerce.number().int().positive().parse(params.get(name))
 return NextResponse.json(await suggestServiceInvoiceFields(ctx.tenantId,params.has('venda_id')?{vendaId:id('venda_id')}:{clienteId:id('cliente_id')}))
},{operation:'GET /api/erp/notas-servico/sugestao',authentication:'session'})
