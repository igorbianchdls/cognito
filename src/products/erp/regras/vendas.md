# Vendas (VD)

Orçamentos (propostas), vendas, crédito, descontos, entrega, cancelamento e devolução.
Caminhos relativos a `src/products/erp/server/`. Legenda e camadas no [README](README.md).

## Ciclo de vida

```
Orçamento:  em_andamento → enviada → aprovado → convertido (vira venda)
                         ↘ recusado / cancelado (encerrado)
Venda:      rascunho → confirmada → atendida (entregue) → [devolução parcial/total]
                     ↘ cancelada
```

## Orçamento

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-01 | Orçamento recusado, convertido ou cancelado está encerrado: não aceita editar, enviar, aprovar, recusar nem converter. | `regras/vendas.ts` → `validarAcaoOrcamento()`, `orcamentoEncerrado()`; na conversão `validarConversaoOrcamento()` (conversão e toda venda criada com orçamento de origem; antes no banco, BD-30) | "Orçamento encerrado não pode ser alterado." / "… não pode ser convertido." / "… não pode ser editado." | ✅ `etapas-4-5.test.ts` (VD-01) · 🧪 |
| VD-02 | Orçamento vencido (validade antes de hoje, GE-01) precisa ter a validade renovada antes de enviar, aprovar ou converter. | `regras/vendas.ts` → `validarOrcamentoVigente()` | "Orçamento vencido. Renove a validade no orçamento antes de enviar, aprovar ou converter." | ✅ `etapas-4-5.test.ts` (VD-01/02/03), `etapa-6.test.ts` |
| VD-03 | Orçamento aprovado não volta para "enviado". | `regras/vendas.ts` → `validarAcaoOrcamento()` | "Orçamento aprovado não pode voltar para enviado." | ✅ `etapas-4-5.test.ts` (VD-01/02/03) |
| VD-04 | Recusar e cancelar exigem motivo. | chat: `schemas/actionContracts.ts`; tela | — | 🧪 |
| VD-05 | "Enviar" só registra que foi enviado; não manda e-mail nem mensagem. | `servicos/ordensServicoRepository.ts` → `runQuoteAction()` | — | 🧪 |
| VD-06 | Editar um orçamento o reabre como "em andamento" e apaga aprovação e envio anteriores. | `vendas/salesRepository.ts` → `updateErpSaleDraft()` | Aviso na prévia do chat | ❌ (editar dava erro até 2026-11-25) |
| VD-07 | Converter exige pelo menos um item ativo; se a OS de origem estiver cancelada, não converte. Converter de novo reaproveita a venda já gerada. | `servicos/ordensServicoRepository.ts` → `convertQuoteWithClient()` | "O orçamento precisa de pelo menos um item ativo." / "A ordem de serviço de origem está cancelada." | 🧪 |
| VD-08 | Não se confirma um orçamento nem um pedido: primeiro converte em venda, depois confirma a venda. Só venda gera conta a receber. **`regras/vendas.ts` → `validarConfirmacaoFinanceira()`** (antes também no banco, BD-42; teste `etapa-9.test.ts`). | `vendas/salesRepository.ts` → `confirmErpSale()` | "Converta o orçamento em venda antes de confirmar o financeiro." | ❌ |
| VD-09 | Conversões válidas: orçamento → pedido ou venda; pedido → venda. O documento novo é do mesmo cliente da origem. | **`regras/vendas.ts` → `validarOrigemDocumento()`**, em `createSaleRecord()` para toda venda com origem (antes no banco, BD-42); o cliente igual ao da origem continua garantido no banco | "Conversão inválida: orçamento vira pedido ou venda, e pedido vira venda." | ✅ `regras/etapa-9.test.ts` |
| VD-65 | **Venda cancelada, desfeita ou excluída solta a origem** (desde 2027-01-02): o orçamento reabre como aprovado e a OS pode gerar outra venda. Os eventos guardam a venda anterior. Excluir o orçamento de uma OS também a libera. | `vendas/saleOrigin.ts` → `releaseSaleOrigin()`, em `cancelLockedSale()` e `archiveCommercialDraft()` | — | 🧪 `operacoes-fluxo.mjs` |
| VD-66 | Venda criada sem categoria usa a **categoria de receita padrão** da empresa (Configurações › Vendas): uma para vendas com produtos, outra para vendas só de serviços. A padrão precisa ser de receita, ativa e sem subcategorias. Vale só na criação; venda existente não muda. | `regras/vendas.ts` → `validarCategoriaDeReceita()`; `core/companySettings.ts` → `categoriaPadraoDaVenda()` | "Escolha uma categoria de receita. Com uma de despesa, a venda sairia das receitas na DRE." | ✅ `ordens-servico.test.ts` · 🧪 `operacoes-fluxo.mjs` |

## Criar e editar (rascunho)

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-10 | Venda tem de 1 a 100 itens; cada item com quantidade > 0 (zero ou vazio é recusado; só a quantidade não enviada vale 1) e produto/serviço existente na empresa. | `vendas/salesRepository.ts` → `createSaleRecord()` | "A venda aceita no máximo 100 itens." / "Quantidade do item N invalida." / "Item N não encontrado." | 🧪 |
| VD-11 | Preço unitário informado vale como está, inclusive zero (peça em garantia, brinde); sem preço informado, vale o da tabela ou o do cadastro, que precisa ser > 0. O mínimo da tabela (VD-15) continua valendo. O desconto do item não pode passar do valor bruto do item. Total da venda > 0. | `vendas/salesRepository.ts` → `createSaleRecord()` | "O item N não tem preço na tabela nem no cadastro. Informe o valor unitário." / "Desconto do item N supera o valor bruto." / "Total da venda precisa ser maior que zero." | ❌ |
| VD-12 | Parcelas somam o total (GE-11), até 48 (GE-12), sem número de parcela repetido. | **`regras/geral.ts` → `validarParcelas()`**, em `validateSaleInstallments()` e `createSaleRecord()` | "A soma das parcelas precisa ser igual ao total da venda." / "Existem parcelas com o mesmo número." | ✅ `regras/geral.test.ts` |
| VD-13 | Sem preço informado, o ERP usa: tabela de preço informada → tabela do cliente → tabela padrão → preço do cadastro. | `vendas/commercialRules.ts` → `resolvePriceTable()`, `tablePrice()`; chat: `actions/pricing.ts` → `fillSalePrices()` | — | 🧪 |
| VD-14 | Tabela de preço precisa estar ativa, na vigência e ser da empresa. | `vendas/commercialRules.ts` → `resolvePriceTable()` | "Tabela de preço inativa, fora da vigência ou de outra empresa." | ❌ |
| VD-15 | Com tabela de preço: preço líquido não fica abaixo do mínimo e desconto não passa do máximo da tabela. | **`regras/vendas.ts` → `validarPrecoTabela()`**, via `vendas/commercialRules.ts` → `assertTablePriceRules()` | "Item N: preço líquido abaixo do mínimo da tabela (X)." / "Item N: desconto de X% acima do máximo da tabela (Y%)." | ✅ `regras/vendas.test.ts` |
| VD-16 | O desconto total (itens + venda) sobre o bruto não passa do máximo permitido ao vendedor. | **`regras/vendas.ts` → `validarDescontoVendedor()`**, via `vendas/commercialRules.ts` → `assertDiscountLimit()` | "Desconto de X% acima do máximo permitido para você (Y%)." (`DISCOUNT_LIMIT_EXCEEDED`, 403) | ✅ `regras/vendas.test.ts` |
| VD-17 | Transportadora precisa estar marcada como transportadora; modalidade de frete dentro da lista. | `vendas/commercialRules.ts` → `saleTransport()` | "Transportadora não encontrada ou não marcada como transportadora." / "Modalidade de frete inválida." | ❌ |
| VD-18 | Só rascunho é editável; edição com versão antiga é recusada (GE-30). | `vendas/salesRepository.ts` → `updateErpSaleDraft()` | "Somente vendas em rascunho podem ser editadas." | ❌ (editar pelo chat dava erro até 2026-11-25) |
| VD-19 | Excluir só rascunho sem financeiro, estoque ou nota; o resto exige cancelamento. | `core/crudRepository.ts` → `archiveCommercialDraft()` | "Somente documentos em rascunho podem ser excluídos. Use cancelamento para documentos confirmados." / "Documento com financeiro exige cancelamento no ERP." | 🧪 |
| VD-26 | A venda, o orçamento e o contrato aceitam produtos e serviços juntos (como no Conta Azul). O tipo gravado (`tipo_item`) resume os itens: `servico` quando todos são serviços, `produto` quando há algum produto. A lista de vendas é uma só, com o filtro Tipo de item (a venda mista aparece em Produtos e em Serviços). A ordem de serviço gera um documento só. | **`regras/vendas.ts` → `tipoDaVenda()`**, em `createSaleRecord()` e `createSalesContract()`; filtro: `listSaleRecords()` e `listReceivables()` | "Tipo da venda inválido: use produto ou servico." | ✅ `regras/vendas.test.ts` |
| VD-27 | Com **Verificar estoque ao criar venda** ligado (Configurações › Estoque, como no Conta Azul), a venda (não o orçamento) não pede mais do que o disponível (físico − reservado, no local da venda ou somando os locais) dos produtos que controlam estoque e não aceitam estoque negativo. Desligado, só a reserva na confirmação (VD-25) limita. | **`regras/vendas.ts` → `validarEstoqueNaVenda()`**, em `createSaleRecord()` | "Item N: estoque insuficiente de {produto}. Disponível: X." | ✅ `regras/vendas.test.ts` |

## Confirmar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-20 | Confirmar exige cliente válido (marcado como cliente), pelo menos um item e total > 0. Venda cancelada não é confirmada. | `vendas/salesRepository.ts` → `confirmErpSale()` | "Venda precisa ter cliente para ser confirmada." / "… pelo menos um item …" / "Venda cancelada não pode ser confirmada." | 🧪 |
| VD-21 | Cliente com bloqueio comercial não compra. | **`regras/vendas.ts` → `validarClienteLiberado()`**, via `vendas/commercialRules.ts` → `assertCustomerCredit()` | "Cliente bloqueado para vendas: {motivo}." (`CUSTOMER_BLOCKED`) | ✅ `regras/vendas.test.ts` |
| VD-22 | Limite de crédito: em aberto do cliente + esta venda não pode passar do limite. Sem limite cadastrado, não há trava. | **`regras/vendas.ts` → `validarCredito()` / `excessoDeCredito()`**; o servidor (`assertCustomerCredit()`) busca o em aberto e chama a regra | "Limite de crédito excedido em X (limite Y, em aberto Z, venda W). …" (`CREDIT_LIMIT_EXCEEDED`) | ✅ `regras/vendas.test.ts` · 🧪 R$ 174.500 com limite de R$ 5.000 |
| VD-23 | Só quem gerencia o financeiro pode liberar venda acima do limite, e precisa informar o motivo (fica gravado na venda). | **`regras/vendas.ts` → `validarCredito()`** (a permissão é consultada pelo servidor só quando há liberação a decidir) | "Somente quem gerencia o financeiro pode liberar venda acima do limite de crédito." | ✅ `regras/vendas.test.ts` |
| VD-24 | Confirmar gera o título e as parcelas a receber e reserva o estoque dos produtos controlados; a baixa vem em seguida (VD-28). Não registra pagamento nem nota. | `vendas/salesRepository.ts` → `confirmErpSale()`; `estoque/stockRepository.ts` → `reserveStockForSale()` | — | 🧪 |
| VD-25 | Só reserva o que há disponível (físico − já reservado). | `estoque/stockRepository.ts` → `reserveStockForSale()` | "Estoque disponível insuficiente para {produto}. Disponível: X." | ❌ |
| VD-28 | Confirmar já dá baixa no estoque e deixa a venda entregue, na mesma transação. Quem entrega em outro dia marca **Entregar depois**: aí só reserva, e a baixa é na entrega (VD-30). O PDV e as lojas virtuais controlam a própria entrega. Venda só de serviços não tem entrega. | `vendas/salesRepository.ts` → `confirmLockedSale()`; `estoque/stockRepository.ts` → `deliverLockedSale()` | — | 🧪 `api-http-smoke.mjs` |
| VD-29 | Não se confirma venda com data depois de hoje (GE-01): confirmar baixa o estoque e gera a cobrança agora. A venda gerada por contrato pode ser faturada antes da competência. | `regras/vendas.ts` → `validarDataConfirmacao()`, em `vendas/salesRepository.ts` | "A data da venda (X) é futura. Corrija a data ou confirme a partir desse dia." | ✅ `vendas.test.ts`, `cenarios-negocio.mjs` |

## Entregar (atender)

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-30 | Só se entrega venda confirmada com entrega pendente ou parcial. Mesma regra e mensagem para a entrega total (chat) e a parcial (tela). | **`regras/vendas.ts` → `validarEntrega()`**, chamada por `estoque/stockRepository.ts` → `attendStockForSale()` e `servicos/ordensServicoRepository.ts` → `attendSaleItems()` | "Venda precisa estar confirmada e com entrega pendente para atender." (`INVALID_STATE`) | ✅ `regras/vendas.test.ts` · 🧪 |
| VD-31 | Entregar dá baixa física no estoque e consome a reserva; marca a quantidade entregue em cada item. | idem | — | 🧪 (até 2026-11-25 a versão do chat não marcava os itens) |
| VD-32 | Entrega parcial: não se entrega mais que o saldo pendente do item, e cada item aparece uma vez. | `servicos/ordensServicoRepository.ts` → `attendSaleItems()` | "Quantidade excede o saldo pendente de {item}." / "Informe cada item apenas uma vez no atendimento." | ❌ (o chat só faz entrega total) |
| VD-33 | A entrega sai do mesmo local de estoque da reserva. | `servicos/ordensServicoRepository.ts` → `attendSaleItems()` | "O local informado é diferente do local reservado nesta venda. …" | ❌ |

## Cancelar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-40 | Cancelar é para venda confirmada (rascunho se exclui, VD-19) e libera reservas e títulos. Exige motivo. | `vendas/salesRepository.ts` → `cancelErpSale()` | — | 🧪 venda confirmada e não entregue cancelada |
| VD-41 | Não cancela venda com devolução registrada. Se falta entregar parte, cancela-se só o que falta (VD-45). | `regras/vendas.ts` → `validarCancelamentoVenda()` | "Esta venda possui devolução registrada e não pode ser cancelada diretamente. …" (`SALE_HAS_RETURNS`) | ✅ `etapas-4-5.test.ts` (VD-41/42/43) · 🧪 (até 2026-11-25 o chat mostrava "ERP indisponível") |
| VD-42 | Não cancela venda com mercadoria entregue: o caminho é a devolução. Se falta entregar parte, cancela-se só o que falta (VD-45). | `regras/vendas.ts` → `validarCancelamentoVenda()` | "Esta venda já possui mercadoria entregue. Registre a devolução …" (`SALE_HAS_DELIVERIES`) | ✅ `etapas-4-5.test.ts` (VD-41/42/43) |
| VD-43 | Não cancela venda com nota fiscal ativa, cobrança ativa ou pagamento recebido (estorne/cancele antes). | `regras/vendas.ts` → `validarCancelamentoVenda()` | "Cancele ou exclua a nota fiscal antes de cancelar a venda." / "Cancele a cobrança ativa …" / "Venda com pagamento não pode ser cancelada sem estorno." | ✅ `etapas-4-5.test.ts` (VD-41/42/43) |
| VD-44 | A baixa feita sozinha na confirmação (VD-28) volta ao estoque com o cancelamento; a entrega registrada pela pessoa segue a VD-42. | `vendas/salesRepository.ts` → `cancelErpSale()`; `estoque/stockRepository.ts` → `returnDeliveredStock()` | — | 🧪 `api-http-smoke.mjs` |
| VD-45 | **Cancelar o que falta entregar**: venda confirmada e entregue em parte, com ou sem devolução. O entregue fica; o resto sai da venda, a reserva é liberada e a venda fica entregue. O desconto em reais é proporcional, o frete fica inteiro, a comissão acompanha, e o valor a receber diminui das últimas parcelas para as primeiras, só até o que está em aberto. Nota de produtos ativa, cobrança ativa da parcela ou recebimento acima do que ficou exigem cancelar ou estornar antes. O entregue só volta por devolução. | `regras/vendas.ts` → `validarCancelamentoRestante()`; `vendas/salesRepository.ts` → `cancelErpSale()` com `somenteRestante`; `core/reducaoDocumento.ts` | "Só dá para cancelar o que falta de uma venda confirmada e entregue em parte." / "O cliente já pagou parte do que falta entregar: …" | ✅ `etapas-4-5.test.ts` · `operacoes-fluxo.mjs` |

## Devolver

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-50 | Só se devolve item de venda confirmada, e o item precisa ser desta venda. | `vendas/returnsRepository.ts` → `createSaleReturn()` | "Só é possível devolver itens de venda confirmada." / "Item N não pertence a esta venda." | 🧪 |
| VD-51 | Produto: só devolve o que foi entregue e ainda não devolvido; serviço: o que foi vendido e não devolvido. O não entregue se resolve cancelando. | `regras/vendas.ts` → `validarQuantidadeDevolucao()` | "Item N: só X unidade(s) entregue(s) ainda podem ser devolvidas. Itens não entregues: cancele a venda ou o que falta dela." | ✅ `etapas-4-5.test.ts` (VD-51/53) |
| VD-52 | O valor devolvido é proporcional ao preço líquido do item, sem frete, e precisa ser > 0. Devolver aos poucos soma exatamente o mesmo que devolver tudo de uma vez, e a devolução total soma exatamente o que foi pago pelos itens. | `regras/vendas.ts` → `liquidosDosItens()`, `valorDevolvidoCentavos()` | "A devolução precisa ter valor maior que zero." | 🧪 1 de 2 unidades → R$ 349 |
| VD-53 | Tratamento **abater**: reduz as parcelas em aberto da venda; o em aberto precisa cobrir o valor. | `regras/vendas.ts` → `validarAbatimentoDevolucao()` | "A venda tem X em aberto, menos que a devolução (Y). Use crédito ou reembolso." | ✅ `etapas-4-5.test.ts` (VD-51/53) · 🧪 |
| VD-54 | Tratamento **crédito**: gera crédito para o cliente usar em parcelas dele. | `vendas/returnsRepository.ts` → `createSaleReturn()`, `useCustomerCredit()` | ver CR-40 | ❌ |
| VD-55 | Tratamento **reembolso**: gera conta a pagar ao cliente, com categoria e vencimento. Com `pagar_agora` e a conta de onde sai o dinheiro, a conta a pagar já nasce paga (VD-58 e VD-59). O cliente não precisa ser fornecedor. | `vendas/returnsRepository.ts` → `createSaleReturn()` | "Informe a categoria e o vencimento do reembolso." | ✅ `pdv-banco.test.ts` |
| VD-56 | Os produtos devolvidos voltam ao estoque, respeitando o histórico de saídas. | `vendas/returnsRepository.ts` → `createSaleReturn()` | "O histórico de devoluções deste item não corresponde às saídas. …" | 🧪 |
| VD-57 | O tratamento financeiro escolhido exige a permissão correspondente. | `vendas/returnsRepository.ts` → `createSaleReturn()` | "Seu perfil não permite o tratamento financeiro escolhido para a devolução." | ❌ |

## Desfazer a venda e devolver o dinheiro

Vale para produto, serviço e venda mista, com ou sem PDV. Desfazer é um caminho à parte: cancelar (VD-40 a VD-43) continua recusando venda entregue, paga ou com nota.
Ordem: notas → recebimentos → estoque → venda. Parou no meio (a prefeitura ainda não respondeu), a venda continua valendo e o mesmo pedido continua de onde parou.

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| VD-58 | O reembolso, na hora ou a prazo, não passa do que foi recebido da venda, descontados os reembolsos anteriores. | `regras/vendas.ts` → `validarReembolso()` | "Só dá para devolver em dinheiro o que foi recebido: X. Use o abatimento ou o crédito." | ✅ `pdv.test.ts`, `pdv-banco.test.ts` |
| VD-59 | A empresa escolhe se devolve o dinheiro na hora (Configurações › Vendas). | `regras/vendas.ts` → `validarPoliticaDeReembolso()` | "Esta empresa não devolve o dinheiro na hora. Ofereça crédito ou troca." | ✅ `pdv.test.ts` |
| VD-60 | Só se desfaz quando todas as notas ainda podem ser canceladas; senão, o caminho é a devolução. Confere todas antes de cancelar a primeira. | `regras/vendas.ts` → `validarNotasCancelaveis()` | "O prazo para cancelar a NFC-e (30 minutos) já passou. Registre uma devolução." (`INVOICE_DEADLINE`) | ✅ `pdv.test.ts`, `pdv-banco.test.ts` |
| VD-61 | A venda só é cancelada depois de todas as notas canceladas. | `regras/vendas.ts` → `validarNotasCanceladas()` | "Ainda há nota sem o cancelamento confirmado. …" (`INVOICE_PENDING`) | ✅ `pdv.test.ts`, `pdv-banco.test.ts` |
| VD-62 | Estorno de cartão, Pix ou banco fica pendente até alguém confirmar que devolveu fora do Otto. | `regras/vendas.ts` → `validarConfirmacaoDeEstorno()` | "Este pagamento não tem estorno pendente." | ✅ `pdv.test.ts`, `pdv-banco.test.ts` |
| VD-63 | A parcela não vence antes da data da venda. Na conversão do orçamento, a parcela que já venceu passa a vencer hoje; a da OS sempre vence hoje (OS-15). | `regras/vendas.ts` → `validarVencimentosDaVenda()` | "A parcela N vence em X, antes da data da venda (Y)." | ✅ `vendas.test.ts` · 🧪 cenário 51 |
| VD-64 | Recarregar a página enquanto a venda ou o orçamento é salvo não cria outro: a tela repete o mesmo pedido, com a mesma chave, e avisa que a gravação foi concluída. | `frontend/modules/vendas/pendingSale.ts` | "A página foi recarregada enquanto a venda … era salva. …" | ✅ `telas-ui.mjs` |
