// Ecommerce: o que as telas, o servidor e os conectores combinam sobre lojas e marketplaces.
import { z } from 'zod'

export const PLATAFORMAS = ['nuvemshop', 'mercado_livre', 'shopee', 'amazon', 'magalu', 'tiktok_shop', 'shopify', 'woocommerce', 'vtex'] as const
export type Plataforma = typeof PLATAFORMAS[number]
export const isPlataforma = (v: unknown): v is Plataforma => typeof v === 'string' && (PLATAFORMAS as readonly string[]).includes(v)

/** O que a pessoa informa para conectar uma loja que não é encontrada só pela autorização. O primeiro campo é a conta da loja. */
export type CampoConexao = { id: string; rotulo: string; exemplo?: string; ajuda?: string; /** Não aparece na tela nem é preenchido de volta. */ segredo?: boolean }

/** marketplace: a venda é intermediada, com comissão e repasse; o CNPJ vai na nota (indIntermed). */
export const PLATAFORMA_INFO: Record<Plataforma, { nome: string; marketplace: boolean; cnpj: string | null; descricao: string; campos?: CampoConexao[] }> = {
  nuvemshop: { nome: 'Nuvemshop', marketplace: false, cnpj: null, descricao: 'Sua loja virtual. Os pedidos pagos viram vendas e o estoque é atualizado na loja.' },
  mercado_livre: { nome: 'Mercado Livre', marketplace: true, cnpj: '03007331000141', descricao: 'Pedidos, estoque, nota fiscal para liberar a etiqueta e as tarifas de cada venda.' },
  shopee: { nome: 'Shopee', marketplace: true, cnpj: '35635824000112', descricao: 'Pedidos, estoque, nota fiscal e o repasse de cada venda.' },
  amazon: { nome: 'Amazon', marketplace: true, cnpj: '15436940000103', descricao: 'Pedidos, estoque, nota fiscal e o repasse de cada venda.' },
  magalu: { nome: 'Magalu', marketplace: true, cnpj: '47960950000121', descricao: 'Pedidos, estoque, preço, nota fiscal para liberar a etiqueta e o repasse de cada venda.' },
  // CNPJ sem fonte oficial confirmada: a empresa informa em Lojas › Configurar, e sem ele o pedido não vira venda.
  tiktok_shop: { nome: 'TikTok Shop', marketplace: true, cnpj: null, descricao: 'Pedidos, estoque, preço, nota fiscal para liberar a etiqueta e o repasse de cada venda.' },
  shopify: { nome: 'Shopify', marketplace: false, cnpj: null, descricao: 'Sua loja virtual. Os pedidos pagos viram vendas; estoque, preço e rastreio são atualizados na loja.',
    campos: [{ id: 'loja', rotulo: 'Endereço da loja na Shopify', exemplo: 'minha-loja.myshopify.com', ajuda: 'Termina em .myshopify.com. Está no painel da Shopify, em Configurações › Domínios.' }] },
  woocommerce: { nome: 'WooCommerce', marketplace: false, cnpj: null, descricao: 'Sua loja em WordPress. Os pedidos pagos viram vendas; estoque, preço e rastreio são atualizados na loja.',
    campos: [{ id: 'loja', rotulo: 'Endereço da loja', exemplo: 'https://www.minhaloja.com.br', ajuda: 'O mesmo que aparece no navegador, com https.' },
      { id: 'chave', rotulo: 'Chave do cliente (consumer key)', exemplo: 'ck_…', ajuda: 'No WordPress: WooCommerce › Configurações › Avançado › API REST › Adicionar chave, com permissão de Leitura/Gravação.' },
      { id: 'segredo', rotulo: 'Segredo do cliente (consumer secret)', exemplo: 'cs_…', segredo: true }] },
  vtex: { nome: 'VTEX', marketplace: false, cnpj: null, descricao: 'Sua loja na VTEX. Os pedidos prontos para manuseio viram vendas; estoque, preço, nota fiscal e rastreio vão para a loja.',
    campos: [{ id: 'loja', rotulo: 'Nome da conta', exemplo: 'minhaloja', ajuda: 'É o começo do endereço do painel: minhaloja.myvtex.com.' },
      { id: 'chave', rotulo: 'Chave (appKey)', exemplo: 'vtexappkey-minhaloja-…', ajuda: 'No painel da VTEX, em Configurações da conta › Chaves de API. Crie uma só para o Otto, com acesso a pedidos (e ao Feed v3), logística, catálogo e preços.' },
      { id: 'segredo', rotulo: 'Token (appToken)', segredo: true }] },
}

const idOpcional = z.number().int().positive().nullable().default(null)
export const canalConfiguracaoSchema = z.object({
  /** Confirma a venda (reserva o estoque e gera a conta a receber). Desligado, o pedido fica como rascunho. */
  confirmar_venda: z.boolean().default(true),
  enviar_estoque: z.boolean().default(true),
  enviar_preco: z.boolean().default(false),
  /** Percentual somado ao preço do ERP no canal (cobre a comissão). */
  ajuste_preco: z.number().min(-90).max(500).default(0),
  /** Unidades que nunca são oferecidas no canal. */
  estoque_seguranca: z.number().int().min(0).max(100000).default(0),
  local_estoque_id: idOpcional,
  conta_financeira_id: idOpcional,
  metodo_pagamento_id: idOpcional,
  categoria_id: idOpcional,
  /** Dias entre o pedido e o dinheiro cair: vira o vencimento da conta a receber. */
  prazo_recebimento_dias: z.number().int().min(0).max(120).default(0),
  /** CNPJ do marketplace para a nota, quando for outro que não o padrão. */
  intermediador_cnpj: z.string().regex(/^[0-9A-Z]{14}$/, 'CNPJ com 14 caracteres, sem pontuação.').nullable().default(null),
  /** Pedidos feitos antes desta data não entram. */
  importar_desde: z.string().date().nullable().default(null),
}).strict()
export type CanalConfiguracao = z.infer<typeof canalConfiguracaoSchema>
export const lerConfiguracao = (v: unknown): CanalConfiguracao => canalConfiguracaoSchema.catch(canalConfiguracaoSchema.parse({})).parse(v ?? {})

export const SITUACAO_CANAL = { conectado: 'Conectada', pausado: 'Pausada', reconectar: 'Conectar de novo', desconectado: 'Desconectada' } as const
export const SITUACAO_PEDIDO_CANAL = { aguardando_pagamento: 'Aguardando pagamento', pago: 'Pago', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado', devolvido: 'Devolvido' } as const
export type SituacaoPedidoCanal = keyof typeof SITUACAO_PEDIDO_CANAL
export const SITUACAO_PEDIDO = { novo: 'A importar', aguardando: 'Aguardando pagamento', importado: 'Virou venda', cancelado: 'Cancelado', ignorado: 'Ignorado' } as const
export const SITUACAO_ENTREGA = { pendente: 'A separar', separado: 'Separada', despachado: 'Despachada', entregue: 'Entregue', retirado: 'Retirada', nao_aplicavel: 'Sem entrega' } as const
