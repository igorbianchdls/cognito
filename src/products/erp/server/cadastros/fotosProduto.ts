// Fotos dos produtos: o navegador envia direto ao bucket privado erp-anexos por um link assinado, e a foto só aparece
// depois de conferida. Os links de leitura são temporários (telas e envio para as lojas, que copiam a imagem).
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { runQuery, withTransaction } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { checkErpStoredFile, signErpDocumentFile, signErpUploadFile } from '../core/storage'

const TIPOS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAXIMO = 12
const BUCKET = 'erp-anexos'
export const fotoBody = z.object({ nome: z.string().trim().min(1).max(200), mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']), tamanho: z.number().int().positive().max(10 * 1024 * 1024) }).strict()
export const fotosAlterarBody = z.union([z.object({ confirmar: z.number().int().positive() }).strict(), z.object({ ordem: z.array(z.number().int().positive()).min(1).max(MAXIMO) }).strict()])
type Foto = { id: string; caminho: string; nome: string }

const arquivo = (f: Foto) => ({ bucket: BUCKET, caminho: f.caminho, nome: f.nome })
const lerFotos = (empresa: number, produto: number) => runQuery<Foto>('SELECT id::text, caminho, nome FROM erp.produtos_fotos WHERE empresa_id = $1 AND produto_id = $2 AND confirmada ORDER BY ordem, id', [empresa, produto])

/** Fotos do produto com link temporário (padrão 1 hora). */
export async function listarFotos(empresa: number, produto: number, segundos = 3600) {
  return Promise.all((await lerFotos(empresa, produto)).map(async f => ({ id: f.id, nome: f.nome, url: (await signErpDocumentFile(arquivo(f), {}, segundos)).toString() })))
}

export async function prepararFoto(empresa: number, pessoa: number, produto: number, corpo: z.infer<typeof fotoBody>) {
  const caminho = `${empresa}/produto/${produto}/${randomUUID()}.${TIPOS[corpo.mime_type]}`
  return withTransaction(async client => {
    if (!(await client.query('SELECT 1 FROM erp.produtos WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE', [empresa, produto])).rows.length) throw new ErpDomainError('NOT_FOUND', 'Produto não encontrado.', 404)
    // Envio que não terminou em um dia não conta.
    await client.query("DELETE FROM erp.produtos_fotos WHERE empresa_id = $1 AND produto_id = $2 AND NOT confirmada AND criado_em < now() - interval '1 day'", [empresa, produto])
    const n = (await client.query('SELECT count(*)::int AS n, coalesce(max(ordem), 0) + 1 AS ordem FROM erp.produtos_fotos WHERE empresa_id = $1 AND produto_id = $2', [empresa, produto])).rows[0]
    if (Number(n.n) >= MAXIMO) throw new ErpDomainError('VALIDATION_ERROR', `Cada produto pode ter até ${MAXIMO} fotos.`, 422)
    const id = String((await client.query('INSERT INTO erp.produtos_fotos (empresa_id, produto_id, caminho, nome, mime_type, tamanho_bytes, ordem, criado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text',
      [empresa, produto, caminho, corpo.nome, corpo.mime_type, corpo.tamanho, n.ordem, pessoa])).rows[0].id)
    return { foto_id: id, upload_url: (await signErpUploadFile(arquivo({ id, caminho, nome: corpo.nome }))).toString(), metodo: 'PUT', content_type: corpo.mime_type }
  })
}

export async function alterarFotos(empresa: number, produto: number, corpo: z.infer<typeof fotosAlterarBody>) {
  if ('confirmar' in corpo) {
    const [f] = await runQuery<Foto>('SELECT id::text, caminho, nome FROM erp.produtos_fotos WHERE empresa_id = $1 AND produto_id = $2 AND id = $3', [empresa, produto, corpo.confirmar])
    if (!f) throw new ErpDomainError('NOT_FOUND', 'Foto não encontrada.', 404)
    if (!(await checkErpStoredFile(arquivo(f))).exists) throw new ErpDomainError('FILE_UNAVAILABLE', 'A foto ainda não chegou ao armazenamento. Envie de novo.', 409)
    await runQuery('UPDATE erp.produtos_fotos SET confirmada = true WHERE empresa_id = $1 AND id = $2', [empresa, corpo.confirmar])
  } else {
    await runQuery('UPDATE erp.produtos_fotos f SET ordem = o.n FROM unnest($3::bigint[]) WITH ORDINALITY o(id, n) WHERE f.empresa_id = $1 AND f.produto_id = $2 AND f.id = o.id', [empresa, produto, corpo.ordem])
  }
  return { records: await listarFotos(empresa, produto) }
}

export async function excluirFoto(empresa: number, produto: number, foto: number) {
  const linhas = await runQuery('DELETE FROM erp.produtos_fotos WHERE empresa_id = $1 AND produto_id = $2 AND id = $3 RETURNING id', [empresa, produto, foto])
  if (!linhas.length) throw new ErpDomainError('NOT_FOUND', 'Foto não encontrada.', 404)
  return { records: await listarFotos(empresa, produto) }
}
