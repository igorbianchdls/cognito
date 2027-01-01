# Contas bancárias (CB)

Contas financeiras (banco, caixa, carteira, cartão, maquininha), transferências, formas de pagamento, cartões, importação de extrato e conciliação.
Caminhos relativos a `src/products/erp/server/`. Legenda no [README](README.md).

## Contas financeiras

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CB-01 | Conta tem nome, tipo (caixa, banco, carteira, cartão, outro, maquininha) e data do saldo inicial. | `financeiro/receivablesPayablesRepository.ts` → `createFinancialAccountRecord()`; chat: `schemas/actionContracts.ts` | — | 🧪 |
| CB-02 | Só uma conta é a padrão; marcar outra como padrão desmarca a anterior; a primeira conta da empresa já nasce padrão. | `createFinancialAccountRecord()` | — | ❌ |
| CB-03 | Saldo inicial e data inicial não se editam depois de criados. | chat: `editar_cadastro` (variante conta); tela | — | ❌ |
| CB-04 | Lançamentos e baixas só em conta ativa (CR-13). | `financeiro/receivablesPayablesRepository.ts` → `ensureFinancialAccountId()` | "Conta financeira inválida ou inativa." | 🧪 |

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
| CB-31 | Sugestões de conciliação comparam valor e data entre extrato e pagamentos/transferências da mesma conta. Sugestão não prova nada: precisa de confirmação. | `servicos/ordensServicoRepository.ts` → `suggestBankReconciliations()` | — | ❌ (sem extrato na empresa de teste) |
| CB-32 | Conciliar: o pagamento e o extrato são da mesma conta; crédito no extrato concilia com recebimento, débito com pagamento; precisa haver saldo conciliável. | `core/operationsRepository.ts` → `createManagementOperation()` (conciliação) | "Pagamento e extrato pertencem a contas diferentes." / "Crédito deve conciliar com recebimento e débito com pagamento." / "Não existe saldo conciliavel entre os movimentos." | ❌ |
| CB-33 | Repasse do cartão concilia com crédito no banco, na conta do repasse. | idem | "Repasse do cartão concilia com crédito no banco." / "O repasse é para outra conta." | ❌ |
| CB-34 | Conciliação não cria baixa: só liga o extrato a um pagamento já registrado. Pode ser desfeita. | idem; `undoBankReconciliation()` | "Conciliação ativa não encontrada." | ❌ |
| CB-35 | Regras automáticas de lançamento casam por texto da descrição do extrato (mínimo 3 letras). | `financeiro/bankRules.ts` → `saveLaunchRule()`, `applyLaunchRules()` | "Informe ao menos 3 letras do texto que aparece na descrição do extrato." | ❌ |
| CB-36 | Transação do extrato pode ser marcada como ignorada (não some, só sai das pendências). | `servicos/ordensServicoRepository.ts` → `setBankTransactionIgnored()` | — | ❌ |
