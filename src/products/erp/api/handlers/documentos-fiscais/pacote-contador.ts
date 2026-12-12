import {withErpHttp} from '../../http/handler'
import {resolveErpApiAccess} from '../../http/access'
import {erpFailure} from '../../http/responses'
import {buildAccountantPackage} from '../../../server/fiscal/fiscalDocumentsRepository'

// Pacote do mês para o contador: zip com os XML oficiais e a planilha das notas.
export const GET=withErpHttp(async(request:Request)=>{
 const ctx=await resolveErpApiAccess('erp.vendas.visualizar');if(!ctx)return erpFailure('Acesso negado.',403)
 const month=new URL(request.url).searchParams.get('mes')??''
 const file=await buildAccountantPackage(ctx.tenantId,month)
 return new Response(new Uint8Array(file.bytes),{headers:{'content-type':'application/zip','content-disposition':`attachment; filename="${file.nome}"`,'cache-control':'no-store',
  'x-quantidade-notas':String(file.quantidade),'x-notas-sem-xml':String(file.sem_xml)}})
},{operation:'GET /api/erp/documentos-fiscais/pacote-contador',authentication:'session',maxBodyBytes:65536})
