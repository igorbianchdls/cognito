# PDV

A frente de caixa. A venda é uma venda comum do ERP (`origem = 'pdv'`): estoque, financeiro, comissão e nota usam os mesmos serviços das outras vendas.
Aqui fica só o que é do balcão. Plano: `docs/plano-pdv.md`. Regras: `../../regras/pdv.md`.

| Arquivo | O que tem |
|---|---|
| `acesso.ts` | Empresa liberada e ativada, trava do turno e o papel com que o PDV lê e grava (`noPdv`) |
| `caixas.ts` | Cadastro dos caixas; cria as contas da gaveta e do cofre e o "Consumidor final" |
| `turnos.ts` | Abrir, sangria e suprimento, conferência às cegas, fechar e lançar a diferença |
| `catalogo.ts` | Busca de produto e cliente e preço do servidor, sem mostrar custo |
| `finalizar.ts` | Grava a venda, a baixa de estoque, os recebimentos e o troco numa transação só; a mesma `chave` não vende duas vezes |
| `nota.ts` | NFC-e da venda, depois da venda gravada: nota recusada não desfaz a venda |
| `desfazer.ts` | Cancelar e devolver pelo caixa, sobre `vendas/desfazerVenda.ts` e `vendas/returnsRepository.ts` |
| `eventos.ts` | Histórico do caixa e pedidos de autorização |
| `sessao.ts`, `vendas.ts` | O que a tela do caixa e as páginas de gestão leem |

- O operador (`erp.pdv.operar`) não precisa das permissões de vendas, estoque e financeiro: `runErpDelegated` as empresta só dentro destas operações. Cada função precisa conferir o turno ou `vendaVisivel()` antes de agir.
- Desfazer pela lista de vendas também passa pelo turno (`desfazerNoTurnoAberto`), e o reembolso geral não tira dinheiro da gaveta de um caixa aberto.
- Maquininha não integrada: cartão e Pix são informados pelo operador. Por isso o estorno deles fica pendente até alguém confirmar (VD-62).
- Liberar uma empresa: `UPDATE erp.configuracoes_empresa SET pdv_liberado = true WHERE empresa_id = …` (se não houver linha, crie). Depois um administrador ativa em Vendas › PDV › Caixas.

Testes: `npm run erp:pdv-banco` (Postgres) e `npm run erp:pdv-telas` (navegador).
