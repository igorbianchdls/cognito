import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {suggestServiceInvoiceFields} from '../../../server/fiscal/nfse/serviceInvoiceRepository'

// Preenchimento do formulário da NFS-e a partir dos cadastros: município do cliente e ISS da configuração.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const clienteId=z.coerce.number().int().positive().parse(new URL(request.url).searchParams.get('cliente_id'))
 return NextResponse.json(await suggestServiceInvoiceFields(ctx.tenantId,clienteId))
},{operation:'GET /api/erp/notas-servico/sugestao',authentication:'session'})
