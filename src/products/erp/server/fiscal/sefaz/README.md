# NF-e e NFC-e direto na SEFAZ

O ERP monta, assina e envia a nota de produto à SEFAZ do estado, com o certificado A1 da empresa. Não há intermediário nem custo por nota. O ciclo da nota (rascunho, emissão, cancelamento) fica em `../nfe/`; aqui fica tudo o que é da SEFAZ.

## Estados

Atendidos: AC, AL, AP, CE, DF, ES, PA, PB, PI, RJ, RN, RO, RR, SC, SE e TO (autorizam na SEFAZ Virtual do RS, a SVRS) e PE (servidor próprio na NF-e; NFC-e na SVRS). Os endereços estão em `enderecos.ts`.

Os outros estados têm servidor próprio ou outra SEFAZ virtual: a prévia da nota recusa e diz quais são atendidos. Para incluir um, acrescente o autorizador e o estado em `enderecos.ts`, depois teste em homologação com uma empresa de lá.

## Arquivos

| Arquivo | O que tem |
|---|---|
| `notaProduto.ts` | Adapter (`ProductInvoiceAdapter`): preparar, enviar, consultar, cancelar, corrigir, inutilizar, notas recebidas. É a porta de entrada desta pasta. |
| `impostos.ts` | Conta dos impostos por item e da nota (ICMS, ICMS-ST, DIFAL, IPI, PIS/COFINS, IBS/CBS), com a lista do que não é atendido. |
| `xmlNfe.ts` | XML da NF-e e da NFC-e (leiaute 4.00), QR Code da NFC-e e responsável técnico. |
| `chave.ts`, `assinatura.ts`, `xml.ts` | Chave de acesso, assinatura e escrita e leitura de XML. |
| `eventos.ts` | XML do cancelamento, carta de correção, manifestação, inutilização e distribuição. |
| `enderecos.ts`, `cliente.ts`, `autoridades.ts` | Endereço de cada serviço, chamada SOAP com o certificado (mTLS) e autoridades certificadoras da ICP-Brasil. |
| `retornos.ts` | Leitura das respostas e tradução dos códigos (`cStat`) para mensagens que dizem o que fazer. |
| `distribuicao.ts` | Leitura dos documentos recebidos (resumo, XML completo, eventos). |
| `esquemas/` | XSD oficiais, usados só nos testes. |

## Caminho de uma nota

1. **Preparar** (dentro da transação): confere os cadastros, reserva o número, monta e assina o XML e grava em `erp.notas_fiscais_xml`.
2. **Enviar** (fora da transação): envio síncrono, com resposta na hora.
3. **Aplicar**: autorizada (número, chave, protocolo, XML e DANFE), recusada (falha com código e motivo) ou sem resposta (aguardando, `envio_incerto`).

Sem resposta, a nota nunca é reenviada às cegas. A consulta pela chave diz se a SEFAZ a recebeu; se não recebeu, vai o mesmo XML, com a mesma chave. Recusada, a nota mantém o número e é montada de novo com os cadastros atuais. Número já usado por outro sistema (539): a próxima emissão pega o seguinte.

## Contingência

- **NF-e:** com a SEFAZ do estado fora do ar, a nota vai ao servidor reserva (SVC-AN ou SVC-RS, `contingenciaDe`), se ele estiver aberto. Se não estiver, fica como falha e pode ser emitida depois.
- **NFC-e:** sai offline (`tpEmis` 9), com o cupom na hora. O relógio do ERP envia a nota quando a SEFAZ volta; o prazo legal é o fim do dia seguinte. Enquanto não é enviada, ela não pode ser cancelada.

## Regras que travam

- Cancelamento: 24 horas na NF-e e 30 minutos na NFC-e.
- Inutilização: até 1.000 números por pedido; não existe no Acre.
- Série de 0 a 889.
- NFC-e: a data de emissão não pode ter mais de 5 minutos no envio normal.
- Cliente "contribuinte isento de IE" de outro estado é recusado em 17 estados (805): o cadastro precisa dizer "não contribuinte" (`../nfe/nfePayload.ts`).
- PE, SC e TO exigem o responsável técnico (972), nas variáveis `ERP_RESPONSAVEL_TECNICO_CNPJ`, `_CONTATO`, `_EMAIL` e `_TELEFONE`.
- Ainda não calculados: CST 20 e 70 (base reduzida) e CSOSN 201.

## Notas recebidas

O serviço nacional entrega os documentos por NSU, em lotes. Depois de ler tudo, ou de "consumo indevido" (656), a Receita exige uma hora de espera: o ERP guarda `aguardar_ate` e não consulta antes. O XML completo só vem depois da ciência ou da confirmação.

## Ligar para uma empresa

1. Dados fiscais completos, com a inscrição estadual.
2. Empresa credenciada na SEFAZ do estado para emitir NF-e (e NFC-e). Em alguns estados é automático.
3. Certificado A1 enviado em Configurações › Fiscal e certificado, e emissão pelo governo em homologação.
4. Uma nota de teste autorizada; conferir os impostos com o contador.
5. Trocar para produção. Quem vem de outro sistema informa o próximo número.

## Testes

- `erp:fiscal-sefaz-smoke`: XML validado no XSD oficial, impostos, assinatura, QR Code, eventos, distribuição e conversa com a SEFAZ falsa (`tests/erp/sefaz-falsa.mjs`).
- `erp:fiscal-nfe-smoke` e `erp:fiscal-nfe-fluxo`: do cadastro à nota, no banco.
- `ERP_SEFAZ_URL` troca o endereço da SEFAZ (só para testes).
