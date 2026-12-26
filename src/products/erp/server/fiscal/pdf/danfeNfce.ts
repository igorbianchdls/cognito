import {no,texto} from '../sefaz/cliente'
import {criarDocumento} from './desenho'
import {chaveEmBlocos,dataBr,documentoDe,enderecoDe,horaBr,quantidadeBr,valorBr,type NotaLida,type SituacaoDanfe} from './notaLida'
import {wrap} from './serviceInvoicePdf'

// DANFE da NFC-e: cupom de 80 mm (bobina de impressora térmica), com o QR Code que o consumidor lê. A altura da página
// acompanha o conteúdo, para a impressora cortar no fim.

const LARG=226.77,X=8,W=LARG-2*X
const PAGAMENTO:Record<string,string>={'01':'Dinheiro','02':'Cheque','03':'Cartão de crédito','04':'Cartão de débito','05':'Crédito da loja','10':'Vale-alimentação','11':'Vale-refeição','12':'Vale-presente','13':'Vale-combustível','15':'Boleto','16':'Depósito','17':'Pix','18':'Transferência','19':'Programa de fidelidade','20':'Pix','90':'Sem pagamento','99':'Outros'}

export function renderDanfeNfce(nota:NotaLida,opcoes:{situacao:SituacaoDanfe}):Buffer{
 const doc=criarDocumento(LARG,800),{emit,ide,dest,icms}=nota,centro={largura:W,alinhar:'centro' as const}
 let y=14
 const paragrafo=(s:string,size=7.2,negrito=false)=>{for(const parte of wrap(s,size,W,negrito)){doc.texto(X,y,parte,size,{negrito,...centro});y+=size+1.8}}
 const par=(rotulo:string,valor:string,size=7.2,negrito=false)=>{doc.texto(X,y,rotulo,size,{negrito,largura:W*0.65});doc.texto(X,y,valor,size,{negrito,largura:W,alinhar:'direita'});y+=size+2}
 const corte=()=>{doc.linha(X,y-4,X+W,y-4,{tracejada:true});y+=5}

 const e=enderecoDe(no(emit,'enderEmit'))
 paragrafo(texto(emit,'xFant')||texto(emit,'xNome'),9.5,true);if(texto(emit,'xFant')&&texto(emit,'xFant')!==texto(emit,'xNome'))paragrafo(texto(emit,'xNome'))
 paragrafo(`CNPJ ${documentoDe(emit)}  IE ${texto(emit,'IE')}`);paragrafo(`${e.rua}, ${e.bairro}, ${e.cidade} - ${e.uf}`);corte()
 paragrafo('Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica',7.6,true)
 const contingencia=texto(ide,'tpEmis')==='9'
 const avisos=()=>{
  if(opcoes.situacao==='cancelada'){y+=2;paragrafo('NOTA CANCELADA',11,true)}
  if(contingencia){y+=2;paragrafo('EMITIDA EM CONTINGÊNCIA',10,true);if(!nota.protocolo)paragrafo('Pendente de autorização',8,true)}
  if(nota.teste){y+=2;paragrafo('EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL',7.6,true)}
 }
 avisos();corte()
 nota.itens.forEach((item,i)=>{
  const p=no(item,'prod');wrap(`${String(i+1).padStart(3,'0')} ${texto(p,'cProd')} ${texto(p,'xProd')}`,7.2,W).slice(0,3).forEach(s=>{doc.texto(X,y,s,7.2);y+=8.8})
  par(`   ${quantidadeBr(texto(p,'qCom'))} ${texto(p,'uCom')} x ${valorBr(texto(p,'vUnCom'))}`,valorBr(texto(p,'vProd')))
 })
 corte();par('Quantidade total de itens',String(nota.itens.length));par('Valor total R$',valorBr(texto(icms,'vProd')))
 const desconto=Number(texto(icms,'vDesc')||0),frete=Number(texto(icms,'vFrete')||0)
 if(desconto)par('Desconto R$',valorBr(desconto));if(frete)par('Frete R$',valorBr(frete))
 par('Valor a pagar R$',valorBr(texto(icms,'vNF')),9,true);y+=1;par('Forma de pagamento','Valor pago R$',7.2,true)
 nota.pagamentos.forEach(pag=>par(PAGAMENTO[texto(pag,'tPag')]??(texto(pag,'xPag')||'Outros'),valorBr(texto(pag,'vPag'))))
 const troco=Number(texto(no(nota.inf,'pag'),'vTroco')||0);if(troco)par('Troco R$',valorBr(troco))
 corte();paragrafo('Consulte pela chave de acesso em',7.2,true);paragrafo(nota.urlConsulta.replace(/^https?:\/\//,''));paragrafo(chaveEmBlocos(nota.chave),7)
 y+=2;paragrafo(dest?`CONSUMIDOR ${documentoDe(dest)}${texto(dest,'xNome')?` ${texto(dest,'xNome')}`:''}`:'CONSUMIDOR NÃO IDENTIFICADO',7.2,true)
 paragrafo(`NFC-e nº ${texto(ide,'nNF').padStart(9,'0')}  Série ${texto(ide,'serie').padStart(3,'0')}  ${dataBr(texto(ide,'dhEmi'))} ${horaBr(texto(ide,'dhEmi'))}`,7.2,true)
 if(nota.protocolo){paragrafo(`Protocolo de autorização ${texto(nota.protocolo,'nProt')}`);const em=texto(nota.protocolo,'dhRecbto');paragrafo(`Data da autorização ${dataBr(em)} ${horaBr(em)}`)}
 if(nota.qrCode){const lado=contingencia?130:105;doc.qrCode((LARG-lado)/2,y,lado,nota.qrCode);y+=lado+12}
 avisos()
 const tributos=texto(icms,'vTotTrib'),complemento=texto(no(nota.inf,'infAdic'),'infCpl')
 if(tributos)paragrafo(`Tributos totais incidentes (Lei Federal 12.741/2012): R$ ${valorBr(tributos)}`,6.6)
 if(complemento)paragrafo(complemento,6.6)
 doc.definirAltura(y+10)
 return doc.pdf()
}
