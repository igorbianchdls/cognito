import { NextResponse } from 'next/server'
import { opcoesDoCaixa } from '../../../server/pdv/caixas'
import { withErpHttp } from '../../http/handler'
import { acessoPdv } from './http'

/** Contas, locais, categorias, tabelas e formas de pagamento para o cadastro do caixa. */
export const GET = withErpHttp(async () => NextResponse.json(await opcoesDoCaixa(await acessoPdv('erp.pdv.supervisionar'))), { operation: 'GET /api/erp/pdv/caixas/opcoes' })
