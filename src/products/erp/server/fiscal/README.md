# Fiscal

Notas fiscais do ERP. A regra central: **o ERP guarda tudo o que importa.** Configuração fiscal, certificado digital, credencial do provedor (cifrada), número, chave, XML e PDF ficam no nosso banco e storage. Trocar de provedor é escrever um adapter novo em `providers/`.

Há dois tipos de provedor. No simulador, o ERP monta, numera e "autoriza" o DPS (sem validade fiscal). Num provedor real que numera por conta própria (`numbersDocuments`, ex.: Notaas), o ERP manda o DPS validado e guarda o que volta: o número oficial, a chave, o XML e o PDF.

## Pastas

| Caminho | O que tem |
|---|---|
| `providers/registry.ts` | Provedores disponíveis, pelo valor da coluna `provedor`. `getFiscalProvider(id)` devolve o adapter. |
| `providers/notaas.ts` | Notaas (real): converte o DPS no JSON da Notaas, emite com `Idempotency-Key`, consulta, cancela, valida sem emitir (`dryRun`), baixa XML/PDF, confere o aviso (`X-Notaas-Signature`) e cadastra o aviso na conta. |
| `providers/simuladorLocal.ts` | Provedor simulado (`simulador_local`): mesmo contrato de um provedor real, sem rede e sem validade fiscal. |
| `nfse/serviceInvoiceRepository.ts` | Ciclo da NFS-e: rascunho, edição, emissão, consulta, cancelamento, retenções, XML e PDF. Fala com o provedor só pelo adapter. |
| `nfse/dps.ts` | Montagem e validação do DPS no padrão NFS-e Nacional e chave de acesso. |
| `nfse/serviceInvoiceLinks.ts` | Links públicos da nota. |
| `nfse/providerReturns.ts` | Retornos de provedores reais (webhook ou consulta): grava uma vez, aplica na nota que aguarda e consulta as notas paradas há mais de 10 minutos. Nunca reemite. |
| `pdf/` | Layout do PDF da NFS-e e storage privado dos PDFs (bucket `erp-fiscal`). |
| `nfe/nfeParser.ts` | Leitura de XML de NF-e (notas de compra). |
| `settings.ts` | Dados fiscais da empresa (prestador do DPS). |
| `credenciais.ts` | Chave da empresa no provedor e segredo do aviso, cifrados com `ERP_FISCAL_CERT_KEY`. Ao salvar, cadastra o aviso no provedor (só quem gerencia configurações). |
| `documentosOficiais.ts` | XML e PDF oficiais da nota real: baixados do provedor, guardados no bucket `erp-fiscal` com caminho pelo hash e registrados por `erp.registrar_documento_oficial`. |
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

## Retornos e consulta

Envio incerto (rede caiu, sem id do provedor): a nota fica "aguardando" com `envio_incerto`; a consulta reenvia exatamente o mesmo pedido com a mesma `Idempotency-Key`, e o provedor devolve a nota original. Cancelamento é assíncrono: a nota segue emitida com `resposta_provedor.cancelamento.pendente` até a prefeitura confirmar; o estorno das retenções só acontece na confirmação.


Toda resposta assíncrona do provedor passa pela caixa de entrada `erp.notas_fiscais_retornos` (deduplicada) e só então é aplicada à nota. Se o aviso falhar, o relógio de minuto (`plataforma/server/relogio.ts`, parte `notas_fiscais`) consulta no provedor as notas reais paradas em "aguardando retorno" ou com cancelamento pedido há mais de 10 minutos (a automação diária também consulta). Essa consulta só roda quando existe um provedor real registrado.
