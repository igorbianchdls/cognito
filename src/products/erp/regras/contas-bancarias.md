# Contas bancárias (CB)

Contas financeiras (banco, caixa, carteira, cartão, maquininha), transferências, formas de pagamento, cartões, importação de extrato e conciliação.
Caminhos relativos a `src/products/erp/server/`. Legenda no [README](README.md).

## Contas financeiras

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CB-01 | Conta tem nome, tipo (caixa, banco, carteira, cartão, outro, maquininha) e data do saldo inicial. | `financeiro/receivablesPayablesRepository.ts` → `createFinancialAccountRecord()`; chat: `schemas/actionContracts.ts` | — | 🧪 |
| CB-02 | Só uma conta é a padrão; marcar outra como padrão desmarca a anterior; a primeira conta da empresa já nasce padrão. | `createFinancialAccountRecord()` | — | ❌ |
| CB-03 | Saldo inicial e data inicial não se editam depois de criados. | chat: `editar_cadastro` (variante conta); tela | — | ❌ |
| CB-04 | Lançamentos, baixas, transferências e linhas manuais do extrato só em conta ativa (CR-13). Para retirar o saldo de uma conta inativa: reativar, transferir e desativar de novo (Igor, 02/01/2027). | `financeiro/receivablesPayablesRepository.ts` → `ensureFinancialAccountId()`; `core/operationsRepository.ts` → `requireActiveAccounts()` | "Conta financeira inválida ou inativa." / "Escolha duas contas financeiras ativas. …" | ✅ `cenarios-negocio.mjs` (Cenário 59) |

## Transferências entre contas

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CB-10 | Origem e destino diferentes, valor > 0, com no máximo 2 casas decimais e até R$ 100 milhões. | `regras/contas-bancarias.ts` → `validarTransferencia()`, em `core/operationsRepository.ts` → `createManagementOperation()`; chat: `schemas/actionContracts.ts` | "Origem e destino devem ser diferentes." | ✅ `avisos.test.ts`, `cenarios-negocio.mjs` (Cenário 36) · **Aviso na prévia do chat (2026-11-26)** quando a conta de origem fica negativa (`regras/contas-bancarias.ts` → `avisoSaldoNegativo()`); não bloqueia. |
| CB-11 | Mesma identificação não grava duas vezes (GE-31). | `createManagementOperation()` | "Esta identificação já foi usada em outra transferência." | ❌ |
| CB-12 | Transferência não entra no resultado (DRE nem "resultado pelo caixa"): só muda o dinheiro de lugar. | relatórios: `contabilidade/dreReport.ts`, `dashboards/` | — | ❌ |
| CB-13 | Transferência com data depois de hoje é recusada (GE-01). O repasse previsto da maquininha nasce pendente e não passa por aqui. | `regras/contas-bancarias.ts` → `validarTransferencia()` | "A data da transferência (X) é futura. Registre só o que já aconteceu." | ✅ idem |

> A conferir: não há trava de saldo na conta de origem (a transferência pode deixar a conta negativa). Decidir se é desejado.

## Formas de pagamento e cartões

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CB-20 | Forma de pagamento tem nome e tipo válidos; taxa de 0 a 100%, taxa fixa ≥ 0, repasse de 0 a 365 dias. | `cadastros/paymentMethods.ts` → `savePaymentMethod()` | "Informe o nome da forma de pagamento." / "Confira taxa (0 a 100%), taxa fixa e prazo do repasse (0 a 365 dias)." | ❌ |
| CB-21 | Cartão pela maquininha exige: conta do tipo "maquininha", conta bancária do repasse, categoria de despesa da taxa e adquirente cadastrada como fornecedor. Só cartão de crédito/débito usa maquininha. | `savePaymentMethod()` | "Escolha uma conta financeira do tipo "maquininha"." / "Escolha a adquirente (cadastrada como fornecedor) …" | ❌ |
| CB-22 | Recebimento no cartão entra na maquininha; a taxa é calculada pelo ERP e não pode passar do recebimento (CR-14). | `financeiro/cardReceipts.ts` → `applyCardReceipt()` | "A taxa do cartão não pode ser maior que o recebimento." | ❌ |
| CB-23 | Recebimento no cartão cujo repasse já foi conciliado com o banco só é estornado depois de desfazer essa conciliação. | `financeiro/cardReceipts.ts` → `cancelCardReceipt()` | "Este recebimento no cartão já teve repasse conciliado com o banco. …" | ❌ |
| CB-24 | A fatura do cartão da empresa só fecha a partir do mês dela; a de um mês futuro ainda recebe compras. | `regras/contas-bancarias.ts` → `validarFechamentoFatura()`, em `financeiro/corporateCardsRepository.ts` | "A fatura de MM/AAAA ainda não chegou ao mês dela. …" | ✅ `avisos.test.ts`, `cenarios-negocio.mjs` (Cenário 39) |

## Extrato e conciliação

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CB-30 | Extrato (OFX ou CSV) é importado por conta; o mesmo arquivo na mesma conta não é importado duas vezes. | `financeiro/bankImportRepository.ts` → `importErpBankStatement()` (hash do arquivo) | — | ❌ |
| CB-31 | Sugestões de conciliação comparam valor e data entre extrato e pagamentos/transferências da mesma conta. Sugestão não prova nada: precisa de confirmação. Valem pagamentos, adiantamentos, transferências e repasses. Cada lançamento é sugerido para uma linha só, e a sugestão só é segura quando o par é único dos dois lados. | `servicos/ordensServicoRepository.ts` → `suggestBankReconciliations()` | — | ✅ `cenarios-negocio.mjs` (Cenário 44) |
| CB-32 | Conciliar: o pagamento e o extrato são da mesma conta; crédito no extrato concilia com recebimento, débito com pagamento; precisa haver saldo conciliável. Adiantamento e transferência concluída também conciliam. | `core/operationsRepository.ts` → `createManagementOperation()` (conciliação) | "Pagamento e extrato pertencem a contas diferentes." / "Crédito deve conciliar com recebimento e débito com pagamento." / "Não existe saldo conciliavel entre os movimentos." | ✅ `cenarios-negocio.mjs` (Cenário 42) |
| CB-33 | Repasse do cartão concilia com crédito no banco, na conta do repasse. O valor creditado pode diferir até 5% do previsto. | `regras/contas-bancarias.ts` → `validarRepasse()` | "Repasse do cartão concilia com crédito no banco." / "O repasse é para outra conta." | ✅ `cenarios-negocio.mjs` (Cenário 45) |
| CB-34 | Conciliação não cria baixa: só liga o extrato a um pagamento já registrado. Pode ser desfeita. | idem; `undoBankReconciliation()` | "Conciliação ativa não encontrada." | ❌ |
| CB-35 | Regras automáticas de lançamento casam por texto da descrição do extrato (mínimo 3 letras). Reaplicar a regra depois de desfazer religa o pagamento que já existe; se ele foi estornado, lança de novo. | `financeiro/bankRules.ts` → `saveLaunchRule()`, `applyLaunchRules()` | "Informe ao menos 3 letras do texto que aparece na descrição do extrato." | ❌ |
| CB-36 | Transação do extrato pode ser marcada como ignorada (não some, só sai das pendências). | `servicos/ordensServicoRepository.ts` → `setBankTransactionIgnored()` | — | ❌ |
| CB-37 | Conciliação parcial pode ser completada depois com o mesmo lançamento, até o valor disponível. | `core/operationsRepository.ts` → `createManagementOperation()` | — | ✅ `cenarios-negocio.mjs` (Cenário 44) |
| CB-38 | Data do extrato: de 2000 até 5 dias à frente (o banco lança fim de semana e feriado no próximo dia útil). | `regras/contas-bancarias.ts` → `validarDataExtrato()` | "A data do extrato (X) é futura. …" | ✅ `cenarios-negocio.mjs` (Cenário 46) |
| CB-39 | Importar extrato é tudo ou nada: linha com data ou valor ilegível recusa o arquivo e a mensagem diz quais linhas. | `financeiro/bankImportRepository.ts` → `parseCsvTransactions()`, `csvNumber()` | — | ✅ `cenarios-negocio.mjs` (Cenário 46) |
| CB-41 | Repetir a mesma identificação numa linha manual do extrato devolve a já gravada só se for igual; diferente é recusada e nada muda. A identificação vale por conta. | `core/operationsRepository.ts` → `createManagementOperation()` | "Esta identificação já foi usada em outra transação do extrato. Nada foi alterado." | ✅ `cenarios-negocio.mjs` (Cenário 61) |
| CB-42 | Na importação, linha com identificação já usada na conta e outra data, tipo ou valor não entra, mas é avisada (`aviso`, `divergentes`). | `financeiro/bankImportRepository.ts` | "Atenção: 1 linha não entrou porque o banco repetiu a identificação …" | ✅ `cenarios-negocio.mjs` (Cenário 61) |
