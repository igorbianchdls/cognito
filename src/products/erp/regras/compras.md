# Compras (CP)

Cotações, compras, recebimento de mercadoria, importação de NF-e de entrada, cancelamento e devolução.
Caminhos relativos a `src/products/erp/server/`. Legenda e camadas no [README](README.md).

## Ciclo de vida

```
rascunho (cotação) → confirmada → parcialmente_recebida → recebida → [devolvida]
                                ↘ cancelada
```

Confirmar gera a conta a pagar; **receber** é que aumenta o estoque. São etapas separadas.

## Criar e editar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-01 | Compra tem pelo menos um item, cada um com produto ou serviço, quantidade > 0 e valor unitário ≥ 0. | `compras/purchasesRepository.ts` → `normalizePurchaseItems()` | "Adicione pelo menos um item a compra." / "Selecione um produto ou serviço no item N." / "Quantidade do item N invalida." | 🧪 |
| CP-02 | Desconto do item não passa do valor bruto; desconto percentual entre 0 e 100. | `normalizePurchaseItems()` | "Desconto do item N supera o valor bruto." / "Desconto percentual do item N invalido." | ❌ |
| CP-03 | Descontos e retenções do cabeçalho não passam do valor da compra. Desconto em percentual é calculado sobre o subtotal. | `compras/purchasesRepository.ts` → `createPurchaseRecord()` | "Descontos e retencoes não podem superar o valor da compra." | 🧪 `operacoes-fluxo.mjs` |
| CP-04 | De 1 a 48 parcelas, sem número repetido, somando o total (GE-11, GE-12). | **`regras/geral.ts` → `validarParcelas()`**, em `validatePurchaseInstallments()` | "A condição de pagamento aceita no máximo 48 parcelas." / "A soma das parcelas precisa ser igual ao total da compra." | ✅ `regras/geral.test.ts` |
| CP-05 | Fornecedor precisa existir na empresa. | `createPurchaseRecord()` | "Fornecedor não encontrado." | 🧪 |
| CP-06 | Item sem descrição recebe o nome do cadastro do produto/serviço. | `createPurchaseRecord()` (insert dos itens) | — | 🧪 (até 2026-11-24 gravava "Produto 101") |
| CP-07 | Só se edita cotação em rascunho e pedido de compra ainda sem recebimento; versão antiga é recusada (GE-30). A cotação pode trocar de fornecedor (e perde a aprovação que tinha); o pedido, não. | **`regras/compras.ts` → `validarEdicaoCompra()`**, em `updateErpPurchaseDraft()`; gatilhos `erp.validar_origem_comercial()` e `erp.aprovacao_compra()` | "Só dá para editar cotação e pedido de compra que ainda não foram confirmados nem recebidos." | ✅ `compras.test.ts` · `operacoes-fluxo.mjs` |
| CP-09 | Salvar ou receber de novo com o mesmo conteúdo, depois de uma falha de rede, repete a identificação da operação e não grava outra vez. Ao editar, as parcelas gravadas ficam como estão até o total mudar. | `frontend/modules/compras/useOperationKey.ts`; `usePurchaseForm.ts` | — | 🧪 `telas-ui.mjs` |
| CP-15 | Compra nova só com fornecedor, produtos e serviços ativos, digitada ou pelo XML. A compra gerada por recorrência não para por isso. | **`regras/compras.ts` → `validarCadastroAtivo()`** | "O fornecedor X está inativo. Reative o cadastro para comprar." | 🧪 `operacoes-fluxo.mjs` |
| CP-16 | A mesma identificação com outro conteúdo é recusada (GE-31). Compras antigas, sem o conteúdo guardado, continuam devolvendo a que já existe. | `createPurchaseRecord()` | "Esta identificação pertence a outra solicitação …" | 🧪 `operacoes-fluxo.mjs` |
| CP-08 | Excluir só rascunho sem financeiro, estoque ou nota (mesma regra de VD-19). | `core/crudRepository.ts` → `archiveCommercialDraft()` | "Somente documentos em rascunho podem ser excluídos. …" | 🧪 |

## Confirmar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-10 | Confirmar exige fornecedor, pelo menos um item, total > 0 e data válida; compra cancelada não é confirmada. | `regras/compras.ts` → `validarConfirmacaoCompra()` | "Compra precisa ter fornecedor …" / "… total maior que zero …" / "Compra cancelada não pode ser confirmada." | ✅ `etapas-4-5.test.ts` (CP-10) · 🧪 |
| CP-11 | Confirmar gera (ou efetiva) a conta a pagar quando "gera financeiro" está ligado. Não recebe mercadoria. | `confirmErpPurchase()`; `createOrUpdatePurchasePayable()` | — | 🧪 |
| CP-12 | A natureza da conta a pagar (previsão/efetivo) não muda depois que ela tem pagamento. | `compras/purchasesRepository.ts` → `createOrUpdatePurchasePayable()` | "Não e possível alterar a natureza de uma conta que já possui pagamento." | ❌ |
| CP-13 | Só compra efetiva gera conta a pagar; cotação e pedido precisam ser confirmados antes. O fornecedor do título é o da compra (garantia no banco). | **`regras/compras.ts` → `validarContaPagarDaCompra()`**, em `createOrUpdatePurchasePayable()` (antes no banco, BD-42) | "Só compra confirmada gera conta a pagar. Confirme a cotação ou o pedido antes." | ✅ `regras/etapa-9.test.ts` |
| CP-14 | **O pedido de compra gera uma previsão**, com as parcelas combinadas. Ela acompanha a edição do pedido, vira conta a pagar na confirmação ou no recebimento completo e sai no cancelamento. Não se efetiva pelo Financeiro nem pede aprovação de pagamento antes disso. | `createOrUpdatePurchasePayable()`; `ensureEffectivePayable()`; `makePayableEffective()`; gatilho `erp.aprovacao_conta_pagar()` | "Esta previsão é de um pedido de compra. Confirme o pedido em Compras …" | ✅ `compras.test.ts` · `operacoes-fluxo.mjs` |

## Receber mercadoria

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-20 | Só se recebe mercadoria de compra confirmada: rascunho (cotação ou compra não confirmada) e cancelada não. | **`regras/compras.ts` → `validarRecebimentoCompra()`**, via `servicos/ordensServicoRepository.ts` → `receivePurchaseItems()` (bloqueio de rascunho desde 2026-11-26) | "Confirme a compra antes de receber a mercadoria." / "Compra cancelada não pode ser recebida." | ✅ `regras/etapa-9.test.ts` |
| CP-21 | Só se recebe item que controla estoque, até o saldo pendente do item (recebimento parcial permitido). | `receivePurchaseItems()` | "Item não controla estoque." / "Quantidade excede o saldo pendente de {item}." | ❌ (ferramenta `receber_compra` publicada, ainda não testada) |
| CP-22 | Receber dá entrada no estoque no local escolhido (ou no local da compra / padrão) e atualiza o custo médio. Desconto do cabeçalho reduz o custo; frete, seguro, despesas e impostos somados aumentam; imposto retido não mexe. | **`regras/compras.ts` → `fatorCustoCompra()`**, em `receivePurchaseItems()` e `receiveStockForPurchase()` | — | ✅ `compras.test.ts` · `operacoes-fluxo.mjs` |
| CP-23 | Produto com lote só entra com o lote; com número de série, com um número por unidade. Pelo XML, os lotes vêm da nota quando explicam a quantidade inteira; sem eles, e sempre que houver número de série, a compra espera o recebimento, com aviso. | **`regras/compras.ts` → `validarRastreioRecebimento()`** | "Informe o lote de X." / "X: informe N número(s) de série …" / "Falta informar o lote ou o número de série de X. …" | ✅ `compras.test.ts` · `operacoes-fluxo.mjs` · `telas-ui.mjs` |
| CP-24 | A data do recebimento não é futura nem anterior à compra; hoje sempre vale. Ela fica no histórico da compra: o estoque se movimenta no dia do registro (ES-04). | **`regras/compras.ts` → `validarDataRecebimento()`** | "A data do recebimento não pode ser futura." / "… anterior à data da compra." | ✅ `compras.test.ts` · `operacoes-fluxo.mjs` |

## Cancelar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-30 | Cancelar é para compra confirmada (rascunho se exclui, CP-08). | `compras/purchasesRepository.ts` → `cancelErpPurchase()` → `reversePurchase()` | — | 🧪 |
| CP-31 | Não cancela compra que já teve mercadoria recebida (o caminho é a devolução, CP-40; desde 2026-11-26); o que já voltou ao fornecedor não conta. Recebida em parte: cancela-se só o que falta (CP-32), nem com nota fiscal vinculada ativa ou com pagamento (estorne antes). | `regras/compras.ts` → `validarCancelamentoCompra()` | "Esta compra já teve mercadoria recebida. Use a devolução ao fornecedor em vez de cancelar." / "Desvincule ou cancele a nota fiscal antes de cancelar a compra." / "Compra com pagamento não pode ser cancelada sem estorno." | ✅ `etapas-4-5.test.ts` (CP-10/31) |
| CP-32 | **Cancelar o que falta receber**: compra recebida em parte. O que chegou fica no estoque e na conta a pagar; o resto sai, e a compra fica recebida. Desconto, frete e despesas do cabeçalho são proporcionais (fazem parte do custo). Nota de entrada maior que o que ficou, ou pagamento acima dele, precisam sair antes. | `regras/compras.ts` → `validarCancelamentoRestanteCompra()`; `cancelErpPurchase()` com `somenteRestante` | "Só dá para cancelar o que falta de uma compra recebida em parte." | ✅ `etapas-4-5.test.ts` · `operacoes-fluxo.mjs` |

## Devolver ao fornecedor

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-40 | Devolve-se ao fornecedor **o que já chegou**, no todo ou em parte, nunca mais que o recebido de cada item, de compra de produtos recebida no todo ou em parte (desde 2027-01-01; antes só integral). O que falta chegar continua pendente. Cada devolução de parte sai do recebimento mais novo, reduz a conta a pagar das últimas parcelas para as primeiras e tem a sua NF-e. Sem itens, volta tudo; quando não sobra nada, a compra fica devolvida. Compra criada sem tipo e só com serviços é de serviço. | `regras/compras.ts` → `validarDevolucaoCompra()`, `validarQuantidadeDevolucaoCompra()`; `compras/purchasesRepository.ts` → `returnErpPurchase()`; `core/reducaoDocumento.ts` | "A devolução exige uma compra de produtos com mercadoria recebida." / "Só N unidade(s) de X chegaram e ainda podem ser devolvidas." | ✅ `etapas-4-5.test.ts` · `operacoes-fluxo.mjs` · `fiscal-nfe-fluxo.mjs` |
| CP-41 | Compra devolvida por inteiro não se devolve de novo; a mesma identificação não repete a devolução; exige versão atual e motivo de 3 a 1000 caracteres. | `regras/compras.ts` → `validarDevolucaoCompra()` (já devolvida) | "Esta compra já foi devolvida integralmente." / "Informe a versão atual e um motivo …" | ✅ `etapas-4-5.test.ts` (CP-10/31/40/41) |
| CP-42 | Exige permissão de compras, financeiro e movimentação de estoque juntas. | `returnErpPurchase()` | "A devolução exige permissão de compras, financeiro e movimentação de estoque." | ❌ |
| CP-43 | Antes de devolver, reverter créditos e renegociações vinculados; pagamentos também precisam estar estornados (na devolução de parte, só o que passar do valor que fica). A devolução tira do estoque o que entrou e cancela, ou reduz, as contas a pagar. | `regras/compras.ts` → `validarDevolucaoCompra()` | "Reverta créditos e renegociações vinculados antes de devolver a compra." | ✅ `etapas-4-5.test.ts` (CP-10/31/40/41/43) |

## Importar NF-e de entrada

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-50 | A NF-e precisa ter sido emitida para o CNPJ configurado na empresa (configurar o CNPJ antes). | `compras/purchasesRepository.ts` → `importErpPurchaseInvoice()` | "Configure o CNPJ da empresa antes de importar NF-e de entrada." / "A NF-e não foi emitida para o CNPJ configurado neste tenant." | ❌ |
| CP-51 | Fornecedor e itens da NF-e precisam ser válidos; ao vincular a uma compra existente, fornecedor, total e subtotal precisam conferir. | `importErpPurchaseInvoice()` | "A compra escolhida não pertence ao fornecedor ou possui total diferente da NF-e." / "O subtotal da compra escolhida não confere …" | ❌ |
| CP-52 | **Vincular a nota a uma compra já cadastrada** mantém a conta a pagar, as parcelas e os pagamentos que ela já tinha; só cria a conta se ainda não existir. A natureza escolhida na importação vale para a compra, e entra no estoque só o que faltava receber. | `importErpPurchaseInvoice()` | — | 🧪 `operacoes-fluxo.mjs` |
| CP-53 | Item da nota sem vínculo com o fornecedor usa o produto já cadastrado: primeiro pelo código de barras, depois pelo nome igual, só quando um único produto ativo bate. Senão, cria o produto e avisa. | `importErpPurchaseInvoice()` | "Produto novo no cadastro: X." | 🧪 `operacoes-fluxo.mjs` |
| CP-54 | **A compra guarda o item na unidade de estoque do produto.** Comprado em outra unidade com conversão cadastrada, a quantidade e o preço são convertidos e o total não muda (2 CX de 12 a R$ 60 = 24 UN a R$ 5). Na nota, unidade diferente e sem conversão é recusada antes de gravar qualquer coisa (UN, UND, UNID e PC são a mesma unidade). | `compras/purchaseUnits.ts` → `toStockUnit()`, em `createPurchaseRecord()` e `importErpPurchaseInvoice()` | "O produto X é controlado em UN, e a nota veio em CX. Cadastre a conversão …" | 🧪 `operacoes-fluxo.mjs` |
| CP-55 | Nota importada sem natureza da operação não dá entrada: a compra fica confirmada (ou recebida em parte), esperando o recebimento, com aviso. Com natureza que não movimenta estoque, fica recebida, também com aviso. | `importErpPurchaseInvoice()` | "A mercadoria ainda não entrou no estoque. …" | 🧪 `operacoes-fluxo.mjs` |

| CP-56 | **As parcelas da conta a pagar são as duplicatas da nota**, com os vencimentos e valores delas. Sem duplicatas, uma parcela na emissão. Vencimento informado por quem importa vale no lugar delas, em uma parcela. Se faltar data ou valor, ou se a soma não fechar com o total da nota (diferença acima de 5 centavos), entra uma parcela só, com aviso. | `compras/parcelasDaNota.ts` → `parcelasDaNota()` | "As parcelas da nota somam X, e a nota vale Y. …" | ✅ `compras/parcelasDaNota.test.ts` · `operacoes-fluxo.mjs` |
| CP-57 | Nota de devolução e nota de entrada do próprio emitente não viram compra; dá para guardar só a nota. | `regras/compras.ts` → `validarNotaDeCompra()` | "Esta é uma nota de devolução, não uma compra. …" | ✅ `compras/parcelasDaNota.test.ts` · `operacoes-fluxo.mjs` |
| CP-58 | A compra criada pela nota tem número próprio (COM-ano-sequência). O número da nota fica na referência da compra e no documento da conta a pagar: fornecedores diferentes, ou séries diferentes, podem repetir o mesmo número. | `importErpPurchaseInvoice()` | — | 🧪 `operacoes-fluxo.mjs` |
| CP-59 | Vincular a nota a uma compra acima do limite de aprovação exige a aprovação dela, como confirmar. | `importErpPurchaseInvoice()`; gatilho `erp.aprovacao_compra()` | "Esta compra passa do limite de aprovação e ainda não foi aprovada. …" | 🧪 `operacoes-fluxo.mjs` |
| CP-61 | A nota guardada sem compra, ou cuja compra foi cancelada ou devolvida, pode ser importada de novo e vira uma compra nova, com aviso. Com NF-e de devolução emitida, não. | `importErpPurchaseInvoice()`; gatilho `erp.validar_integridade_nota_fiscal()` | "Esta nota já tinha virado a compra X, que foi cancelada ou devolvida. Uma compra nova foi criada." | 🧪 `operacoes-fluxo.mjs` |
| CP-62 | O desconto de cada item da nota fica no item, e por isso reduz o custo sugerido e o último custo do fornecedor. Se a nota vale menos que produtos e despesas (ICMS desonerado), a diferença é desconto; se vale mais, é imposto ou despesa. Autorização fora do prazo (código 150) vale como a comum (100). | `importErpPurchaseInvoice()`; `fiscal/nfe/nfeParser.ts` | — | 🧪 `operacoes-fluxo.mjs` |

## Sugestão de compra

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CP-60 | O fornecedor e o custo sugeridos são os da última compra confirmada do produto (preço com o desconto do item, sem frete), de fornecedor ativo; sem compra, os do vínculo do fornecedor. | `compras/purchaseSuggestionsRepository.ts` → `listPurchaseSuggestions()` | — | 🧪 `operacoes-fluxo.mjs` |
