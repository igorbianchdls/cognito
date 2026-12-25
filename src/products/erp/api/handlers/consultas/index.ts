import { NextResponse } from 'next/server'
import { lookupCep, lookupCnpj } from '../../../server/core/publicLookups'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { ErpDomainError } from '../../../shared/erpErrors'

// "Buscar dados" do cadastro: CNPJ (Receita, via BrasilAPI ou Minha Receita) e CEP. Só leitura de dados públicos.
async function handleGET(request: Request) {
  await resolveErpApiAccess('erp.cadastros.visualizar')
  const params = new URL(request.url).searchParams
  const tipo = params.get('tipo'), numero = params.get('numero') || ''
  if (tipo === 'cnpj') return NextResponse.json(await lookupCnpj(numero))
  if (tipo === 'cep') return NextResponse.json(await lookupCep(numero))
  throw new ErpDomainError('VALIDATION_ERROR', 'Consulta inválida: use tipo=cnpj ou tipo=cep.', 422)
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/consultas' })
