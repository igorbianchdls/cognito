# Notas de serviço — NFS-e (NS)

A NFS-e segue o que está ligado nos dados fiscais da empresa:

- **Simulador**: sem validade fiscal.
- **API do governo** (Sefin Nacional): nota com validade fiscal, sem custo. MEI e Simples em qualquer município; lucro presumido e real só em município do Emissor Nacional. Quando algo impede, a emissão é recusada com o motivo.

As validações seguem o padrão da NFS-e Nacional (DPS).
Caminhos relativos a `src/products/erp/server/`. Legenda no [README](README.md).

## Ciclo de vida

```
rascunho → (emitir) → emitida
                    ↘ aguardando_retorno → (consultar retorno) → emitida | falha
                    ↘ falha → (corrigir/emitir de novo)
emitida → cancelada          rascunho → excluída
```

## Rascunho

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| NS-01 | Nota precisa de cliente ativo e serviços ativos da empresa, com descrição do serviço prestado. | `fiscal/nfse/serviceInvoiceRepository.ts` → `references()` | "Escolha um cliente ativo desta empresa." / "Escolha serviços ativos desta empresa." | 🧪 |
| NS-02 | Vinculada a uma venda: a venda é do mesmo cliente, está disponível, e os serviços/quantidades correspondem. | `references()` | "A venda deve pertencer a esse cliente e estar disponível." / "Os serviços e quantidades devem corresponder à venda vinculada." | ❌ |
| NS-03 | A nota guarda uma **fotografia do cliente** no rascunho; corrigir o cadastro depois não muda a nota sozinha — editar o rascunho atualiza a fotografia. | `serviceInvoiceRepository.ts` → criação/`editServiceInvoice()`; `prepareDps()` usa `destinatario_snapshot` | "CPF/CNPJ do cliente ausente ou inválido. Se o cadastro foi corrigido depois de criar o rascunho, edite a nota para atualizar o cliente." | 🧪 |
| NS-04 | Só rascunho é editável; versão antiga é recusada. | `editServiceInvoice()` | "Somente rascunhos disponíveis podem ser editados." / "A nota mudou. Consulte os dados atuais antes de confirmar." | 🧪 |
| NS-05 | Só rascunho é excluído, com motivo; nota emitida se cancela. | `actOnServiceInvoice()` | "Só rascunhos podem ser excluídos. Para notas emitidas, use cancelamento." / "Informe o motivo da exclusão." | 🧪 |
| NS-06 | A venda mostra a situação da NFS-e ligada a ela (emitida, com falha, cancelada), inclusive nas vendas antigas. A venda mista tem uma nota para os serviços e outra para os produtos; o desconto da venda é dividido entre os itens. | `shared/saleNotes.ts` → `saleFiscalStatus()`, `saleNoteSlots()`; `server/fiscal/` | — | ✅ `saleNotes.test.ts` · 🧪 `api-http-smoke.mjs` |

## Emitir (validação da DPS)

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| NS-10 | A empresa precisa de dados fiscais: CNPJ válido, razão social, inscrição municipal, regime tributário e código IBGE do município (7 dígitos). | `fiscal/nfse/dps.ts` → `buildDps()` | "Cadastre os dados fiscais da empresa …" / "CNPJ da empresa ausente ou inválido." / "Informe a inscrição municipal da empresa." | 🧪 (empresa de teste configurada) |
| NS-11 | Cliente com CPF ou CNPJ válido (dígitos conferidos) e nome. | `buildDps()` | "CPF/CNPJ do cliente ausente ou inválido. …" / "Informe o nome do cliente." | 🧪 sem CPF recusado; com CPF emitido |
| NS-12 | Todos os itens com o mesmo código de tributação nacional de 6 dígitos (uma nota por tipo de serviço). | `buildDps()`; cadastro: `cadastros/registrationsRepository.ts` | "Todos os itens da nota precisam ter o mesmo código de tributação nacional …" / "O código de tributação nacional tem 6 dígitos …" | ❌ |
| NS-13 | Local da prestação com código IBGE de 7 dígitos (não é CEP). | `buildDps()` | "Código IBGE do local da prestação deve ter 7 dígitos." | 🧪 |
| NS-14 | Total dos serviços > 0; alíquota de ISS entre 2% e 5%. | `buildDps()`; `actOnServiceInvoice()` | "O valor dos serviços deve ser maior que zero." / "Alíquota de ISS deve estar entre 2% e 5%." | 🧪 |
| NS-15 | Competência não pode ser futura, na data da empresa (GE-01). Vale para a emissão individual e para o lote. | **`regras/notas-servico.ts` → `validarCompetencia()`**, chamada por `fiscal/nfse/dps.ts` → `buildDps()` (emissão) e `mcpcore/domains/erp/workflows/repository.ts` (lote) | "A competência não pode ser futura." / no lote: "Venda com competência futura ou ajustes de total exige preparar a nota individualmente no ERP." | ✅ `regras/notas-servico.test.ts` (inclui 22h em São Paulo) · 🧪 |
| NS-16 | Retenção de ISS e retenções federais só para tomador pessoa jurídica, e as retenções não passam do valor dos serviços. | `buildDps()` | "Retenção de ISS só ocorre quando o tomador é pessoa jurídica." / "As retenções não podem ser maiores que o valor dos serviços." | ❌ |
| NS-17 | Nota já enviada ou finalizada não é emitida de novo; pendente (aguardando retorno) se resolve consultando o retorno, nunca reemitindo. | `actOnServiceInvoice()` | "A nota já foi enviada ou finalizada." / "A nota não está aguardando resultado. …" | 🧪 cenário "demora" → consulta → emitida |
| NS-18 | Número da DPS sequencial por série da empresa. | `serviceInvoiceRepository.ts` → `prepareDps()` | — | 🧪 nº 16, 17, 18 |
| NS-19 | Ao autorizar, retenções de nota vinculada a venda abatem as parcelas a receber dessa venda (sem entrada de dinheiro). | `serviceInvoiceRepository.ts` | — | ❌ |

## Cancelar e lote

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| NS-20 | Só nota emitida é cancelada, com código do motivo (1 erro, 2 serviço não prestado, 9 outros) e justificativa de pelo menos 15 caracteres. Estorna abatimentos de retenção vinculados. | `actOnServiceInvoice()` | "Só notas simuladas emitidas podem ser canceladas." / "A justificativa do cancelamento precisa ter ao menos 15 caracteres." | 🧪 |
| NS-21 | Emissão em lote só para vendas de serviço confirmadas, com nota montada dos itens e totais exatos da venda; ajustes de total ou competência futura exigem emissão individual. Itens concluídos nunca são reenviados. | `mcpcore/domains/erp/workflows/repository.ts` | "Venda com competência futura ou ajustes de total exige preparar a nota individualmente no ERP." | 🧪 VEN-2026-0159 → nota nº 18 |
| NS-22 | XML só para nota autorizada (inclusive cancelada); PDF existe também para rascunho. Links expiram. | `getServiceInvoiceXml()`, `getServiceInvoicePdf()` | "XML disponível só para notas autorizadas." | 🧪 |
| NS-23 | Uma configuração fiscal por CNPJ. | `fiscal/settings.ts` | "Já existe uma configuração fiscal com esse CNPJ." | ❌ |

## Rota (governo ou provedor)

Detalhes em [`server/fiscal/governo/README.md`](../server/fiscal/governo/README.md).

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| NS-30 | Cada NFS-e de empresa com provedor real tem rota `governo` ou `provedor`, decidida na criação e conferida antes do envio. O motivo fica na nota. Nota já aceita ou com envio incerto não troca de rota. | `fiscal/nfse/rotaEmissao.ts` → `decidirRota()`; `serviceInvoiceRepository.ts` → `confirmRoute()` | "Município no Emissor Nacional e certificado válido: emitida pela API do governo, sem custo." / evento `rota_alterada` | 🧪 `erp:fiscal-governo-smoke`, `erp:fiscal-governo-fluxo` |
| NS-31 | Governo só com: chave geral ligada, certificado A1 válido do mesmo CNPJ, município no Emissor Nacional, percentual aproximado de tributos (salvo MEI) e, em produção, uma nota autorizada pelo governo em homologação. Com a rota forçada no governo, falta de certificado ou chave desligada bloqueia. | `decidirRota()` | "… A empresa escolheu emitir sempre pelo governo: ajuste em Configurações › Fiscal e certificado." | 🧪 |
| NS-32 | Governo fora do ar: a nota fica aguardando e é consultada pela DPS. Nunca é reenviada às cegas. | `providers/governoNacional.ts` → `emit()` | — | 🧪 |
| NS-33 | Na rota do governo o ERP numera por série própria (900 em produção, 901 em homologação), diferente da série do provedor. | `prepareDps()`; `fiscal/settings.ts` | "As séries precisam ser diferentes entre si e da série do provedor …" | 🧪 |
| NS-35 | NFS-e do governo com IBS/CBS (Atos Conjuntos RFB/CGIBS 4, 7 e 27/2026): obrigatório para competência a partir de 01/01/2027, ou 01/03/2027 no Simples (sem o regime regular) e nos subitens 1.03, 1.05, 1.09 e 16.01. Antes disso a nota sai com aviso. Quando o grupo vai, exige NBS, indicador da operação (menos CST 400, 410 e 820) e, se o consumo é no domicílio do cliente, o endereço dele. MEI só é avisado: sem os dados, a nota sai sem o grupo. | **`regras/notas-servico.ts` → `exigenciaIbsCbs()`**, chamada por `fiscal/governo/xmlDps.ts` e `fiscal/readiness.ts` | "Informe a classificação do IBS/CBS …" / "Informe o código NBS …" / "Escolha o indicador da operação …" / "Complete o endereço do cliente …" | 🧪 `erp:fiscal-governo-smoke`, `notas-servico.test.ts` |
| NS-36 | O CNPJ pode ter letras nas 12 primeiras posições (CNPJ alfanumérico). Todo documento é limpo e conferido por um lugar só. | **`shared/cpfCnpj.ts`** | "CNPJ inválido." | 🧪 `notas-servico.test.ts`, `erp:fiscal-governo-smoke` |
| NS-37 | O município do endereço do cliente vem do cadastro ou, sem o código, da cidade e UF. Endereço incompleto não vai na nota: gera aviso, e impede a emissão se o cliente retém o ISS. | `fiscal/nfse/dps.ts` → `municipioDoCliente()`, `tomadorAddress()`; `xmlDps.ts` | "A nota sai sem o endereço do cliente …" | 🧪 `erp:fiscal-governo-smoke` |
| NS-38 | O governo recusa o endereço do cliente que não bate com o cadastro do CNPJ ou CPF (E0244, E0245, E0653). Se ele não é obrigatório na nota, o ERP reenvia na hora sem o endereço, com o mesmo número; se é (ISS retido ou IBS/CBS no município do cliente), a nota falha e a mensagem diz o que corrigir. | `fiscal/providers/governoNacional.ts` → `semEnderecoDoTomador()` | "… use no cadastro dele a cidade e o CEP que constam na Receita …" | 🧪 `erp:fiscal-governo-fluxo` |
| NS-34 | O que o governo recusaria (alíquota no Simples, IM sem cadastro, totais de tributos) é barrado antes do envio. | `fiscal/governo/xmlDps.ts` → `montarXmlDps()` | Mensagens de `problemas` | 🧪 |
