# Ordens de serviço (OS)

Caminhos relativos a `src/products/erp/server/`. Legenda e camadas no [README](README.md).

## Ciclo de vida

```
rascunho / orcamento_pendente → aprovada → em_execucao → concluida
            ↘ cancelada (de qualquer situação antes de concluída)
Documentos gerados: OS → orçamento → venda, ou OS → venda direto
```

Tabela de transições: `servicos/ordensServicoRepository.ts` → `serviceOrderTransitions`.

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| OS-01 | OS precisa de cliente existente e itens existentes (produto ou serviço) com descrição, quantidade e valor; desconto não passa do subtotal. | `servicos/ordensServicoRepository.ts` → `createServiceOrder()` | "Cliente não encontrado." / "Item N não encontrado." / "Desconto supera o subtotal." | 🧪 |
| OS-02 | Só OS em rascunho e sem documento gerado é editável; versão antiga é recusada. | `createServiceOrder()` (também faz a edição) | "Somente ordens em rascunho e sem documento gerado podem ser editadas." / "Ordem alterada; recarregue os dados." | 🧪 |
| OS-03 | Transições permitidas: aprovar (de rascunho/orçamento pendente), iniciar (de aprovada), concluir (de em execução), cancelar (de qualquer uma antes de concluída). Fora disso, recusa. | `regras/ordens-servico.ts` → `proximaSituacaoOS()` | "Ação indisponível para a situação atual." | ✅ `etapas-4-5.test.ts` (OS-03) · 🧪 aprovar → iniciar → concluir |
| OS-04 | Cancelar exige motivo. Concluída não se cancela. | `runServiceOrderAction()`; chat: `schemas/actionContracts.ts` | "Informe o motivo do cancelamento da ordem." / "Ação indisponível para a situação atual." | 🧪 cenário 52 |
| OS-05 | As peças acompanham a situação da OS (desde 2027-01-02): aprovar e iniciar **reservam** o que houver e avisam o que falta; concluir dá **baixa**; cancelar solta. Com a venda da OS confirmada, é a venda que dá a baixa (do mesmo local) e a OS não segura mais nada; cancelada a venda, as peças voltam à conta da OS. OS concluída antes dessa data, sem peças separadas, baixa na venda. Mudar a situação não emite nota. | **`regras/ordens-servico.ts` → `estoqueEsperadoDaOS()`**, via `estoque/estoqueDaOrdem.ts` → `ajustarEstoqueDaOrdem()` e `passarEstoqueParaVenda()` | na tela: "faltam peças no estoque para reservar. …" | ✅ `ordens-servico.test.ts` · 🧪 `operacoes-fluxo.mjs` |
| OS-06 | Converter (em orçamento ou venda) exige OS não cancelada, com pelo menos um item ativo, e que ainda não tenha gerado venda. Converter de novo reaproveita o documento já gerado. Documento cancelado, desfeito ou excluído não conta: a OS gera outro (VD-65). | `servicos/ordensServicoRepository.ts` → `convertServiceOrder()` | "Ordem cancelada não pode ser convertida." / "Esta ordem já originou uma venda." / "A ordem precisa de pelo menos um item ativo." | 🧪 OS concluída → venda |
| OS-07 | Se a OS já tem orçamento, gerar a venda passa pelo orçamento, que precisa estar disponível (VD-01, VD-02). | `convertServiceOrder()` (a venda sai do próprio orçamento; o gatilho do banco BD-32 foi removido na etapa 6) | "Orçamento vinculado indisponível." | ❌ |
| OS-08 | Uma OS fica vinculada a uma única venda. | `servicos/ordensServicoRepository.ts` → `linkOrdersToSale()` | "A ordem já está vinculada a outra venda." | ❌ |
| OS-09 | Observações internas não aparecem no PDF público da OS. | `documents/` (geração do PDF) | — | ❌ |
| OS-10 | A OS guarda uma fotografia do cliente no rascunho; editar o cadastro depois não muda a OS sozinha. | `createServiceOrder()` (`cliente_snapshot`) | — | 🧪 |
| OS-11 | A OS só conclui com todas as peças disponíveis, porque elas saem do estoque nessa hora. | `regras/ordens-servico.ts` → `recusaPecasDaConclusao()`, via `ajustarEstoqueDaOrdem()` | "As peças saem do estoque quando a ordem é concluída. … Registre a entrada da peça e conclua de novo." | 🧪 `operacoes-fluxo.mjs` |
| OS-12 | Venda com peças já usadas na OS concluída não se confirma como "Entregar depois". | `regras/ordens-servico.ts` → `validarEntregaDaVendaDeOS()`, via `confirmLockedSale()` | "As peças desta venda já saíram do estoque na conclusão da ordem de serviço. …" | ✅ `ordens-servico.test.ts` · 🧪 `operacoes-fluxo.mjs` |
| OS-13 | OS concluída com valor só está faturada quando a venda dela é confirmada; antes, está "Falta gerar a venda" ou "Falta confirmar a venda". O aviso da tela e o da Visão geral contam a empresa toda, sem olhar o mês. | `servicos/faturamentoDaOrdem.ts` → `faturamentoDaOrdemSql()` | na tela: "N ordens concluídas ainda não foram faturadas (R$ X)." | 🧪 `operacoes-fluxo.mjs` |
| OS-14 | Atrasada é a OS aprovada ou em execução com a previsão vencida. Rascunho e orçamento que o cliente não aceitou não contam. | `core/listKpis.ts` | — | — |
| OS-15 | A venda gerada da OS é à vista e vence no dia em que é gerada, não na previsão de entrega. O responsável vira o vendedor só se for vendedor no cadastro. | `servicos/ordensServicoRepository.ts` → `convertServiceOrder()` | — | 🧪 `operacoes-fluxo.mjs` |
