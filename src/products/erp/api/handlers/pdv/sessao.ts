import { NextResponse } from 'next/server'
import { sessaoDoPdv } from '../../../server/pdv/sessao'
import { withErpHttp } from '../../http/handler'
import { acessoPdv } from './http'

/** O que a tela do caixa precisa para abrir. */
export const GET = withErpHttp(async () => NextResponse.json(await sessaoDoPdv(await acessoPdv('erp.pdv.operar'))), { operation: 'GET /api/erp/pdv/sessao' })
