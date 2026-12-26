// Executar uma operação da API v1 do ERP: valida os parâmetros documentados, chama a rota de sempre com a sessão de quem
// pede (chave de API ou conector) e, nas gravações com Idempotency-Key, guarda a resposta: o mesmo pedido repetido
// (ex.: depois de um tempo esgotado) recebe a mesma resposta em vez de gravar de novo.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { valoresDaUrl } from '@/lib/api/esquemas'
import { doServidor } from '@/products/plataforma/server/pg'
import type { ErpAccessContext } from '../../server/core/access'
import { sessaoExterna } from '../http/sessaoExterna'
import type { OperacaoErp } from './operacoes'

export const erroErp = (status: number, code: string, message: string, details?: unknown) =>
  Response.json({ error: { code, message, ...(details ? { details } : {}) } }, { status, headers: { 'cache-control': 'no-store' } })

type Pedido = { caminho: Record<string, string>; query: URLSearchParams; corpo?: unknown; cabecalhos?: Headers; origem: string }

/** Os parâmetros do caminho e da consulta, no tipo de cada campo, conferidos com o esquema da operação. */
function conferirParametros(op: OperacaoErp, p: Pedido) {
  if (!op.parametros) return p.caminho
  const esquema = op.parametros()
  const valores = { ...valoresDaUrl(esquema, p.query), ...p.caminho }
  esquema.parse(valores)
  return p.caminho
}

const impressao = (op: OperacaoErp, p: Pedido) => createHash('sha256').update(JSON.stringify([op.metodo, op.caminho, p.caminho, p.query.toString(), p.corpo ?? null])).digest('hex')

export async function executarOperacaoErp(op: OperacaoErp, sessao: ErpAccessContext, p: Pedido): Promise<Response> {
  try { conferirParametros(op, p) } catch (error) {
    if (error instanceof z.ZodError) return erroErp(400, 'VALIDATION_ERROR', 'Parâmetros inválidos: ' + error.issues.slice(0, 4).map(i => `${i.path.join('.')} (${i.message})`).join('; '), error.flatten())
    return erroErp(400, 'VALIDATION_ERROR', (error as Error).message)
  }
  const chave = op.metodo !== 'GET' ? p.cabecalhos?.get('idempotency-key')?.trim() : undefined
  if (chave !== undefined && !/^[A-Za-z0-9:._-]{1,200}$/.test(chave)) return erroErp(400, 'INVALID_OPERATION_KEY', 'Idempotency-Key: até 200 letras, números e : . _ -')
  if (op.chaveNoCorpo && !chave) return erroErp(400, 'OPERATION_KEY_REQUIRED', 'Esta operação exige o cabeçalho Idempotency-Key.')
  const dono = { empresa: String(sessao.tenantId), usuario: String(sessao.sharedUserId) }
  if (chave) {
    const marca = impressao(op, p)
    const [antes] = await doServidor(db => db.query<{ impressao: string; status: number | null; corpo: unknown }>('SELECT impressao, status, corpo FROM chaves.repeticoes WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave]))
    if (antes) {
      if (antes.impressao !== marca) return erroErp(409, 'IDEMPOTENCY_CONFLICT', 'Esta Idempotency-Key já foi usada num pedido diferente. Use uma chave nova para outro pedido.')
      if (antes.status === null) return erroErp(409, 'IN_PROGRESS', 'O pedido com esta Idempotency-Key ainda está sendo processado. Consulte em instantes.')
      return Response.json(antes.corpo, { status: antes.status, headers: { 'idempotent-replayed': 'true', 'cache-control': 'no-store' } })
    }
    const reservou = await doServidor(db => db.query('INSERT INTO chaves.repeticoes (empresa, usuario, chave, operacao, impressao) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING chave',
      [dono.empresa, dono.usuario, chave, op.id, marca]))
    if (!reservou.length) return erroErp(409, 'IN_PROGRESS', 'O pedido com esta Idempotency-Key ainda está sendo processado. Consulte em instantes.')
    if (Math.random() < 0.02) await doServidor(db => db.query("DELETE FROM chaves.repeticoes WHERE criado_em < now() - interval '2 days'")).catch(() => undefined)
  }
  let resposta: Response
  try { resposta = await chamarRota(op, sessao, p) }
  catch (error) { if (chave) await esquecer(dono, chave); throw error }
  if (chave) {
    const tipo = resposta.headers.get('content-type') ?? ''
    // Guarda sucesso e recusas definitivas; erro do servidor, conflito de versão e limite podem ser tentados de novo.
    if (tipo.includes('json') && resposta.status < 500 && ![409, 429].includes(resposta.status)) {
      const corpo = await resposta.clone().json().catch(() => null)
      await doServidor(db => db.query('UPDATE chaves.repeticoes SET status = $4, corpo = $5::jsonb WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave, resposta.status, JSON.stringify(corpo)]))
    } else await esquecer(dono, chave)
  }
  return resposta
}
const esquecer = (dono: { empresa: string; usuario: string }, chave: string) =>
  doServidor(db => db.query('DELETE FROM chaves.repeticoes WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave])).catch(() => undefined)

/** Chama a rota existente como a pessoa: as permissões, as regras do ERP e o banco decidem como sempre. */
export async function chamarRota(op: OperacaoErp, sessao: ErpAccessContext, p: Pedido) {
  const modulo = await op.destino.modulo()
  const fn = modulo[op.metodo] as ((r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>) | undefined
  if (!fn) return erroErp(405, 'METHOD_NOT_ALLOWED', 'Método não aceito nesta rota.')
  // Sem origem (chamada interna, como a ponte do CRM), uma base local só para montar a URL da rota.
  const url = new URL(`${p.origem || 'http://localhost'}/api/erp/v1${op.caminho.replace(/\{(\w+)\}/g, (_m, n: string) => encodeURIComponent(p.caminho[n] ?? ''))}`)
  p.query.forEach((v, k) => url.searchParams.append(k, v))
  const cabecalhos = new Headers()
  for (const h of ['idempotency-key', 'if-match']) { const v = p.cabecalhos?.get(h); if (v) cabecalhos.set(h, v) }
  // A rota pede chave_operacao (UUID): a Idempotency-Key, ou um UUID derivado dela quando não for UUID.
  if (op.chaveNoCorpo && p.corpo && typeof p.corpo === 'object') {
    const chave = p.cabecalhos?.get('idempotency-key')?.trim() ?? ''
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chave) ? chave
      : createHash('sha256').update(`${sessao.tenantId}:${sessao.sharedUserId}:${chave}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5')
    p = { ...p, corpo: { ...(p.corpo as Record<string, unknown>), chave_operacao: uuid } }
  }
  const temCorpo = p.corpo !== undefined && op.metodo !== 'GET'
  if (temCorpo) cabecalhos.set('content-type', 'application/json')
  const pedido = new Request(url, { method: op.metodo, headers: cabecalhos, ...(temCorpo ? { body: JSON.stringify(p.corpo) } : {}) })
  return sessaoExterna.run(sessao, () => fn(pedido, { params: Promise.resolve(op.destino.params(p.caminho)) }))
}
