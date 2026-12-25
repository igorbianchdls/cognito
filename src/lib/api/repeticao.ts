// Repetição segura das gravações das APIs v1 (Idempotency-Key): o mesmo pedido repetido com a mesma chave (ex.: depois
// de um tempo esgotado) recebe a resposta guardada em vez de gravar de novo; a mesma chave com outro pedido é recusada.
// Guarda sucessos e recusas definitivas por 2 dias (tabela chaves.repeticoes); erro do servidor, conflito e limite
// podem ser tentados de novo.
import { createHash } from 'node:crypto'
import { doServidor } from '@/products/plataforma/server/pg'

const CHAVE = /^[A-Za-z0-9:._-]{1,200}$/
type Dono = { empresa: string; usuario: string }
export type Recusa = { status: number; corpo: unknown }

export async function comRepeticao(dono: Dono, chave: string | null | undefined, operacao: string, pedido: unknown, executar: () => Promise<Response>): Promise<Response | Recusa> {
  if (!chave) return executar()
  if (!CHAVE.test(chave)) return { status: 400, corpo: { erro: 'Idempotency-Key: até 200 letras, números e : . _ -' } }
  const marca = createHash('sha256').update(JSON.stringify([operacao, pedido])).digest('hex')
  const [antes] = await doServidor(db => db.query<{ impressao: string; status: number | null; corpo: unknown }>('SELECT impressao, status, corpo FROM chaves.repeticoes WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave]))
  if (antes) {
    if (antes.impressao !== marca) return { status: 409, corpo: { erro: 'Esta Idempotency-Key já foi usada num pedido diferente. Use uma chave nova.', codigo: 'IDEMPOTENCY_CONFLICT' } }
    if (antes.status === null) return { status: 409, corpo: { erro: 'O pedido com esta Idempotency-Key ainda está sendo processado.', codigo: 'IN_PROGRESS' } }
    return Response.json(antes.corpo, { status: antes.status, headers: { 'idempotent-replayed': 'true', 'cache-control': 'no-store' } })
  }
  const reservou = await doServidor(db => db.query('INSERT INTO chaves.repeticoes (empresa, usuario, chave, operacao, impressao) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING chave', [dono.empresa, dono.usuario, chave, operacao, marca]))
  if (!reservou.length) return { status: 409, corpo: { erro: 'O pedido com esta Idempotency-Key ainda está sendo processado.', codigo: 'IN_PROGRESS' } }
  const esquecer = () => doServidor(db => db.query('DELETE FROM chaves.repeticoes WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave])).catch(() => undefined)
  let resposta: Response
  try { resposta = await executar() } catch (e) { await esquecer(); throw e }
  if ((resposta.headers.get('content-type') ?? '').includes('json') && resposta.status < 500 && ![409, 429].includes(resposta.status)) {
    const corpo = await resposta.clone().json().catch(() => null)
    await doServidor(db => db.query('UPDATE chaves.repeticoes SET status = $4, corpo = $5::jsonb WHERE empresa = $1 AND usuario = $2 AND chave = $3', [dono.empresa, dono.usuario, chave, resposta.status, JSON.stringify(corpo)]))
  } else await esquecer()
  return resposta
}
