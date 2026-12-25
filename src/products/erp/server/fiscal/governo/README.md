# NFS-e pela API do governo (Sefin Nacional)

A NFS-e sai **de graça pela API do governo** sempre que possível. Quando não dá, sai pelo provedor da empresa (Notaas). NF-e e NFC-e continuam sempre na Notaas.

Este README é o mapa para mudar qualquer coisa aqui. Leia a seção da parte que vai mexer antes de mexer.

## Sumário

1. [Visão geral](#visão-geral)
2. [Regra da rota](#regra-da-rota)
3. [Caminho de uma nota](#caminho-de-uma-nota)
4. [Arquivos](#arquivos)
5. [Referência da API](#referência-da-api)
6. [Regras do leiaute](#regras-do-leiaute)
7. [Atualizar o leiaute (XSD) ou as regras](#atualizar-o-leiaute-xsd-ou-as-regras)
8. [Certificado](#certificado)
9. [Municípios](#municípios)
10. [Numeração](#numeração)
11. [Ligar para uma empresa](#ligar-para-uma-empresa)
12. [Incidentes](#incidentes)
13. [Testes](#testes)
14. [Fora do escopo](#fora-do-escopo)
15. [Histórico de mudanças](#histórico-de-mudanças)

## Visão geral

O Sistema Nacional NFS-e tem dois serviços, os dois com autenticação mútua (mTLS) pelo certificado A1 da empresa:

- A **Sefin Nacional** recebe a DPS assinada e devolve a NFS-e na hora (síncrono). Também registra eventos, como o cancelamento.
- O **ADN** (Ambiente de Dados Nacional) devolve a parametrização dos municípios. A API do DANFSe no ADN foi suspensa em 03/08/2026 (NT 008): o PDF é gerado pelo ERP (veja "DANFSe").

Só emite pela Sefin quem é de município que **usa o Emissor Nacional**. Município com sistema próprio, como São Paulo, só compartilha as notas com o ADN. Para essas empresas a nota vai pela Notaas. A Notaas, nos municípios do Emissor Nacional, usa essa mesma API por trás.

Peças:

- `provider` `governo_nacional` (`../providers/governoNacional.ts`): mesmo contrato dos outros provedores.
- Rota por nota (`../nfse/rotaEmissao.ts`).
- Esta pasta: leiaute, assinatura, HTTP, eventos, municípios e a configuração da tela.

## Regra da rota

A rota é decidida pela função pura `decidirRota` (`../nfse/rotaEmissao.ts`), testada caso a caso em `tests/erp/fiscal-governo-smoke.ts`.

Na criação da nota, a rota é lida das condições abaixo e gravada em `integracao_snapshot.rota` (`destino`, `motivo`, `decidida_em`). Antes do envio ela é conferida de novo (`confirmRoute`). Se mudou, a nota troca de provedor e ganha o evento `rota_alterada`.

Uma nota que já foi aceita (tem `provedor_documento_id`), ou que tem envio incerto, nunca troca de rota. Ela fica no provedor em que nasceu para consultar, cancelar e baixar.

Há dois jeitos de uma empresa chegar ao governo:

- **Provedor "API do governo"** (`provedor = 'governo_nacional'`, escolhido no passo 3 da tela). É o padrão sugerido: a empresa não precisa de conta na Notaas. A NFS-e sai sempre pelo governo e nunca cai na Notaas. Quando algo impede (condições 3, 4, 6 a 10), a emissão fica **bloqueada** com o motivo. `nfse_rota` é ignorada. NF-e e NFC-e de produto não saem por aqui: pedem a Notaas.
- **Provedor Notaas com `nfse_rota` automática**: a nota vai ao governo quando tudo está pronto e, senão, pela Notaas.

MEI e ME/EPP do Simples (`mei`, `simples_nacional`, `simples_nacional_excesso`) emitem pelo Emissor Nacional em qualquer município, com ou sem sistema próprio da prefeitura (Resolução CGSN 169/2022 para o MEI; Resolução CGSN 191/2026 para o Simples, desde 1º/11/2026). Para esses regimes, as condições 6 a 8 não se aplicam e o município nem é consultado no ADN.

A rota é avaliada nesta ordem. A primeira condição que valer decide:

| # | Condição | Resultado |
|---|---|---|
| 1 | Empresa no simulador | simulada (nada muda) |
| 2 | `nfse_rota = 'provedor'` (não vale com o provedor "API do governo") | provedor |
| 3 | `ERP_NFSE_GOVERNO_ATIVO=0` (chave geral) | provedor |
| 4 | Sem certificado A1, certificado vencido ou de outro CNPJ | provedor |
| 5 | `nfse_rota = 'governo'` (forçada), com a Notaas como provedor | governo |
| 6 | Município não verificado (não vale para MEI e Simples) | provedor |
| 7 | Município fora do Emissor Nacional (não vale para MEI e Simples) | provedor |
| 8 | Regime fora de `regimes_permitidos` (ajuste manual; não vale para MEI e Simples) | provedor |
| 9 | Sem percentual aproximado de tributos (não vale para MEI) | provedor |
| 10 | Em produção, sem nenhuma NFS-e autorizada pelo governo em homologação | provedor |
| 11 | Senão | **governo** |

Com a rota forçada no governo (`'governo'`), as condições 3 e 4 bloqueiam a emissão com o motivo, em vez de mandar para o provedor. Com o provedor "API do governo", todas as condições de 3 a 10 bloqueiam.

Exemplos:

- **MEI em Jaboatão dos Guararapes, provedor "API do governo", homologação:** governo, mesmo com sistema próprio na prefeitura.
- **MEI com provedor "API do governo" e certificado vencido:** bloqueada, com o motivo e a sugestão de ligar a Notaas.
- **Simples, Recife, certificado ok, já testou em homologação:** governo.
- **Lucro presumido, São Paulo (sistema próprio):** provedor, com o motivo "O município da empresa não emite pelo Emissor Nacional (tem sistema próprio)".
- **Certificado venceu ontem:** provedor, com o motivo "O certificado digital da empresa venceu".
- **Empresa acabou de ligar a produção e nunca emitiu pelo governo:** provedor, até a primeira nota autorizada pelo governo em homologação. Para isso, volte a homologação, emita uma nota e troque para produção.
- **Governo fora do ar:** não muda a rota. A nota fica aguardando (veja [Incidentes](#incidentes)).

Ativação gradual:

- Empresa nova nasce em `automatico`, que é o default da coluna.
- As que já existiam na migração ficaram em `provedor`. A tela mostra o aviso "Sua empresa pode emitir de graça…" com o botão "Usar a rota automática".
- Depois do piloto, troque o default com uma migração (`UPDATE ... SET nfse_rota='automatico' WHERE nfse_rota='provedor'`), depois de avisar os clientes.

## Caminho de uma nota

1. **Criar** (`createServiceInvoice`): com a empresa em provedor real, `rotaDaEmpresa` decide a rota. Com governo, a nota nasce com `provedor='governo_nacional'` e `integracao_snapshot.numeracao='erp'`.
2. **Emitir** (`realAction`):
   - `confirmRoute`.
   - `prepareDps`: série do governo, número sequencial com trava e as regras do governo via `montarXmlDps`. O que o governo recusaria vira erro 422 antes do envio.
   - `credentialFor` abre o certificado em memória, na mesma transação.
3. **No adapter** (`emit`):
   - `GET /dps/{id}` (o id só com os 42 dígitos, sem o prefixo "DPS"): se a DPS já virou nota, devolve a nota sem reenviar. A nota achada é conferida (competência, valor, código de tributação e tomador): se for de outro sistema que usou o mesmo número, nada é enviado e a nota falha com `DPS_NUMERO_EM_USO`; a próxima emissão dessa nota usa o próximo número livre da série.
   - `POST /nfse` com a DPS assinada, em gzip+base64.
   - Resultado `emitida`: grava número e chave (`provedor_documento_id` = chave de 50 dígitos).
   - Resultado `falha`: grava os erros do governo.
   - Sem resposta: `resultado_desconhecido`, que deixa a nota aguardando com envio incerto.
4. **Arquivos oficiais** (`fetchOfficialDocuments`):
   - XML por `GET /nfse/{chave}`.
   - PDF (DANFSe) gerado pelo ERP a partir do XML guardado (`../pdf/danfse.ts`). Não chama o governo nem precisa do certificado. Onde não dá para gravar (consulta só de leitura), o PDF é montado na hora do XML guardado: o mesmo XML dá o mesmo DANFSe.
   - Os dois ficam guardados no bucket `erp-fiscal`, como os da Notaas. Depois do cancelamento, sai outro DANFSe (`NFSe-<n>-cancelada.pdf`) com a marca CANCELADA; o primeiro continua guardado.
5. **Consultar** (botão ou consulta automática a cada minuto para notas paradas há mais de 10 min):
   - Envio incerto: refaz o `emit`, e o passo 3 acha a nota pela DPS.
   - Pedido de cancelamento pendente: confere `GET /nfse/{chave}/eventos/101101/1`.
6. **Cancelar**: `POST /nfse/{chave}/eventos` com o pedido 101101 assinado. A resposta é síncrona e o estorno das retenções acontece na hora.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `xmlDps.ts` | Monta o XML da DPS 1.02 a partir do DPS do ERP (`nfse/dps.ts`), aplicando as regras do governo. Devolve `{xml, id, problemas}`. |
| `assinatura.ts` | Abre o .pfx (node-forge), assina XMLDSig (xml-crypto) e confere assinatura. |
| `cliente.ts` | HTTP com mTLS, endereços por ambiente, gzip/base64, leitura de erros e alertas. |
| `eventos.ts` | Pedido de cancelamento (101101), CNPJ da chave, leitura do XML da NFS-e. |
| `nfseXml.ts` | Leitor do XML autorizado para o DANFSe: devolve os campos já formatados (documentos, datas, valores, descrições das opções do XSD). Lê só o XML, nada do cadastro. |
| `municipiosIbge.ts` | Código IBGE → nome e UF dos 5.571 municípios (lista do IBGE, gerada), para o DANFSe mostrar o nome que o XML às vezes não traz. |
| `../pdf/danfse.ts` | DANFSe v2.0 no leiaute da NT 008, uma página A4, com logotipo (`../pdf/logoNfse.ts`) e QR Code da consulta pública. |
| `municipios.ts` | Adesão do município (ADN, cache de 24 h em `erp.nfse_municipios`). |
| `configuracao.ts` | Tela "NFS-e pela API do governo": ler e salvar rota, séries, IM, percentual; situação e notas do mês. |
| `esquemas/` | XSD oficiais 1.02. São usados pelos testes (xmllint), não em produção. |
| `../providers/governoNacional.ts` | Adapter (emit, consult, cancel, download, validate). |
| `../nfse/rotaEmissao.ts` | Regra da rota e a chave geral. |

Banco: migração `supabase/migrations/20261214100000_erp_nfse_governo.sql`.

- Colunas em `erp.configuracoes_fiscais`:
  - `nfse_rota`, `serie_dps_governo`, `serie_dps_governo_teste`, `governo_informar_im` e `percentual_tributos_aproximado`.
- Tabela `erp.nfse_municipios`.
- Trigger de integridade: aceita `provedor='governo_nacional'` em NFS-e de empresa com provedor real.

Rota HTTP: `GET|PUT /api/erp/notas-servico/configuracao/governo`.

Tela: `frontend/modules/vendas/GovernmentRouteSection.tsx` (dentro de Dados fiscais).

## Referência da API

Documentos oficiais em <https://www.gov.br/nfse>, Biblioteca → Documentação técnica. A versão usada aqui é a de dezembro de 2026:

- Manual do contribuinte, Emissor Público API, v1.0 (2025-03-17).
- Manual do contribuinte, API ADN, v1.1 (2026-11-03).
- Esquemas XSD v1.02 (2026-12-08).
- Anexo I, leiaute e regras da DPS/NFS-e, v1.02 (2026-12-10).
- Anexo II, eventos, v1.02 (2026-12-08).

O Swagger fica atrás do mTLS e responde 403 sem certificado.

| Ambiente | Sefin | ADN |
|---|---|---|
| Produção | `https://sefin.nfse.gov.br/SefinNacional` | `https://adn.nfse.gov.br` |
| Homologação ("produção restrita") | `https://sefin.producaorestrita.nfse.gov.br/SefinNacional` | `https://adn.producaorestrita.nfse.gov.br` |

| Chamada | Corpo / resposta |
|---|---|
| `POST /nfse` (Sefin) | `{dpsXmlGZipB64}` → 201 `{chaveAcesso, idDps, nfseXmlGZipB64, alertas[]}`; 400 `{erros:[{Codigo,Descricao,Complemento}]}` |
| `GET /dps/{id}` (Sefin) | id com os 42 dígitos, sem "DPS" (com o prefixo: 400, E2400). 200 `{chaveAcesso}`; 404 se a DPS não virou nota |
| `GET /nfse/{chave}` (Sefin) | 200 `{nfseXmlGZipB64}` |
| `POST /nfse/{chave}/eventos` (Sefin) | `{pedidoRegistroEventoXmlGZipB64}` → 201 `{eventoXmlGZipB64}` |
| `GET /nfse/{chave}/eventos/{tipo}/{seq}` (Sefin) | 200 se o evento existe |
| `GET /danfse/{chave}` (ADN) | Suspensa desde 03/08/2026 (NT 008). Não é chamada. |
| `GET /parametrizacao/{cMun}/convenio` (ADN) | `{parametrosConvenio:{aderenteAmbienteNacional, aderenteEmissorNacional, ...}}`; 404 sem convênio |

Erros e alertas podem vir com chaves em maiúscula ou minúscula. `errosGoverno` aceita as duas.

## DANFSe (NT 008/2026)

Desde 03/08/2026 o governo não gera o DANFSe para quem emite pela API: cada emissor monta o seu a partir do XML autorizado, no modelo do Anexo I da NT 008 v1.02 (SE/CGNFS-e). O nosso segue estas regras:

- Uma página A4 em retrato. Cabeçalho com o logotipo da NFS-e, "DANFSe v2.0 / Documento Auxiliar da NFS-e", município emissor, ambiente gerador e tipo de ambiente.
- Homologação (`tpAmb` 2): "NFS-e SEM VALIDADE JURÍDICA" em vermelho no cabeçalho.
- Só imprime o que está no XML. Campo vazio sai como "-". Os nomes dos municípios vêm do XML ou da tabela do IBGE pelo código do XML.
- QR Code para `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=<chave>`.
- Blocos e mensagens fixas da NT: destinatário igual ao tomador, intermediário não identificado, operação não sujeita ao ISSQN; linhas opcionais do ISSQN só com dado; PIS/COFINS próprios só para competência até 2026.
- Descrição do serviço e informações complementares ocupam o espaço que sobra e são cortadas com "..." se não couberem. A linha dos totais aproximados (Lei 12.741/2012) nunca é cortada.
- Sem canhoto (opcional na NT).
- Nota cancelada ou substituída: marca d'água diagonal CANCELADA / SUBSTITUÍDA.

## Regras do leiaute

Regras do Anexo I que o `xmlDps.ts` aplica para o prestador emitente (`tpEmit = 1`). O código de rejeição do governo vai entre parênteses.

- **Prestador**:
  - Não informar `xNome` (E0121) nem `end` (E0128).
  - Informar `IM` só se a prefeitura cadastrou a empresa no CNC (E0120). Por isso existe o campo `governo_informar_im`, desligado por padrão.
- **`regTrib`**:
  - `opSimpNac`: 1 não optante, 2 MEI, 3 ME/EPP.
  - `regApTribSN` só com opção 3: 1 no Simples, 2 no excesso de sublimite.
  - `regEspTrib` = 0.
- **ISS** (`pAliq`):
  - Nunca no MEI.
  - Nunca para não optante com convênio ativo (E0617).
  - ME/EPP: só com ISS retido (E0621, mínimo 1,8%). Sem retenção, nunca (E0625).
- **Total aproximado de tributos** (`totTrib`):
  - MEI: `indTotTrib = 0`.
  - ME/EPP: `pTotTribSN` (E0712 proíbe `indTotTrib`).
  - Não optante: `pTotTrib` com o federal = percentual da tela, estadual 0 e municipal = alíquota do ISS (E0713).
- **MEI**: sem retenção de ISS, sem `tribFed` e sem `cTribMun`.
- **Retenções federais** (`tribFed`):
  - `piscofins` com CST 01, base = valor do serviço, alíquotas calculadas.
  - `tpRetPisCofins` pela combinação retida (tabela em `tipoRetencaoPisCofins`).
  - `vRetCP` (INSS), `vRetIRRF` e `vRetCSLL` só quando maiores que zero.
- **IBS/CBS**: o `CST` e o `cClassTrib` ficam direto em `IBSCBS/valores/trib`, diferente do objeto interno do ERP, que os guarda em `gIBSCBS`.
  - Quando é obrigatório: `exigenciaIbsCbs` (NS-35 em `regras/notas-servico.md`). Com o grupo na nota, faltar NBS (E0322) ou indicador (E0860) impede a emissão.
  - `cIndOp`: lista oficial em `shared/indicadorOperacao.ts`. Nos de local `cliente`, o endereço do tomador é obrigatório (E0239, E0243).
  - MEI: o grupo só vai a partir de 2027 e só completo; a obrigação do MEI não está confirmada.
  - Falta o Release 4 da NT 009 (`opSimpNac` 4, `regApIBSCBSSN`, `cAtvSN`): o governo ainda não publicou o XSD.
- **CNPJ**: pode ter letras (`TSCNPJ`: `[0-9A-Z]{14}`). Use `limparDocumento`, nunca `/\D/g`.
- **Formatos**:
  - `dhEmi` em `-03:00`, sem milissegundos e 30 s antes da hora real, porque o governo recusa data depois do processamento.
  - Decimais com duas casas.
  - `cTribMun` só com 3 dígitos.
  - `cNBS` com 9 dígitos.
- **Id da DPS**: `DPS` + município (7) + `2` + CNPJ (14) + série (5) + número (15) = 45 caracteres.
- **Assinatura**:
  - XMLDSig envelopada em `infDPS` (ou `infPedReg`), com `<Signature>` irmã logo depois.
  - RSA-SHA256, digest SHA-256, transformações enveloped + exc-c14n.
  - KeyInfo só com o X509Certificate.

## Atualizar o leiaute (XSD) ou as regras

Quando o governo publicar uma versão nova (Notas Técnicas em gov.br/nfse):

1. Baixe os XSD novos e substitua `esquemas/`. Mantenha os nomes que os `include`/`import` usam.
2. Compare o Anexo I novo com a lista de [Regras do leiaute](#regras-do-leiaute). Ajuste `xmlDps.ts`, respeitando a ordem dos elementos do `sequence` do XSD.
3. Se mudou o atributo `versao`, troque `VERSAO_LEIAUTE` em `xmlDps.ts`.
4. Rode `npm run erp:fiscal-governo-smoke`, que valida o XML de cada regime contra o XSD com xmllint. Depois rode `npm run erp:fiscal-governo-fluxo`.
5. Emita uma nota em homologação com uma empresa real antes de publicar.
6. Anote no [Histórico de mudanças](#histórico-de-mudanças).

Se uma mudança do governo quebrar a emissão em produção antes da correção, desligue a rota (veja [Incidentes](#incidentes)).

## Certificado

O ERP usa o mesmo A1 que a empresa envia em Configurações › Fiscal e certificado (passo 2):

- Ele fica cifrado no bucket `erp-fiscal` e a senha cifrada no banco, com a chave `ERP_FISCAL_CERT_KEY`.
- É aberto só em memória (`openFiscalCertificate` → `abrirCertificado`), nunca gravado nem registrado.
- Vai em PEM no TLS, porque o Node 22 recusa .pfx com cifra antiga (RC2/3DES), o formato comum da ICP-Brasil.

**Renovação:**

- O certificado fica em dois lugares: aqui, para o governo, e no painel da Notaas, para o resto.
- Ao renovar, envie nos dois. A tela lembra isso quando o certificado está vencendo.
- Vencido aqui, a rota volta sozinha para a Notaas.

## Municípios

- `municipioNfse` consulta a parametrização do ADN de produção com o certificado da empresa e guarda o resultado em `erp.nfse_municipios` por 24 h.
- A decisão usa `aderente_emissor_nacional`. Falha de rede mantém o último valor conhecido. Sem nenhum valor, a rota vai para a Notaas.
- O botão "Verificar agora" da tela força a consulta.

**Ajuste manual:**

- Para um município em que o ADN informa errado, ou para limitar regimes, grave a linha com `origem='manual'` pelo SQL de serviço:

  ```sql
  INSERT INTO erp.nfse_municipios(codigo_ibge,nome,uf,aderente_emissor_nacional,regimes_permitidos,origem,observacao)
  VALUES('3550308','São Paulo','SP',false,null,'manual','Sistema próprio')
  ON CONFLICT(codigo_ibge) DO UPDATE SET aderente_emissor_nacional=EXCLUDED.aderente_emissor_nacional,
    regimes_permitidos=EXCLUDED.regimes_permitidos,origem='manual',observacao=EXCLUDED.observacao,atualizado_em=now();
  ```

- Linha manual nunca é sobrescrita pela consulta. Para voltar ao automático, apague a linha.

## Numeração

- Na API do governo quem numera é o ERP, por série, sem reinício.
- Série padrão: `900` em produção e `901` em homologação. As duas ficam separadas da série do provedor (`serie_dps`) e são diferentes entre si: o banco recusa séries iguais.
- O governo aceita a faixa 1–49999 como aplicativo próprio.
- DPS recusada não consome o número, e o reenvio usa o mesmo.
- O índice único `(empresa_id, serie_dps, numero_dps)` impede número repetido.

## Ligar para uma empresa

1. Dados fiscais completos, empresa no provedor real (Notaas) e certificado A1 enviado na tela.
2. Na seção "NFS-e pela API do governo":
   - Rota automática.
   - Percentual aproximado de tributos, que o contador informa.
   - Inscrição municipal só se a prefeitura cadastrou a empresa no CNC.
3. Em homologação, emita uma nota de teste. A rota mostra "governo" e a nota é autorizada na produção restrita do governo.
4. Troque para produção. A partir daí as notas saem pelo governo.

A tela mostra as notas do mês por rota. Com `ERP_NFSE_CUSTO_PROVEDOR` (reais por nota na Notaas, ex. `0,50`), mostra também a economia estimada.

## Incidentes

**Governo fora do ar ou lento:**

- A nota fica "aguardando" com envio incerto. Não reenvie e não troque para a Notaas.
- A consulta automática (a cada minuto, para notas paradas há mais de 10 min) pergunta `GET /dps/{id}`:
  - Se a nota existe, aplica a nota existente.
  - Se não existe, envia de novo a mesma DPS, com o mesmo Id e o mesmo número.
- Isso nunca gera duas notas.

**Mudança do governo quebrou a integração** (rejeição em massa, assinatura recusada E0714, leiaute novo):

1. Defina `ERP_NFSE_GOVERNO_ATIVO=0` na Vercel e faça redeploy. As notas novas e os rascunhos voltam para a Notaas, com o motivo na nota.
2. As notas já emitidas pelo governo continuam no governo para consultar e cancelar. A chave geral só muda a rota de notas não enviadas.
3. Corrija seguindo [Atualizar o leiaute](#atualizar-o-leiaute-xsd-ou-as-regras), teste em homologação e remova a variável.

**Certificado recusado** (`CERTIFICADO_RECUSADO`, E0715): confira a validade e a cadeia ICP-Brasil, e peça à empresa para reenviar o .pfx.

**E0120** (IM sem CNC): desmarque "Informar a inscrição municipal".

**E0617/E0621/E0625** (alíquota): confira o regime em Configurações › Fiscal e certificado.

Logs: escopo `erp.fiscal.governo.*` e `erp.fiscal.documentos`.

## Testes

- `npm run erp:fiscal-governo-smoke` (sem rede, sem banco):
  - XML de cada regime validado contra o XSD 1.02 com xmllint, quando instalado.
  - Assinatura conferida e XML adulterado recusado.
  - Cancelamento.
  - Cada linha da regra da rota.
- `npm run erp:fiscal-governo-fluxo` (PGlite com o catálogo da produção e as migrações novas, governo falso em HTTP local via `ERP_NFSE_GOVERNO_URL`). Cobre:
  - rota automática e os motivos;
  - certificado e município;
  - emissão síncrona e arquivos oficiais;
  - governo fora do ar e consulta;
  - recusa e reenvio;
  - cancelamento;
  - chave geral;
  - troca de rota antes do envio;
  - consulta automática;
  - pendências do conector.

Esses testes não substituem o teste real: a primeira nota de cada empresa em homologação é o teste de ponta a ponta com o governo.

## Fora do escopo

- NFS-e recebidas (tomador) pelo ADN.
- Substituição de NFS-e (evento 105102 e `subst`).
- Pedido de análise fiscal para cancelamento fora do prazo (101103).
- Certificado A3.
- Prestador pessoa física (CPF).
- Emissão pelo tomador ou intermediário (`tpEmit` 2/3).
- Exportação de serviço (`cPaisPrestacao`).
- Obra e evento.
- Benefício municipal e suspensão de exigibilidade.

## Histórico de mudanças

| Data | Mudança |
|---|---|
| 2026-12-25 | IBS/CBS obrigatório por data (Simples e regime normal), com NBS, indicador da operação e endereço do cliente conferidos antes do envio; CNPJ com letras; município do cliente achado pela cidade e UF. |
| 2026-12-16 | Cancelamento aceita a chave de acesso real, que tem letras (`TSChaveNFSe`: `[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]`); antes exigia só dígitos e recusava toda nota real. E0014 de uma DPS que o governo autorizou (visto na produção restrita) resolve como emitida. |
| 2026-12-16 | Consulta da DPS com o id de 42 dígitos (com o prefixo "DPS" o governo respondia E2400 e a checagem de reenvio não funcionava). Número de DPS já usado fora do ERP: a nota falha com `DPS_NUMERO_EM_USO` e a próxima emissão usa o número seguinte; E0014 no envio confere de novo a DPS. |
| 2026-12-16 | MEI: a nota não destaca ISS (recolhido no DAS). Criar e editar gravam alíquota 0 e sem retenção, a emissão não exige alíquota de 2% a 5% e a tela troca o campo por um aviso. E-mail da NFS-e anexa o DANFSe montado do XML quando o PDF ainda não foi guardado. |
| 2026-12-16 | DANFSe gerado pelo ERP a partir do XML autorizado, no leiaute da NT 008 (a API do DANFSe no ADN foi suspensa). Notas antigas ganham o DANFSe ao abrir o PDF; numa consulta só de leitura (link público, conector) ele é montado na hora do XML guardado, sem gravar. |
| 2026-12-15 | Provedor "API do governo" (`governo_nacional`), sugerido como padrão: emite só pelo governo, sem Notaas. MEI e Simples não dependem do município. |
| 2026-12-14 | Primeira versão: leiaute 1.02, rota automática, cancelamento 101101, municípios pelo ADN, chave geral `ERP_NFSE_GOVERNO_ATIVO`. |
