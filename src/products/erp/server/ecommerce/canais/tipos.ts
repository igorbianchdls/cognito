// O que cada canal (Nuvemshop, Mercado Livre, Shopee, Magalu...) precisa saber fazer. O resto do Ecommerce só conhece este
// contrato: incluir um canal novo é escrever mais um arquivo desta pasta e registrá-lo em registro.ts.
import type { Plataforma, SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'

/** O que fica guardado cifrado de cada loja conectada (tokens e dados que o canal pede em cada chamada). */
export type Credenciais = { access_token: string; refresh_token?: string; [chave: string]: string | undefined }
export type Renovacao = { credenciais: Credenciais; expiraEm: Date | null }
export type Acesso = { conta: string; credenciais: Credenciais }

export type EnderecoCanal = { destinatario?: string; documento?: string; telefone?: string; cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string }
export type ItemPedidoCanal = { externo_id: string; variacao_id: string; sku: string | null; titulo: string; quantidade: number; valor_unitario: number; desconto: number }
/** Pedido de qualquer canal, no mesmo formato. Valores em reais; frete é só o que entra na venda da empresa. */
export type PedidoCanal = {
  externo_id: string; numero: string; situacao: SituacaoPedidoCanal
  pedido_em: string
  comprador: { nome: string; documento: string | null; email: string | null; telefone: string | null; inscricao_estadual?: string | null; endereco: EnderecoCanal | null }
  entrega: EnderecoCanal | null
  itens: ItemPedidoCanal[]
  frete: number; desconto: number; total: number
  /** Parte do frete que é outra cobrança ao comprador (juros do parcelamento, embalagem): na nota vai em outras despesas. */
  acrescimo?: number
  /** Algo que a pessoa precisa ver neste pedido, mesmo importado (risco de fraude, nota recusada). */
  aviso?: string | null
  /** CNPJ do marketplace para a nota, quando o próprio pedido informa (a Magalu vende em mais de um site). */
  intermediador_cnpj?: string | null
  envio: { id: string | null; transportadora: string | null; rastreio: string | null; link: string | null
    /** O canal cuida do transporte (Mercado Envios, Shopee, DBA). */ pelo_canal: boolean
    /** O estoque está no centro do canal (Full, FBA): a venda não reserva o estoque da empresa e a nota sai pelo canal. */ estoque_do_canal: boolean
    /** Dados do canal para enviar a nota (tipo de logística, marketplace). */ extra?: Record<string, string> }
  /** O comprador (ou a loja) pediu para apagar os dados: ver privacidade.ts. */
  dados_apagados?: boolean
  /** Tarifas do canal, quando ele já informa. */
  taxas: { comissao: number; frete: number; outros: number; liberado_em: string | null } | null
}
export type AnuncioCanal = { externo_id: string; variacao_id: string; titulo: string; sku: string | null; situacao: 'ativo' | 'pausado' | 'encerrado'; link: string | null
  estoque: number | null; preco: number | null; estoque_do_canal: boolean; dados: Record<string, string> }
export type AnuncioRef = { externo_id: string; variacao_id: string; sku: string | null; dados: Record<string, string> }
export type NotaCanal = { chave: string; numero: string; serie: string; emitida_em: string; valor: number; valor_produtos: number; cfop: string; xml: string; cnpj: string }
export type EnvioCanal = { rastreio: string | null; link: string | null; transportadora: string | null; enviado_em: string }
export type ProdutoPublicar = { nome: string; descricao: string; fotos: string[]
  variacoes: { produto_id: number; sku: string; preco: number; estoque: number | null; codigo_barras: string | null; atributos: { nome: string; valor: string }[]; peso: number | null; altura: number | null; largura: number | null; profundidade: number | null }[] }
export type AvisoCanal = { conta: string; assunto: 'pedido' | 'anuncio' | 'desconectado'; recurso: string }
  /** Pedido de privacidade (LGPD): apagar os dados da loja ou do comprador, ou mandar a ele uma cópia. */
  | { conta: string; assunto: 'apagar_loja' | 'apagar_comprador' | 'copia_comprador'; pedidos: string[] }
export type RequisicaoAviso = { cabecalhos: Headers; corpo: string; /** Endereço cadastrado no canal (entra em algumas assinaturas). */ endereco: string
  /** O que veio depois do ? no endereço do aviso. */ parametros?: URLSearchParams }

export type TaxasCanal = NonNullable<PedidoCanal['taxas']>

export type Conector = {
  plataforma: Plataforma
  /** Variáveis de ambiente do aplicativo da Otto neste canal. */
  variaveis: string[]
  /** Endereço em que o dono da loja autoriza a Otto. dados: o que a pessoa digitou (campos de PLATAFORMA_INFO).
   *  Vazio: não há site para autorizar, e as chaves digitadas vão direto para `autorizar`. */
  autorizacao: (p: { estado: string; retorno: string; dados?: Record<string, string> }) => string
  /** Troca o que voltou da autorização pelas credenciais da loja. */
  autorizar: (p: { parametros: URLSearchParams; retorno: string }) => Promise<Renovacao & { conta: string; nome: string }>
  /** Token que vence: novo par. Ausente quando o token não vence. */
  renovar?: (a: Acesso) => Promise<Renovacao>
  /** Depois de conectar (ex.: cadastrar os avisos). */
  aoConectar?: (a: Acesso, enderecoAvisos: string) => Promise<void>
  /** Ids dos pedidos alterados no período. truncado: havia mais do que dá para ler; o período deve ser menor. */
  pedidosAlterados: (a: Acesso, de: Date, ate: Date) => Promise<{ ids: string[]; truncado: boolean }>
  /** Minutos entre buscas de pedidos, quando o canal limita as chamadas. */
  buscaMin?: number
  lerPedido: (a: Acesso, id: string) => Promise<PedidoCanal | null>
  /** Tarifas que o canal só informa depois do envio, sem avisar (null: ainda não há). */
  lerTaxas?: (a: Acesso, pedido: PedidoCanal) => Promise<TaxasCanal | null>
  listarAnuncios: (a: Acesso, cursor: string | null) => Promise<{ anuncios: AnuncioCanal[]; proximo: string | null }>
  /** Um anúncio (e as variações), quando o canal avisa que mudou. */
  lerAnuncio?: (a: Acesso, id: string) => Promise<AnuncioCanal[]>
  enviarEstoque: (a: Acesso, anuncio: AnuncioRef, quantidade: number) => Promise<void>
  enviarPreco: (a: Acesso, anuncio: AnuncioRef, preco: number) => Promise<void>
  /** Envia a NF-e autorizada. 'aguardar': o canal ainda não aceita (tenta de novo depois). aviso: feito, com algo para a pessoa resolver. */
  enviarNota?: (a: Acesso, pedido: PedidoCanal, nota: NotaCanal) => Promise<'enviada' | 'aguardar' | 'dispensada' | { aviso: string }>
  informarEnvio?: (a: Acesso, pedido: PedidoCanal, envio: EnvioCanal) => Promise<'enviado' | 'aguardar' | 'dispensado' | { aviso: string }>
  /** Etiqueta de transporte em PDF. */
  etiqueta?: (a: Acesso, pedido: PedidoCanal) => Promise<Uint8Array>
  publicar?: (a: Acesso, produto: ProdutoPublicar) => Promise<AnuncioCanal[]>
  /** Confere a assinatura e lê o aviso. null: assinatura inválida. */
  lerAviso?: (r: RequisicaoAviso) => AvisoCanal[] | null
}

/** Falha de um canal, com o que fazer: tentar de novo, esperar ou pedir para conectar outra vez. */
export class ErroCanal extends Error {
  constructor(message: string, readonly tipo: 'temporario' | 'definitivo' | 'reconectar' = 'definitivo', readonly esperarMs?: number, readonly status?: number) { super(message) }
}
