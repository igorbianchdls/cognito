// Lojas conectadas: autorização, credenciais (cifradas, só o servidor lê), configuração e situação de cada canal.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { runQuery } from '@/lib/postgres'
import { getPool } from '@/products/plataforma/server/pg'
import { seal, unseal } from '@/products/crm/server/core/crypto'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { canalConfiguracaoSchema, isPlataforma, lerConfiguracao, PLATAFORMA_INFO, PLATAFORMAS, type CanalConfiguracao, type Plataforma } from '@/products/erp/shared/ecommerce'
import { conectorDe } from './canais/registro'
import { ErroCanal, type Acesso, type Credenciais, type Renovacao } from './canais/tipos'

export type Canal = { id: number; plataforma: Plataforma; nome: string; conta: string; situacao: 'conectado' | 'pausado' | 'reconectar' | 'desconectado'; configuracao: CanalConfiguracao; criado_em: string }
type Linha = Record<string, unknown>
const daLinha = (l: Linha): Canal => ({ id: Number(l.id), plataforma: l.plataforma as Plataforma, nome: String(l.nome), conta: String(l.conta_externa), situacao: l.situacao as Canal['situacao'],
  configuracao: lerConfiguracao(l.configuracao), criado_em: new Date(l.criado_em as string).toISOString() })

// Endereço cadastrado no painel de cada plataforma: tem de ser sempre o mesmo.
const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://www.ottogestao.com.br').replace(/\/+$/, '')
export const retornoDe = (p: Plataforma) => `${appUrl()}/api/erp/ecommerce/retorno/${p}`
export const avisosDe = (p: Plataforma) => `${appUrl()}/api/public/canais/${p}`
/** O que falta no servidor para conectar lojas deste canal (vazio: pronto). */
export const faltaNoServidor = (p: Plataforma) => ['INBOX_CREDENTIAL_KEY', ...conectorDe(p).variaveis].filter(v => !process.env[v]?.trim())

export async function listarCanais(empresa: number) {
  const opcoes = (tabela: string) => runQuery<{ id: string; nome: string }>(`SELECT id::text, nome FROM erp.${tabela} WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY nome LIMIT 200`, [empresa])
  const [locais, contas, formas] = await Promise.all([opcoes('locais_estoque'), opcoes('contas_financeiras'), opcoes('metodos_pagamento')])
  const linhas = await runQuery<Linha>(`SELECT c.*, (SELECT count(*)::int FROM erp.canais_anuncios a WHERE a.empresa_id = c.empresa_id AND a.canal_id = c.id AND a.situacao <> 'encerrado') AS anuncios,
      (SELECT count(*)::int FROM erp.canais_anuncios a WHERE a.empresa_id = c.empresa_id AND a.canal_id = c.id AND a.situacao <> 'encerrado' AND a.produto_id IS NULL) AS sem_produto,
      (SELECT count(*)::int FROM erp.canais_pedidos p WHERE p.empresa_id = c.empresa_id AND p.canal_id = c.id AND (p.erro IS NOT NULL OR p.aviso IS NOT NULL)) AS pedidos_com_erro
    FROM erp.canais_venda c WHERE c.empresa_id = $1 AND c.situacao <> 'desconectado' ORDER BY c.nome, c.id`, [empresa])
  return {
    opcoes: { locais, contas, formas },
    records: linhas.map(l => ({ ...daLinha(l), id: String(l.id), erro: l.erro ?? null, ultima_rotina_em: l.ultima_rotina_em, anuncios_lidos_em: l.anuncios_lidos_em, anuncios: l.anuncios, sem_produto: l.sem_produto, pedidos_com_erro: l.pedidos_com_erro })),
    plataformas: PLATAFORMAS.map(id => ({ id, nome: PLATAFORMA_INFO[id].nome, descricao: PLATAFORMA_INFO[id].descricao, pronta: faltaNoServidor(id).length === 0, publica: Boolean(conectorDe(id).publicar) })),
  }
}
export async function lerCanal(empresa: number, id: number) {
  const [l] = await runQuery<Linha>('SELECT * FROM erp.canais_venda WHERE empresa_id = $1 AND id = $2', [empresa, id])
  if (!l) throw new ErpDomainError('NOT_FOUND', 'Loja não encontrada.', 404)
  return daLinha(l)
}

// ---------------------------------------------------------------- autorização

const assinar = (texto: string) => createHmac('sha256', `canais:${process.env.INBOX_CREDENTIAL_KEY ?? ''}`).update(texto).digest('base64url')
/** Quem pediu a conexão, para o retorno só valer na mesma empresa e pessoa, por 30 minutos. */
export function criarEstado(empresa: number, pessoa: number, plataforma: Plataforma) {
  const corpo = Buffer.from(JSON.stringify({ e: empresa, p: pessoa, c: plataforma, ate: Date.now() + 30 * 60_000 })).toString('base64url')
  return `${corpo}.${assinar(corpo)}`
}
export function conferirEstado(estado: string | null, empresa: number, pessoa: number, plataforma: Plataforma) {
  const [corpo, assinatura] = String(estado ?? '').split('.')
  const certa = Buffer.from(assinar(corpo ?? '')), veio = Buffer.from(assinatura ?? '')
  if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return false
  const d = JSON.parse(Buffer.from(corpo, 'base64url').toString()) as { e: number; p: number; c: string; ate: number }
  return d.e === empresa && d.p === pessoa && d.c === plataforma && d.ate > Date.now()
}

/** Começa a conexão: o endereço para autorizar no site da loja ou, quando bastam as chaves digitadas, a loja já ligada. */
export async function iniciarConexao(empresa: number, pessoa: number, plataforma: string, dados: Record<string, string> = {}): Promise<{ url: string } | { id: number }> {
  if (!isPlataforma(plataforma)) throw new ErpDomainError('VALIDATION_ERROR', 'Escolha uma loja da lista.', 422)
  if (faltaNoServidor(plataforma).length) throw new ErpDomainError('INVALID_STATE', `A ligação com ${PLATAFORMA_INFO[plataforma].nome} ainda não foi ativada no servidor do Otto.`, 409)
  const conector = conectorDe(plataforma), campos = PLATAFORMA_INFO[plataforma].campos ?? []
  const falta = campos.find(c => !dados[c.id]?.trim())
  if (falta) throw new ErpDomainError('VALIDATION_ERROR', `Informe: ${falta.rotulo}.`, 422)
  const informado = Object.fromEntries(campos.map(c => [c.id, dados[c.id].trim()]))
  const url = conector.autorizacao({ estado: criarEstado(empresa, pessoa, plataforma), retorno: retornoDe(plataforma), dados: informado })
  if (url) return { url }
  return ligarLoja(empresa, pessoa, plataforma, await conector.autorizar({ parametros: new URLSearchParams(informado), retorno: retornoDe(plataforma) }))
}

/** Volta da autorização no site da loja. */
export async function concluirConexao(empresa: number, pessoa: number, plataforma: Plataforma, parametros: URLSearchParams) {
  if (!conferirEstado(parametros.get('state'), empresa, pessoa, plataforma)) throw new ErpDomainError('VALIDATION_ERROR', 'Este pedido de conexão venceu ou é de outra empresa. Comece de novo em Lojas.', 422)
  return ligarLoja(empresa, pessoa, plataforma, await conectorDe(plataforma).autorizar({ parametros, retorno: retornoDe(plataforma) }))
}
/** Guarda as credenciais e liga a loja (ou religa a que já existia). */
async function ligarLoja(empresa: number, pessoa: number, plataforma: Plataforma, r: Renovacao & { conta: string; nome: string }) {
  const conector = conectorDe(plataforma), info = PLATAFORMA_INFO[plataforma]
  // Sem a chave de cifragem certa no servidor, para aqui: não fica uma loja criada sem credencial.
  seal(JSON.stringify(r.credenciais))
  const [outra] = await comoServidor(q => q<{ empresa_id: string }>("SELECT empresa_id FROM erp.canais_venda WHERE plataforma = $1 AND conta_externa = $2 AND situacao <> 'desconectado' AND empresa_id <> $3", [plataforma, r.conta, empresa]))
  if (outra) throw new ErpDomainError('INVALID_STATE', `Esta conta do ${info.nome} já está ligada a outra empresa no Otto. Desconecte lá primeiro.`, 409)
  const [antes] = await runQuery<{ id: string; situacao: string }>('SELECT id::text, situacao FROM erp.canais_venda WHERE empresa_id = $1 AND plataforma = $2 AND conta_externa = $3 ORDER BY id DESC LIMIT 1', [empresa, plataforma, r.conta])
  // O dia do Brasil: depois das 21h o do servidor já é amanhã, e os pedidos da noite ficariam de fora.
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const configuracao = canalConfiguracaoSchema.parse({ importar_desde: hoje, prazo_recebimento_dias: info.marketplace ? 14 : 2 })
  const [linha] = antes
    ? await runQuery<{ id: string }>(`UPDATE erp.canais_venda SET situacao = 'conectado', erro = NULL, proxima_rotina_em = now(), anuncios_lidos_em = NULL, leitura_cursor = NULL, leitura_inicio = NULL, atualizado_por = $3,
        pedidos_lidos_ate = CASE WHEN situacao = 'desconectado' THEN now() ELSE pedidos_lidos_ate END, configuracao = CASE WHEN situacao = 'desconectado' THEN configuracao || jsonb_build_object('importar_desde', $4::text) ELSE configuracao END
        WHERE empresa_id = $1 AND id = $2 RETURNING id::text`, [empresa, antes.id, pessoa, hoje])
    : await runQuery<{ id: string }>('INSERT INTO erp.canais_venda (empresa_id, plataforma, nome, conta_externa, configuracao, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6) RETURNING id::text',
      [empresa, plataforma, r.nome.trim().slice(0, 120) || info.nome, r.conta, JSON.stringify(configuracao), pessoa])
  const id = Number(linha.id)
  await comoServidor(q => gravarCredenciais(q, empresa, id, r))
  // Os avisos aceleram, mas não são obrigatórios: a rotina também busca os pedidos.
  await conector.aoConectar?.({ conta: r.conta, credenciais: r.credenciais }, avisosDe(plataforma)).catch(e => marcarErroCanal(empresa, id, `Loja conectada, mas os avisos automáticos falharam: ${(e as Error).message}`))
  return { id }
}

export async function alterarCanal(empresa: number, pessoa: number, id: number, v: { nome?: string; pausado?: boolean; configuracao?: Partial<CanalConfiguracao> }) {
  const c = await lerCanal(empresa, id)
  if (c.situacao === 'desconectado') throw new ErpDomainError('INVALID_STATE', 'Esta loja está desconectada.', 409)
  const conf = canalConfiguracaoSchema.parse({ ...c.configuracao, ...v.configuracao })
  for (const [campo, tabela, nome] of [['local_estoque_id', 'locais_estoque', 'Local de estoque'], ['conta_financeira_id', 'contas_financeiras', 'Conta financeira'], ['metodo_pagamento_id', 'metodos_pagamento', 'Forma de pagamento'], ['categoria_id', 'categorias', 'Categoria']] as const) {
    if (conf[campo] && !(await runQuery(`SELECT 1 FROM erp.${tabela} WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL`, [empresa, conf[campo]])).length) throw new ErpDomainError('VALIDATION_ERROR', `${nome} não encontrada nesta empresa.`, 422)
  }
  const situacao = v.pausado === undefined || c.situacao === 'reconectar' ? c.situacao : v.pausado ? 'pausado' : 'conectado'
  const [l] = await runQuery<Linha>('UPDATE erp.canais_venda SET nome = $3, situacao = $4, configuracao = $5::jsonb, proxima_rotina_em = now(), atualizado_por = $6 WHERE empresa_id = $1 AND id = $2 RETURNING *',
    [empresa, id, v.nome?.trim() || c.nome, situacao, JSON.stringify(conf), pessoa])
  return daLinha(l)
}
export async function desconectarCanal(empresa: number, pessoa: number, id: number) {
  await lerCanal(empresa, id)
  await runQuery("UPDATE erp.canais_venda SET situacao = 'desconectado', erro = NULL, leitura_cursor = NULL, leitura_inicio = NULL, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2", [empresa, id, pessoa])
  await comoServidor(q => q('DELETE FROM erp.canais_credenciais WHERE empresa_id = $1 AND canal_id = $2', [empresa, id]))
  return { id: String(id), situacao: 'desconectado' }
}
/** Pede a leitura completa dos anúncios e dos pedidos na próxima rotina (até um minuto). */
export async function pedirSincronizacao(empresa: number, id: number) {
  const c = await lerCanal(empresa, id)
  if (c.situacao !== 'conectado') throw new ErpDomainError('INVALID_STATE', c.situacao === 'reconectar' ? 'Conecte a loja de novo antes de sincronizar.' : 'A loja está pausada.', 409)
  await runQuery('UPDATE erp.canais_venda SET proxima_rotina_em = now(), anuncios_lidos_em = NULL WHERE empresa_id = $1 AND id = $2', [empresa, id])
  return { id: String(id), pedido: true }
}
export const marcarErroCanal = (empresa: number, id: number, erro: string | null, reconectar = false) =>
  runQuery("UPDATE erp.canais_venda SET erro = $3, situacao = CASE WHEN $4 AND situacao = 'conectado' THEN 'reconectar' ELSE situacao END WHERE empresa_id = $1 AND id = $2", [empresa, id, erro?.slice(0, 1000) ?? null, reconectar])

// ---------------------------------------------------------------- credenciais

type Consulta = <R = Linha>(sql: string, params?: unknown[]) => Promise<R[]>
/** Transação do servidor, sem as regras de acesso das pessoas: credenciais e avisos, que ninguém lê pelas telas. */
export async function comoServidor<T>(fn: (q: Consulta) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const r = await fn(async <R,>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as R[])
    await client.query('COMMIT')
    return r
  } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e } finally { client.release() }
}
const gravarCredenciais = (q: Consulta, empresa: number, canal: number, r: Renovacao) => q(`INSERT INTO erp.canais_credenciais (empresa_id, canal_id, segredo, expira_em) VALUES ($1, $2, $3, $4)
  ON CONFLICT (empresa_id, canal_id) DO UPDATE SET segredo = excluded.segredo, expira_em = excluded.expira_em, atualizado_em = now()`, [empresa, canal, seal(JSON.stringify(r.credenciais)), r.expiraEm])

/** As credenciais válidas agora. O token que vence é renovado com trava: em alguns canais, o de renovação só serve uma vez. */
export async function acessar(empresa: number, canal: Canal, forcar = false): Promise<Acesso> {
  return comoServidor(async q => {
    const [l] = await q<{ segredo: string; expira_em: Date | null; recente: boolean }>("SELECT segredo, expira_em, atualizado_em > now() - interval '30 seconds' AS recente FROM erp.canais_credenciais WHERE empresa_id = $1 AND canal_id = $2 FOR UPDATE", [empresa, canal.id])
    if (!l) throw new ErroCanal('Conecte a loja de novo.', 'reconectar')
    const acesso = { conta: canal.conta, credenciais: JSON.parse(unseal(l.segredo)) as Credenciais }, conector = conectorDe(canal.plataforma)
    const vence = l.expira_em ? new Date(l.expira_em).getTime() : Infinity
    // forcar: o canal recusou o token. Se outra execução acabou de renovar, o que está guardado já é o novo.
    if (!conector.renovar || (vence > Date.now() + 5 * 60_000 && (!forcar || l.recente))) return acesso
    const novo = await conector.renovar(acesso)
    await gravarCredenciais(q, empresa, canal.id, novo)
    return { conta: canal.conta, credenciais: novo.credenciais }
  })
}
/** Chama o canal; se o token foi recusado antes da hora, renova uma vez e repete. */
export async function comAcesso<T>(empresa: number, canal: Canal, fn: (a: Acesso) => Promise<T>): Promise<T> {
  try { return await fn(await acessar(empresa, canal)) } catch (e) {
    if (!(e instanceof ErroCanal) || e.tipo !== 'reconectar' || e.status !== 401 || !conectorDe(canal.plataforma).renovar) throw e
    return fn(await acessar(empresa, canal, true))
  }
}
