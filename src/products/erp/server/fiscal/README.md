# Fiscal

Notas fiscais do ERP. A regra central: **o ERP guarda tudo o que importa.** Configuração fiscal, certificado digital, credencial do provedor (cifrada), número, chave, XML e PDF ficam no nosso banco e storage. Trocar de provedor é escrever um adapter novo em `providers/`.

Há dois tipos de provedor. No simulador, o ERP monta, numera e "autoriza" o DPS (sem validade fiscal). Num provedor real que numera por conta própria (`numbersDocuments`, ex.: Notaas), o ERP manda o DPS validado e guarda o que volta: o número oficial, a chave, o XML e o PDF.

## Pastas

| Caminho | O que tem |
|---|---|
| `providers/registry.ts` | Provedores disponíveis, pelo valor da coluna `provedor`. `getFiscalProvider(id)` devolve o adapter. |
| `providers/notaas.ts` | Notaas (real): converte o DPS no JSON da Notaas, emite com `Idempotency-Key`, consulta, cancela, valida sem emitir (`dryRun`), baixa XML/PDF, confere o aviso (`X-Notaas-Signature`) e cadastra o aviso na conta. |
| `providers/notaasNfe.ts` | NF-e e NFC-e na Notaas (`productInvoices` do adapter): emite (`/nfe/emitir` com `Idempotency-Key`), valida sem emitir, consulta, cancela, carta de correção, baixa DANFE e XML (autorizado, cancelamento e carta) e traduz os avisos `nfe.*`/`nfce.*`. |
| `providers/governoNacional.ts` | NFS-e direto na API do governo (Sefin Nacional), sem custo por nota: DPS assinada com o A1 da empresa, mTLS, emissão síncrona, cancelamento por evento. O governo só entrega o XML: o DANFSe é gerado pelo ERP (`rendersDanfseFromXml`). Ver [governo/README.md](governo/README.md). |
| `governo/` | Leiaute, assinatura, cliente HTTP, eventos, municípios, leitor do XML autorizado (`nfseXml.ts`, com a tabela de municípios do IBGE em `municipiosIbge.ts`) e configuração da rota do governo. Tudo documentado em [governo/README.md](governo/README.md). |
| `nfse/rotaEmissao.ts` | Rota de cada NFS-e (governo ou provedor), com o motivo, e a chave geral `ERP_NFSE_GOVERNO_ATIVO`. |
| `providers/simuladorLocal.ts` | Provedor simulado (`simulador_local`): mesmo contrato de um provedor real, sem rede e sem validade fiscal. |
| `nfse/serviceInvoiceRepository.ts` | Ciclo da NFS-e: rascunho, edição, emissão, consulta, cancelamento, retenções, XML e PDF. Fala com o provedor só pelo adapter. |
| `nfse/dps.ts` | Montagem e validação do DPS no padrão NFS-e Nacional (com o grupo IBS/CBS da reforma tributária quando o serviço tem CST e classificação) e chave de acesso. |
| `nfse/serviceInvoiceLinks.ts` | Links públicos da nota. |
| `nfse/providerReturns.ts` | Retornos de provedores reais (webhook ou consulta), de NFS-e, NF-e e NFC-e: grava uma vez, aplica na nota que aguarda (cada tipo com a sua regra) e consulta as notas paradas há mais de 10 minutos. Nunca reemite. |
| `pdf/` | PDF demonstrativo da NFS-e simulada (`serviceInvoicePdf.ts`), DANFSe oficial da NFS-e Nacional no leiaute da NT 008 (`danfse.ts`, com o logotipo em `logoNfse.ts`) e storage privado dos PDFs (bucket `erp-fiscal`). |
| `nfe/nfeParser.ts` | Leitura de XML de NF-e (notas de compra). |
| `nfe/nfePayload.ts` | Montagem pura do pedido da NF-e/NFC-e a partir da venda e dos cadastros (emitente, destinatário, itens com NCM/CFOP/CST ou CSOSN, IBS/CBS no regime normal, frete, cobrança e pagamento), com a lista do que falta. |
| `nfe/productInvoiceRepository.ts` | Ciclo da NF-e de venda e da NF-e de devolução: prévia, rascunho (um por venda e modelo), emissão, consulta, cancelamento, carta de correção, exclusão do rascunho, `vendas.fiscal_status` e arquivos oficiais. |
| `nfe/fiscalRules.ts` | Regras fiscais (cenários), função pura: escolhe a regra mais específica do item e calcula ICMS-ST, IPI, DIFAL e PIS/COFINS da regra. Tem os modelos prontos da tela. |
| `nfe/fiscalRulesRepository.ts` | Cadastro das regras fiscais (`erp.regras_fiscais`): lista, cria, altera com versão e exclui. |
| `nfe/receivedInvoicesRepository.ts` | Notas recebidas (`erp.notas_recebidas`): sincroniza pelo cursor do provedor, manifestação do destinatário e importação como compra. |
| `nfe/numberDisableRepository.ts` | Inutilização de numeração da NF-e/NFC-e pelo provedor (faixa, protocolo, XML; pedido incerto pode ser repetido). |
| `fiscalDocumentsRepository.ts` | Todas as notas numa lista (filtros e resumo), pacote mensal do contador (zip com os XML oficiais + `notas.csv`) e envio do PDF/XML por e-mail (Amazon SES, MIME com anexos). |
| `nfe/productInvoiceBatch.ts` | Emissão de NF-e/NFC-e em lote (até 50 vendas, uma por vez, chave derivada lote + venda). |
| `readiness.ts` | Situação fiscal (`fiscalSituation`: dados, provedor sem segredos e modo simulado/real em homologação/real em produção) e pendências para emitir (`fiscalReadiness`: o que bloqueia e o que conferir em empresa, provedor, serviços, produtos, clientes e venda). Base de `consultar_dados_fiscais` e `conferir_pendencias_fiscais`. |
| `accountantPackageLinks.ts` | Link assinado (15 min) do pacote do contador para o conector (`pacote_contador`), aberto em `/api/public/pacote-contador/<token>` sem sessão. |
| `settings.ts` | Dados fiscais da empresa (prestador do DPS e emitente da NF-e: inscrição estadual, série da NF-e e natureza de operação padrão). |
| `notaasConta.ts` | Notaas pela conta do Otto (`NOTAAS_ORG_TOKEN`, token de organização `ntaas_org_`): ao ligar a emissão real, cria o projeto da empresa (um CNPJ), envia o certificado A1 que ela subiu, gera a chave do projeto e cadastra o aviso. O cliente não cola chave. Muda o ambiente do projeto junto com o da empresa e reenvia o certificado quando ele muda. |
| `credenciais.ts` | Chave da empresa no provedor e segredo do aviso, cifrados com `ERP_FISCAL_CERT_KEY`. Ao salvar, cadastra o aviso no provedor (só quem gerencia configurações). |
| `documentosOficiais.ts` | XML e PDF oficiais da nota real: baixados do provedor (ou, na API do governo, o DANFSe gerado do XML autorizado, outro com a marca CANCELADA depois do cancelamento), guardados no bucket `erp-fiscal` com caminho pelo hash e registrados por `erp.registrar_documento_oficial`. |
| `certificados.ts` | Certificado digital A1: validação do .pfx, cifragem, storage e aviso de vencimento. |
| `integrationRepository.ts` | Registro de tentativas enviadas e de retornos recebidos dos provedores, com idempotência e deduplicação. |
| `webhooks.ts` | Notificações dos provedores em `POST /api/public/fiscal/webhooks/<provedor>/<empresa>`: o adapter confere a assinatura; só então o retorno é gravado e aplicado. |

## Contrato do provedor

O contrato fica em `../../shared/fiscalContracts.ts` (`FiscalProviderAdapter`): `emit`, `consult`, `cancel` e, quando o provedor notifica, `verifyWebhook`. Nada específico do provedor (nomes de campo, status, IDs) sai do adapter.

Para integrar um provedor real:

1. Crie `providers/<provedor>.ts` implementando `FiscalProviderAdapter`, com `simulated:false`.
2. Registre em `providers/registry.ts`.
3. Credenciais ficam em variáveis de ambiente do servidor; nunca em requests, logs ou tentativas gravadas.
4. Em resultado desconhecido (timeout, erro de rede), **consulte antes de reenviar**. Nunca reemita com outro número de DPS.

## Numeração do DPS

No provedor que numera (Notaas), o número só existe depois da autorização e vem dele; a nota guarda `integracao_snapshot.numeracao='provedor'` e o id do provedor (`provedor_documento_id`), que não muda depois de gravado (exceto em nota recusada, que ganha id novo ao ser reenviada).

No simulador, o número do DPS é sequencial por empresa e série, sem reinício anual: na emissão, o ERP trava a série (`pg_advisory_xact_lock`) e usa o maior número já usado mais um. Um índice único no banco impede número repetido na mesma série.

## Certificado digital

O .pfx é validado no upload (senha, CNPJ igual ao da configuração fiscal e validade), cifrado com AES-256-GCM e guardado no bucket privado `erp-fiscal`. A senha também fica cifrada, no banco. A chave de cifragem vem de `ERP_FISCAL_CERT_KEY` (32 bytes em base64) e nunca vai para o banco. Sem essa variável, o upload responde que o armazenamento do certificado não está configurado.

## Notaas pela conta do Otto

Com `NOTAAS_ORG_TOKEN` configurado no servidor, a empresa não cria conta nem chave na Notaas. No passo 3 ela escolhe Notaas e o ambiente; o Otto:

1. cria o projeto dela na organização do Otto (`POST /org/projects`: CNPJ, razão social, regime — MEI é `"2"` —, município IBGE, endereço e ambiente; 409 reaproveita o projeto do mesmo CNPJ) ou atualiza os dados e o ambiente (`PATCH`);
2. envia o certificado A1 do passo 2 (`POST /org/projects/{id}/certificate`, multipart), só se a impressão digital mudou;
3. gera a chave do projeto (`POST /org/projects/{id}/api-keys`) e guarda cifrada como qualquer chave, cadastrando o aviso.

Na Notaas quem emite é o projeto da chave, por isso cada empresa tem a sua. Sem o token, a tela volta a pedir a chave da empresa. O plano Free da Notaas proíbe emitir para terceiros: use Developer, SaaS Pro ou Enterprise. Teste: `erp:fiscal-notaas-conta`.

## Retornos e consulta

Envio incerto (rede caiu, sem id do provedor): a nota fica "aguardando" com `envio_incerto`; a consulta reenvia exatamente o mesmo pedido com a mesma `Idempotency-Key`, e o provedor devolve a nota original. Cancelamento é assíncrono: a nota segue emitida com `resposta_provedor.cancelamento.pendente` até a prefeitura confirmar; o estorno das retenções só acontece na confirmação.


Toda resposta assíncrona do provedor passa pela caixa de entrada `erp.notas_fiscais_retornos` (deduplicada) e só então é aplicada à nota. Se o aviso falhar, o relógio de minuto (`plataforma/server/relogio.ts`, parte `notas_fiscais`) consulta no provedor as notas reais paradas em "aguardando retorno" ou com cancelamento pedido há mais de 10 minutos (a automação diária também consulta). Essa consulta só roda quando existe um provedor real registrado.

## NF-e e NFC-e de produto

Saem de uma venda confirmada, sempre por um provedor real (o simulador não emite NF-e). Ações da venda › "Nota fiscal (NF-e)" mostra a prévia montada dos cadastros e o que falta (NCM, CFOP, CSOSN/CST do produto; endereço com código IBGE do cliente; IE do emitente). A nota é montada de novo a cada envio, com os cadastros atuais: corrigir o produto e emitir de novo já vale. Cada tentativa tem a sua `Idempotency-Key` (dados + versão da nota); envio sem resposta é refeito pela consulta com a chave gravada.

- Número, série, chave e protocolo vêm da autorização (número e série também saem da chave de acesso).
- Cancelamento é assíncrono como na NFS-e. Carta de correção (só NF-e, até 20) fica em `resposta_provedor.correcoes`.
- DANFE, XML autorizado e XML dos eventos (cancelamento e cada carta) ficam no bucket `erp-fiscal`.
- Na Notaas: certificado A1 enviado no painel e, para NFC-e, o CSC. O aviso precisa dos eventos `nfe.*` e `nfce.*`: salvar a chave de novo nos dados fiscais recadastra o aviso.

## Devolução, inutilização e cancelamento da venda

- NF-e de devolução (`createReturnInvoice`, rota `/api/erp/notas-devolucao`): de uma devolução de venda (NF-e de entrada, finalidade 4, CFOP 1201/1202/1410/1411 conforme a venda) ou de uma compra devolvida ao fornecedor (NF-e de saída, CFOP 5202/5411). Cita a nota original (`nfesReferenciadas` e `nfeReferenciada` por item, com o número do item da nota original) e vai sem pagamento (tipo 90). Depois de criada, usa as mesmas ações das outras NF-e (`/api/erp/notas-produto/[id]`). Não muda a situação fiscal da venda.
- Inutilização (`nfe/numberDisableRepository.ts`, tabela `erp.inutilizacoes_nfe`, rota `/api/erp/inutilizacoes-nfe`): faixa de até 1.000 números sem nota emitida; guarda protocolo e XML. Sem resposta fica "incerta" e o repetir (mesma chave) conclui; cStat 563 vale como concluída.
- Cancelar a venda com rascunho de NF-e/NFS-e: o rascunho (nunca enviado) é excluído junto; nota enviada continua bloqueando.

## Regras fiscais (cenários)

Tela em Configurações › Fiscal e certificado › Regras fiscais (`/api/erp/regras-fiscais`). Cada regra diz quando vale (operação: venda, devolução de venda
ou de compra; destino; UF; contribuinte; início do NCM; produto) e o que a NF-e leva (natureza, CFOP, CST/CSOSN, alíquota do
ICMS, ICMS-ST por MVA, DIFAL, IPI, PIS/COFINS, classificação do IBS/CBS, observação). Campo vazio = vem do cadastro do produto.

- Por item vale a regra mais específica: produto (1000) > NCM (10 por dígito) > UF (5) > destino e contribuinte (3 cada);
  no empate, a menor prioridade e depois a mais antiga. A prévia mostra a regra de cada item.
- ICMS-ST: base = (valor líquido + IPI) × (1 + MVA) × (1 − redução); valor = base × alíquota ST − ICMS próprio. Só com CST
  10/30/70/90 ou CSOSN 201/202/203/900. IPI e ST somam ao total da nota (aviso na prévia).
- DIFAL só para não contribuinte de outro estado; o provedor calcula com as alíquotas da regra. IPI não vai na NFC-e.
- Os modelos são pontos de partida: as alíquotas precisam ser conferidas com o contador.

## Notas recebidas (beta)

Compras › Notas recebidas (`/api/erp/notas-recebidas`). Sincronizar lê até 10 páginas novas a partir do cursor guardado
em `erp.notas_recebidas_sincronizacoes` (a tela sincroniza sozinha se a última leitura passou de 1 hora, e a rotina diária do ERP busca as novas de cada empresa com provedor real).
A SEFAZ entrega primeiro o resumo: a ciência (210210) ou a confirmação (210200) libera o XML completo, que é importado
pela importação de NF-e de entrada (cria fornecedor, compra e contas a pagar). Desconhecimento (210220) e operação não
realizada (210240, com justificativa) bloqueiam a importação. Manifestação sem resposta fica "incerta" e pode ser repetida.

## Todas as notas, lote, e-mail e contador

Tela Configurações › Contabilidade › Todas as notas (e Produtos › Notas fiscais de produto, só NF-e e NFC-e emitidas) (`/api/erp/documentos-fiscais`): NFS-e, NF-e, NFC-e, devoluções e notas de compra do mês,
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
- Alíquotas (`ibsCbsRates`): 2026 CBS 0,9% e IBS 0,1% sozinhas; 2027–2028 IBS 0,05% + 0,05% e a CBS do ano informada pela empresa; depois, as três informadas. Nada é inventado: sem alíquota a prévia diz o que falta.
- Simples (CRT 1 e 2): obrigatório na NF-e a partir de 01/01/2027 (antes vai se a empresa já configurou). Cada item leva `codigoAtividadeSimples` (produto ou padrão da empresa) e `tributacaoSimples` com os percentuais do IBS e da CBS dentro do Simples; no excesso de sublimite a CBS é 0 e não vai o IBS do Simples; quem optou pelo regime regular manda `tipoRegimeIbsCbs: "1"`. MEI nunca leva esses campos.

## NFS-e pela API do governo

Sempre que dá, a NFS-e sai de graça pela API do governo (Sefin Nacional). Senão, sai pela Notaas. NF-e e NFC-e continuam sempre na Notaas.

- A rota de cada nota é decidida por `nfse/rotaEmissao.ts` e gravada com o motivo em `integracao_snapshot.rota`.
- Nota já aceita nunca troca de provedor.
- Se o governo estiver fora do ar, a nota fica aguardando e é consultada pela DPS. Nunca vai para a Notaas.

Regra completa, API, leiaute, certificado, municípios e incidentes: [governo/README.md](governo/README.md).

## Testes do fiscal

- `erp:fiscal-nfe-smoke` e `erp:fiscal-nfe-fluxo` (PGlite + Notaas falsa): montagem da NF-e, regras, devolução, inutilização,
  notas recebidas, lote (inclusive com recusa no meio), e-mail e pacote do contador com NFS-e real e notas de compra.
- `erp:api-http-smoke`: permissões por perfil (vendedor não altera regra fiscal; sem compras não vê notas recebidas),
  isolamento entre empresas, API v1 (`/notas-fiscais`, pacote, NF-e) e as ferramentas do conector.
- `erp:fiscal-governo-smoke` (XML validado no XSD 1.02, assinatura, rota) e `erp:fiscal-governo-fluxo` (PGlite + governo falso): ver [governo/README.md](governo/README.md#testes).
- `erp:fiscal-telas-novas`, `erp:fiscal-notaas-tela` e `erp:telas-ui` (Chromium): as telas reais; rodam no CI (job "telas").
