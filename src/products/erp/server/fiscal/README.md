# Fiscal

Notas fiscais do ERP. A regra central: **o ERP guarda tudo o que importa.** Configuração fiscal, certificado digital, número, chave, XML e PDF ficam no nosso banco e storage. Não há intermediário entre o ERP e o governo.

Há duas formas de emissão, na coluna `provedor`:

- `simulador_local`: o ERP monta, numera e "autoriza" sem rede e sem validade fiscal. Só NFS-e.
- `governo_nacional`: emissão real, direto no governo, com o certificado A1 da empresa e sem custo por nota. NFS-e pela Sefin Nacional ([governo/](governo/README.md)); NF-e e NFC-e pela SEFAZ do estado ([sefaz/](sefaz/README.md)).

## Pastas

| Caminho | O que tem |
|---|---|
| `providers/registry.ts` | Provedores disponíveis, pelo valor da coluna `provedor`. `getFiscalProvider(id)` devolve o adapter. |
| `providers/governoNacional.ts` | Emissão real: NFS-e pela Sefin Nacional e, em `productInvoices`, NF-e e NFC-e pela SEFAZ (`sefaz/notaProduto.ts`). |
| `governo/` | Leiaute, assinatura, cliente HTTP, eventos, municípios, leitor do XML autorizado (`nfseXml.ts`, com a tabela de municípios do IBGE em `municipiosIbge.ts`) e ajustes da tela. Tudo documentado em [governo/README.md](governo/README.md). |
| `nfse/rotaEmissao.ts` | Diz se a empresa pode emitir a NFS-e pelo governo, com o motivo, e a chave geral `ERP_NFSE_GOVERNO_ATIVO`. |
| `sefaz/` | NF-e e NFC-e: impostos, XML, assinatura, endereços e contingência por estado, envio, eventos, inutilização e notas recebidas. Tudo em [sefaz/README.md](sefaz/README.md). |
| `notasPendentes.ts` | Consulta as notas paradas há mais de 10 minutos (NFS-e, NF-e e NFC-e) e envia as NFC-e emitidas em contingência. |
| `providers/simuladorLocal.ts` | Provedor simulado (`simulador_local`): mesmo contrato de um provedor real, sem rede e sem validade fiscal. |
| `nfse/serviceInvoiceRepository.ts` | Ciclo da NFS-e: rascunho, edição, emissão, consulta, cancelamento, retenções, XML e PDF. Fala com o provedor só pelo adapter. |
| `nfse/dps.ts` | Montagem e validação do DPS no padrão NFS-e Nacional (com o grupo IBS/CBS da reforma tributária quando o serviço tem CST e classificação) e chave de acesso. |
| `nfse/serviceInvoiceLinks.ts` | Links públicos da nota. |
| `pdf/` | PDF demonstrativo da NFS-e simulada (`serviceInvoicePdf.ts`), DANFSe (`danfse.ts`), DANFE da NF-e (`danfe.ts`) e cupom da NFC-e (`danfeNfce.ts`), os dois montados do XML (`notaLida.ts`, com o desenho em `desenho.ts`), e storage privado (bucket `erp-fiscal`). |
| `nfe/nfeParser.ts` | Leitura de XML de NF-e (notas de compra). |
| `nfe/nfePayload.ts` | Montagem pura do pedido da NF-e/NFC-e a partir da venda e dos cadastros (emitente, destinatário, itens com NCM/CFOP/CST ou CSOSN, IBS/CBS no regime normal, frete, cobrança e pagamento), com a lista do que falta. |
| `nfe/productInvoiceRepository.ts` | Ciclo da NF-e de venda e da NF-e de devolução: prévia, rascunho (um por venda e ambiente: NF-e ou NFC-e, nunca as duas), emissão, consulta, cancelamento, carta de correção, exclusão do rascunho, `vendas.fiscal_status` e arquivos oficiais. |
| `nfe/emissorSefaz.ts`, `nfe/numeracao.ts`, `nfe/xmlNotas.ts`, `nfe/arquivosNota.ts` | Certificado e emitente para falar com a SEFAZ; próximo número por empresa, ambiente, modelo e série; XML guardados em `erp.notas_fiscais_xml`; e download do XML e do DANFE. |
| `nfe/fiscalRules.ts` | Regras fiscais (cenários), função pura: escolhe a regra mais específica do item e calcula ICMS-ST, IPI, DIFAL e PIS/COFINS da regra. Tem os modelos prontos da tela. |
| `nfe/fiscalRulesRepository.ts` | Cadastro das regras fiscais (`erp.regras_fiscais`): lista, cria, altera com versão e exclui. |
| `nfe/receivedInvoicesRepository.ts` | Notas recebidas (`erp.notas_recebidas`): lê a distribuição nacional pelo cursor (NSU), manifestação do destinatário e importação como compra. |
| `nfe/numberDisableRepository.ts` | Inutilização de numeração da NF-e/NFC-e na SEFAZ (faixa, protocolo, XML; pedido incerto pode ser repetido). |
| `fiscalDocumentsRepository.ts` | Todas as notas numa lista (filtros e resumo), pacote mensal do contador (zip com os XML oficiais + `notas.csv`; sem as notas de homologação; o XML que falta no armazenamento sai do banco ou do governo) e envio do PDF/XML por e-mail (Amazon SES, MIME com anexos). |
| `nfe/productInvoiceBatch.ts` | Emissão de NF-e/NFC-e em lote (até 50 vendas, uma por vez, chave derivada lote + venda). |
| `readiness.ts` | Situação fiscal (`fiscalSituation`: dados, forma de emissão e modo simulado/real em homologação/real em produção) e pendências para emitir (`fiscalReadiness`: o que bloqueia e o que conferir em empresa, emissão, serviços, produtos, clientes e venda). Base de `consultar_dados_fiscais` e `conferir_pendencias_fiscais`. |
| `accountantPackageLinks.ts` | Link assinado (15 min) do pacote do contador para o conector (`pacote_contador`), aberto em `/api/public/pacote-contador/<token>` sem sessão. |
| `settings.ts` | Dados fiscais da empresa (prestador do DPS e emitente da NF-e: inscrição estadual, série da NF-e e natureza de operação padrão). |
| `documentosOficiais.ts` | XML e PDF oficiais da nota real, guardados no bucket `erp-fiscal` com caminho pelo hash e registrados por `erp.registrar_documento_oficial`. O PDF é sempre gerado do XML autorizado; o cancelamento gera outro com a marca CANCELADA. |
| `certificados.ts` | Certificado digital A1: validação do .pfx, cifragem, storage e aviso de vencimento. |
| `integrationRepository.ts` | Registro das tentativas de envio, com idempotência. |

## Contrato de emissão

`../../shared/fiscalContracts.ts`: `FiscalProviderAdapter` (NFS-e: `emit`, `consult`, `cancel`) e `ProductInvoiceAdapter` (NF-e e NFC-e, em `productInvoices`). Nada do leiaute do governo sai do adapter. Em resultado desconhecido (timeout, erro de rede), **consulte antes de reenviar**; nunca reemita com outro número.

## Numeração

O ERP numera tudo. Na emissão, trava a série e usa o maior número já usado mais um, sem reinício anual. NFS-e: por empresa e série da DPS. NF-e e NFC-e: por empresa, ambiente, modelo e série, com número inicial nos dados fiscais para quem vem de outro sistema (`nfe/numeracao.ts`). Um índice único no banco impede número repetido.

## Certificado digital

O .pfx é validado no upload (senha, CNPJ igual ao da configuração fiscal e validade), cifrado com AES-256-GCM e guardado no bucket privado `erp-fiscal`. A senha também fica cifrada, no banco. A chave de cifragem vem de `ERP_FISCAL_CERT_KEY` (32 bytes em base64) e nunca vai para o banco. Sem essa variável, o upload responde que o armazenamento do certificado não está configurado.

## Consulta das notas paradas

O relógio de minuto (`plataforma/server/relogio.ts`, parte `notas_fiscais`) e a automação diária chamam `consultPendingFiscalNotes`: notas reais (NFS-e, NF-e e NFC-e) em "aguardando retorno" ou com evento pedido há mais de 10 minutos são conferidas no governo, e as NFC-e em contingência são enviadas. A condição é uma só, em `notasPendentes.ts`, para o relógio (que escolhe as empresas) e a consulta (que escolhe as notas). Cada minuto usa até 25 segundos; o que não couber fica para o seguinte.

## NF-e e NFC-e de produto

Saem de uma venda confirmada (o simulador não emite). Ações da venda › "Nota fiscal (NF-e)" mostra a prévia montada dos cadastros e o que falta. A nota é montada de novo a cada envio, com os cadastros atuais: corrigir o produto e emitir de novo já vale, com o mesmo número.

- A nota só é enviada no ambiente em que nasceu e com a empresa nele; rascunho de outro ambiente é recusado antes do envio. A nota de teste não conta para a venda em produção.
- Emissão em duas etapas (a NFS-e segue o mesmo desenho, com a DPS no lugar do XML): primeiro o número e o XML assinado são gravados; depois a nota vai à SEFAZ, fora da transação. Se a resposta se perder, a consulta pela chave resolve; se a SEFAZ não recebeu, o mesmo XML é reenviado.
- Autorizada na hora, com protocolo. Cancelamento até 24 horas (NF-e) ou 30 minutos (NFC-e). Carta de correção só na NF-e, até 20, em `resposta_provedor.correcoes`.
- Exigências de cada estado, contingência, prazos e códigos de recusa: [sefaz/README.md](sefaz/README.md).

## Devolução, inutilização e cancelamento da venda

- NF-e de devolução (`createReturnInvoice`, rota `/api/erp/notas-devolucao`): de uma devolução de venda (NF-e de entrada, finalidade 4, CFOP 1201/1202/1410/1411 conforme a venda) ou de uma compra devolvida ao fornecedor (NF-e de saída, CFOP 5202/5411). Cita a nota original e o item dela e vai sem pagamento (tipo 90). Depois de criada, usa as mesmas ações das outras NF-e (`/api/erp/notas-produto/[id]`). Não muda a situação fiscal da venda.
- Inutilização (`nfe/numberDisableRepository.ts`, tabela `erp.inutilizacoes_nfe`, rota `/api/erp/inutilizacoes-nfe`): faixa de até 1.000 números sem nota emitida; guarda protocolo e XML. Sem resposta fica "incerta" e o repetir (mesma chave) conclui; cStat 563 vale como concluída.
- Cancelar a venda com rascunho de NF-e/NFS-e: o rascunho (nunca enviado) é excluído junto; nota enviada continua bloqueando.

## Regras fiscais (cenários)

Tela em Configurações › Fiscal e certificado › Regras fiscais (`/api/erp/regras-fiscais`). Cada regra diz quando vale (operação: venda, devolução de venda
ou de compra; destino; UF; contribuinte; início do NCM; produto) e o que a NF-e leva (natureza, CFOP, CST/CSOSN, alíquota do
ICMS, ICMS-ST por MVA, DIFAL, IPI, PIS/COFINS, classificação do IBS/CBS, observação). Campo vazio = vem do cadastro do produto.

- Por item vale a regra mais específica: produto (1000) > NCM (10 por dígito) > UF (5) > destino e contribuinte (3 cada);
  no empate, a menor prioridade e depois a mais antiga. A prévia mostra a regra de cada item.
- ICMS-ST: base = (valor líquido + IPI) × (1 + MVA) × (1 − redução); valor = base × alíquota ST − ICMS próprio. Só com CST
  10/30/70/90 ou CSOSN 202/203/900 (o 201 ainda não é calculado). IPI e ST somam ao total da nota (aviso na prévia).
- DIFAL só para não contribuinte de outro estado; calculado com as alíquotas da regra. Sem regra, a prévia avisa (menos no Simples, no MEI, em item isento e em entrega no próprio estado): a SEFAZ recusa a falta (694). IPI não vai na NFC-e.
- Os modelos são pontos de partida: as alíquotas precisam ser conferidas com o contador.

## Notas recebidas (beta)

Compras › Notas recebidas (`/api/erp/notas-recebidas`). Buscar lê os lotes novos do serviço nacional de distribuição a partir do NSU guardado
em `erp.notas_recebidas_sincronizacoes` (a tela sincroniza sozinha se a última leitura passou de 1 hora, e a rotina diária do ERP busca as novas de cada empresa com a emissão ligada). Depois de ler tudo, a Receita exige uma hora até a próxima consulta: `aguardar_ate` guarda essa espera.
A SEFAZ entrega primeiro o resumo: a ciência (210210) ou a confirmação (210200) libera o XML completo, que é importado
pela importação de NF-e de entrada (cria fornecedor, compra e contas a pagar). Desconhecimento (210220) e operação não
realizada (210240, com justificativa) bloqueiam a importação. Manifestação sem resposta fica "incerta" e pode ser repetida.

## Todas as notas, lote, e-mail e contador

Menu Notas fiscais, abas Todas, Serviço (NFS-e), Produto (NF-e), Consumidor (NFC-e) e Recebidas (`/api/erp/documentos-fiscais`): NFS-e, NF-e, NFC-e, devoluções e notas de compra do mês,
com filtros, resumo, arquivos e envio por e-mail. "Emitir NF-e em lote" (`/api/erp/notas-produto/lote`) cria e emite as
notas das vendas escolhidas; repetir o lote com a mesma chave não emite duas vezes. Uma venda cuja nota foi recusada
volta para a lista e é reenviada (a mesma nota, com os cadastros atuais) no lote repetido ou num lote novo. "Pacote do contador"
(`/api/erp/documentos-fiscais/pacote-contador?mes=AAAA-MM`) baixa o zip do mês. O e-mail precisa do SES ligado
(`INBOX_SES_*`) e do remetente verificado em `ERP_FISCAL_EMAIL_FROM`; nota simulada não é enviada. Na API v1 e no
conector: `listar_notas_fiscais` e `obter_nota_produto` (leitura); lote, e-mail e pacote só pela API v1.
Emissão automática ao confirmar a venda não existe: a emissão real fica sempre num clique (tela ou lote).

## IBS e CBS (reforma tributária)

- Tabela oficial de CST e classificação (`cClassTrib`) em `shared/ibsCbsClassificacoes.ts` (Calculadora da Receita e IT 2025.002), lida por `shared/ibsCbs.ts`. Cadastros e dados fiscais só aceitam códigos dessa tabela; o CST são os 3 primeiros dígitos da classificação. Para atualizar, gere o arquivo de novo com a versão nova da tabela.
- Classificação padrão da empresa (dados fiscais) vale para produtos e serviços sem a sua, na NF-e e na NFS-e.
- Alíquotas (`ibsCbsRates`): até 28/02/2027 CBS 0,9% e IBS 0,1% (teste, sem somar ao total da nota); de 01/03/2027 a 2028 IBS 0,05% + 0,05%, com CBS 10,4% em 2027 e informada pela empresa em 2028; depois, as três informadas. Nada é inventado: sem alíquota a prévia diz o que falta.
- Simples (CRT 1 e 2): obrigatório na NF-e a partir de 01/03/2027 (`COBRANCA_IBSCBS_DESDE`; antes vai se a empresa já configurou). Cada item leva `codigoAtividadeSimples` (produto ou padrão da empresa) e `tributacaoSimples` com os percentuais do IBS e da CBS dentro do Simples; no excesso de sublimite a CBS é 0 e não vai o IBS do Simples; quem optou pelo regime regular manda `tipoRegimeIbsCbs: "1"`. MEI nunca leva esses campos.

## NFS-e pela API do governo

A NFS-e real sai sempre pela API do governo (Sefin Nacional), sem custo. `nfse/rotaEmissao.ts` confere se a empresa pode emitir; quando algo impede, a emissão é recusada com o motivo.

Regra completa, API, leiaute, certificado, municípios e incidentes: [governo/README.md](governo/README.md).

## Testes do fiscal

- `erp:fiscal-sefaz-smoke` (XML validado no XSD oficial, impostos, assinatura, eventos e conversa com a SEFAZ falsa), `erp:fiscal-nfe-smoke` e `erp:fiscal-nfe-fluxo` (PGlite + SEFAZ falsa): montagem da NF-e, regras, devolução, inutilização,
  notas recebidas, lote (inclusive com recusa no meio), e-mail e pacote do contador com NFS-e real e notas de compra.
- `erp:api-http-smoke`: permissões por perfil (vendedor não altera regra fiscal; sem compras não vê notas recebidas),
  isolamento entre empresas, API v1 (`/notas-fiscais`, pacote, NF-e) e as ferramentas do conector.
- `erp:fiscal-governo-smoke` (XML validado no XSD 1.02, assinatura, quem pode emitir) e `erp:fiscal-governo-fluxo` (PGlite + governo falso): ver [governo/README.md](governo/README.md#testes).
- `erp:fiscal-telas-novas`, `erp:fiscal-governo-tela` e `erp:telas-ui` (Chromium): as telas reais; rodam no CI (job "telas").
