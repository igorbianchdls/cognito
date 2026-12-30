# Interface dos dashboards

`DashboardRouter.tsx` escolhe a área. Cada uma das sete pastas possui seu componente de entrada, para permitir evoluir uma tela sem concentrar tudo em um arquivo. `components/DashboardPage.tsx` mantém filtros e consulta a API; `DashboardViews.tsx` compartilha cards, gráficos, listas, formatação e estados vazios. `DashboardRecordsPage.tsx` permite conferir os registros dos indicadores.

No menu há um item só, **Meu Negócio** (`/erp`): a barra de cima tem as áreas (Visão geral, Financeiro, Vendas, Compras e Estoque) e a de baixo, o Resumo (painel) e os relatórios da área (`shared/navigation.ts`, grupo `meu-negocio`). Os painéis ficam em `/erp/dashboards/{id}` e os relatórios em `/erp/relatorios/{id}`. O backend decide quais áreas o usuário pode consultar; a navegação recebida pela interface respeita essas permissões.

Filtros ficam na URL. Mudança de empresa, usuário, dashboard ou filtro cancela a requisição anterior e descarta os dados anteriores. Atualizar consulta novamente sem cache. Período inválido mostra erro; falha de API tem tentativa de atualização. Gráficos incluem uma tabela acessível com os mesmos dados. A interface usa pt-BR e reais.

Cards e listas se ajustam à largura disponível; tabelas de conferência têm rolagem horizontal própria. Os tipos ficam em `shared/dashboardContracts.ts`; queries e fórmulas são documentadas em `server/relatorios/dashboards/README.md`.

## Visual da Visão geral

`visao-geral/OverviewDashboardView.tsx` apresenta os quatro indicadores principais (saldo, vendas, compras e resultado pelo caixa), a faixa de atenção, os gráficos em proporção 3:2 e as tabelas compactas de próximos vencimentos e principais clientes. Outras pendências ficam numa seção expansível. Os blocos aparecem somente quando os dados são autorizados pelo backend; nenhum número ou registro da imagem conceitual é usado como dado fixo.

O cabeçalho compartilhado usa o seletor de período e o botão Atualizar; todos os painéis têm o mesmo visual. O botão Filtros expande as datas personalizadas, comparação e previsões. Trocar de painel pelas abas mantém os filtros da URL (`layout/tabHref.ts`). Informações das fórmulas ficam disponíveis nos indicadores e em “Como interpretar os indicadores”. A navegação lateral existente do aplicativo é reutilizada.

As parcelas da tabela de vencimentos abrangem hoje até os próximos sete dias, inclusive, independentemente do período comercial selecionado. Valores são saldos restantes, não valores originais dos títulos; cada linha abre a parcela correspondente. Principais clientes respeita o período comercial. Gráficos usam os movimentos reais retornados pela API.
