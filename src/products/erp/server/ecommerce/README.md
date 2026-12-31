# Ecommerce do ERP

Lojas e marketplaces ligados à empresa: o pedido vira venda, o estoque e o preço vão para o anúncio, a nota e o rastreio voltam para a loja e o repasse fecha a conta a receber.

| Arquivo | O que faz |
|---|---|
| `canais.ts` | Conectar (OAuth ou chaves da loja), configurar, pausar, credenciais cifradas (`canais_credenciais`, só o servidor lê) e renovação do acesso |
| `pedidos.ts` | Pedido do canal → cliente, venda, confirmação, nota automática, cancelamento; envio da nota e do rastreio; etiqueta |
| `anuncios.ts` | Leitura dos anúncios, ligação com o produto (por SKU ou à mão), envio de estoque e preço, publicação na Nuvemshop |
| `expedicao.ts` | A separar, separada, despachada, entregue, retirada (qualquer venda de produto, não só de loja); o despacho baixa o estoque |
| `repasses.ts` | Tarifas e líquido de cada pedido; receber dá baixa na parcela pelo líquido, com a tarifa |
| `avisos.ts` | Webhooks (`/api/public/canais/<plataforma>`): confere a assinatura e só guarda o sinal; o dado é sempre buscado no canal |
| `privacidade.ts` | Pedidos da LGPD repassados pela loja: apaga a cópia dos dados do comprador na hora e avisa a empresa no pedido |
| `avisoNota.ts` | Nota automática que não saiu vira aviso no pedido |
| `rotina.ts` | O que roda a cada minuto por loja (chamada pelo relógio) e os problemas que vão para o sino |
| `canais/` | Um conector por plataforma com o contrato de `tipos.ts`; `http.ts` tem o que é comum |

Canal novo: um arquivo em `canais/` com o contrato `Conector`, uma linha em `canais/registro.ts`, a plataforma em `shared/ecommerce.ts` e no CHECK de `erp.canais_venda`. Loja que pede endereço ou chaves declara `campos` em `PLATAFORMA_INFO`; se `autorizacao` devolve vazio, as chaves digitadas vão direto para `autorizar`.

Regras que não são óbvias:

- O total da venda é o que o comprador pagou. Frete e desconto saem do que o canal informa; `acrescimo` (juros do parcelamento, embrulho) entra no frete da venda e vai na NF-e como outras despesas.
- `erro` é o que parou o pedido; `aviso` é o que a pessoa precisa conferir num pedido que seguiu. Os dois aparecem em "Precisam de atenção".
- O estoque enviado é disponível (físico − reservado) − pedidos ainda não importados ou parados como rascunho − reserva de segurança. Kit conta pelos componentes. Anúncio do centro do canal (Full, FBA) nunca é alterado.
- Pedido anterior à data de "Importar pedidos feitos a partir de" fica como ignorado.
- Nota de homologação nunca vai para o canal.

## Ativar cada plataforma

Todas usam `INBOX_CREDENTIAL_KEY`, que a produção já tem. O `<site>` abaixo é `https://www.ottogestao.com.br` (ou `NEXT_PUBLIC_APP_URL`, se definida). Sem as variáveis da plataforma, a tela Lojas mostra "Ainda não ativada".

- Endereço de retorno: `<site>/api/erp/ecommerce/retorno/<plataforma>`
- Endereço de avisos: `<site>/api/public/canais/<plataforma>`
- `<plataforma>`: `nuvemshop`, `mercado_livre`, `shopee`, `amazon`, `magalu`, `tiktok_shop`, `shopify`, `woocommerce`, `vtex`

| Plataforma | Variáveis | No painel do parceiro |
|---|---|---|
| Nuvemshop | `NUVEMSHOP_APP_ID`, `NUVEMSHOP_APP_SECRET` | App com o endereço de retorno e permissões de pedidos (ler, escrever), produtos (ler, escrever), clientes (ler) e logística de pedidos. Os avisos são registrados sozinhos ao conectar, menos os três da LGPD (`store/redact`, `customers/redact`, `customers/data_request`): informe no painel o endereço de avisos nos três |
| Mercado Livre | `MERCADOLIVRE_APP_ID`, `MERCADOLIVRE_APP_SECRET` | Endereço de retorno, acesso offline, endereço de avisos com os tópicos `orders_v2`, `items` e `shipments` |
| Shopee | `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY` (`SHOPEE_API_URL` para o ambiente de teste) | Domínio do retorno liberado e endereço de push com os avisos de pedido e de autorização |
| Amazon | `AMAZON_SP_APP_ID`, `AMAZON_LWA_CLIENT_ID`, `AMAZON_LWA_CLIENT_SECRET` (`AMAZON_SP_RASCUNHO=1` enquanto o app não foi publicado) | Endereço de retorno e as funções Inventory and Order Tracking, Product Listing, Finance and Accounting e, restritas, Tax Invoicing e Direct-to-Consumer Shipping (dados do comprador). Sem avisos: o Otto consulta a cada 5 minutos |
| Magalu | `MAGALU_CLIENT_ID`, `MAGALU_CLIENT_SECRET` (`MAGALU_API_URL` para o ambiente de teste) | Aplicativo criado pela linha de comando da Magalu (`idm client create`) com o endereço de retorno e as permissões da lista `ESCOPOS` de `canais/magalu.ts`; algumas passam por aprovação. O lojista autoriza com a conta da empresa. Os avisos são registrados sozinhos ao conectar |
| TikTok Shop | `TIKTOK_SHOP_APP_KEY`, `TIKTOK_SHOP_APP_SECRET`, `TIKTOK_SHOP_SERVICE_ID` | Aplicativo no Partner Center para o mercado Brasil, com o endereço de retorno e as permissões de pedidos, produtos, envio, logística, finanças, loja autorizada e avisos. App público passa por revisão. Os avisos são registrados sozinhos ao conectar. Cada empresa informa o CNPJ do TikTok Shop em Lojas › Configurar |
| Shopify | `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` | Aplicativo no Dev Dashboard com o endereço de retorno e as permissões da lista `ESCOPOS` de `canais/shopify.ts`. Peça acesso aos dados protegidos do cliente (nome, endereço, e-mail e telefone); sem ele o pedido vem sem comprador. Informe o endereço de avisos nos três da LGPD (`customers/data_request`, `customers/redact`, `shop/redact`); os outros são registrados sozinhos ao conectar. Atender lojas de vários clientes exige distribuição pública, com revisão da Shopify |
| WooCommerce | nenhuma | Nada: cada lojista cria a chave de Leitura/Gravação no WordPress dele e informa em Lojas. Os avisos são registrados sozinhos ao conectar |
| VTEX | nenhuma | Nada: cada lojista cria na conta dele uma chave só para o Otto, com acesso a pedidos (ver e faturar), Feed v3, logística, catálogo e preços, e informa em Lojas. Sem avisos: o Otto lê o Feed v3 a cada 2 minutos |

O que conferir na primeira loja conectada, porque a documentação não deixa claro:

- Magalu: se `amounts.total` da entrega inclui o frete, se `amount` da nota é em reais e como vem o nome do transporte próprio da loja (`pelo_canal`). Pedido com transporte próprio não é marcado como entregue na Magalu pelo Otto.
- TikTok Shop: a ordem das linhas do endereço (o Otto segue a documentada para o Brasil: bairro, rua, número, complemento) e o frete no transporte próprio. Devolução não muda a situação do pedido, e pedido dividido em vários pacotes tem a etiqueta impressa no painel deles.

- Shopify: só dá para ler pedidos dos últimos 60 dias (mais que isso pede a permissão `read_all_orders`). Em qual campo vem o CPF: o Otto procura nos campos brasileiros do checkout e, sem eles, nos atributos do pedido. A nota fica nos metacampos `nota_fiscal` do pedido.
- WooCommerce: CPF, número e bairro vêm do plugin "Brazilian Market on WooCommerce"; sem ele o pedido entra com aviso de endereço. O rastreio vai como anotação ao comprador, e o pedido passa a concluído. Pedido em outra moeda não entra.
- VTEX: se o desconto do frete vem em `Discounts` ou já abatido em `Shipping`, e os nomes das situações no feed. O pedido entra quando fica pronto para manuseio, e a nota muda o pedido para faturado.

## Testes

- `npm run erp:ecommerce`: conectores contra APIs simuladas (formato da documentação oficial de cada canal).
- `npm run erp:ecommerce-banco`: fluxo completo num Postgres de verdade, pela rotina do relógio.
- `npm run erp:ecommerce-telas`: as telas num navegador.

Nenhum deles fala com a plataforma real: a primeira conexão de cada uma precisa ser acompanhada com uma conta de vendedor de teste.
