import {XMLParser} from 'fast-xml-parser'
import {municipioIbge} from './municipiosIbge'

// Leitor do XML da NFS-e autorizada pelo governo (leiaute 1.02), para montar o DANFSe (NT 008/2026).
// Desde 03/08/2026 o governo não gera mais o PDF pela API (NT 008, item 1): o emissor gera a partir do XML autorizado, e o
// DANFSe só pode mostrar o que está no XML (item 2.1). Por isso este módulo lê só o XML; nada vem do cadastro do ERP.
// Os textos das opções (situação, regime, tipo de retenção…) são os do próprio leiaute (governo/esquemas/*.xsd).

type No=Record<string,unknown>
export type Endereco={logradouro:string|null;municipio:string|null;codigoMunicipio:string|null;cep:string|null}
export type Pessoa={documento:string|null;inscricaoMunicipal:string|null;nome:string|null;telefone:string|null;email:string|null;endereco:Endereco}
export type NfseLida={
 chave:string;numero:string|null;competencia:string|null;emitidaEm:string|null;dps:{numero:string|null;serie:string|null;emitidaEm:string|null}
 emitente:string|null;situacao:string|null;finalidade:string|null;ambiente:'producao'|'homologacao';ambienteGerador:string|null
 municipioEmissor:string|null
 prestador:Pessoa&{simplesNacional:string|null;regimeApuracaoSN:string|null}
 tomador:Pessoa|null;destinatario:Pessoa|'tomador'|null;intermediario:Pessoa|null
 servico:{codigoTributacao:string|null;codigoNbs:string|null;localPrestacao:string|null;descricaoCodigo:string|null;descricao:string|null}
 issqn:{tributacao:string|null;incidencia:string|null;regimeEspecial:string|null;imunidade:string|null;suspensao:string|null;processoSuspensao:string|null
  beneficio:string|null;calculoBeneficio:string|null;deducoes:string|null;descontoIncondicionado:string|null;baseCalculo:string|null;aliquota:string|null;retencao:string|null;apurado:string|null}|null
 federal:{irrf:string|null;previdenciaria:string|null;sociais:string|null;pis:string|null;cofins:string|null;descricaoSociais:string|null}
 ibsCbs:{cstClass:string|null;operacao:string|null;exclusoes:string|null;baseCalculo:string|null;reducoes:string|null;aliquotasIbs:string|null
  efetivaMun:string|null;valorMun:string|null;efetivaUf:string|null;valorUf:string|null;totalIbs:string|null;aliquotaCbs:string|null;efetivaCbs:string|null;totalCbs:string|null}|null
 totais:{servico:string|null;descontoIncondicionado:string|null;descontoCondicionado:string|null;retencoes:string|null;liquido:string|null;ibsCbs:string|null;liquidoComIbsCbs:string|null}
 informacoes:string
}

const parser=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@',removeNSPrefix:true,parseTagValue:false,trimValues:true,isArray:name=>name==='gItemPed'})
const no=(v:unknown):No=>(v&&typeof v==='object'&&!Array.isArray(v)?v as No:{})
const txt=(v:unknown):string|null=>{if(v===undefined||v===null||typeof v==='object')return null;const s=String(v).trim();return s?s:null}
const caminho=(raiz:unknown,...partes:string[])=>partes.reduce<unknown>((atual,parte)=>no(atual)[parte],raiz)
const pega=(raiz:unknown,...partes:string[])=>txt(caminho(raiz,...partes))

// Formatação (NT 008, item 2.4.5: máscaras dos campos).
const num=(v:string|null)=>v===null?null:Number(v)
export const reais=(v:string|null)=>v===null||Number.isNaN(Number(v))?null:'R$ '+Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})
const pct=(v:string|null)=>v===null||Number.isNaN(Number(v))?null:Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%'
const soma=(...valores:(string|null)[])=>valores.some(v=>v!==null)?String(valores.reduce((t,v)=>t+(num(v)||0),0)):null
// Telefone brasileiro com DDD: (81) 9865-4113 / (81) 99865-4113; outro formato fica como veio.
const telefone=(v:string|null)=>{const d=v?.replace(/\D/g,'')??'';return d.length===10||d.length===11?`(${d.slice(0,2)}) ${d.slice(2,-4)}-${d.slice(-4)}`:v}
export function documento(v:string|null){
 if(!v)return null
 if(/^[0-9A-Z]{12}\d{2}$/.test(v))return v.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/,'$1.$2.$3/$4-$5')
 if(/^\d{11}$/.test(v))return v.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4')
 return v
}
const cep=(v:string|null)=>v&&/^\d{8}$/.test(v)?v.replace(/^(\d{2})(\d{3})(\d{3})$/,'$1.$2-$3'):v
const data=(v:string|null)=>{const m=v?.match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:v}
// Data e hora como estão no XML (horário do emissor, com o fuso informado), sem converter.
const dataHora=(v:string|null)=>{const m=v?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}`:v}
const codigoTrib=(v:string|null)=>v&&/^\d{6}$/.test(v)?v.replace(/^(\d{2})(\d{2})(\d{2})$/,'$1.$2.$3'):v
const nbs=(v:string|null)=>v&&/^\d{9}$/.test(v)?v.replace(/^(\d)(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3.$4'):v
const municipio=(codigo:string|null)=>{const m=municipioIbge(codigo);return m?`${m.nome} / ${m.uf}`:null}
const juntar=(sep:string,...partes:(string|null)[])=>{const v=partes.filter(Boolean);return v.length?v.join(sep):null}

// Descrições do leiaute (XSD 1.02).
const OPCOES={
 tpEmit:{'1':'Prestador','2':'Tomador','3':'Intermediário'},
 cStat:{'100':'NFS-e Gerada','102':'NFS-e de Decisão Judicial','103':'NFS-e Avulsa','107':'NFS-e MEI'},
 finNFSe:{'0':'NFS-e regular'},
 ambGer:{'1':'Prefeitura','2':'Sistema Nacional da NFS-e'},
 opSimpNac:{'1':'Não Optante','2':'Optante - MEI','3':'Optante - ME/EPP'},
 regApTribSN:{'1':'Regime de apuração dos tributos federais e municipal pelo SN','2':'Regime de apuração dos tributos federais pelo SN e ISSQN por fora do SN conforme respectiva legislação municipal do tributo',
  '3':'Regime de apuração dos tributos federais e municipal por fora do SN conforme respectivas legislações federal e municipal de cada tributo'},
 regEspTrib:{'0':'Nenhum','1':'Ato Cooperado (Cooperativa)','2':'Estimativa','3':'Microempresa Municipal','4':'Notário ou Registrador','5':'Profissional Autônomo','6':'Sociedade de Profissionais','9':'Outros'},
 tribISSQN:{'1':'Operação Tributável','2':'Imunidade','3':'Exportação de Serviço','4':'Não Incidência'},
 tpImunidade:{'0':'Imunidade (tipo não informado na nota de origem)','1':'Patrimônio, renda ou serviços, uns dos outros (CF88, Art 150, VI, a)','2':'Templos de qualquer culto (CF88, Art 150, VI, b)',
  '3':'Patrimônio, renda ou serviços dos partidos políticos, inclusive suas fundações, das entidades sindicais dos trabalhadores, das instituições de educação e de assistência social, sem fins lucrativos',
  '4':'Livros, jornais, periódicos e o papel destinado a sua impressão (CF88, Art 150, VI, d)','5':'Fonogramas e videofonogramas musicais produzidos no Brasil'},
 tpSusp:{'1':'Exigibilidade Suspensa por Decisão Judicial','2':'Exigibilidade Suspensa por Processo Administrativo'},
 tpBM:{'1':'Isenção','2':'Redução da BC em percentual','3':'Redução da BC em valor','4':'Alíquota Diferenciada'},
 tpRetISSQN:{'1':'Não Retido','2':'Retido pelo Tomador','3':'Retido pelo Intermediário'},
 tpRetPisCofins:{'0':'PIS/COFINS/CSLL Não Retidos','1':'PIS/COFINS Retidos','2':'PIS/COFINS Não Retidos','3':'PIS/COFINS/CSLL Retidos','4':'PIS/COFINS Retidos, CSLL Não Retido',
  '5':'PIS Retido, COFINS/CSLL Não Retido','6':'COFINS Retido, PIS/CSLL Não Retido','7':'PIS Não Retido, COFINS/CSLL Retidos','8':'PIS/COFINS Não Retidos, CSLL Retido','9':'COFINS Não Retido, PIS/CSLL Retidos'},
} as const
const opcao=(tabela:keyof typeof OPCOES,codigo:string|null)=>codigo===null?null:((OPCOES[tabela] as Record<string,string>)[codigo]??codigo)

function endereco(end:unknown):Endereco{
 const nac=no(caminho(end,'endNac')),ext=no(caminho(end,'endExt'))
 const cMun=txt(nac.cMun)
 const cidadeExt=juntar(' / ',txt(ext.xCidade),txt(ext.xEstProvReg),txt(ext.cPais))
 return {logradouro:juntar(', ',pega(end,'xLgr'),pega(end,'nro'),pega(end,'xCpl'),pega(end,'xBairro')),municipio:cMun?municipio(cMun):cidadeExt,
  codigoMunicipio:cMun,cep:txt(nac.CEP)?cep(txt(nac.CEP)):txt(ext.cEndPost)}
}
function pessoa(p:unknown):Pessoa|null{
 const v=no(p);if(!Object.keys(v).length)return null
 return {documento:documento(txt(v.CNPJ)??txt(v.CPF)??txt(v.NIF)),inscricaoMunicipal:txt(v.IM),nome:txt(v.xNome),telefone:telefone(txt(v.fone)),email:txt(v.email),endereco:endereco(v.end)}
}

export class NfseXmlInvalido extends Error{constructor(message:string){super(message);this.name='NfseXmlInvalido'}}

/** Lê o XML autorizado da NFS-e (como o governo devolve) e prepara os campos do DANFSe. */
export function lerNfseXml(xml:string):NfseLida{
 if(xml.length>5*1024*1024)throw new NfseXmlInvalido('XML da NFS-e grande demais.')
 const raiz=no(parser.parse(xml).NFSe),inf=no(raiz.infNFSe),dps=no(caminho(inf,'DPS','infDPS'))
 const id=txt(inf['@Id'])
 if(!id||!/^NFS[0-9A-Z]{50}$/.test(id))throw new NfseXmlInvalido('XML sem NFS-e autorizada (infNFSe/@Id).')
 const emit=no(inf.emit),valoresNfse=no(inf.valores),prestDps=no(dps.prest)
 const tribMun=no(caminho(dps,'valores','trib','tribMun')),tribFed=no(caminho(dps,'valores','trib','tribFed')),piscofins=no(tribFed.piscofins)
 const desc=no(caminho(dps,'valores','vDescCondIncond')),ibs=no(inf.IBSCBS),ibsVal=no(ibs.valores),tot=no(ibs.totCIBS)

 // Prestador: o que a DPS informou; nome, endereço e contato vêm do grupo emit quando o prestador é o emitente (tpEmit 1).
 const prestadorEmite=(txt(dps.tpEmit)??'1')==='1'
 const enderEmit=no(emit.enderNac)
 const prest=pessoa(prestDps)??{documento:null,inscricaoMunicipal:null,nome:null,telefone:null,email:null,endereco:{logradouro:null,municipio:null,codigoMunicipio:null,cep:null}}
 if(prestadorEmite){
  prest.documento??=documento(txt(emit.CNPJ)??txt(emit.CPF));prest.inscricaoMunicipal??=txt(emit.IM);prest.nome??=txt(emit.xNome)
  prest.telefone??=telefone(txt(emit.fone));prest.email??=txt(emit.email)
  if(!prest.endereco.logradouro&&!prest.endereco.codigoMunicipio){
   const cMun=txt(enderEmit.cMun)
   prest.endereco={logradouro:juntar(', ',txt(enderEmit.xLgr),txt(enderEmit.nro),txt(enderEmit.xCpl),txt(enderEmit.xBairro)),
    municipio:cMun?municipio(cMun)??juntar(' / ',txt(inf.xLocEmi),txt(enderEmit.UF)):null,codigoMunicipio:cMun,cep:cep(txt(enderEmit.CEP))}
  }
 }

 // ISSQN: o bloco some quando não há incidência (NT 008, nota 4).
 const tribISSQN=txt(tribMun.tribISSQN)
 const pais=(c:string|null)=>c??'BR'
 const localPrest=txt(caminho(dps,'serv','locPrest','cLocPrestacao'))
 const issqn=tribISSQN&&tribISSQN!=='4'?{
  tributacao:opcao('tribISSQN',tribISSQN),
  incidencia:juntar(' / ',txt(inf.xLocIncid)??municipioIbge(txt(inf.cLocIncid))?.nome??null,municipioIbge(txt(inf.cLocIncid))?.uf??null,pais(txt(tribMun.cPaisResult))),
  regimeEspecial:opcao('regEspTrib',pega(prestDps,'regTrib','regEspTrib')),imunidade:opcao('tpImunidade',txt(tribMun.tpImunidade)),
  suspensao:opcao('tpSusp',pega(tribMun,'exigSusp','tpSusp')),processoSuspensao:pega(tribMun,'exigSusp','nProcesso'),
  beneficio:opcao('tpBM',txt(valoresNfse.tpBM)),calculoBeneficio:reais(txt(valoresNfse.vCalcBM)??pega(tribMun,'BM','vRedBCBM')),
  deducoes:reais(soma(txt(valoresNfse.vCalcAjusteBCISSQN),pega(dps,'valores','vAjusteBC','vAjusteBCISSQN'))),descontoIncondicionado:reais(txt(desc.vDescIncond)),
  baseCalculo:reais(txt(valoresNfse.vBC)),aliquota:pct(txt(valoresNfse.pAliqAplic)),retencao:opcao('tpRetISSQN',txt(tribMun.tpRetISSQN)),apurado:reais(txt(valoresNfse.vISSQN)),
 }:null

 // PIS/COFINS retidos (tpRetPisCofins 1): os valores entram em "Contribuições sociais - retidas" e o débito próprio fica zero.
 const tpRet=txt(piscofins.tpRetPisCofins),retidos=tpRet==='1'
 const federal={irrf:reais(txt(tribFed.vRetIRRF)),previdenciaria:reais(txt(tribFed.vRetCP)),
  sociais:reais(retidos?soma(txt(tribFed.vRetCSLL),txt(piscofins.vPis),txt(piscofins.vCofins)):txt(tribFed.vRetCSLL)),
  pis:reais(retidos?'0':txt(piscofins.vPis)),cofins:reais(retidos?'0':txt(piscofins.vCofins)),descricaoSociais:opcao('tpRetPisCofins',tpRet)}

 const gIBSCBS=no(caminho(dps,'IBSCBS','valores','trib','gIBSCBS')),tribIbs=no(caminho(dps,'IBSCBS','valores','trib'))
 const temIbs=Object.keys(ibs).length>0
 const ibsCbs=temIbs?{
  cstClass:juntar(' / ',txt(gIBSCBS.CST)??txt(tribIbs.CST),txt(gIBSCBS.cClassTrib)??txt(tribIbs.cClassTrib)),
  operacao:juntar(' / ',pega(dps,'IBSCBS','cIndOp'),txt(ibs.cLocalidadeIncid),txt(ibs.xLocalidadeIncid),municipioIbge(txt(ibs.cLocalidadeIncid))?.uf??null),
  exclusoes:reais(soma(txt(desc.vDescIncond),txt(ibsVal.vCalcAjusteBCIBSCBS),txt(ibsVal.vCalcAjusteBCLocImoveis),txt(valoresNfse.vISSQN),txt(piscofins.vPis),txt(piscofins.vCofins))),
  baseCalculo:reais(txt(ibsVal.vBC)),
  reducoes:juntar(' / ',pct(pega(ibsVal,'uf','pRedAliqUF')),pct(pega(ibsVal,'mun','pRedAliqMun')),pct(pega(ibsVal,'fed','pRedAliqCBS'))),
  aliquotasIbs:juntar(' / ',pct(pega(ibsVal,'uf','pIBSUF')),pct(pega(ibsVal,'mun','pIBSMun'))),
  efetivaMun:pct(pega(ibsVal,'mun','pAliqEfetMun')),valorMun:reais(pega(tot,'gIBS','gIBSMunTot','vIBSMun')),
  efetivaUf:pct(pega(ibsVal,'uf','pAliqEfetUF')),valorUf:reais(pega(tot,'gIBS','gIBSUFTot','vIBSUF')),totalIbs:reais(pega(tot,'gIBS','vIBSTot')),
  aliquotaCbs:pct(pega(ibsVal,'fed','pCBS')),efetivaCbs:pct(pega(ibsVal,'fed','pAliqEfetCBS')),totalCbs:reais(pega(tot,'gCBS','vCBS')),
 }:null

 // Informações complementares (NT 008, item 2.4.5): na ordem e separadas por "|"; totais aproximados sempre (nota 10).
 const compl=no(caminho(dps,'serv','infoCompl')),obra=no(caminho(dps,'serv','obra'))
 const itensPed=(Array.isArray(compl.gItemPed)?compl.gItemPed:[]).map(g=>txt(no(g).xItemPed)).filter(Boolean)
 const totTrib=no(caminho(dps,'valores','trib','totTrib')),vTot=no(totTrib.vTotTrib),pTot=no(totTrib.pTotTrib)
 const aproximados=Object.keys(vTot).length?`Federais: ${reais(txt(vTot.vTotTribFed))??'R$ 0,00'} ; Estaduais: ${reais(txt(vTot.vTotTribEst))??'R$ 0,00'} ; Municipais: ${reais(txt(vTot.vTotTribMun))??'R$ 0,00'}`
  :Object.keys(pTot).length?`Federais: ${pct(txt(pTot.pTotTribFed))??'0,00%'} ; Estaduais: ${pct(txt(pTot.pTotTribEst))??'0,00%'} ; Municipais: ${pct(txt(pTot.pTotTribMun))??'0,00%'}`
  :txt(totTrib.pTotTribSN)?`Simples Nacional: ${pct(txt(totTrib.pTotTribSN))}`:'Não informados'
 const partes=[
  txt(compl.xInfComp)&&`Inf. Cont.: ${txt(compl.xInfComp)}`,pega(dps,'subst','chSubstda')&&`NFS-e Subst.: ${pega(dps,'subst','chSubstda')}`,txt(compl.docRef)&&`Doc. Ref.: ${txt(compl.docRef)}`,
  txt(obra.cObra)&&`Cod. Obra: ${txt(obra.cObra)}`,(txt(obra.inscImobFisc)??pega(dps,'IBSCBS','imovel','inscImobFisc'))&&`Insc. Imob.: ${txt(obra.inscImobFisc)??pega(dps,'IBSCBS','imovel','inscImobFisc')}`,
  pega(dps,'serv','atvEvento','idAtvEvt')&&`Cod. Evt.: ${pega(dps,'serv','atvEvento','idAtvEvt')}`,txt(compl.idDocTec)&&`Doc. Tec.: ${txt(compl.idDocTec)}`,
  txt(compl.xPed)&&`Núm. Ped.: ${txt(compl.xPed)}`,itensPed.length?`Item Ped.: ${itensPed.join(', ')}`:null,txt(inf.xOutInf)&&`Inf. A. T. Mun.: ${txt(inf.xOutInf)}`,
 ].filter(Boolean) as string[]
 const informacoes=[...partes,`Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: ${aproximados}`].join(' | ')

 // Destinatário: indDest 0 = o próprio tomador (NT 008, nota 3).
 const destinatario=txt(dps.indDest)==='0'?'tomador' as const:pessoa(dps.dest)
 const tpAmb=txt(dps.tpAmb)
 return {
  chave:id.slice(3),numero:txt(inf.nNFSe),competencia:data(txt(dps.dCompet)),emitidaEm:dataHora(txt(inf.dhProc)),
  dps:{numero:txt(dps.nDPS),serie:txt(dps.serie),emitidaEm:dataHora(txt(dps.dhEmi))},
  emitente:opcao('tpEmit',txt(dps.tpEmit)),situacao:opcao('cStat',txt(inf.cStat)),finalidade:opcao('finNFSe',txt(dps.finNFSe)??pega(dps,'IBSCBS','finNFSe')),
  ambiente:tpAmb==='1'?'producao':'homologacao',ambienteGerador:opcao('ambGer',txt(inf.ambGer)),
  municipioEmissor:txt(inf.xLocEmi)?juntar(' / ',txt(inf.xLocEmi),txt(enderEmit.UF)??municipioIbge(txt(dps.cLocEmi))?.uf??null):municipio(txt(dps.cLocEmi)),
  prestador:{...prest,simplesNacional:opcao('opSimpNac',pega(prestDps,'regTrib','opSimpNac')),regimeApuracaoSN:opcao('regApTribSN',pega(prestDps,'regTrib','regApTribSN'))},
  tomador:pessoa(dps.toma),destinatario,intermediario:pessoa(dps.interm),
  servico:{codigoTributacao:juntar(' / ',codigoTrib(pega(dps,'serv','cServ','cTribNac')),pega(dps,'serv','cServ','cTribMun')),codigoNbs:nbs(pega(dps,'serv','cServ','cNBS')),
   localPrestacao:juntar(' / ',txt(inf.xLocPrestacao)??municipioIbge(localPrest)?.nome??null,municipioIbge(localPrest)?.uf??null,pais(pega(dps,'serv','locPrest','cPaisPrestacao'))),
   descricaoCodigo:txt(inf.xTribMun)??txt(inf.xTribNac),descricao:pega(dps,'serv','cServ','xDescServ')},
  issqn,federal,ibsCbs,
  totais:{servico:reais(pega(dps,'valores','vServPrest','vServ')),descontoIncondicionado:reais(txt(desc.vDescIncond)),descontoCondicionado:reais(txt(desc.vDescCond)),
   retencoes:reais(txt(valoresNfse.vTotalRet)),liquido:reais(txt(valoresNfse.vLiq)),ibsCbs:reais(soma(pega(tot,'gIBS','vIBSTot'),pega(tot,'gCBS','vCBS'))),liquidoComIbsCbs:reais(txt(tot.vTotNF))},
  informacoes,
 }
}
