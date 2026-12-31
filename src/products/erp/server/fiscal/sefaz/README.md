# NF-e e NFC-e direto na SEFAZ

O ERP monta, assina e envia a nota de produto à SEFAZ do estado, com o certificado A1 da empresa. Não há intermediário nem custo por nota. O ciclo da nota (rascunho, emissão, cancelamento) fica em `../nfe/`; aqui fica tudo o que é da SEFAZ.

## Estados

Os 27 são atendidos. A ficha de cada um está em `estados.ts` (código, hora local, quem autoriza, servidor reserva, endereços do cupom e exigências); o endereço de cada serviço, em `enderecos.ts`. Não há pasta nem arquivo por estado: XML, assinatura, impostos e DANFE são iguais para todos.

| Quem autoriza | NF-e | NFC-e |
|---|---|---|
| Servidor do estado | AM, BA, GO, MG, MS, MT, PE, PR, RS, SP | AM, GO, MG, MS, MT, PR, RS, SP |
| SEFAZ Virtual do Ambiente Nacional (SVAN) | MA | |
| SEFAZ Virtual do RS (SVRS) | os outros 16 | os outros 19 |

Exigências próprias, em `estados.ts`:

- `responsavelTecnico`: AM, MS, PE, PR, SC e TO recusam a nota sem os dados de quem faz o sistema (972). Variáveis `ERP_RESPONSAVEL_TECNICO_CNPJ`, `_CONTATO`, `_EMAIL` e `_TELEFONE`; preenchidas, vão em todos os estados.
- `csrt`: PR pede também o código de segurança que a SEFAZ dá a quem faz o sistema (975). Variáveis `ERP_CSRT_PR_ID` e `ERP_CSRT_PR`. É segredo: no XML vai só o hash.
- `beneficioFiscal`: DF, ES, GO, PR, RJ, RN, RS, SC e SP têm tabela de código de benefício (cBenef) para isenção, redução ou diferimento. Sem ele a prévia avisa, mas não impede: a SEFAZ decide (930).
- `semInutilizacao`: AC.

Fontes: serviços conferidos em dezembro de 2026 na relação de serviços do portal da SVRS; a NFC-e de MG, que não está lá, na página da SEFAZ de MG. Endereços do cupom: listas do ENCAT (tabela nacional), do sped-nfe e do ACBr, que divergem em alguns estados. O RN trocou o domínio `set.rn.gov.br` por `sefaz.rn.gov.br` em 18/05/2026; o QR Code já usa o novo, mas a consulta por chave (`urlChave`) ainda não foi confirmada. As listas de exigências vêm de fontes secundárias. **Nenhum estado foi testado com a SEFAZ de verdade ainda**: a primeira empresa de cada autorizador faz o teste em homologação. Nele, 395 ou 878 dizem que o endereço do cupom mudou.

## Arquivos

| Arquivo | O que tem |
|---|---|
| `notaProduto.ts` | Adapter (`ProductInvoiceAdapter`): preparar, enviar, consultar, cancelar, corrigir, inutilizar, notas recebidas. É a porta de entrada desta pasta. |
| `impostos.ts` | Conta dos impostos por item e da nota (ICMS, ICMS-ST, DIFAL, IPI, PIS/COFINS, IBS/CBS), com a lista do que não é atendido. |
| `xmlNfe.ts` | XML da NF-e e da NFC-e (leiaute 4.00), QR Code da NFC-e e responsável técnico. |
| `chave.ts`, `assinatura.ts`, `xml.ts` | Chave de acesso, assinatura e escrita e leitura de XML. |
| `eventos.ts` | XML do cancelamento, carta de correção, manifestação, inutilização e distribuição. |
| `estados.ts` | Ficha dos 27 estados: autorizador, servidor reserva, cupom e exigências. |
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
- Bahia: a NF-e precisa do contador autorizado a baixar o XML (486, grupo `autXML`). Vai o `documento_contador` dos dados fiscais ou, sem ele, o CNPJ da própria SEFAZ (`contador` em `estados.ts`). A 487 é de escritório sem cadastro na SEFAZ da Bahia. Nos outros estados o contador vai se for informado.
- NFC-e a partir de R$ 10.000,00 precisa do CPF ou CNPJ do cliente (750).
- Código de barras com dígito errado ou de uso interno (começa com 2) não vai: a nota sai "SEM GTIN", com aviso.
- NCM fora da tabela oficial (778) é só aviso, porque a cópia em `nfe/ncmTabela.ts` tem data: `npm run erp:atualizar-ncm` baixa a nova do Siscomex.
- Inscrição estadual que não confere com o formato do estado (`shared/inscricaoEstadual.ts`) é só aviso.
- Sem IBS/CBS no regime normal: aviso. A SEFAZ recusa em homologação (1115); em produção ainda não tem data (NT 2025.002 v1.62, regra UB12-10).
- NFC-e: a data de emissão não pode ter mais de 5 minutos no envio normal.
- Cliente "contribuinte isento de IE" de outro estado é recusado em 17 estados (805): o cadastro precisa dizer "não contribuinte" (`../nfe/nfePayload.ts`).
- CST 20 e 70 pedem a redução da base (%) no produto ou na regra fiscal. No CST 51, com a alíquota preenchida, a nota leva o diferimento total.
- Ainda não calculados: CSOSN 201, diferimento parcial e ICMS desonerado (alguns estados pedem, 934; a conta varia por estado).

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
