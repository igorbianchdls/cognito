import {lista,no,texto,type No} from '../sefaz/cliente'
import {renderDanfeNfce} from './danfeNfce'
import {criarDocumento,type Documento} from './desenho'
import {chaveEmBlocos,dataBr,documentoDe,enderecoDe,horaBr,lerNotaProduto,quantidadeBr,valorBr,type NotaLida,type SituacaoDanfe} from './notaLida'
import {measure,wrap} from './serviceInvoicePdf'

// DANFE em A4 retrato (modelo do MOC, com os campos do IBS/CBS da NT 2026.010), desenhado a partir do XML da nota: o que o
// papel mostra é o que a SEFAZ autorizou. A NFC-e (modelo 65) sai no cupom de danfeNfce.ts.

const LARG=595.28,ALT=841.89,X=17,W=LARG-2*X,FIM=ALT-17
const FRETE:Record<string,string>={'0':'0-Emitente','1':'1-Destinatário','2':'2-Terceiros','3':'3-Próprio emit.','4':'4-Próprio dest.','9':'9-Sem frete'}
const REGIME:Record<string,string>={'1':'Simples Nacional','2':'Simples Nacional - excesso de sublimite','3':'Regime Normal','4':'MEI'}

type Campo=[rotulo:string,valor:string,fracao:number,alinhar?:'centro'|'direita'|'esquerda']
export function renderDanfe(xml:string,opcoes:{situacao:SituacaoDanfe}):Buffer{
 const nota=lerNotaProduto(xml)
 if(texto(nota.ide,'mod')==='65')return renderDanfeNfce(nota,opcoes)
 const doc=criarDocumento(LARG,ALT)
 const campos=(y:number,lista:Campo[],h=20)=>{
  let x=X;const soma=lista.reduce((total,item)=>total+item[2],0)
  for(const [rotulo,valor,fracao,alinhar] of lista){const w=W*fracao/soma;doc.caixa(x,y,w,h);doc.texto(x+2,y+6.5,rotulo,5.2,{largura:w-4,cor:'0.25 0.25 0.25'});doc.texto(x+2,y+h-4.5,valor,8,{largura:w-4,alinhar:alinhar??'esquerda'});x+=w}
  return y+h
 }
 const titulo=(y:number,s:string)=>{doc.texto(X,y+8,s,6.2,{negrito:true});return y+10.5}
 const {ide,emit,dest,icms}=nota,numero=texto(ide,'nNF').padStart(9,'0').replace(/(\d{3})(?=\d)/g,'$1.'),serie=texto(ide,'serie').padStart(3,'0')
 const cabecalho=(y:number)=>identificacao(doc,nota,numero,serie,y,campos)

 // Canhoto: destacável, só na primeira folha.
 const recebemos=wrap(`RECEBEMOS DE ${texto(emit,'xNome')} OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO. EMISSÃO: ${dataBr(texto(ide,'dhEmi'))} VALOR TOTAL: R$ ${valorBr(texto(icms,'vNF'))} DESTINATÁRIO: ${texto(dest,'xNome')}`,6.3,W-104).slice(0,2)
 doc.caixa(X,17,W-95,20);recebemos.forEach((s,i)=>doc.texto(X+3,25+i*8,s,6.3))
 doc.caixa(X,37,120,22);doc.texto(X+2,43.5,'DATA DE RECEBIMENTO',5.2);doc.caixa(X+120,37,W-215,22);doc.texto(X+122,43.5,'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR',5.2)
 doc.caixa(X+W-95,17,95,42);doc.texto(X+W-95,28,'NF-e',10,{negrito:true,largura:95,alinhar:'centro'});doc.texto(X+W-95,41,`Nº ${numero}`,8.5,{negrito:true,largura:95,alinhar:'centro'});doc.texto(X+W-95,53,`Série ${serie}`,8.5,{negrito:true,largura:95,alinhar:'centro'})
 doc.linha(X,64,X+W,64,{tracejada:true})

 let y=cabecalho(69)
 y=titulo(y,'DESTINATÁRIO / REMETENTE')
 const e=enderecoDe(no(dest,'enderDest')),saida=texto(ide,'dhSaiEnt')
 y=campos(y,[['NOME / RAZÃO SOCIAL',texto(dest,'xNome'),6],['CNPJ / CPF',documentoDe(dest),2],['DATA DA EMISSÃO',dataBr(texto(ide,'dhEmi')),1.4,'centro']])
 y=campos(y,[['ENDEREÇO',e.rua,4.6],['BAIRRO / DISTRITO',e.bairro,2.2],['CEP',e.cep,1.2],['DATA DA SAÍDA',dataBr(saida),1.4,'centro']])
 y=campos(y,[['MUNICÍPIO',e.cidade,3.6],['UF',e.uf,0.5,'centro'],['FONE',e.fone,1.7],['INSCRIÇÃO ESTADUAL',texto(dest,'IE'),2.2],['HORA DA SAÍDA',horaBr(saida),1.4,'centro']])

 const duplicatas=lista(nota.cobr?.dup),fatura=no(nota.cobr,'fat')
 if(duplicatas.length||fatura){
  y=titulo(y,'FATURA / DUPLICATAS')
  const linhas=duplicatas.length?duplicatas.slice(0,16).map(d=>`${texto(d,'nDup')}  ${dataBr(texto(d,'dVenc'))}  R$ ${valorBr(texto(d,'vDup'))}`):[`${texto(fatura,'nFat')}  R$ ${valorBr(texto(fatura,'vLiq'))}`]
  const h=Math.ceil(linhas.length/4)*10+3;doc.caixa(X,y,W,h);linhas.forEach((s,i)=>doc.texto(X+3+(i%4)*W/4,y+9+Math.floor(i/4)*10,s,7,{largura:W/4-6}));y+=h
 }
 const t=(campo:string)=>valorBr(texto(icms,campo)),d='direita' as const
 y=titulo(y,'CÁLCULO DO IMPOSTO')
 y=campos(y,[['BASE DE CÁLCULO DO ICMS',t('vBC'),1,d],['VALOR DO ICMS',t('vICMS'),1,d],['BASE DE CÁLC. ICMS ST',t('vBCST'),1,d],['VALOR DO ICMS ST',t('vST'),1,d],['ICMS UF DESTINO',t('vICMSUFDest'),1,d],['VALOR DO FCP',valorBr(Number(texto(icms,'vFCP')||0)+Number(texto(icms,'vFCPUFDest')||0)),1,d],['VALOR TOTAL DOS PRODUTOS',t('vProd'),1.3,d]])
 y=campos(y,[['VALOR DO FRETE',t('vFrete'),1,d],['VALOR DO SEGURO',t('vSeg'),1,d],['DESCONTO',t('vDesc'),1,d],['OUTRAS DESPESAS',t('vOutro'),1,d],['VALOR DO IPI',t('vIPI'),1,d],['PIS / COFINS',valorBr(Number(texto(icms,'vPIS')||0)+Number(texto(icms,'vCOFINS')||0)),1,d],['VALOR TOTAL DA NOTA',t('vNF'),1.3,d]])
 const ibscbs=no(nota.total,'IBSCBSTot')
 if(ibscbs){
  const ibs=no(ibscbs,'gIBS'),cbs=no(ibscbs,'gCBS'),sn=no(ibscbs,'gTribSN'),totalNota=texto(nota.total,'vNFTot')
  y=titulo(y,'TOTAL DO IBS / CBS / IS')
  y=campos(y,[['BASE DE CÁLCULO IBS/CBS',valorBr(texto(ibscbs,'vBCIBSCBS')),1.2,d],['VALOR IBS UF',valorBr(texto(no(ibs,'gIBSUF'),'vIBSUF')),1,d],['VALOR IBS MUNICÍPIO',valorBr(texto(no(ibs,'gIBSMun'),'vIBSMun')),1,d],['VALOR TOTAL IBS',valorBr(Number(texto(ibs,'vIBS')||0)+soma(sn,'vIBSSN')),1,d],
   ['VALOR TOTAL CBS',valorBr(Number(texto(cbs,'vCBS')||0)+soma(sn,'vCBSSN')),1,d],['VALOR IS',valorBr(texto(no(nota.total,'ISTot'),'vIS')),0.8,d],['TOTAL COM IBS/CBS',totalNota?valorBr(totalNota):'-',1.3,d]])
 }
 y=titulo(y,'TRANSPORTADOR / VOLUMES TRANSPORTADOS')
 const tr=no(nota.transp,'transporta'),veiculo=no(nota.transp,'veicTransp'),volume=no(nota.transp,'vol')
 y=campos(y,[['RAZÃO SOCIAL',texto(tr,'xNome'),4],['FRETE POR CONTA',FRETE[texto(nota.transp,'modFrete')]??'',1.6],['PLACA',texto(veiculo,'placa'),1],['UF',texto(veiculo,'UF')||texto(tr,'UF'),0.5,'centro'],['CNPJ / CPF',documentoDe(tr),2]])
 y=campos(y,[['ENDEREÇO',[texto(tr,'xEnder'),texto(tr,'xMun')].filter(Boolean).join(' - '),4],['QUANTIDADE',texto(volume,'qVol'),1,d],['ESPÉCIE',texto(volume,'esp'),1.2],['PESO BRUTO',texto(volume,'pesoB')?valorBr(texto(volume,'pesoB'),3):'',1.1,d],['PESO LÍQUIDO',texto(volume,'pesoL')?valorBr(texto(volume,'pesoL'),3):'',1.1,d],['INSCR. ESTADUAL',texto(tr,'IE'),1.6]])

 // Dados adicionais: altura pelo texto; o que não couber na primeira folha continua na última.
 const informacoes=adicionais(nota,opcoes.situacao),linhasInfo=wrap(informacoes,6.6,W*0.66-8),alturaInfo=Math.min(190,Math.max(62,linhasInfo.length*7.6+13)),cabem=Math.floor((alturaInfo-11)/7.6)
 const rodape=FIM-alturaInfo-10.5
 desenharItens(doc,nota,y,rodape,cabecalho,titulo)
 const ultima=linhasInfo.slice(cabem)
 doc.irPara(0);const yInfo=titulo(rodape,'DADOS ADICIONAIS')
 doc.caixa(X,yInfo,W*0.66,alturaInfo);doc.caixa(X+W*0.66,yInfo,W*0.34,alturaInfo);doc.texto(X+2,yInfo+6.5,'INFORMAÇÕES COMPLEMENTARES',5.2,{cor:'0.25 0.25 0.25'});doc.texto(X+W*0.66+2,yInfo+6.5,'RESERVADO AO FISCO',5.2,{cor:'0.25 0.25 0.25'})
 linhasInfo.slice(0,cabem).forEach((s,i)=>doc.texto(X+3,yInfo+14.5+i*7.6,s,6.6))
 wrap(texto(no(nota.inf,'infAdic'),'infAdFisco'),6.6,W*0.34-8).slice(0,cabem).forEach((s,i)=>doc.texto(X+W*0.66+3,yInfo+14.5+i*7.6,s,6.6))
 if(ultima.length){doc.novaPagina();const yy=titulo(cabecalho(17),'DADOS ADICIONAIS (CONTINUAÇÃO)');doc.caixa(X,yy,W,FIM-yy);ultima.slice(0,Math.floor((FIM-yy-6)/7.6)).forEach((s,i)=>doc.texto(X+3,yy+9+i*7.6,s,6.6))}
 const marca=opcoes.situacao==='cancelada'?'CANCELADA':nota.teste?'SEM VALOR FISCAL':''
 for(let p=0;p<doc.paginas;p++){doc.irPara(p);doc.texto(folhaX,(p===0?69:17)+66,`Folha ${p+1}/${doc.paginas}`,7.5,{largura:FOLHA_W,alinhar:'centro'});if(marca)doc.marca(marca,72)}
 return doc.pdf()
}
const soma=(grupo:No|null,campo:string):number=>grupo?Object.entries(grupo).reduce((total,[nome,valor])=>total+(nome===campo?Number(valor)||0:valor&&typeof valor==='object'?soma(valor as No,campo):0),0):0
const EMIT_W=232,FOLHA_W=94,folhaX=X+EMIT_W

/** Emitente, quadro "DANFE", código de barras, chave e protocolo: abre todas as folhas. */
function identificacao(doc:Documento,nota:NotaLida,numero:string,serie:string,y:number,campos:(y:number,lista:Campo[],h?:number)=>number){
 const {emit,ide,protocolo}=nota,e=enderecoDe(no(emit,'enderEmit')),h=86,x3=folhaX+FOLHA_W,w3=X+W-x3
 doc.caixa(X,y,EMIT_W,h);const nome=wrap(texto(emit,'xNome'),11,EMIT_W-12,true).slice(0,2)
 nome.forEach((s,i)=>doc.texto(X+4,y+18+i*13,s,11,{negrito:true,largura:EMIT_W-8,alinhar:'centro'}))
 ;[e.rua,`${e.bairro} - CEP ${e.cep}`,`${e.cidade} - ${e.uf}${e.fone?` - Fone ${e.fone}`:''}`,`CRT ${texto(emit,'CRT')} - ${REGIME[texto(emit,'CRT')]??''}`].forEach((s,i)=>doc.texto(X+4,y+20+nome.length*13+i*10,s,7.5,{largura:EMIT_W-8,alinhar:'centro'}))
 doc.caixa(folhaX,y,FOLHA_W,h);const c={largura:FOLHA_W,alinhar:'centro' as const}
 doc.texto(folhaX,y+13,'DANFE',12,{negrito:true,...c});doc.texto(folhaX,y+21,'Documento Auxiliar da',6,c);doc.texto(folhaX,y+28,'Nota Fiscal Eletrônica',6,c)
 doc.texto(folhaX+8,y+39,'0 - ENTRADA',6.5);doc.texto(folhaX+8,y+47,'1 - SAÍDA',6.5);doc.caixa(folhaX+66,y+33,16,16);doc.texto(folhaX+66,y+44.5,texto(ide,'tpNF'),10,{negrito:true,largura:16,alinhar:'centro'})
 doc.texto(folhaX,y+58,`Nº ${numero}  Série ${serie}`,7.2,{negrito:true,...c})
 doc.caixa(x3,y,w3,h);doc.codigoBarras(x3+10,y+5,w3-20,32,nota.chave)
 doc.linha(x3,y+41,x3+w3,y+41);doc.texto(x3+2,y+47.5,'CHAVE DE ACESSO',5.2,{cor:'0.25 0.25 0.25'});doc.texto(x3,y+57,chaveEmBlocos(nota.chave),7.4,{negrito:true,largura:w3,alinhar:'centro'});doc.linha(x3,y+61,x3+w3,y+61)
 doc.texto(x3,y+71,'Consulta de autenticidade no portal nacional da NF-e',6.8,{largura:w3,alinhar:'centro'});doc.texto(x3,y+79.5,'www.nfe.fazenda.gov.br/portal ou no site da SEFAZ',6.8,{largura:w3,alinhar:'centro'})
 const quando=texto(protocolo,'dhRecbto')
 y=campos(y+h,[['NATUREZA DA OPERAÇÃO',texto(ide,'natOp'),EMIT_W+FOLHA_W],['PROTOCOLO DE AUTORIZAÇÃO DE USO',protocolo?`${texto(protocolo,'nProt')} - ${dataBr(quando)} ${horaBr(quando)}`:'SEM AUTORIZAÇÃO',w3,'centro']])
 return campos(y,[['INSCRIÇÃO ESTADUAL',texto(emit,'IE'),1],['INSCR. ESTADUAL DO SUBST. TRIBUTÁRIO',texto(emit,'IEST'),1],['CNPJ',documentoDe(emit),1]])
}

function adicionais(nota:NotaLida,situacao:SituacaoDanfe){
 const inf=no(nota.inf,'infAdic'),refs=[...lista(nota.ide.NFref).map(ref=>texto(ref,'refNFe')),...nota.itens.map(item=>texto(no(item,'DFeReferenciado'),'chaveAcesso'))].filter(Boolean),tributos=texto(nota.icms,'vTotTrib')
 return [nota.teste?'NOTA EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL.':'',situacao==='cancelada'?'NOTA CANCELADA.':'',texto(nota.ide,'xJust')?`Emitida em contingência em ${dataBr(texto(nota.ide,'dhCont'))} ${horaBr(texto(nota.ide,'dhCont'))}: ${texto(nota.ide,'xJust')}.`:'',
  refs.length?`Nota(s) referenciada(s): ${[...new Set(refs)].map(chaveEmBlocos).join('; ')}.`:'',texto(inf,'infCpl'),tributos?`Valor aproximado dos tributos: R$ ${valorBr(tributos)}.`:''].filter(Boolean).join('\n')
}

/** Tabela de produtos. O IBS/CBS de cada item sai numa linha sob a descrição. */
function desenharItens(doc:Documento,nota:NotaLida,inicio:number,rodape:number,cabecalho:(y:number)=>number,titulo:(y:number,s:string)=>number){
 const colunas:[string,number,'esquerda'|'centro'|'direita'][]=[['CÓDIGO',46,'esquerda'],['DESCRIÇÃO DO PRODUTO',0,'esquerda'],['NCM/SH',36,'centro'],['CST',22,'centro'],['CFOP',22,'centro'],['UN',20,'centro'],['QUANT.',36,'direita'],['V. UNIT.',40,'direita'],['V. TOTAL',42,'direita'],['BC ICMS',40,'direita'],['V. ICMS',34,'direita'],['V. IPI',30,'direita'],['% ICMS',26,'direita'],['% IPI',24,'direita']]
 colunas[1][1]=W-colunas.reduce((total,coluna)=>total+coluna[1],0)
 const larguraDescricao=colunas[1][1]-4
 let y=0,topo=0
 const abrir=(base:number)=>{
  y=titulo(base,'DADOS DOS PRODUTOS / SERVIÇOS');topo=y;doc.fundo(X,y,W,11);let x=X
  for(const [nome,w] of colunas){doc.texto(x+1,y+7.5,nome,5.2,{largura:w-2,alinhar:'centro',negrito:true});x+=w}
  y+=11;doc.linha(X,y,X+W,y)
 }
 const fechar=(ate:number)=>{doc.caixa(X,topo,W,ate-topo);let x=X;for(const [,w] of colunas.slice(0,-1)){x+=w;doc.linha(x,topo,x,ate,{esp:0.3})}}
 abrir(inicio);let limite=rodape
 for(const item of nota.itens){
  const p=no(item,'prod'),imposto=no(item,'imposto'),grupoIcms=primeiro(no(imposto,'ICMS')),ipi=no(imposto,'IPI','IPITrib'),adicional=texto(item,'infAdProd'),ibs=no(imposto,'IBSCBS')
  const descricao=[...wrap(texto(p,'xProd'),6.6,larguraDescricao),...(adicional?wrap(adicional,5.8,larguraDescricao):[])].slice(0,12),detalhe=ibs?linhasIbs(ibs):[]
  const h=descricao.length*7.6+detalhe.length*6.8+4
  if(y+h>limite){fechar(y);doc.novaPagina();abrir(cabecalho(17));limite=FIM}
  const valores=[texto(p,'cProd'),'',texto(p,'NCM'),texto(grupoIcms,'orig')+(texto(grupoIcms,'CST')||texto(grupoIcms,'CSOSN')),texto(p,'CFOP'),texto(p,'uCom'),quantidadeBr(texto(p,'qCom')),valorBr(texto(p,'vUnCom'),casas(texto(p,'vUnCom'))),valorBr(texto(p,'vProd')),
   valorBr(texto(grupoIcms,'vBC')),valorBr(texto(grupoIcms,'vICMS')),valorBr(texto(ipi,'vIPI')),valorBr(texto(grupoIcms,'pICMS')),valorBr(texto(ipi,'pIPI'))]
  let x=X;colunas.forEach(([,w,alinhar],i)=>{if(i===1)descricao.forEach((s,k)=>doc.texto(x+2,y+7.6+k*7.6,s,6.6,{largura:w-4}));else{const v=valores[i],size=measure(v,6.6)<=w-3?6.6:5.4;doc.texto(x+1.5,y+7.6,v,size,{largura:w-3,alinhar})}x+=w})
  // Tributos novos numa linha própria, sob a descrição, com a largura das colunas que ficam vazias nela.
  detalhe.forEach((s,k)=>doc.texto(X+colunas[0][1]+2,y+7+descricao.length*7.6+k*6.8,s,5.6,{largura:W-colunas[0][1]-6,cor:'0.25 0.25 0.25'}))
  y+=h;doc.linha(X,y,X+W,y,{esp:0.25,tracejada:true})
 }
 fechar(Math.max(y,limite===FIM?y:limite))
}
const primeiro=(grupo:No|null)=>{const valor=grupo&&Object.values(grupo)[0];return (Array.isArray(valor)?valor[0]:valor) as No|null}
const casas=(valor:string)=>{const n=(valor.split('.')[1]??'').replace(/0+$/,'').length;return Math.min(4,Math.max(2,n))}
function linhasIbs(grupo:No){
 const g=no(grupo,'gIBSCBS'),sn=no(grupo,'gTribSN'),partes=[`IBS/CBS: CST ${texto(grupo,'CST')} cClassTrib ${texto(grupo,'cClassTrib')}`]
 if(g)partes.push(`BC ${valorBr(texto(g,'vBC'))}`,`IBS UF ${valorBr(texto(no(g,'gIBSUF'),'pIBSUF'))}% ${valorBr(texto(no(g,'gIBSUF'),'vIBSUF'))}`,`IBS Mun ${valorBr(texto(no(g,'gIBSMun'),'pIBSMun'))}% ${valorBr(texto(no(g,'gIBSMun'),'vIBSMun'))}`,`CBS ${valorBr(texto(no(g,'gCBS'),'pCBS'))}% ${valorBr(texto(no(g,'gCBS'),'vCBS'))}`)
 if(sn)partes.push(`no Simples: IBS ${valorBr(soma(sn,'vIBSSN'))} CBS ${valorBr(soma(sn,'vCBSSN'))}`)
 return [partes.join('  ')]
}
