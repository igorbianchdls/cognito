// Avisos (webhooks) das lojas: conferidos, viram uma linha de "olhe isto". O dado sempre é buscado de novo no canal,
// então um aviso falso, repetido ou fora de ordem não muda nada.
import { appDb } from '@/products/crm/server/core/db'
import { isPlataforma } from '@/products/erp/shared/ecommerce'
import { avisosDe, faltaNoServidor } from './canais'
import { conectorDe } from './canais/registro'
import type { RequisicaoAviso } from './canais/tipos'
import { apagarComprador, apagarLoja, avisarCopia } from './privacidade'

const GRAVAR = `INSERT INTO erp.canais_avisos (empresa_id, canal_id, assunto, recurso) SELECT c.empresa_id, c.id, $3, x.recurso FROM erp.canais_venda c, unnest($4::text[]) x(recurso)
  WHERE c.plataforma = $1 AND c.conta_externa = $2 AND c.situacao IN ('conectado', 'reconectar', 'pausado')
  ON CONFLICT (canal_id, assunto, recurso) WHERE processado_em IS NULL DO UPDATE SET proxima_tentativa_em = now(), criado_em = clock_timestamp()`

/** Devolve o status da resposta: 200 recebido, 401 assinatura inválida, 404 canal sem avisos. */
export async function receberAviso(plataforma: string, requisicao: Omit<RequisicaoAviso, 'endereco'>, service = appDb.service) {
  const conector = isPlataforma(plataforma) ? conectorDe(plataforma) : null
  // Plataforma ainda sem as chaves no servidor: não há como conferir a assinatura.
  if (!conector?.lerAviso || faltaNoServidor(conector.plataforma).length) return 404
  const avisos = conector.lerAviso({ ...requisicao, endereco: avisosDe(conector.plataforma) })
  if (!avisos) return 401
  for (const a of avisos) {
    // Pedido de privacidade: feito na hora, porque a loja pode já não estar conectada.
    if ('pedidos' in a) {
      if (a.conta) await (a.assunto === 'apagar_loja' ? apagarLoja(service, conector.plataforma, a.conta) : (a.assunto === 'apagar_comprador' ? apagarComprador : avisarCopia)(service, conector.plataforma, a.conta, a.pedidos))
      continue
    }
    if (!a.conta || !a.recurso || a.recurso.length > 200) continue
    await service(GRAVAR, [conector.plataforma, a.conta, a.assunto, [a.recurso]])
    // Atende já no próximo minuto, sem furar uma espera pedida pelo canal.
    await service("UPDATE erp.canais_venda SET proxima_rotina_em = now() WHERE plataforma = $1 AND conta_externa = $2 AND situacao = 'conectado' AND proxima_rotina_em < now() + interval '2 minutes'", [conector.plataforma, a.conta])
  }
  return 200
}
