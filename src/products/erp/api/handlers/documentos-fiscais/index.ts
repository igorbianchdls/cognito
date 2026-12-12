import {NextResponse} from 'next/server'
import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {fiscalDocumentFiltersSchema,listFiscalDocuments} from '../../../server/fiscal/fiscalDocumentsRepository'

// Todas as notas fiscais da empresa (NFS-e, NF-e, NFC-e, devoluções e notas de compra) numa lista só.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const params=Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([,value])=>value!==''))
 const filters=fiscalDocumentFiltersSchema.safeParse(params)
 if(!filters.success)return erpFailure(filters.error.issues[0]?.message??'Filtro inválido.',400)
 return NextResponse.json(await listFiscalDocuments(ctx.tenantId,filters.data))
},{operation:'GET /api/erp/documentos-fiscais',authentication:'session',maxBodyBytes:65536})
