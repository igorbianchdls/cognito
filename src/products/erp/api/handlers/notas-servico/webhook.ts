import {NextResponse} from 'next/server'
import {z} from 'zod'
import {withErpHttp} from '../../http/handler'
import {receiveFiscalWebhook} from '../../../server/fiscal/webhooks'

type RouteContext={params:Promise<{provedor:string;empresa:string}>}
const params=z.object({provedor:z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),empresa:z.coerce.number().int().positive()})
// Sem sessão: o adapter do provedor confere a assinatura da mensagem antes de qualquer gravação.
export const POST=withErpHttp(async(request:Request,route:RouteContext)=>{
 const {provedor,empresa}=params.parse(await route.params)
 const result=await receiveFiscalWebhook({provedor,empresa,headers:request.headers,body:await request.text()})
 return NextResponse.json({recebido:true,aplicado:result.aplicado})
},{operation:'POST /api/public/fiscal/webhooks/[provedor]/[empresa]',authentication:'none',maxBodyBytes:262144})
