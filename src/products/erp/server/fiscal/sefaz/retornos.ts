// Códigos de resposta (cStat) da SEFAZ em português de quem vende, e o que o ERP faz com cada um.

/** Nota autorizada: no prazo (100) ou fora do prazo (150). */
export const AUTORIZADA=['100','150']
/** Evento aceito: vinculado à nota (135), sem a nota na base (136) ou cancelamento fora do prazo (155). */
export const EVENTO_ACEITO=['135','136','155']
/** Serviço parado: a SEFAZ não recebeu a nota. */
export const PARADA=['108','109','113','114']
/** A resposta não diz se a nota entrou: consultar pela chave antes de reenviar. */
export const INCERTO=['103','105','106','999']
/** O número da nota não pode mais ser usado (inutilizado, ou de uma nota emitida fora do ERP). */
export const NUMERO_PERDIDO=['206','256','539']

const EXPLICACAO:Record<string,string>={
 '203':'A empresa não está credenciada na SEFAZ do estado para emitir esta nota. Peça o credenciamento no site da SEFAZ (ou ao contador).',
 '204':'Esta nota já foi enviada antes.',
 '209':'A inscrição estadual da empresa está incorreta. Confira nos dados fiscais.',
 '210':'A inscrição estadual do cliente está incorreta. Confira no cadastro do cliente.',
 '213':'O CNPJ do certificado digital não é o da empresa.',
 '228':'A nota ficou tempo demais sem ser enviada. Emita de novo.',
 '230':'A inscrição estadual da empresa não está no cadastro da SEFAZ. Fale com o contador.',
 '231':'A inscrição estadual da empresa não é deste CNPJ. Confira nos dados fiscais.',
 '232':'O cliente tem inscrição estadual e ela não foi informada. Preencha no cadastro do cliente.',
 '233':'A inscrição estadual do cliente não está no cadastro da SEFAZ. Confira no cadastro do cliente.',
 '234':'A inscrição estadual do cliente não é deste CNPJ. Confira no cadastro do cliente.',
 '235':'A inscrição SUFRAMA do cliente é inválida.',
 '245':'O CNPJ da empresa não está cadastrado na SEFAZ. Fale com o contador.',
 '301':'A empresa está irregular na SEFAZ. Fale com o contador.',
 '302':'O cliente está irregular na SEFAZ e não pode receber esta nota.',
 '303':'O cliente não pode comprar neste estado, segundo a SEFAZ.',
 '395':'O endereço do QR Code não é o que a SEFAZ do estado usa. Fale com o suporte do ERP.',
 '501':'O prazo para cancelar esta nota terminou.',
 '539':'O número desta nota já foi usado em outra nota, fora do ERP.',
 '656':'A SEFAZ bloqueou a empresa por excesso de consultas. Espere uma hora e tente de novo.',
 '694':'Falta o DIFAL (diferença do ICMS entre os estados) na venda a consumidor final de outro estado. Crie a regra em Configurações › Fiscal e certificado › Regras fiscais, com as alíquotas conferidas pelo contador.',
 '745':'Falta o PIS em um dos produtos.',
 '805':'O estado do cliente não aceita "contribuinte isento". No cadastro do cliente, marque como não contribuinte.',
 '878':'O endereço de consulta da NFC-e não é o que a SEFAZ do estado usa. Fale com o suporte do ERP.',
 '928':'O produto tem código de benefício fiscal, mas o CST dele não é de benefício neste estado. Tire o código do produto ou da regra fiscal, ou confira o CST com o contador.',
 '929':'O produto está com ICMS diferido (CST 51) e faltam os valores do diferimento. Informe a alíquota de ICMS no produto ou na regra fiscal.',
 '930':'A SEFAZ deste estado exige o código de benefício fiscal para o CST do produto. Peça o código ao contador e preencha no produto ou na regra fiscal.',
 '931':'O código de benefício fiscal não combina com o CST do produto neste estado. Confira os dois com o contador.',
 '934':'A SEFAZ deste estado exige o valor do ICMS desonerado neste produto, que o ERP ainda não calcula. Fale com o contador e com o suporte do ERP.',
 '972':'A SEFAZ deste estado exige os dados da empresa responsável pelo sistema. Fale com o suporte do ERP.',
 '975':'O código de segurança do responsável pelo sistema (CSRT) falta ou não foi aceito pela SEFAZ deste estado. Fale com o suporte do ERP.',
 '976':'O código de segurança do responsável pelo sistema (CSRT) falta ou não foi aceito pela SEFAZ deste estado. Fale com o suporte do ERP.',
 '977':'O código de segurança do responsável pelo sistema (CSRT) falta ou não foi aceito pela SEFAZ deste estado. Fale com o suporte do ERP.',
 '978':'O código de segurança do responsável pelo sistema (CSRT) falta ou não foi aceito pela SEFAZ deste estado. Fale com o suporte do ERP.',
}
/** Mensagem para a tela: a explicação simples e, entre parênteses, o que a SEFAZ respondeu. */
export function mensagemSefaz(cStat:string,motivo:string){
 const original=`SEFAZ ${cStat}: ${motivo||'sem motivo informado'}`
 return EXPLICACAO[cStat]?`${EXPLICACAO[cStat]} (${original})`:original
}
/** Chave da outra nota que usa o mesmo número, quando a SEFAZ informa no motivo da rejeição 539. */
export const chaveNoMotivo=(motivo:string)=>/\d{6}[0-9A-Z]{12}\d{26}/.exec(motivo)?.[0]??null
