import {COBRANCA_IBSCBS_DESDE,findIbsCbsClassification,IBSCBS_TAXED_CST} from '../../../shared/ibsCbs'

// Contas da NF-e/NFC-e: rateio do frete, ICMS, ICMS-ST, IPI, DIFAL, PIS/COFINS, IBS/CBS e os totais. Função pura sobre o
// pedido montado em ../nfe/nfePayload.ts (que já traz CST/CSOSN, alíquotas e o ICMS-ST da regra fiscal). O que a SEFAZ
// recusaria por falta de dado vira problema com o nome do produto.

type Row=Record<string,unknown>
export type Problema={campo:string;mensagem:string}
// Centavos, meio centavo para cima (longe do zero). O produto ×100 é lido com 12 algarismos significativos antes de
// arredondar, para o ponto flutuante não transformar 4,015 em 4,01 (4,015 é guardado como 4,01499999…).
export const dinheiro=(value:number)=>{const cents=Math.round(Number((Math.abs(value)*100).toPrecision(12)));return cents===0?0:Math.sign(value)*cents/100}
const n=(value:unknown)=>Number(value??0)||0
const s=(value:unknown)=>String(value??'').trim()

export type IbsCbsItem={cst:string;classe:string;regular:null|{base:number;pUf:number;vUf:number;pMun:number;vMun:number;vIbs:number;pCbs:number;vCbs:number;reducao:number;pUfEfet:number;pMunEfet:number;pCbsEfet:number}
 simples:null|{pIbs:number|null;vIbs:number|null;pCbs:number;vCbs:number}}
export type ItemCalculado={
 numero:number;dados:Row;frete:number;outros:number;desconto:number;valor:number
 /** ICMS próprio; a base já vem com a redução (percentual). */
 icms:{base:number;reducao:number;aliquota:number;valor:number}|null
 /** ICMS todo diferido (CST 51 com alíquota informada). */
 diferido:{base:number;aliquota:number;valor:number}|null
 st:{mva:number;reducao:number;base:number;aliquota:number;valor:number}|null
 difal:{base:number;aliquotaDestino:number;interestadual:number;fcp:number;valorFcp:number;valorDestino:number}|null
 ipi:{cst:string;enquadramento:string;base:number;aliquota:number;valor:number}|null
 pis:{cst:string;base:number;aliquota:number;valor:number}|null;cofins:{cst:string;base:number;aliquota:number;valor:number}|null
 ibscbs:IbsCbsItem|null;tributos:number|null;total:number
}
export type TotaisNota={produtos:number;frete:number;outros:number;desconto:number;baseIcms:number;icms:number;baseSt:number;st:number;ipi:number;pis:number;cofins:number;fcpDestino:number;icmsDestino:number;tributos:number|null;nota:number
 ibscbs:null|{base:number;uf:number;mun:number;ibs:number;cbs:number;temRegular:boolean;simples:null|{ibs:number|null;cbs:number}};notaComIbsCbs:number}

/** Reparte um valor pelos itens na proporção do valor de cada um; o último leva a sobra dos centavos. */
export function ratear(valores:number[],total:number){
 const soma=valores.reduce((a,b)=>a+b,0);let resta=dinheiro(total)
 return valores.map((valor,i)=>{if(i===valores.length-1)return dinheiro(resta);const parte=soma>0?dinheiro(total*valor/soma):0;resta=dinheiro(resta-parte);return parte})
}

// PIS/COFINS: até 28/02/2027 o grupo é obrigatório na NF-e; com a CBS cheia (março de 2027) deixa de existir.
const PIS_COFINS_ATE='2027-02-28'
const PADRAO_PIS_COFINS:Record<string,[number,number]>={lucro_presumido:[0.65,3],lucro_real:[1.65,7.6]}
const CST_ICMS=['00','10','20','30','40','41','50','51','60','70','90'],CSOSN=['101','102','103','201','202','203','300','400','500','900']

export function calcularNota(payload:Row,opcoes:{regime:string;dia:string;percentualTributos?:number|null}):{itens:ItemCalculado[];totais:TotaisNota;problemas:Problema[]}{
 const problemas:Problema[]=[],itens=(payload.items as Row[]??[]),entrada=n(payload.tipoOperacao)===0&&payload.tipoOperacao!==undefined
 const simples=['simples_nacional','simples_nacional_excesso','mei'].includes(opcoes.regime),consumidor=n(payload.consumidorFinal)===1
 const fretes=ratear(itens.map(item=>n(item.valorTotal)),n(payload.valorFrete)),outras=ratear(itens.map(item=>n(item.valorTotal)),n(payload.valorOutros))
 const calculados=itens.map((item,i):ItemCalculado=>{
  const produto=`"${s(item.descricao)}"`,erro=(campo:string,mensagem:string)=>problemas.push({campo:`itens[${i}].${campo}`,mensagem})
  const desconto=dinheiro(n(item.desconto)),frete=fretes[i]??0,outros=outras[i]??0,valor=dinheiro(n(item.valorTotal)-desconto+frete+outros)
  if(valor<0)erro('desconto',`O desconto do produto ${produto} é maior que o valor dele.`)
  const ipiDados=item.ipi as Row|undefined
  const ipi=ipiDados?{cst:s(ipiDados.cst),enquadramento:s(ipiDados.codigoEnquadramento)||'999',base:valor,aliquota:n(ipiDados.aliquota),valor:0}:null
  if(ipi){if(['00','49','50','99'].includes(ipi.cst))ipi.valor=dinheiro(ipi.base*ipi.aliquota/100);else ipi.base=0}
  // ICMS próprio. Para consumidor final, o IPI entra na base (Constituição, art. 155, § 2º, XI, a contrário).
  const cst=s(item.cst),csosn=s(item.csosn),aliquota=item.aliquotaIcms==null?null:n(item.aliquotaIcms)
  if(simples?!CSOSN.includes(csosn):!CST_ICMS.includes(cst)){
   if(csosn==='201')erro('csosn',`O CSOSN 201 do produto ${produto} (crédito do Simples com substituição tributária) ainda não é calculado pelo ERP. Fale com o contador sobre usar o 202.`)
   else if(simples)erro('csosn',`O CSOSN ${csosn||'(vazio)'} do produto ${produto} não é válido. Use 101, 102, 103, 202, 203, 300, 400, 500 ou 900.`)
   else erro('cst',`O CST ${cst||'(vazio)'} do produto ${produto} não é atendido. Use 00, 10, 20, 30, 40, 41, 50, 51, 60, 70 ou 90.`)
  }
  const destaca=simples?csosn==='900'&&aliquota!=null&&aliquota>0:['00','10','20','70','90'].includes(cst),aceitaReducao=['20','70','90'].includes(cst)||csosn==='900',reducaoIcms=aceitaReducao?n(item.percentualReducaoBc):0
  if(['20','70'].includes(cst)&&(reducaoIcms<=0||reducaoIcms>=100))erro('percentualReducaoBc',`O produto ${produto} está com CST ${cst} (base reduzida): informe no produto ou na regra fiscal o percentual de redução da base do ICMS, maior que 0 e menor que 100.`)
  const baseIcms=dinheiro(valor+(consumidor?ipi?.valor??0:0))
  const baseReduzida=dinheiro(baseIcms*(1-reducaoIcms/100)),icms=destaca?{base:baseReduzida,reducao:reducaoIcms,aliquota:aliquota??0,valor:dinheiro(baseReduzida*(aliquota??0)/100)}:null
  const diferido=cst==='51'&&aliquota?{base:baseIcms,aliquota,valor:dinheiro(baseIcms*aliquota/100)}:null
  if(csosn==='101'&&(aliquota==null||aliquota<=0||aliquota>5))erro('csosn',`O CSOSN 101 do produto ${produto} dá crédito de ICMS: informe na alíquota de ICMS o percentual de crédito do Simples (até 5%) ou use o CSOSN 102.`)
  // ICMS-ST: a regra fiscal diz a MVA e a alíquota; aqui se calcula com frete e IPI na base.
  const pedeSt=['10','30','70'].includes(cst)||['202','203'].includes(csosn),temSt=item.aliquotaIcmsSt!=null
  if(pedeSt&&!temSt)erro('st',`O produto ${produto} está com ${simples?`CSOSN ${csosn}`:`CST ${cst}`} (substituição tributária), mas nenhuma regra fiscal traz a MVA e a alíquota do ICMS-ST.`)
  let st:ItemCalculado['st']=null
  if(temSt){
   const mva=n(item.percentualMvaSt),reducao=n(item.percentualReducaoBcSt),aliquotaSt=n(item.aliquotaIcmsSt)
   const base=dinheiro((valor+(ipi?.valor??0))*(1+mva/100)*(1-reducao/100))
   // No Simples não há ICMS próprio destacado, mas ele é descontado do ST pela alíquota interna ou interestadual.
   const proprio=icms?.valor??dinheiro(valor*n(simples?item.aliquotaIcms:0)/100)
   st={mva,reducao,base,aliquota:aliquotaSt,valor:Math.max(0,dinheiro(base*aliquotaSt/100-proprio))}
  }
  let difal:ItemCalculado['difal']=null
  if(item.gerarDifal===true){
   const interestadual=n(item.aliquotaInterestadual),destino=n(item.aliquotaIcmsUfDest),fcp=n(item.percentualFcpUfDest)
   if(![4,7,12].includes(interestadual))erro('difal',`A alíquota interestadual do DIFAL do produto ${produto} precisa ser 4, 7 ou 12%.`)
   if(destino<=0)erro('difal',`Informe na regra fiscal a alíquota de ICMS do estado de destino para o DIFAL do produto ${produto}.`)
   difal={base:baseIcms,aliquotaDestino:destino,interestadual,fcp,valorFcp:dinheiro(baseIcms*fcp/100),valorDestino:Math.max(0,dinheiro(baseIcms*(destino-interestadual)/100))}
  }
  // PIS e COFINS: o ICMS destacado sai da base (STF, Tema 69).
  const contribuicao=(cstDoItem:unknown,aliquotaDoItem:unknown,qual:0|1)=>{
   if(opcoes.dia>PIS_COFINS_ATE)return null
   const nome=qual?'COFINS':'PIS',codigo=s(cstDoItem)||(simples?(entrada?'98':'49'):'')
   if(!codigo){erro(qual?'cstCofins':'cstPis',`Informe o CST de PIS/COFINS no produto ${produto}.`);return null}
   if(codigo==='03'||!/^\d{2}$/.test(codigo)){erro(qual?'cstCofins':'cstPis',`O CST ${codigo} de ${nome} do produto ${produto} não é atendido.`);return null}
   const tributa=['01','02'].includes(codigo),p=aliquotaDoItem!=null?n(aliquotaDoItem):codigo==='01'?PADRAO_PIS_COFINS[opcoes.regime]?.[qual]:undefined
   if(tributa&&p===undefined){erro(qual?'cstCofins':'cstPis',`Informe na regra fiscal a alíquota de ${nome} do produto ${produto} (CST ${codigo}).`);return null}
   if(!tributa&&(Number(codigo)<10||!p))return {cst:codigo,base:0,aliquota:0,valor:0}
   const base=Math.max(0,dinheiro(valor-(icms?.valor??0)))
   return {cst:codigo,base,aliquota:p??0,valor:dinheiro(base*(p??0)/100)}
  }
  const pis=contribuicao(item.cstPis,item.aliquotaPis,0),cofins=contribuicao(item.cstCofins,item.aliquotaCofins,1)
  const ibscbs=calcularIbsCbs(item,opcoes.regime,s(payload.tipoRegimeIbsCbs)==='1',valor,dinheiro((icms?.valor??0)+(difal?.valorDestino??0)+(difal?.valorFcp??0)+(pis?.valor??0)+(cofins?.valor??0)),mensagem=>erro('ibscbs',mensagem.replace('{produto}',produto)))
  const tributos=consumidor&&opcoes.percentualTributos!=null?dinheiro(valor*opcoes.percentualTributos/100):null
  return {numero:i+1,dados:item,frete,outros,desconto,valor,icms,diferido,st,difal,ipi,pis,cofins,ibscbs,tributos,total:dinheiro(valor+(st?.valor??0)+(ipi?.valor??0))}
 })
 const soma=(campo:(item:ItemCalculado)=>number)=>dinheiro(calculados.reduce((total,item)=>total+campo(item),0))
 const comIbs=calculados.filter(item=>item.ibscbs),sn=comIbs.filter(item=>item.ibscbs!.simples)
 const nota=soma(item=>item.total),uf=soma(i=>i.ibscbs?.regular?.vUf??0),mun=soma(i=>i.ibscbs?.regular?.vMun??0),cbs=soma(i=>i.ibscbs?.regular?.vCbs??0)
 const totais:TotaisNota={produtos:soma(i=>n(i.dados.valorTotal)),frete:soma(i=>i.frete),outros:soma(i=>i.outros),desconto:soma(i=>i.desconto),baseIcms:soma(i=>i.icms?.base??i.diferido?.base??0),icms:soma(i=>i.icms?.valor??0),
  baseSt:soma(i=>i.st?.base??0),st:soma(i=>i.st?.valor??0),ipi:soma(i=>i.ipi?.valor??0),pis:soma(i=>i.pis?.valor??0),cofins:soma(i=>i.cofins?.valor??0),fcpDestino:soma(i=>i.difal?.valorFcp??0),icmsDestino:soma(i=>i.difal?.valorDestino??0),
  tributos:calculados.some(i=>i.tributos!==null)?soma(i=>i.tributos??0):null,nota,
  ibscbs:comIbs.length?{base:soma(i=>i.ibscbs?.regular?.base??0),uf,mun,ibs:dinheiro(uf+mun),cbs,temRegular:comIbs.some(i=>i.ibscbs!.regular),
   simples:sn.length?{ibs:sn.some(i=>i.ibscbs!.simples!.vIbs!==null)?soma(i=>i.ibscbs?.simples?.vIbs??0):null,cbs:soma(i=>i.ibscbs?.simples?.vCbs??0)}:null}:null,
  notaComIbsCbs:dinheiro(nota+(opcoes.dia>=COBRANCA_IBSCBS_DESDE?uf+mun+cbs:0))}
 return {itens:calculados,totais,problemas}
}

/** Valor do item com IBS/CBS (campo vItem): antes de 01/03/2027 os dois não somam. */
export const totalComIbsCbs=(item:ItemCalculado,dia:string)=>dinheiro(item.total+(dia>=COBRANCA_IBSCBS_DESDE?(item.ibscbs?.regular?.vIbs??0)+(item.ibscbs?.regular?.vCbs??0):0))

function calcularIbsCbs(item:Row,regime:string,regimeRegular:boolean,valor:number,tributosForaDaBase:number,erro:(mensagem:string)=>void):IbsCbsItem|null{
 const dados=item.ibscbs as Row|undefined
 if(!dados)return null
 const cst=s(dados.cst),classe=s(dados.cClassTrib),simplesNacional=['simples_nacional','simples_nacional_excesso'].includes(regime)
 if(['510','515'].includes(cst)){erro(`A classificação ${classe} do produto {produto} é de diferimento do IBS/CBS, que o ERP ainda não calcula.`);return null}
 const taxado=IBSCBS_TAXED_CST.includes(cst)&&dados.aliquotaIbsEstadual!=null
 const tsn=dados.tributacaoSimples as Row|undefined
 // CRT 1: só o grupo do Simples. CRT 2 (excesso de sublimite): IBS no regime normal, CBS pelo Simples.
 const soSimples=simplesNacional&&!regimeRegular&&regime==='simples_nacional'
 const simples=tsn?{pIbs:tsn.aliquotaIbsSimples==null?null:n(tsn.aliquotaIbsSimples),vIbs:tsn.aliquotaIbsSimples==null?null:dinheiro(valor*n(tsn.aliquotaIbsSimples)/100),pCbs:n(tsn.aliquotaCbsSimples),vCbs:dinheiro(valor*n(tsn.aliquotaCbsSimples)/100)}:null
 if(!taxado||soSimples)return {cst,classe,regular:null,simples}
 const base=Math.max(0,dinheiro(valor-tributosForaDaBase)),reducao=findIbsCbsClassification(classe)?.reducao??0
 const efetiva=(p:number)=>Math.round(p*(1-reducao/100)*10000)/10000
 const pUf=n(dados.aliquotaIbsEstadual),pMun=n(dados.aliquotaIbsMunicipal),pCbs=n(dados.aliquotaCbs),pUfEfet=efetiva(pUf),pMunEfet=efetiva(pMun),pCbsEfet=efetiva(pCbs)
 const vUf=dinheiro(base*pUfEfet/100),vMun=dinheiro(base*pMunEfet/100)
 return {cst,classe,simples,regular:{base,pUf,vUf,pMun,vMun,vIbs:dinheiro(vUf+vMun),pCbs,vCbs:dinheiro(base*pCbsEfet/100),reducao,pUfEfet,pMunEfet,pCbsEfet}}
}
