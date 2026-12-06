# Fiscal

Notas fiscais do ERP. A regra central: **o ERP guarda tudo o que importa e o provedor só transmite.** Configuração fiscal, certificado digital, numeração do DPS, XML e PDF ficam no nosso banco e storage. Trocar de provedor é escrever um adapter novo em `providers/`.

## Pastas

| Caminho | O que tem |
|---|---|
| `providers/registry.ts` | Provedores disponíveis, pelo valor da coluna `provedor`. `getFiscalProvider(id)` devolve o adapter. |
| `providers/simuladorLocal.ts` | Provedor simulado (`simulador_local`): mesmo contrato de um provedor real, sem rede e sem validade fiscal. |
| `nfse/serviceInvoiceRepository.ts` | Ciclo da NFS-e: rascunho, edição, emissão, consulta, cancelamento, retenções, XML e PDF. Fala com o provedor só pelo adapter. |
| `nfse/dps.ts` | Montagem e validação do DPS no padrão NFS-e Nacional e chave de acesso. |
| `nfse/serviceInvoiceLinks.ts` | Links públicos da nota. |
| `nfse/providerReturns.ts` | Retornos de provedores reais (webhook ou consulta): grava uma vez, aplica na nota que aguarda e consulta as notas paradas há mais de 10 minutos. Nunca reemite. |
| `pdf/` | Layout do PDF da NFS-e e storage privado dos PDFs (bucket `erp-fiscal`). |
| `nfe/nfeParser.ts` | Leitura de XML de NF-e (notas de compra). |
| `settings.ts` | Dados fiscais da empresa (prestador do DPS). |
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

O número do DPS é sequencial por empresa e série, sem reinício anual: na emissão, o ERP trava a série (`pg_advisory_xact_lock`) e usa o maior número já usado mais um. Um índice único no banco impede número repetido na mesma série.

## Certificado digital

O .pfx é validado no upload (senha, CNPJ igual ao da configuração fiscal e validade), cifrado com AES-256-GCM e guardado no bucket privado `erp-fiscal`. A senha também fica cifrada, no banco. A chave de cifragem vem de `ERP_FISCAL_CERT_KEY` (32 bytes em base64) e nunca vai para o banco. Sem essa variável, o upload responde que o armazenamento do certificado não está configurado.

## Retornos e consulta

Toda resposta assíncrona do provedor passa pela caixa de entrada `erp.notas_fiscais_retornos` (deduplicada) e só então é aplicada à nota. Se o webhook falhar, a automação diária consulta no provedor as notas reais paradas em "aguardando retorno" há mais de 10 minutos. Essa consulta só roda quando existe um provedor real registrado.
