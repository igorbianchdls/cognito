# ERP server

Código que roda só no servidor: repositórios, regras de negócio com acesso ao banco, relatórios, automações e integração fiscal. As telas falam com ele pelas rotas autenticadas em `../api` (o cliente fica em `frontend/services/erpClient.ts`). Regras puras, sem banco, ficam em `../regras`; contratos e tipos usados pelos dois lados ficam em `../shared`.

## Mapa de domínios

O código é organizado por assunto, com as mesmas pastas de `frontend/modules`.

| Pasta | O que tem |
|---|---|
| `core/` | Peças usadas por todos os domínios: aprovações (`approvalsRepository.ts`: pagamento, compra e desconto; a regra vale no banco), fachada `repository.ts` e `repositoryCore.ts`, CRUD genérico, acesso e sessão (`access.ts`, `sessaoDaPessoa.ts`), `exigirRegra.ts` (ponte com `../regras`), data de negócio, numeração de documentos, storage, anexos, histórico, importação/exportação, configurações gerais da empresa (`companySettings.ts`: verificar estoque ao criar venda, padrão de estoque negativo dos produtos novos, próximo número da venda e do orçamento e modelo do e-mail de venda, da página Configurações), leituras do chat (`readService.ts`, `readQueries.ts`), operações genéricas e contadores do menu |
| `cadastros/` | Clientes, fornecedores, produtos (com variações, `variacoes.ts`, e fotos, `fotosProduto.ts`), serviços, categorias, marcas, unidades, centros de custo e formas de pagamento |
| `vendas/` | Vendas, contratos, tabelas de preço, comissões, devoluções e documentos comerciais (`documentos/`: orçamentos, PDF e links), painel do vendedor (`sellerDashboard.ts`, dado da tela do CRM › Painel do vendedor) NF-e automática ao confirmar (`autoInvoice.ts`) e envio da venda ou do orçamento por e-mail (`saleEmail.ts`: modelo de Configurações › Vendas, PDF do orçamento anexo, SES com remetente em `ERP_VENDAS_EMAIL_FROM`). A devolução sai da própria venda (Ações › Registrar devolução) |
| `pdv/` | Frente de caixa: caixas, turnos, venda no balcão, autorizações e fechamento. Ver o [README](pdv/README.md). Desfazer venda é geral e fica em `vendas/desfazerVenda.ts` |
| `ecommerce/` | Lojas e marketplaces (Nuvemshop, Mercado Livre, Shopee, Amazon, Magalu, TikTok Shop): pedidos, anúncios, expedição e repasses. Ver o [README](ecommerce/README.md), que também diz como ativar cada plataforma |
| `servicos/` | Ordens de serviço (`ordensServicoRepository.ts`) |
| `compras/` | Compras e sugestão de compra pelo estoque mínimo (`purchaseSuggestionsRepository.ts`) |
| `estoque/` | Posição, movimentações, inventários, transferências, kits e conversões, lotes/validade e números de série (`lotsSerialsRepository.ts`; o consumo FEFO é feito por trigger no banco) e curva ABC/giro/cobertura (`stockAnalysis.ts`) |
| `financeiro/` | Títulos, contas a pagar e receber, baixas, extrato, importação bancária, regras de conciliação, cartões e recorrências, fatura do cartão de crédito da empresa (`corporateCardsRepository.ts`: lançamentos à mão ou importados do OFX/CSV do banco, sem duplicar; o ERP não emite cartão; cada cartão é uma conta financeira do tipo cartão, em `conta_cartao_id`, como no Conta Azul), fluxo de caixa projetado com cenários (`projectedCashFlow.ts`) e lembretes de cobrança (`collectionReminders.ts`: e-mail pelo SES com remetente em `ERP_COBRANCA_EMAIL_FROM`, WhatsApp por link wa.me) |
| `contabilidade/` | Plano de contas, DRE, fechamento de períodos e orçamento anual |
| `relatorios/` | Dashboards (`dashboards/`, ver o [README](relatorios/dashboards/README.md)) e relatórios financeiros |
| `automacoes/` | Agenda e execução das rotinas automáticas por empresa (inclui os lembretes de cobrança do dia e a busca das notas recebidas) |
| `fiscal/` | Notas fiscais: configuração, certificado digital, NFS-e (DPS), NF-e e NFC-e de produto, PDFs, emissão pela API do governo (NFS-e, em `fiscal/governo/`) e pela SEFAZ (NF-e e NFC-e, em `fiscal/sefaz/`). Ver o [README](fiscal/README.md) |

## Regras para código novo

- Coloque o arquivo na pasta do domínio. Se for usado por vários domínios, vai em `core/`.
- Sem prefixo `erp` no nome: a pasta já diz isso (`vendas/salesRepository.ts`).
- Dentro de um domínio, prefira `xRepository.ts` para acesso ao banco, `xRules.ts` para regras com banco e `xKpis.ts` para indicadores.
- Sem arquivos `index.ts` que só reexportam: importe direto do arquivo.
- Importe de outro domínio pelo caminho completo (`@/products/erp/server/financeiro/...`); dentro do mesmo domínio, use caminho relativo.
