# mcpcore — núcleo compartilhado dos chats

## Ferramentas do ERP (132)

75 ferramentas próprias (consultas, ações em duas etapas e fluxos em lote), 56 que nascem da API v1 do ERP (`domains/erp/tools/apiV1.ts`, operações com `ferramenta.nova`) e `pacote_contador` (link assinado de 15 minutos para o zip do mês). As de gestão cobrem aprovações, fluxo projetado, fatura do cartão de crédito, lembretes de cobrança, sugestão de compra, curva ABC, lotes e séries; as fiscais, `consultar_dados_fiscais`, `conferir_pendencias_fiscais`, `listar_regras_fiscais`, `listar_notas_recebidas` e `enviar_nota_email`. O painel do vendedor é do CRM (`crm_painel_vendedor`), que busca o ERP como a própria pessoa.

NFS-e pelo chat segue o provedor da empresa: com a emissão pelo governo ligada, `emitir_nota_servico`/`emitir_notas_lote` enviam de verdade (o cenário é ignorado), `consultar_nota_servico` traz o retorno da prefeitura e `cancelar_nota_servico` pede o cancelamento a ela. NF-e/NFC-e reais, CC-e, inutilização e manifestação continuam só nas telas. Escritas que dependem de aprovação (baixa, compra, venda com desconto) avisam na descrição; a NF-e automática ao confirmar venda não dispara pelo chat.

## Conciliação, classificação e NFS-e em lote

Antes de publicar esta versão, aplique `supabase/migrations/20261020150000_erp_chat_workflows.sql` pelo processo de migrações do projeto. A migração cria apenas o controle privado em `plugin.erp_workflows`; não altera documentos existentes nem executa emissões. Sem ela, as tools explicam que falta provisionamento. Atualize o catálogo da conexão após o deploy.

As seis tools `consultar_conciliacoes`, `conciliar_movimentacao`, `consultar_classificacao_despesas`, `classificar_despesas`, `consultar_operacao_fluxo` e `emitir_notas_lote` compartilham os cards do ChatGPT/Claude. Conciliação usa os pagamentos/repasses existentes e o serviço gerencial do ERP; rejeitar a sugestão é local. Classificação altera somente a categoria de títulos manuais sem rateios, preservando parcelas e pagamentos e verificando os períodos destes movimentos. O grupo DRE vem da categoria, nunca é alterado globalmente. A consulta inicialmente mostra a classificação cadastral; sugestões do modelo são opcionais e validadas contra as categorias autorizadas, sem atribuir dados cadastrais à IA.

Notas: vendas confirmadas/faturadas exclusivamente de serviços, sem nota enviada/finalizada, até 50 vendas selecionadas. Rascunho/falha existente é reutilizado quando único. Novos rascunhos usam itens e total exatos da venda, município e alíquota cadastrados, com revisão explícita; ajustes não representáveis e dados fiscais ausentes exigem revisão individual. A emissão segue o provedor da empresa: no simulador fica `SIMULAÇÃO - SEM VALIDADE FISCAL`; com a emissão pelo governo ligada a nota é REAL (homologação = teste do governo; produção = com validade fiscal) e a prévia, o resultado e os cards dizem isso com destaque. Reutiliza validações, estornos, retenções e auditoria do ERP.

Cada operação tem prévia de 30 minutos, escopo de usuário/empresa/cliente OAuth/host e chave idempotente. A confirmação grava a autorização do snapshot; cada item revalida estado e permissões atuais sob locks. A alteração ERP e o resultado desse item são confirmados na mesma transação, independentes dos outros itens. Até 5 itens são executados por chamada; o card continua somente itens já aprovados. Não depende de processo em memória ou tarefa em background: interromper fecha a UI, não perde resultados persistidos; a consulta recupera o estado e a continuação autorizada. Itens concluídos, falhos, aguardando retorno ou incertos não são reenviados automaticamente. Nova tentativa de falha exige revisão e nova prévia; incerteza exige investigação/consulta. Erros de infraestrutura não são apresentados como falha comercial definitiva.

Listas mostram 5 por página, localmente abaixo de 40 resultados e por novas consultas a partir de 40. Seleção/categorias são preservadas entre páginas e limitadas a 50 itens. Resultado parcial tem aviso, quantidade concluída, totais separados, motivo e revisão individual, sem sucesso verde global. Claude inline é compacto e os controles completos ficam em tela cheia. `pnpm chatgptplugin:workflows-smoke` usa banco em memória e navegador local; não altera dados reais.

## Quando a IA confirma (Configurações › IA e chat)

Cada pessoa escolhe, por empresa, quanto o chat pede confirmação antes de gravar (`plugin.confirmacoes_usuario`): **Cuidadoso** (prévia em tudo), **Equilibrado** (padrão: rascunhos e cadastros vão direto) ou **Direto** (prévia só no sensível: emitir/cancelar nota, pagar, receber, transferir, excluir, cancelar, estornar, enviar e-mail ou cobrança, fechar período, aprovações). Pode trocar o nível por área (cadastros, vendas e compras, estoque, financeiro, notas fiscais, exclusões). Dono ou administrador define o mínimo da empresa (`plugin.confirmacoes_empresa`): áreas marcadas sempre têm prévia, para todos.

`shared/confirmacoes.ts` classifica cada gravação (área e peso: rascunho, efeito ou sensível) e decide; `application/confirmacoes.ts` lê e grava. Quando não precisa de prévia, a primeira chamada prepara o rascunho e já executa (`etapa: 'executado'`, `sem_previa: true`), com a mesma chave idempotente e a mesma auditoria. Volta para a prévia se ela trouxer avisos, se o modelo mandar `somente_previa: true` (a pessoa pediu para ver antes) ou se o banco das preferências falhar. Fluxos em lote (conciliação, classificação, notas em lote) e ferramentas fora da lista sempre pedem prévia. Afrouxar só pela tela; o chat não tem ferramenta para isso. `plugins:confirmacoes-smoke` confere que toda gravação do ERP está classificada.

## Dashboard interativo

`consultar_dashboard` é uma consulta somente leitura da Visão geral do ERP, compartilhada por ChatGPT e Claude. Sem `detalhes`, retorna um snapshot em transação `REPEATABLE READ READ ONLY`: os mesmos indicadores do ERP mais as seções financeiro/resultados já consultadas nessa composição, sem repetir consultas por aba. Não altera `resumo_erp`. Áreas sem permissão são omitidas; não são convertidas em zero.

O período padrão são os últimos 30 dias inclusivos, no fuso da empresa. Também há últimos 7 dias, mês atual até hoje, mês passado e personalizado (ambas as datas, até 366 dias). Comparação e inclusão de previsões são explícitas. Posição atual, compromissos por vencimento, caixa realizado com adiantamentos e resultado sem adiantamentos/transferências permanecem distintos, com notas do ERP. Despesas mostram os pagamentos líquidos de estornos e até 8 categorias; o total vem do agregado completo, nunca da soma do ranking.

O card oferece indicadores, alertas, gráficos semanais (mensais em intervalos longos), projeção e abas locais. Alterar período/opções ou atualizar consulta novamente o servidor; trocar abas e navegar rankings não. Alertas e linhas preservam o link exato de detalhamento do ERP em `detalhes: { painel, filtros }`, revalidado pelo servidor a cada chamada, com 5 registros por página. No Claude inline, há até 4 indicadores e acesso à versão completa em tela cheia. Interface com tema claro/escuro, teclado e layout móvel.

`pnpm chatgptplugin:dashboard-smoke` testa períodos, composição, permissões, isolamento, despesas com rateios/estornos em PostgreSQL local em memória e navegação visual em navegador local. Não usa dados nem executa escritas no ERP real.

Código comum aos produtos de chat do Cognito ERP (`chatgptplugin` e, a seguir, `claudeplugin`). Não é um produto: não tem rota, manifesto nem extensões de um chat específico. Cada produto monta a sua `PluginConfig` e registra as tools no seu servidor MCP.

| Pasta | Responsabilidade |
| --- | --- |
| `shared` | `PluginConfig` / `PluginIntegration`, contratos (`PluginPrincipal`, `PluginError`), pool do schema `plugin` |
| `auth` | Verificação do token OAuth do Clerk ou da chave de API do Otto e carga do usuário e empresas (`resolvePrincipal`); filtro das ferramentas pelos escopos da chave (`escoposChave.ts`) |
| `tools` | Consultas (`catalog.ts`), contratos de saída (`outputs.ts`), descrições centralizadas (`descriptions.ts`) e contexto dos parâmetros (`inputDocumentation.ts`) |
| `actions` | 34 tools de escrita em duas etapas, contratos das propostas, rascunhos, referências, operações e rótulos |
| `approvals` | `decideDraft`: confirmação transacional (usada pelo chat e pela página de revisão do ERP) |
| `application` | `executeTool` (validação, empresa, permissões, prazo, auditoria), preferências e manutenção |
| `audit` | Execuções e limite de pedidos por minuto |
| `ui` | Cards MCP Apps: ponte, estilos, componentes e telas (`renderCardsHtml({name, version, host})`; `host: 'claude'` aplica as regras de UI do Claude) |

## Integração

`PluginConfig.integration` (`'chatgpt' | 'claude'`) separa no schema `plugin` os rascunhos, execuções, limites e preferências de cada chat. Um rascunho preparado em um chat não é encontrado nem executado pelo outro, e a chave de idempotência no ERP usa o prefixo do chat (`chatgptplugin:<rascunho>`, `claudeplugin:<rascunho>`).

## Chave de API (agentes sem OAuth)

Além do OAuth, o conector aceita `Authorization: Bearer otto_sk_…` (as chaves de Configurações › API e chaves). O endereço próprio é `/api/agentes/mcp`, que só aceita chave; `/api/claude/mcp` e `/api/mcp` também a reconhecem. A chave age como quem a criou, só na empresa em que foi criada, com o perfil dessa pessoa no ERP (`loadKeyPrincipal`). O principal ganha `chave: { id, escopos }` e `clientId = chave:<prefixo>` (auditoria).

- **Ferramentas:** as mesmas do Claude e do ChatGPT, filtradas no registro e de novo na execução (`auth/escoposChave.ts`): `crm_` e `anuncios_` pedem `crm:*`, `notas_` pede `notas:*`, `analytics_` pede `analytics:*`, o resto do ERP pede `erp:*`; leitura pede `:leitura`, escrita `:escrita`. `meu_acesso` sempre aparece. Drive e Editor de vídeo não têm escopo de chave e ficam só no OAuth.
- **Escritas:** continuam em duas etapas (prévia e confirmação) e seguem o perfil de quem criou a chave. Sem escopo, a recusa vem na ferramenta, sem desafio OAuth.
- **Limite:** o da chave (`OTTO_API_LIMITE_MINUTO`, contado por pedido HTTP) e o do conector.
- Teste: `npm run plugins:mcp-chave-smoke` (com `INBOX_TEST_DB_URL`, também confere a chave no banco).

## Descrições para agentes

`tools/descriptions.ts` contém o texto das 59 ferramentas do ChatGPT: 20 consultas, 34 ações e 5 ferramentas de acesso/painel/extensões. O catálogo de ações acrescenta a instrução comum de prévia e confirmação. Atualização de preferências é imediata e não segue essa aprovação de negócio.

`tools/inputDocumentation.ts` acrescenta explicações aos esquemas existentes, preservando validações, defaults e refinamentos. Novos parâmetros precisam de descrição específica ou entrada no mapa; os campos de preferências ficam em `application/preferences.ts`. `tools/outputs.ts` explica os campos retornados, paginação, truncamento, IDs e links temporários. Texto deve refletir a implementação: não anunciar recebimento de compra, transferência bancária ou emissão fiscal real quando não disponíveis.

Verificação local, sem acesso ao banco: `node --import tsx tests/plugins/chatgptplugin-tool-documentation-smoke.ts`. Confere descrições/parâmetros nos dois protocolos, permissões publicadas e preservação das validações. As consultas e ações reais são verificadas por `tests/plugins/chatgptplugin-all-tools-smoke.ts`, que exige empresa/usuário e reverte a transação de teste. Revisão e resultados: `docs/avaliacao-erp/descricoes-tools-20261011.md`.

## Listas e detalhes comerciais

Vendas, orçamentos e compras compartilham listas com identificação curta, cliente/fornecedor, data, valor, seta de detalhes e badges com texto e fundo coloridos conforme o tema. A seleção e a paginação existentes são preservadas: cinco registros por página, navegação local abaixo de 40 e novas consultas a partir de 40.

Os detalhes usam seções de informações gerais, participante, itens, financeiro e observações. Itens e parcelas previstas são paginados localmente de cinco em cinco, respeitando os indicadores de truncamento: a UI não apresenta o conjunto carregado como completo. Parcelas previstas e situação comercial não comprovam pagamento. O nome da empresa só é aproveitado quando já disponível no contexto; não há chamada extra de descoberta para preencher o card. Retornar à lista preserva página e filtros, e ações de negócio continuam gerando prévia antes de executar. `chatgptplugin:commercial-ui-smoke` verifica o layout e as interações em navegador com dados simulados.

## Cards de exclusão

As operações `excluir_*` usam revisão com identificação do registro, situação, resumo e motivo obrigatório. O resumo é capturado pelo servidor no rascunho; data e participante fazem parte do estado conferido na confirmação. Alterar o motivo exige atualizar a prévia e confirmar novamente. As regras do ERP (permissões, vínculos, período e documento em rascunho) continuam sendo revalidadas na transação.

“Manter registro” encerra somente a revisão local, sem solicitar exclusão nem cancelar o rascunho no servidor. “Excluir” bloqueia cliques repetidos e mostra sucesso apenas com execução `saved`, ID do alvo e identificação da proposta correspondentes. O resultado usa o resumo da operação confirmada, sem tentar consultar o registro já excluído. A exclusão é lógica e preserva o histórico; NFS-e mantém o aviso de simulação e não representa cancelamento na prefeitura. Resposta incerta bloqueia nova tentativa automática; prévia expirada ou alterada exige nova revisão.

`pnpm chatgptplugin:deletion-smoke` verifica resumo, troca de motivo, confirmação, recusa, expiração, respostas incertas, navegação e temas em navegador local, sem excluir dados reais. Capturas em `.cache/chatgptplugin-deletion/`.

## Cards de edição

As 14 operações `editar_*` compartilham revisão antes/depois, campos adequados a cada tipo e navegação local de até 5 alterações por página. A comparação usa valores canônicos capturados pelo servidor, incluindo contatos, preços, parcelas e referências da mesma empresa. Campos sem valor anterior conhecido são identificados como indisponíveis, não como vazios. Alterar um campo exige atualizar a prévia e confirmar novamente; nenhum ajuste é aplicado com o rascunho anterior. Cancelar encerra somente a revisão local.

A confirmação mantém permissões, versão, período e regras do ERP. Na mesma transação, o servidor lê novamente os campos salvos e guarda o resultado junto à prévia original. O card de sucesso compara o antes com esse resultado, nunca apresenta a proposta como se já estivesse salva, nem repete a escrita para carregar o resumo. Divergência ou falta de conferência recebe aviso, sem sucesso verde indevido. Documentos completos mostram os efeitos de recálculo/reorganização; orçamentos explicam a reabertura da aprovação e NFS-e conserva o aviso de simulação.

`pnpm chatgptplugin:update-smoke` verifica tipos de registro, comparação, confirmação, ausência de mudanças, ajustes entre páginas, erros, resultados divergentes, temas e Claude, sem alterações em um ERP real. Capturas em `.cache/chatgptplugin-update/`; `CHATGPTPLUGIN_SKIP_SCREENSHOTS=1` permite validar sem gravar imagens.

## O que fica fora

Protocolo e registro do servidor MCP, extensões de um chat (formulário nativo, configurações e menções da OpenAI), metadados do recurso protegido, URI e `_meta` dos cards, manifesto e skills: tudo isso pertence ao produto.
