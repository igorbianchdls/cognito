# Contas a receber (CR)

Títulos e parcelas a receber (vindos de vendas, contratos ou lançados à mão), baixas, estornos, previsões, crédito de devolução e renegociação.
Caminhos relativos a `src/products/erp/server/`. Legenda e camadas no [README](README.md).

> Quase todas as regras de baixa e estorno valem igual para **contas a pagar**; o código é duplicado
> (`settleReceivableInstallment()` × `settlePayableInstallment()`). Ao migrar, viram uma regra só.

## Conceitos

- **Título** (`conta_id`): o documento — "Venda VEN-2026-0153", "Aluguel de dezembro". Tem 1 a 48 parcelas.
- **Parcela** (`parcela_id`): cada vencimento. Baixa, saldo e atraso são da parcela.
- **Saldo da parcela** = valor − dinheiro recebido − créditos aplicados − valor levado para renegociação. Fonte única: `financeiro/financialComposition.ts` → `financialCompositionSql()`.
- **Previsão × efetivo**: previsão é expectativa (não entra no caixa realizado e não aceita baixa); efetivo é confirmado.

## Lançar título manual

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-01 | Título manual precisa de cliente ativo, descrição, valor > 0, competência, emissão e categoria de **receita** ativa e sem subcategorias. | `core/crudRepository.ts` → `createManualFinancialTitle()`, `validateFinancialReferences()` | "Escolha uma categoria financeira compatível desta empresa (sem subcategorias)." / "Referência financeira não disponível nesta empresa." | 🧪 (lado a pagar) |
| CR-02 | Parcelas distribuem exatamente o valor total (GE-11), até 48 (GE-12). | `core/crudRepository.ts` → `validateFinancialReferences()` | "Parcelas devem distribuir o valor total." | 🧪 |
| CR-03 | Títulos de venda, compra e contrato são gerados pelo documento de origem; não se lança título manual duplicando uma venda. | regra de uso (descrições das ferramentas do chat); não há trava no servidor | — | ❌ **sem trava** · **Aviso na prévia do chat (2026-11-26)**: título a receber com mesmo cliente e valor de venda confirmada a até 60 dias (`regras/contas-receber.ts` → `avisoTituloParecidoComVenda()`, `mcpcore/domains/erp/actions/warnings.ts`); não bloqueia. |

## Editar e excluir título manual

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-05 | Só título manual pode ser editado ou excluído por aqui; título de venda/compra/contrato se altera no documento de origem; título de comissão ou reembolso preserva o vínculo. | `core/crudRepository.ts` → `changeManualFinancialTitle()` | "Altere ou cancele o documento de origem deste título." / "Este título foi gerado por comissão ou reembolso. …" | ❌ |
| CR-06 | Título com pagamento, crédito ou renegociação **em vigor** não pode ser reescrito nem excluído. Pagamento estornado, crédito desfeito e renegociação revertida não impedem; as novas parcelas recomeçam em 1. | `core/crudRepository.ts` → `changeManualFinancialTitle()`; banco: `contas_receber → a_proteger_dependencias` | "Este título tem pagamento, crédito ou renegociação em vigor. Estorne ou desfaça antes de editar ou excluir." | ✅ `cenarios-negocio.mjs` |
| CR-07 | Título com cobrança emitida ou com rateio só se altera no financeiro do ERP. | `core/crudRepository.ts` → `changeManualFinancialTitle()` | "Título com histórico de cobrança deve ser alterado ou cancelado no financeiro do ERP." / "Título com rateio exige edição no financeiro do ERP." | ❌ |
| CR-08 | Na edição, se as parcelas usam contas financeiras diferentes, a conta das novas parcelas precisa ser escolhida. A conta que só veio de uma baixa já estornada não conta: vale a das parcelas que nunca tiveram baixa. | `core/crudRepository.ts` → `changeManualFinancialTitle()` | "O título usa contas financeiras diferentes. Escolha explicitamente a conta para as novas parcelas." | ✅ `cenarios-negocio.mjs` (Cenário 37) |

## Previsão

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-09 | Previsão não aceita baixa: primeiro efetiva. Efetivar não recebe dinheiro; efetivar algo já efetivo não faz nada. Título efetivado, vindo de venda ou já utilizado não volta a previsão (`regras/contas-receber.ts` → `validarPrevisao()`, `etapa-6.test.ts`; o banco mantém só a trava do título utilizado, BD-31). | **`regras/contas-receber.ts` → `validarBaixa()`** (receber e pagar); `financeiro/financeRepository.ts` → `makeReceivableEffective()`; banco: `pagamentos → exigir_efetivo` | "Efetive a previsão antes de registrar a baixa." | ✅ `regras/contas-receber.test.ts` · 🧪 |

> Diferença encontrada: `makePayableEffective()` grava `efetivado_em`; `makeReceivableEffective()` não. Conferir se é intencional.
> Corrigido na etapa 2: até então a baixa **a receber** não conferia previsão no servidor (só o trigger do banco); agora as duas usam `validarBaixa()`.

## Registrar recebimento (baixa)

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-10 | A baixa é da **parcela**, não do título. | `financeiro/receivablesPayablesRepository.ts` → `settleReceivableInstallment()` | "Parcela a receber não encontrada." | 🧪 |
| CR-11 | Parcela cancelada ou já paga não aceita baixa. | **`regras/contas-receber.ts` → `validarBaixa()`** | "Parcela cancelada não pode ser baixada." / "Parcela já está paga." | ✅ `regras/contas-receber.test.ts` |
| CR-12 | Valor da baixa > 0 e no máximo o saldo em aberto da parcela (baixa parcial é permitida), comparado em centavos. | **`regras/contas-receber.ts` → `validarBaixa()`**, chamada por `settleReceivableInstallment()` e `settlePayableInstallment()`; banco: `validar_saldos` | "O valor da baixa deve ser maior que zero." / "O valor (R$ X) passa do saldo em aberto da parcela (R$ Y)." | ✅ `regras/contas-receber.test.ts` · 🧪 R$ 9.999 numa parcela de R$ 698 recusado na prévia |
| CR-13 | Toda baixa entra numa conta financeira ativa (a informada, a da parcela ou a padrão); sem nenhuma conta cadastrada, não há baixa. | `financeiro/receivablesPayablesRepository.ts` → `ensureFinancialAccountId()` | "Conta financeira inválida ou inativa." / "Cadastre uma conta financeira antes de registrar a baixa." | 🧪 |
| CR-14 | Recebimento por cartão na maquininha entra na conta da maquininha; a taxa é calculada pelo ERP e não pode ser informada à mão. | `financeiro/receivablesPayablesRepository.ts` → `settleReceivableInstallment()` | "Com esta forma de pagamento a taxa do cartão é calculada pelo ERP; não informe a taxa." | ❌ |
| CR-15 | Desconto e taxa não podem passar do valor recebido. | `financeiro/receivablesPayablesRepository.ts` → `paymentNetValue()` | "Desconto e taxa não podem superar o valor recebido." | ❌ |
| CR-16 | A mesma identificação de baixa não grava duas vezes (GE-31). | `settleReceivableInstallment()` | "Esta identificação já foi usada em outra baixa." | ❌ |
| CR-17 | Registrar a baixa não movimenta banco: só registra o que o usuário informa que aconteceu. | descrição das ferramentas | — | — |
| CR-18 | A data da baixa respeita período fechado (GE-40). | banco: `validar_periodo_comercial_financeiro` | "O período esta fechado …" | ❌ |
| CR-19 | A data da baixa (e do abatimento, do uso de crédito e do acordo de renegociação) não pode ser depois de hoje (GE-01). Vale para receber e pagar. Datas antes de 2000 são erro de digitação. Vale também para criar, usar e devolver adiantamento. | `regras/contas-receber.ts` → `validarDataBaixa()` | "A data (X) é futura. Registre só o que já aconteceu; …" | ✅ `contas-receber.test.ts`, `cenarios-negocio.mjs` |

## Estornar

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-20 | Estorno é do **pagamento** (não da parcela) e exige motivo. Recompõe o saldo da parcela. | `financeiro/receivablesPayablesRepository.ts` → `reverseErpPayment()` | "Pagamento não encontrado." / "Informe o motivo do estorno." | 🧪 parcela voltou a "aberto" com saldo integral |
| CR-21 | Um estorno não pode ser estornado; estornar de novo um pagamento já estornado devolve o estorno existente. | idem | "Um estorno não pode ser estornado diretamente." | ❌ |
| CR-22 | Estornar pagamento, ou devolver adiantamento, já conciliado desfaz o vínculo com o extrato: a linha volta para pendente. | `financeiro/reconciliationLinks.ts` → `releaseReconciledMovement()` | — | ✅ `cenarios-negocio.mjs` (Cenário 43) |
| CR-23 | O abatimento de uma devolução não é dinheiro e não pode ser estornado: a mercadoria já voltou e a dívida reapareceria. | `regras/contas-receber.ts` → `validarEstorno()` | "Este lançamento é o abatimento de uma devolução e não pode ser estornado: …" (`INVALID_STATE`) | ✅ `contas-receber.test.ts`, `cenarios-negocio.mjs` |
| CR-24 | Baixa de parcela renegociada só se estorna depois de reverter o acordo: ele já levou o saldo que existia. | `regras/contas-receber.ts` → `validarEstorno()` | "Esta parcela foi renegociada em “X”. Reverta o acordo antes de estornar a baixa." (`INVALID_STATE`) | ✅ `contas-receber.test.ts`, `cenarios-negocio.mjs` (Cenário 38) |
| CR-25 | Cada baixa usa a forma e a conta informadas nela. A forma cartão de uma baixa anterior não é herdada quando a nova baixa informa outra conta. Estornar recebimento no cartão cancela a taxa e a parcela dela. | `financeiro/receivablesPayablesRepository.ts` → `settleReceivableInstallment()`; `financeiro/cardReceipts.ts` → `cancelCardReceipt()` | — | ✅ `cenarios-negocio.mjs` (Cenários 40 e 41) |

## Crédito de devolução

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-40 | Crédito de devolução só abate parcela em aberto **do mesmo cliente**, até o crédito disponível e até o saldo da parcela. A devolução é travada antes de calcular o disponível, para dois usos ao mesmo tempo não gastarem o mesmo crédito. | `vendas/returnsRepository.ts` → `useCustomerCredit()` | "Escolha uma parcela em aberto do mesmo cliente." / "Crédito disponível: X." / "Saldo da parcela: X." | ✅ `pdv-banco.test.ts` (uso simultâneo), `cenarios-negocio.mjs` |
| CR-41 | Crédito de venda cancelada ou não confirmada não pode ser usado. | idem | "O crédito pertence a uma venda cancelada ou não confirmada. …" | ❌ |
| CR-42 | Usar crédito exige permissão de registrar baixas. | idem | "Seu perfil não permite registrar baixas." | ✅ `api-http-smoke` |

## Renegociação e adiantamentos

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-50 | Renegociação junta parcelas com saldo da **mesma entidade** em novas parcelas; a soma das novas fecha com o acordo (saldo + encargos − desconto). Desconto ou encargo exige categoria de ajuste. | `financeiro/financeRepository.ts` → `createRenegotiation()` | "As origens devem ter saldo e pertencer a mesma entidade." / "A composicao das novas parcelas não fecha com o acordo." / "Informe a categoria de ajuste …" | ❌ |
| CR-51 | Adiantamento de cliente é aplicado em parcelas até o saldo do adiantamento. | `financeiro/financeRepository.ts` → `createAdvance()`, `applyAdvance()`; banco: `validar_saldos_evolucao` | "Saldo de adiantamento excedido" | ❌ |

## Rateio e recorrência

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-60 | Rateio por categoria/centro de custo distribui exatamente o valor do título. | `financeiro/financeRepository.ts` → `replaceFinancialAllocations()` | "O rateio precisa distribuir integralmente o valor do título." | ❌ |
| CR-61 | Recebimento recorrente exige cliente válido, valor > 0 e parcelas que somam o valor; as ocorrências seguem o calendário da recorrência. | `financeiro/receivablesPayablesRepository.ts` → `createRecurringReceivable()`, `processErpFinancialRecurrences()` | "Modelo recorrente exige cliente válido e valor positivo." / "Parcelas devem distribuir integralmente o valor da recorrência." | ❌ |

## Posição em aberto e previsões nos totais

Regras aprovadas por Igor em 02/01/2027. Valem igual para contas a pagar.

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CR-70 | "Contas em atraso" mostra a posição da data final: o título conta a partir da **emissão**, e só descontam o saldo os pagamentos, créditos e acordos feitos até ela. Estornado, revertido, cancelado ou excluído não conta em dia nenhum, como no fluxo de caixa. | `relatorios/financialReports.ts` → `agingSql()`; `financeiro/financialComposition.ts` (parâmetro `ate`) | — | ✅ `cenarios-negocio.mjs` (Cenário 57) |
| CR-71 | Previsões ficam **fora** de "a receber", "a pagar" e vencidos, dos dois lados, e aparecem separadas (resumo, painel gerencial, posição financeira, dashboards, listas de contas a receber e a pagar e totais do chat). Na lista, a previsão tem cartão próprio e não conta como vencida, no total nem no contador do menu. Nos dashboards, só entram nos totais ao marcar "Incluir previsões". | `core/repository.ts` → `getErpOverview()`; `servicos/ordensServicoRepository.ts`; `relatorios/dashboards/`; `financeiro/financeKpis.ts`; `core/readQueries.ts`; `core/menuCounters.ts` | — | ✅ `cenarios-negocio.mjs` (Cenários 58 e 62) |
| CR-72 | Repetir a mesma baixa com outra quantidade de parcelas no cartão é recusado. | `financeiro/settlementIdentity.ts` | "Esta identificação já foi usada com outro conteúdo …" | ✅ `cenarios-negocio.mjs` (Cenário 60) |
