# Contabilidade (CO)

Categorias financeiras, plano de contas, DRE, fechamento de períodos, orçamento anual e metas.
Caminhos relativos a `src/products/erp/server/`. Legenda no [README](README.md).

## Categorias financeiras e DRE

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CO-01 | Categoria financeira é de **receita** ou de **despesa**; subcategoria tem o mesmo tipo da principal; no máximo 2 níveis; categoria não é pai dela mesma. | `financeiro/receivablesPayablesRepository.ts` → `financialCategoryClassification()` | "Categoria financeira é de receita ou de despesa." / "A subcategoria precisa ser do mesmo tipo da categoria-pai." / "Categorias têm no máximo 2 níveis …" | 🧪 criar categoria |
| CO-02 | Lançamentos só usam categoria **sem subcategorias ativas** (a "folha"), compatível com o lado (receita para receber, despesa para pagar). O rateio segue a mesma regra. | `FINANCIAL_CATEGORY_LEAF_SQL`; `core/crudRepository.ts` → `validateFinancialReferences()` | "Escolha uma categoria financeira compatível desta empresa (sem subcategorias)." | 🧪 |
| CO-03 | Cada categoria entra num grupo da DRE (código 1 a 9) ou fica **fora da DRE** (ex.: compra de mercadoria para revenda, que vira custo pelo CMV). O grupo vem da categoria, nunca do lançamento. | `financialCategoryClassification()` | "Grupo da DRE não encontrado." | 🧪 categoria fora da DRE |
| CO-04 | Código de categoria é único na empresa. | banco: índice único `categorias (empresa_id, codigo)` | erro de duplicidade | ❌ |
| CO-05 | DRE por competência: receitas e despesas pela data de competência; CMV reconhecido na competência da venda. DRE de caixa: pela data do pagamento. Transferências e adiantamentos ficam fora. | `contabilidade/dreReport.ts`; `relatorios/financialReports.ts` | — | 🧪 relatório DRE |
| CO-06 | Compra de mercadoria para estoque não é despesa da DRE por competência: entra pelo CMV quando a venda acontece. A parte do título referente a produtos que controlam estoque aparece em "Fora da DRE"; o resto da compra segue na categoria. A DRE de caixa mostra o pagamento inteiro. | `relatorios/financialReports.ts` → `stockPurchaseShareSql()`; `contabilidade/dreReport.ts`; `contabilidade/budget.ts` | — | ✅ `cenarios-negocio.mjs` (Cenário 24) |
| CO-07 | Juros, multa, desconto e taxa informados na baixa entram na DRE por competência na data da baixa, no grupo 7 (Resultado financeiro), nas linhas "Juros, multas e descontos em recebimentos" e "… em pagamentos". O estorno anula na mesma data. Abatimento e uso de crédito de devolução ficam de fora (não são dinheiro). Na DRE de caixa o valor já faz parte do pagamento e segue na categoria do título. | `relatorios/financialReports.ts` → `settlementAdjustmentsSql()`; `contabilidade/dreReport.ts` | — | ✅ `cenarios-negocio.mjs` (Cenários 33 e 34) |

## Plano de contas

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CO-10 | Contas contábeis seguem as classificações de `shared/accountingContracts.ts`; vínculos apontam para conta válida da empresa. | `contabilidade/accountingRepository.ts` → `accountingLink()` | "Selecione uma conta contábil válida." | ❌ |

## Fechamento de período

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CO-20 | Fechamento é por módulo (ou "todos") e intervalo de datas; não pode sobrepor outro fechamento ativo. | `contabilidade/periodRepository.ts` → `closeErpPeriod()` | "Já existe um fechamento ativo que alcanca esse período." | ❌ |
| CO-21 | Período fechado bloqueia qualquer alteração com data dentro dele (GE-40). | `assertErpPeriodOpen()`; banco | "O período esta fechado para o módulo X." | ❌ |
| CO-22 | Reabrir exige motivo e fica registrado; só reabre fechamento ativo. | `contabilidade/periodRepository.ts` → `reopenErpPeriod()` | "Fechamento ativo não encontrado." | ❌ |
| CO-23 | Fechar com transações de extrato não conciliadas no período gera aviso, não bloqueio. | `closeErpPeriod()` | aviso | ❌ |
| CO-24 | Só fecha período que já terminou: a data final precisa ser anterior a hoje. | `contabilidade/periodRepository.ts` → `closeErpPeriod()` | "Este período ainda não terminou. Escolha uma data final anterior a hoje." | ✅ `cenarios-negocio.mjs` (Cenário 64) |

## Orçamento anual e metas

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| CO-30 | Orçamento anual por categoria e mês; valores positivos (o tipo da categoria define se soma ou subtrai); versão antiga é recusada. | `contabilidade/budget.ts` → `saveBudget()` | "Valores do orçamento são positivos …" / "O orçamento foi alterado por outra pessoa. …" | ❌ |
| CO-31 | Meta de vendas por vendedor e mês (AAAA-MM), maior que zero. O vendido desconta as devoluções, no mês da venda. | `contabilidade/budget.ts` → `saveSalesGoal()`, `salesGoalsReport()`; `vendas/sellerDashboard.ts` | "Informe o mês da meta (AAAA-MM)." / "A meta deve ser maior que zero." | 🧪 cenário 56 |
| CO-32 | "Orçado × realizado" usa o ano do início e acumula até o mês do fim. | `relatorios/financialReports.ts` | — | ❌ |
| CO-33 | "Copiar realizado" traz o mesmo resultado da DRE por competência do ano: títulos por categoria, devoluções, CMV e juros, multas e descontos das baixas. O que não tem categoria fica em linha própria do orçamento, que pode ser negativa. Lançamento sem categoria não é copiado. | `contabilidade/budget.ts` → `saveBudget()`; `shared/budgetLines.ts` | "Informe a categoria ou a linha do orçamento, uma das duas." | ✅ `cenarios-negocio.mjs` (Cenário 63) |
