# PDV, a frente de caixa (PDV)

Nas telas, o nome é **Frente de caixa**. "PDV" continua só no código, nos endereços (`/erp/pdv`) e nos números das regras.

Regras que só existem no balcão. Desfazer venda e reembolso valem para qualquer venda e ficam em [vendas.md](vendas.md) (VD-58 a VD-62).
Caminhos relativos a `src/products/erp/server/` salvo indicação. Legenda no [README](README.md).

A decisão é de `regras/pdv.ts`; a tabela mostra a função e quem a chama. Testes: `regras/pdv.test.ts` (regra) e `tests/erp/pdv-banco.test.ts` (fluxo no Postgres).

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| PDV-01 | Só se vende e movimenta dinheiro com o turno aberto, e só o operador dono dele. | `pdv/acesso.ts` → `travarTurno()` | "Abra o caixa antes de continuar." / "Este caixa foi aberto por outra pessoa." | ✅ |
| PDV-02 | Um turno aberto por caixa e um por operador. O banco também impede (índices únicos). | `pdv/turnos.ts` → `abrirTurno()` | "Você já tem um caixa aberto. …" / "Este caixa já está aberto por outra pessoa." | ✅ |
| PDV-03 | Os pagamentos somam exatamente o total da venda. | `pdv/finalizar.ts` → `finalizarVenda()` | "Faltam X para completar o pagamento." / "Os pagamentos passam X do total da venda." | ✅ |
| PDV-04 | Só o dinheiro gera troco. | `pdv/finalizar.ts` → `finalizarVenda()` | "Só o dinheiro tem troco: em Pix, cobre o valor exato." | ✅ |
| PDV-05 | Crediário só para cliente identificado. Bloqueio e limite são os da venda (VD-21 e VD-22). | `pdv/finalizar.ts` → `finalizarVenda()` | "Escolha o cliente para vender no crediário." | ✅ |
| PDV-06 | Não sai da gaveta mais dinheiro do que deveria haver nela (sangria e devolução). | `pdv/turnos.ts` → `exigirDinheiro()` | "O caixa tem X em dinheiro. Faça um suprimento ou use outro valor." | ✅ |
| PDV-07 | Desconto acima do limite da pessoa (o mesmo da VD-16) só com autorização. | `pdv/finalizar.ts` → `finalizarVenda()` | "Desconto de X% acima do seu limite (Y%). Peça a autorização do supervisor." | ✅ |
| PDV-08 | Vale o preço do servidor. Se mudou com a venda aberta, a pessoa confere antes de finalizar. | `pdv/finalizar.ts` → `finalizarVenda()` | "O preço mudou: … Confira com o cliente e finalize de novo." | ✅ |
| PDV-09 | Diferença na abertura ou no fechamento exige justificativa. O valor esperado só aparece depois da contagem. | `pdv/turnos.ts` → `abrirTurno()`, `fecharTurno()` | "Há diferença em Dinheiro. Conte de novo ou explique o motivo." | ✅ |
| PDV-10 | A autorização vale uma vez, por 10 minutos, só para o que foi pedido e só para quem pediu. Quem pediu não autoriza a si mesmo. | `pdv/eventos.ts` → `usarAutorizacao()`, `decidirAutorizacao()` | "O pedido venceu. …" / "Outra pessoa precisa autorizar o seu pedido." | ✅ |
| PDV-11 | O PDV só funciona em empresa liberada (`configuracoes_empresa.pdv_liberado`) e depois de um administrador confirmar a regra da maquininha não integrada no estado dela. | `pdv/acesso.ts` → `exigirPdv()`, `ativarPdv()` | "A frente de caixa ainda não está disponível para esta empresa." / "Um administrador precisa ativar a frente de caixa em Frente de caixa › Caixas." | ✅ |
| PDV-12 | Repetir a finalização com a mesma identificação só devolve a venda já feita se ela for igual: produtos, quantidades, preços, descontos, cliente, vendedor, documento e pagamentos, com troco, vencimento do crediário, bandeira e código de autorização. A comparação é com o que a tela enviou, então o vendedor preenchido pelo sistema não conta como mudança. Se algo mudou, recusa (desde 2027-01-02). | `pdv/finalizar.ts` → `finalizarVenda()` | "Esta venda já foi finalizada com outros dados, e a mudança feita agora não foi registrada. …" | 🧪 `pdv-banco.test.ts` |
