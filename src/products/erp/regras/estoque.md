# Estoque (ES)

Saldos por produto e local, reservas, entradas, saídas, ajustes, contagens, transferências entre locais, kits e conversão de unidades.
Caminhos relativos a `src/products/erp/server/`. Legenda no [README](README.md).

## Conceitos

- **Físico**: o que está no local. **Reservado**: separado para vendas confirmadas. **Disponível** = físico − reservado.
- Só produto com **controla estoque** tem saldo. Serviços nunca.
- Fonte única de movimento: `estoque/stockRepository.ts` → `applyStockMovement()`. Toda entrada/saída passa por ela.

## Movimentos

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| ES-01 | Só produto ativo que controla estoque movimenta saldo. | `estoque/stockRepository.ts` → `lockStockBalance()` | "Produto N não encontrado ou inativo." / "O produto X não controla estoque." | ❌ |
| ES-02 | Local de estoque precisa estar ativo e permitir o tipo de operação (entrada, saída, reserva…). Sem local informado, usa o padrão da empresa. | `resolveStockLocation()`; `ensureDefaultStockLocation()` | "Local de estoque não encontrado ou inativo." / "Este local não permite operações de X." | ❌ |
| ES-03 | Saída não pode deixar o **disponível** negativo. | `regras/estoque.ts` → `validarSaidaEstoque()` | "Saldo insuficiente para X. Disponível para saída: N. …" | ✅ `etapas-4-5.test.ts` (ES-03) |
| ES-04 | Movimentos de estoque usam **sempre o dia atual** (GE-01); a data histórica fica só no documento de origem. Contagem e transferência também. | `regras/estoque.ts` → `validarDataMovimento()` | "Movimentos de estoque devem usar o dia atual. …" / "A contagem deve ser registrada no dia atual." / "A transferência deve ser registrada no dia atual." | ✅ `etapas-4-5.test.ts` (ES-03/04) · O chat (`movimentar_estoque`) não aceita mais `data` (2026-11-26). |
| ES-05 | Quantidade mínima 0,0001 (precisão de 4 casas); custo ≥ 0. | `quantity()`; `applyStockMovement()` | "… deve ser pelo menos 0,0001." / "Quantidade abaixo da precisão de estoque." | ❌ |
| ES-06 | Entradas atualizam o custo médio (média ponderada móvel); entrada sobre saldo zerado ou negativo passa o custo médio para o custo da entrada; saída não muda o custo; sem saldo e sem custo informado, vale o último custo conhecido do produto ou o do cadastro (antes, contar zero e recontar zerava o custo); estorno não pode deixar o valor do estoque negativo. | `custoMedioApos()`; `applyStockMovement()` | "O estorno excede o valor remanescente do estoque; revise o custo antes de cancelar." | ✅ |
| ES-07 | Mesma identificação de operação com conteúdo diferente é recusada (GE-31), também no recebimento de compra. | `assertSameRequest()`; `receivePurchaseItems()` | "Esta identificação já foi usada com outro conteúdo." | ❌ |
| ES-08 | Operações simultâneas esperam a vez sempre na mesma ordem: primeiro a trava da empresa (`erp.travar_evolucao()`), depois a do estoque. Código novo que mexe no estoque chama `stockLock()` antes de gravar. | `estoque/stockRepository.ts` → `stockLock()`; banco: `erp.travar_ledger_estoque()` | sem mensagem | ✅ `operacoes-fluxo.mjs` (ordem) |

## Reservas e entrega de vendas

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| ES-10 | Confirmar venda reserva o disponível dos produtos controlados (físico − reservado − vencido, ES-31); sem disponível suficiente, não confirma. | `regras/estoque.ts` → `validarReservaEstoque()` | "Estoque disponível insuficiente para X. Disponível: N." | ✅ `etapas-4-5.test.ts` (ES-03/04/10) |
| ES-11 | Entregar consome a reserva e baixa o físico. Detalhes em VD-30 a VD-33. | `attendStockForSale()` / `servicos/ordensServicoRepository.ts` → `attendSaleItems()`; a regra de quando pode entregar é `regras/vendas.ts` → `validarEntrega()` (VD-30) | "Venda precisa estar confirmada e com entrega pendente para atender." | ✅ (VD-30) · 🧪 19 → 17 |
| ES-12 | Cancelar venda confirmada libera a reserva; devolução devolve ao estoque (VD-56). Volta o que saiu na venda, mesmo que o produto tenha sido pausado, tenha o controle de estoque desligado depois ou seja um kit sem estoque próprio. | `vendas/salesRepository.ts` → `cancelErpSale()`; `vendas/returnsRepository.ts` | — | 🧪 |
| ES-13 | Sem local escolhido na venda, os produtos saem do primeiro local que permite venda e atende a venda inteira, começando pelo padrão; se nenhum atende tudo, cada linha sai inteira do primeiro local que a atende. Uma linha não é dividida entre locais. Com local escolhido, só vale o saldo dele. | **`regras/estoque.ts` → `escolherLocaisDaVenda()`**, via `reserveStockForSale()` | "Estoque disponível insuficiente para X em um único local. Disponível: N (local: n; …). …" | ✅ `estoque.test.ts` · `operacoes-fluxo.mjs` |

## Operações manuais

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| ES-20 | Movimento manual: entrada, saída, ajuste de entrada ou ajuste de saída. **Ajustes exigem motivo.** | `createStockOperationWithClient()`; chat: `schemas/actionContracts.ts` | "Tipo de movimento inválido." / "Informe o motivo do ajuste." | ❌ (ferramenta `movimentar_estoque` publicada, ainda não testada) |
| ES-21 | Contagem (inventário): de 1 a 200 produtos ativos que controlam estoque, sem repetir; se o saldo mudou desde a revisão, a contagem é recusada. | `readStockCountSnapshot()`; `createStockOperationWithClient()` | "Selecione entre 1 e 200 produtos diferentes." / "Produto repetido na contagem." / "O saldo mudou desde a revisão. Confira a contagem novamente." | ❌ |
| ES-22 | Transferência entre locais: origem e destino diferentes. | `createStockOperationWithClient()` | "Origem e destino devem ser diferentes." | ❌ |
| ES-23 | Kit: produto não é componente dele mesmo e não há kit dentro de kit. | `createStockOperationWithClient()` | "O produto não pode ser componente dele mesmo." / "Kits aninhados não são permitidos. …" | ❌ |
| ES-24 | Conversão de unidade: unidades diferentes, e o destino é a unidade de estoque do produto. Movimento em outra unidade exige conversão cadastrada. | `createStockOperationWithClient()` | "A unidade de destino deve ser a unidade de estoque do produto: X." / "Conversão para a unidade de estoque não cadastrada." | ❌ |
| ES-25 | Lote, validade e número de série só são aceitos em produto com esse controle ligado. | **`regras/estoque.ts` → `validarRastreio()`**, em `applyStockMovement()` | "O produto X não controla lote e validade. …" / "O produto X não controla número de série. …" | ✅ `estoque.test.ts` · `operacoes-fluxo.mjs` |
| ES-26 | O que volta de uma venda (cancelar, desfazer ou devolver) retorna aos lotes de onde saiu; em devolução parcial, o último lote a sair volta primeiro. O estorno de uma compra retira os lotes e os números que ela trouxe. | **gatilho no banco**, `erp.movimentar_lotes_series()` (`20270107100000_erp_lotes_series_devolucao.sql`) | sem mensagem: é automático | ✅ `operacoes-fluxo.mjs` |
| ES-27 | A entrega da venda marca os números de série como vendidos: os escolhidos e, no que faltar, os que entraram primeiro. Cancelar ou devolver os traz de volta. Sem número suficiente, a venda não é barrada. | **gatilho no banco**, `erp.movimentar_lotes_series()` (`20270107100000_erp_lotes_series_devolucao.sql`) | sem mensagem: é automático | ✅ `operacoes-fluxo.mjs` |
| ES-28 | Produto com número de série só tem quantidades inteiras, e o mesmo número não se repete na lista. | **`regras/estoque.ts` → `validarQuantidadeSerie()`** | "X controla número de série. Use quantidades inteiras." / "O número de série N foi informado mais de uma vez." | ✅ `estoque.test.ts` · `operacoes-fluxo.mjs` |
| ES-29 | Cada número em estoque é uma unidade no mesmo local: a transferência leva os números; contagem e saída manual baixam os que sobrarem, começando pelos que entraram primeiro; o número informado precisa estar no local; religar o controle acerta os números com o saldo. Um número só se liga a venda que levou aquele produto, e só volta ao estoque se houver unidade sem número. | **gatilho no banco**, `erp.movimentar_lotes_series()` e `erp.iniciar_lotes_produto()` (`20270108100000_erp_estoque_travas_series_lotes.sql`); `estoque/lotsSerialsRepository.ts` → `moveSerials()` | "O número de série N não está no estoque deste local." / "O produto do número de série N não está nesta venda." | ✅ `operacoes-fluxo.mjs` |
| ES-30 | O lote informado na saída ou na transferência precisa ter a quantidade no local. Lote que já tem saldo não recebe outra validade. Maiúsculas e minúsculas são o mesmo lote. Validade exige lote. Religar o controle acerta os lotes com o saldo. | **gatilho no banco**, `erp.movimentar_lotes_series()` (`20270108100000_erp_estoque_travas_series_lotes.sql`); `validarRastreio()` | "O lote L não tem essa quantidade neste local. …" / "O lote L já está no estoque com validade D. …" | ✅ `operacoes-fluxo.mjs` |
| ES-31 | Lote vencido não é vendido: fica no saldo físico, fora do disponível, e a venda leva primeiro o lote que vence antes entre os válidos. O vencido só sai por perda, ajuste, transferência ou devolução ao fornecedor. Perda e ajuste sem lote informado levam o vencido primeiro; a transferência o deixa por último. O lote vale até o dia da validade. Produto que permite estoque negativo continua vendendo, sem tocar no vencido. | `erp.quantidade_vencida()`, `erp.consumir_lotes()` e `erp.movimentar_lotes_series()` (`20270109100000_erp_estoque_lote_vencido_cancelar_restante.sql`); `validarReservaEstoque()` | "… Há N unidade(s) vencida(s), que não podem ser vendidas." / "O lote L venceu em D e não pode ser vendido. …" | ✅ `estoque.test.ts` · `operacoes-fluxo.mjs` |

> Atenção para o chat: a ferramenta `movimentar_estoque` aceita `data`, mas ES-04 só aceita o dia atual. Ajustar a descrição da ferramenta ou deixar de enviar a data.
