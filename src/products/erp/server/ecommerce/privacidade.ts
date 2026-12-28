// Pedidos de privacidade (LGPD) que a loja repassa. O Otto apaga a cópia dos dados do comprador que veio da loja; o
// cadastro do cliente, a venda e a nota são da empresa, que precisa guardá-los, então ela é avisada para decidir.
export const APAGADO = 'Dados apagados'
/** O que fica no lugar dos dados do comprador, mesmo que o pedido seja lido de novo. */
export const DADOS_APAGADOS = JSON.stringify({ dados_apagados: true, entrega: null, comprador: { nome: APAGADO, documento: null, email: null, telefone: null, endereco: null } })
const AVISO_APAGAR = 'O comprador pediu para apagar os dados dele. A cópia vinda da loja foi apagada; o cadastro do cliente, a venda e a nota continuam no ERP. Veja se o cadastro também deve ser apagado.'
const AVISO_COPIA = 'O comprador pediu uma cópia dos dados dele. Envie o que está no cadastro do cliente e na venda.'

type Servico = (sql: string, params: unknown[]) => Promise<unknown>
const CANAIS = 'SELECT id, empresa_id FROM erp.canais_venda WHERE plataforma = $1 AND conta_externa = $2'
// Pedido que ainda não virou venda não tem mais como virar: sai da fila.
const APAGAR = (aviso: string) => `UPDATE erp.canais_pedidos p SET comprador = '${APAGADO}', dados = p.dados || $3::jsonb, erro = CASE WHEN p.venda_id IS NOT NULL THEN p.erro END,
    situacao = CASE WHEN p.venda_id IS NULL AND p.situacao IN ('novo', 'aguardando') THEN 'ignorado' ELSE p.situacao END, aviso = ${aviso}
  FROM canais c WHERE p.empresa_id = c.empresa_id AND p.canal_id = c.id AND NOT p.dados ? 'dados_apagados'`

/** O lojista removeu o aplicativo: apaga os compradores de todos os pedidos e o acesso guardado. */
export const apagarLoja = (service: Servico, plataforma: string, conta: string) => service(`WITH canais AS (${CANAIS}),
    acesso AS (DELETE FROM erp.canais_credenciais x USING canais c WHERE x.empresa_id = c.empresa_id AND x.canal_id = c.id),
    parar AS (UPDATE erp.canais_venda v SET situacao = 'reconectar', erro = 'A loja removeu a autorização do Otto. Conecte de novo.' FROM canais c WHERE v.empresa_id = c.empresa_id AND v.id = c.id AND v.situacao IN ('conectado', 'pausado'))
  ${APAGAR('NULL')}`, [plataforma, conta, DADOS_APAGADOS])

export const apagarComprador = (service: Servico, plataforma: string, conta: string, pedidos: string[]) => service(`WITH canais AS (${CANAIS})
  ${APAGAR("CASE WHEN p.venda_id IS NOT NULL THEN left(concat_ws(' ', p.aviso, $5::text), 1000) END")} AND p.externo_id = ANY($4::text[])`, [plataforma, conta, DADOS_APAGADOS, pedidos, AVISO_APAGAR])

export const avisarCopia = (service: Servico, plataforma: string, conta: string, pedidos: string[]) => service(`WITH canais AS (${CANAIS})
  UPDATE erp.canais_pedidos p SET aviso = left(concat_ws(' ', p.aviso, $4::text), 1000) FROM canais c WHERE p.empresa_id = c.empresa_id AND p.canal_id = c.id AND p.externo_id = ANY($3::text[]) AND position($4::text IN coalesce(p.aviso, '')) = 0`, [plataforma, conta, pedidos, AVISO_COPIA])
