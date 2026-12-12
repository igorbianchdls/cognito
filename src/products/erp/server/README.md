# ERP server

Código que roda só no servidor: repositórios, regras de negócio com acesso ao banco, relatórios, automações e integração fiscal. As telas falam com ele pelas rotas autenticadas em `../api` (o cliente fica em `frontend/services/erpClient.ts`). Regras puras, sem banco, ficam em `../regras`; contratos e tipos usados pelos dois lados ficam em `../shared`.

## Mapa de domínios

O código é organizado por assunto, com as mesmas pastas de `frontend/modules`.

| Pasta | O que tem |
|---|---|
| `core/` | Peças usadas por todos os domínios: fachada `repository.ts` e `repositoryCore.ts`, CRUD genérico, acesso e sessão (`access.ts`, `sessaoDaPessoa.ts`), `exigirRegra.ts` (ponte com `../regras`), data de negócio, numeração de documentos, storage, anexos, histórico, importação/exportação, leituras do chat (`readService.ts`, `readQueries.ts`), operações genéricas e contadores do menu |
| `cadastros/` | Clientes, fornecedores, produtos, serviços, categorias, marcas, unidades, centros de custo e formas de pagamento |
| `vendas/` | Vendas, contratos, tabelas de preço, comissões, devoluções e documentos comerciais (`documentos/`: orçamentos, PDF e links) |
| `servicos/` | Ordens de serviço (`ordensServicoRepository.ts`) |
| `compras/` | Compras |
| `estoque/` | Posição, movimentações, inventários, transferências, kits e conversões |
| `financeiro/` | Títulos, contas a pagar e receber, baixas, extrato, importação bancária, regras de conciliação, cartões e recorrências |
| `contabilidade/` | Plano de contas, DRE, fechamento de períodos e orçamento anual |
| `relatorios/` | Dashboards (`dashboards/`, ver o [README](relatorios/dashboards/README.md)) e relatórios financeiros |
| `automacoes/` | Agenda e execução das rotinas automáticas por empresa |
| `fiscal/` | Notas fiscais: configuração, certificado digital, NFS-e (DPS), NF-e e NFC-e de produto, PDFs, provedores de emissão e retornos. Ver o [README](fiscal/README.md) |

## Regras para código novo

- Coloque o arquivo na pasta do domínio. Se for usado por vários domínios, vai em `core/`.
- Sem prefixo `erp` no nome: a pasta já diz isso (`vendas/salesRepository.ts`).
- Dentro de um domínio, prefira `xRepository.ts` para acesso ao banco, `xRules.ts` para regras com banco e `xKpis.ts` para indicadores.
- Sem arquivos `index.ts` que só reexportam: importe direto do arquivo.
- Importe de outro domínio pelo caminho completo (`@/products/erp/server/financeiro/...`); dentro do mesmo domínio, use caminho relativo.
