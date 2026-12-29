# Plano do PDV (frente de caixa)

Data: 29 de dezembro de 2026. Estado: **plano, nada implementado**.

## 1. Objetivo

Vender no balcão pelo Otto: abrir o caixa, ler os produtos, receber, emitir a NFC-e, imprimir o cupom e fechar o caixa conferido. A venda é uma venda normal do ERP, então estoque, financeiro, comissões e relatórios já a enxergam.

Primeira versão **não integrada à maquininha**: o operador digita o valor na maquininha e informa no PDV como o cliente pagou.

### Entra na primeira versão

- Caixas, turnos (abertura e fechamento), sangria e suprimento.
- Venda por código de barras, SKU ou nome, com quantidade, desconto e vendedor.
- Dinheiro com troco, Pix, débito, crédito (com parcelas) e crediário, combinados na mesma venda.
- Cliente opcional e CPF/CNPJ na nota.
- NFC-e com várias formas de pagamento e troco, cupom de 80 mm e reimpressão.
- Venda em espera no próprio computador.
- Cancelamento da venda e devolução com dinheiro de volta.
- Autorização do supervisor e histórico das ações sensíveis.
- Fechamento conferido por forma de pagamento e gestão dos caixas.

### Fica para depois

| Item | Quando |
|---|---|
| Maquininha integrada (Mercado Pago Point primeiro; integrador TEF depois) | Versão 2 |
| Vender sem internet | Versão 2 ou 3 |
| Balança, promoções ("leve 3, pague 2"), vale-troca sem cliente | Conforme o tipo de loja |
| Venda em espera entre caixas, receber crediário no caixa, senha rápida do supervisor | Depois do piloto |
| Fidelidade, vale-presente, mesas e comandas | Sem previsão |

## 2. Decisões

| Decisão | Motivo |
|---|---|
| Domínio `pdv/` dentro do ERP, não um produto novo | Usa cadastros, vendas, estoque, financeiro e fiscal que já existem. É o mesmo caso do `ecommerce/`. |
| Tabelas no schema `erp`, com prefixo `pdv_` | Mesmas regras de acesso, referências e transação das outras tabelas do ERP. |
| Tela em `/pdv`, em tela cheia, sem o menu lateral | O operador só precisa do caixa. |
| Precisa de internet | O carrinho não se perde se ela cair, mas a venda só é finalizada quando voltar. |
| Uma série de NFC-e por empresa | `numeracao.ts` já trava a numeração; dois caixas não repetem número. Série por caixa só será necessária com venda offline. |
| Venda e nota separadas | A venda é gravada primeiro. Se a nota falhar, a venda continua válida e a nota fica como pendência. |

## 3. O que já existe e o que falta

| Assunto | Já existe | Falta |
|---|---|---|
| Criar e confirmar venda | `createSaleRecord`, `confirmErpSale` | Origem `pdv` |
| Baixar estoque | `attendStockForSale` | Aceitar a permissão do PDV |
| Receber | `settleReceivableInstallment` (cartão já entra na conta da maquininha, com taxa e repasse) | Aceitar a permissão do PDV |
| Juntar tudo numa transação | `runWithErpTransactionClient` faz as funções usarem a mesma transação | O serviço que as chama em ordem |
| Venda duplicada | `erp.vendas.chave_idempotencia` | Gerar a chave no navegador |
| NFC-e | Emissão, contingência com a SEFAZ fora do ar, cancelamento, cupom | Várias formas de pagamento, troco, CPF avulso |
| Devolução | Abater, crédito ou reembolso como conta a pagar | Devolver o dinheiro na hora, pelo caixa |
| Cancelar venda entregue | **Bloqueado** (VD-42 e VD-43) | Desfazer venda do PDV, na ordem certa |
| Permissões | Perfis e capacidades | Capacidades e perfil do caixa |

### Problemas que precisam ser resolvidos antes da tela

1. **Pagamentos na nota.** `nfePayload.ts` monta um único pagamento e `xmlNfe.ts` escreve o total da nota em cada pagamento. Só acrescentar linhas geraria uma nota errada.
2. **Permissão fixa.** As funções de venda, estoque e certificado exigem `erp.vendas.gerenciar`. Um operador que só tem a permissão do PDV seria recusado. A permissão precisa virar parâmetro, com o valor atual como padrão.
3. **Cancelamento.** Toda venda do PDV sai entregue e paga, que é exatamente o caso que o ERP hoje se recusa a cancelar.
4. **Reembolso.** O atual cria uma conta a pagar e exige que o cliente seja também fornecedor. Não serve para "Consumidor final".

## 4. Banco

Migração nova, com data posterior a `20270101100000_erp_ecommerce.sql`: `20270102100000_erp_pdv.sql`.

### Tabelas (sete)

Todas com `id`, `empresa_id`, `criado_em`, `criado_por` e `UNIQUE (empresa_id, id)`; referências sempre pela dupla `(empresa_id, id)`.

**`erp.pdv_caixas`**: cada ponto de venda.
`nome`, `ativo`, `local_estoque_id`, `conta_dinheiro_id` (conta do tipo caixa, uma por ponto de venda), `conta_cofre_id` (destino da sangria), `cliente_padrao_id` ("Consumidor final"), `tabela_preco_id`, `categoria_id`, `configuracao` (formas de pagamento aceitas, limite de dinheiro para avisar sangria, emitir nota sempre ou perguntar), `versao`.

**`erp.pdv_turnos`**: da abertura ao fechamento.
`caixa_id`, `operador_id`, `situacao` (`aberto`, `fechado`), `valor_abertura`, `aberto_em`, `fechado_em`, `fechado_por`, `observacao`, `versao`.

**`erp.pdv_movimentos`**: dinheiro que entra ou sai sem ser venda.
`turno_id`, `tipo` (`sangria`, `suprimento`), `valor`, `motivo`, `transferencia_id`, `chave_idempotencia`.

**`erp.pdv_vendas`**: liga a venda ao turno.
`turno_id`, `venda_id`, `situacao` (`concluida`, `cancelando`, `cancelada`), `documento_nota` (CPF ou CNPJ só para a nota), `total`, `recebido`, `troco`, `cancelamento_etapa`, `cancelada_em`, `motivo_cancelamento`.

**`erp.pdv_transacoes`**: cada forma de pagamento usada, e o dinheiro devolvido.
`turno_id`, `pdv_venda_id`, `pagamento_id`, `devolucao_id`, `metodo_pagamento_id`, `sentido` (`entrada`, `saida`), `tipo`, `valor`, `parcelas`, `integracao` (`manual`; depois `mercado_pago` e outras), `situacao` (`aprovada`, `estornada`; depois `pendente` e `recusada`), `autorizacao`, `bandeira`, `nsu`. O `turno_id` é o turno em que o dinheiro se moveu, que pode não ser o da venda.

**`erp.pdv_turnos_conferencias`**: fechamento por forma de pagamento.
`turno_id`, `tipo`, `esperado`, `informado`, `diferenca` (calculada pelo banco), `justificativa`.

**`erp.pdv_eventos`**: ações sensíveis e autorizações.
`turno_id`, `pdv_venda_id`, `tipo` (`item_removido`, `carrinho_descartado`, `desconto`, `cancelamento`, `sangria`, `reimpressao`, `fechamento_com_diferenca`), `dados`, `situacao` (`registrado`, `aguardando`, `autorizado`, `recusado`, `expirado`), `decidido_por`, `decidido_em`.

### Garantias no banco

- Um turno aberto por caixa: índice único parcial em `(empresa_id, caixa_id)` onde `situacao = 'aberto'`.
- Um turno aberto por operador: mesmo recurso em `(empresa_id, operador_id)`.
- Uma venda pertence a um só turno: único em `(empresa_id, venda_id)`.
- Sangria e suprimento não se repetem: único em `(empresa_id, chave_idempotencia)`.
- Turno fechado não aceita venda, movimento nem transação: gatilho que trava a linha do turno e confere a situação.
- Eventos não são apagados: sem permissão de `DELETE` para `erp_runtime`; `UPDATE` só para decidir.
- RLS em todas, no padrão da migração do e-commerce. O operador vê os próprios turnos; o supervisor vê todos.

### Permissões

| Capacidade | Permite |
|---|---|
| `erp.pdv.operar` | Abrir o próprio turno, vender, emitir a nota, pedir autorização e fechar o próprio turno |
| `erp.pdv.supervisionar` | Autorizar, cancelar, ver e fechar qualquer turno, cadastrar caixas |

Mudam a lista em `professionalContracts.ts`, o `CHECK` de `shared.permissoes_perfil` e `ErpAccessProfile`.

- Perfil novo **Caixa**: só `erp.pdv.operar`. Sem financeiro, relatórios nem custo dos produtos.
- Perfil **Vendas**: ganha `erp.pdv.operar`.
- Administrador: ganha as duas.

O operador não recebe `erp.cadastros.visualizar`: a busca do PDV é própria e devolve só o necessário para vender.

## 5. Código

```text
src/products/erp/
  regras/pdv.ts, pdv.md, pdv.test.ts      regras puras
  shared/pdv.ts                           contratos (zod) e tipos
  server/pdv/
    README.md
    caixas.ts                             cadastro dos pontos de venda
    turnos.ts                             abrir, resumo, fechar, conferência
    movimentos.ts                         sangria e suprimento
    catalogo.ts                           busca rápida e preço
    finalizar.ts                          venda, estoque e recebimento numa transação
    nota.ts                               emissão, nova tentativa e pendências
    cancelar.ts                           desfazer venda, em etapas
    devolucoes.ts                         devolução com dinheiro do caixa
    eventos.ts                            histórico e autorizações
  api/handlers/pdv/                       handlers
  frontend/modules/pdv/                   telas
src/app/pdv/                              tela do operador, em tela cheia
src/app/api/erp/pdv/                      rotas
```

### Rotas (`/api/erp/pdv`)

| Rota | Uso |
|---|---|
| `GET, POST /caixas` · `PATCH /caixas/[id]` | Pontos de venda |
| `GET /sessao` | Turno aberto, configuração do caixa e permissões |
| `GET, POST /turnos` · `GET /turnos/[id]` · `POST /turnos/[id]/fechar` | Turnos |
| `POST /movimentos` | Sangria e suprimento |
| `GET /produtos` | Busca por código, SKU ou nome |
| `GET, POST /clientes` | Busca e cadastro rápido (nome, documento, celular) |
| `GET, POST /vendas` · `GET /vendas/[id]` | Finalizar e consultar |
| `POST /vendas/[id]/nota` | Emitir ou tentar de novo |
| `POST /vendas/[id]/cancelar` · `/devolver` | Desfazer ou devolver |
| `GET, POST /eventos` · `POST /eventos/[id]/decidir` | Histórico e autorizações |

## 6. Fluxos

### 6.1 Abrir o caixa

1. O operador escolhe o caixa e informa o dinheiro na gaveta.
2. O sistema mostra quanto foi contado no fechamento anterior. Diferença pede justificativa.
3. O valor de abertura é uma conferência, não um lançamento. O primeiro troco entra como suprimento, vindo do cofre ou do banco.

### 6.2 Finalizar a venda

O navegador cria um identificador único quando a venda começa e o reutiliza em todas as tentativas.

**Numa única transação:**

1. Travar o turno e conferir se está aberto e pertence ao operador.
2. Se o identificador já foi usado, devolver a venda existente.
3. **Recalcular preços e total no servidor.** Se algum preço mudou, recusar e pedir revisão.
4. Conferir os pagamentos (seção 7).
5. Criar a venda, com origem `pdv`, `presenca_comprador = 1` e uma parcela por forma de pagamento.
6. Confirmar a venda: gera a conta a receber e reserva o estoque.
7. Baixar o estoque.
8. Receber cada parcela, exceto o crediário, que fica em aberto. No dinheiro, grava-se o valor da venda; o troco não vira receita.
9. Gravar `pdv_vendas` e `pdv_transacoes`.

**Depois da transação:** emitir a NFC-e e abrir o cupom. A chamada à SEFAZ nunca fica dentro da transação.

| Se der errado | O que acontece |
|---|---|
| Erro na transação | Nada é gravado; o carrinho continua na tela |
| A internet cai após o envio | Repetir usa o mesmo identificador e devolve a venda já feita |
| SEFAZ fora do ar | O ERP emite em contingência, com cupom na hora |
| Nota rejeitada | A venda vale; aparece em "Notas a resolver" com o motivo |

### 6.3 Pagamento não integrado

Para cartão e Pix, a tela mostra o valor a digitar na maquininha e pergunta: **"O pagamento foi aprovado na maquininha?"** Só depois libera a finalização. Autorização e bandeira são opcionais.

A nota leva `tpIntegra = 2`. Pix tem dois códigos fiscais: QR Code gerado para a venda (`17`, o único usado hoje) e chave ou placa fixa (`20`). O caixa deve permitir configurar qual a loja usa, e a escolha deve ser confirmada com o contador.

### 6.4 Sangria e suprimento

Cada um cria uma transferência entre a conta do caixa e a do cofre ou banco. Sangria não pode passar do dinheiro esperado na gaveta. Pagar uma despesa com dinheiro da gaveta não é sangria: na primeira versão, a despesa é lançada no financeiro.

### 6.5 Cancelar e devolver

**Cancelar** (venda inteira, com a NFC-e ainda no prazo de cancelamento). O ERP trabalha com 30 minutos; confirme o prazo do estado.

1. Marcar `cancelando` e pedir a autorização do supervisor.
2. Cancelar a NFC-e na SEFAZ. Se for recusada, parar: nada mais foi desfeito.
3. Numa transação: estornar os recebimentos, devolver o estoque, cancelar comissões e venda e registrar o dinheiro devolvido.
4. No cartão ou Pix, avisar que o estorno **também precisa ser feito na maquininha**.

Cada etapa fica gravada em `cancelamento_etapa`. Se o servidor parar entre a SEFAZ e a transação, a mesma ação continua de onde parou. Nota em contingência ainda não enviada não pode ser cancelada: é preciso esperar o envio.

**Devolver** (fora do prazo ou só alguns itens): usa a devolução do ERP, com um tratamento novo, `dinheiro_do_caixa`, que devolve o dinheiro pelo turno aberto sem exigir cadastro de fornecedor. A nota de devolução segue o fluxo que já existe. Cliente identificado também pode ficar com crédito.

**Trocar:** devolução com crédito e uma nova venda usando esse crédito. Sem cliente identificado, só com dinheiro de volta; o vale fica para depois.

### 6.6 Autorização do supervisor

O pedido vai para `pdv_eventos` como `aguardando`, e o supervisor aprova do próprio celular ou computador. A autorização vale para um pedido e valor exatos, uma única vez, por 10 minutos. Quem já é supervisor autoriza na hora, com registro. O operador não pode autorizar o próprio pedido.

Pedem autorização: cancelar, devolver e desconto acima do limite do operador. A sangria não pede, mas fica registrada.

### 6.7 Fechar o caixa

1. O operador conta e informa cada forma de pagamento, **sem ver o valor esperado**.
2. O sistema calcula:
   `dinheiro esperado = abertura + vendas em dinheiro + suprimentos - sangrias - devoluções em dinheiro`
   Vendas em dinheiro já descontam o troco. Nas outras formas, entradas menos estornos.
3. Mostra as diferenças. Diferença exige justificativa.
4. Avisa sobre notas pendentes e cancelamentos no meio. Cancelamento incompleto impede fechar; nota pendente, não.
5. Imprime o resumo.

A diferença fica registrada e não altera o financeiro sozinha. O gestor a revisa e lança a sobra ou a falta com um clique.

## 7. Regras

Ficam em `regras/pdv.ts`, com teste para cada uma.

| # | Regra |
|---|---|
| PDV-01 | Só se vende com turno aberto, pelo operador dono do turno |
| PDV-02 | Um turno aberto por caixa e por operador |
| PDV-03 | A soma dos pagamentos, menos o troco, é igual ao total |
| PDV-04 | Só o dinheiro gera troco; as outras formas não passam do que falta pagar |
| PDV-05 | Crediário exige cliente identificado, respeitando bloqueio e limite de crédito (VD-21 e VD-22) |
| PDV-06 | Sangria não passa do dinheiro esperado na gaveta |
| PDV-07 | Desconto acima do limite do operador exige autorização |
| PDV-08 | O preço vale o do servidor, nunca o enviado pela tela |
| PDV-09 | Cancelamento só com a nota no prazo; depois, devolução |
| PDV-10 | Fechamento com diferença exige justificativa |
| PDV-11 | Autorização vale uma vez, para um valor, por 10 minutos |

Limites que o ERP já impõe e a tela precisa explicar: até 100 itens por venda (VD-10), estoque disponível, período fechado e CPF ou CNPJ em NFC-e a partir de R$ 10.000.

## 8. NFC-e

| Arquivo | Mudança |
|---|---|
| `nfePayload.ts` | Aceitar a lista de pagamentos; crediário como `05`; troco; conferir a soma com o total |
| `xmlNfe.ts` | Usar o valor de cada pagamento; escrever `vTroco`; bandeira e autorização, quando houver |
| `productInvoiceRepository.ts` | Ler os pagamentos de `pdv_transacoes`; usar `documento_nota` quando o cliente não tem documento |
| `emissorSefaz.ts` | Aceitar a permissão do PDV |

O cupom (`danfeNfce.ts`) já lista várias formas e o troco. Notas que não vêm do PDV continuam iguais, garantido por teste.

A nota só cobre produtos. Na primeira versão o PDV vende só produtos; serviço exige NFS-e.

### Aviso por estado

Sem fonte oficial confirmada, a pesquisa indica que **RS, MT, PB, GO e CE** exigem pagamento integrado à nota em vários casos. SC, PE, AL, MS, RN, BA, ES, PR, SP, MG e DF aparecem com informações contraditórias.

Ao ativar o PDV, a empresa vê um aviso conforme o estado, e um administrador confirma que consultou o contador. A confirmação fica registrada. A lista fica num só lugar do código, com data e fonte.

## 9. Telas

**Tela de venda (`/pdv`)**

- Esquerda: campo de busca sempre pronto para o leitor e a lista de itens. Direita: cliente, total e botão Receber.
- Feita para teclado e leitor, com botões grandes para toque. Funciona em computador e tablet.
- `3*` antes do código lança três unidades.

| Tecla | Ação |
|---|---|
| F2 | Buscar produto |
| F3 | Cliente ou CPF na nota |
| F4 | Desconto |
| F6 | Guardar em espera ou recuperar |
| F8 | Sangria e suprimento |
| F9 | Receber |
| Esc | Voltar |

O carrinho e as vendas em espera ficam no navegador, separados por empresa e operador, sem o CPF. São apagados ao fechar o turno.

**Demais telas do operador:** abertura, recebimento, venda concluída (imprimir, tentar a nota de novo, nova venda), últimas vendas do turno e fechamento.

**Gestão, no menu do ERP, em Vendas › PDV:** Caixas, Turnos (com diferenças), Vendas do PDV, Notas a resolver, Autorizações e Histórico.

**Impressão:** o cupom em PDF de 80 mm já existe. Na primeira versão, abre a impressão do navegador. Para imprimir sem confirmação, o Chrome pode ser aberto no modo de impressão direta (`--kiosk-printing`). A gaveta abre pela configuração da impressora.

## 10. Etapas

Cada etapa termina com testes passando e pode ser revisada sozinha. O PDV só aparece para empresas liberadas até o fim do piloto.

| Etapa | Entrega | Pronta quando |
|---|---|---|
| **1. Base** | Migração, permissões, perfil Caixa, regras e contratos | Uma empresa não enxerga a outra; dois turnos no mesmo caixa são recusados |
| **2. Caixa** | Cadastro de caixas, abertura, sangria, suprimento e fechamento | Um turno sem vendas abre e fecha com o dinheiro certo |
| **3. Venda** | Permissão por parâmetro, busca, `finalizar.ts` e tela de venda | Venda com dinheiro e cartão baixa o estoque e o financeiro; repetir o envio não duplica |
| **4. Nota** | Vários pagamentos, troco, CPF, cupom e notas a resolver | O XML passa no esquema oficial; as notas antigas não mudam |
| **5. Desfazer** | Cancelar, devolver e autorizar | Falha simulada em cada etapa é retomada sem perder nem duplicar dinheiro |
| **6. Gestão** | Telas do gestor, lançamento da diferença e aviso por estado | O gestor audita um dia sem abrir o banco |
| **7. Piloto** | Homologação na SEFAZ e uma loja real | Critérios da seção 12 |

A ordem importa: a etapa 3 depende do turno, e a 5 depende da nota. **Não se deve ir ao piloto sem a etapa 5**, porque erro de operador acontece no primeiro dia.

## 11. Testes

- **Regras:** `regras/pdv.test.ts`, em `npm run erp:regras`.
- **Banco:** `tests/erp/pdv-banco.sh`, como o do e-commerce, com isolamento, turno único, turno fechado e repetição do envio.
- **Simultâneos:** dois caixas vendendo a última unidade; venda entrando enquanto o turno fecha.
- **Nota:** dinheiro com troco, três formas na mesma nota, crediário, CPF avulso e validação no esquema.
- **Permissão:** o perfil Caixa não acessa financeiro, relatórios nem custos.
- **Tela:** `tests/erp/pdv-telas.mjs`, com venda inteira só pelo teclado e rede caindo no envio.

Novos comandos `erp:pdv`, `erp:pdv-banco` e `erp:pdv-telas`, incluídos em `test:regras`, `test:banco` e `test:telas`.

## 12. Piloto

**Antes de começar**

- Contador confirma, por escrito, que a loja pode usar maquininha não integrada.
- Empresa credenciada para NFC-e, com CSC (quando o estado exigir) e certificado A1 válidos.
- Notas de teste autorizadas em homologação. Segundo o README fiscal, **nenhum estado foi testado com a SEFAZ de verdade ainda**.
- Produtos com NCM, código de barras e preço.
- Impressora de 80 mm testada no computador da loja.

**Para liberar às outras empresas**

- Cinco dias seguidos de fechamento sem diferença causada pelo sistema.
- Nenhuma venda duplicada ou sem baixa de estoque.
- Toda nota autorizada ou com pendência visível.
- Um cancelamento e uma devolução feitos na loja, conferidos no financeiro.

## 13. Riscos

| Risco | Como reduzir |
|---|---|
| Estado exige integração | Aviso, confirmação registrada e Mercado Pago na versão 2 |
| Operador finaliza sem o cartão aprovado | Pergunta obrigatória e conferência do cartão no fechamento |
| Internet cai | Carrinho preservado; orientar internet reserva pelo celular |
| Mudança na nota afeta quem já emite | Testes comparando o XML antes e depois |
| Finalização lenta com muitos itens | Medir com 100 itens antes do piloto |

## 14. Precisa da sua decisão

1. **Estado e tipo da primeira loja.** Define se dá para começar sem integração e se balança ou vale-troca sobem de prioridade.
2. **Quem pode usar:** todos os planos do Otto ou um adicional pago.
3. **Venda sem nota.** Sugestão: emitir sempre, com exceção só quando a SEFAZ rejeitar.
4. **Autorização pelo celular do supervisor** basta no começo? A alternativa é uma senha digitada no caixa, que exige guardar senhas com segurança e mais uma tabela.

As etapas 1 e 2 não dependem dessas respostas.
