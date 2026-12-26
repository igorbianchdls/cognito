// Endereços dos serviços da SEFAZ para NF-e (modelo 55) e NFC-e (65), por estado atendido.
// Estados atendidos: os 16 que autorizam na SEFAZ Virtual do RS (SVRS) e Pernambuco (servidor próprio na NF-e; a NFC-e
// de PE também é na SVRS). Fonte: portal da SVRS e relação de serviços do Portal da NF-e. README desta pasta, "Estados".
//
// ERP_SEFAZ_URL (só para testes): troca a base de todos os serviços, ex. http://127.0.0.1:4020 → <base>/<autorizador>/<serviço>.

export type AmbienteSefaz='homologacao'|'producao'
export type ModeloNota=55|65
export type ServicoSefaz='autorizacao'|'consulta'|'status'|'inutilizacao'|'evento'|'distribuicao'
/** svrs/pe: autorizadores normais; svrsNfce: NFC-e na SVRS; svcAn/svcRs: contingência da NF-e; an: Ambiente Nacional. */
export type Autorizador='svrs'|'pe'|'svrsNfce'|'svcAn'|'svcRs'|'an'

const SVRS_CAMINHOS={autorizacao:'NfeAutorizacao/NFeAutorizacao4.asmx',consulta:'NfeConsulta/NfeConsulta4.asmx',status:'NfeStatusServico/NfeStatusServico4.asmx',
 inutilizacao:'nfeinutilizacao/nfeinutilizacao4.asmx',evento:'recepcaoevento/recepcaoevento4.asmx'}
const SVAN_CAMINHOS={autorizacao:'NFeAutorizacao4/NFeAutorizacao4.asmx',consulta:'NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',status:'NFeStatusServico4/NFeStatusServico4.asmx',evento:'NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx'}
const SERVICOS:Record<Autorizador,{base:Record<AmbienteSefaz,string>;caminhos:Partial<Record<ServicoSefaz,string>>}>={
 svrs:{base:{producao:'https://nfe.svrs.rs.gov.br/ws',homologacao:'https://nfe-homologacao.svrs.rs.gov.br/ws'},caminhos:SVRS_CAMINHOS},
 svrsNfce:{base:{producao:'https://nfce.svrs.rs.gov.br/ws',homologacao:'https://nfce-homologacao.svrs.rs.gov.br/ws'},caminhos:SVRS_CAMINHOS},
 pe:{base:{producao:'https://nfe.sefaz.pe.gov.br/nfe-service/services',homologacao:'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services'},
  caminhos:{autorizacao:'NFeAutorizacao4',consulta:'NFeConsultaProtocolo4',status:'NFeStatusServico4',inutilizacao:'NFeInutilizacao4',evento:'NFeRecepcaoEvento4'}},
 svcAn:{base:{producao:'https://www.sefazvirtual.fazenda.gov.br',homologacao:'https://hom.sefazvirtual.fazenda.gov.br'},caminhos:SVAN_CAMINHOS},
 svcRs:{base:{producao:'https://nfe.svrs.rs.gov.br/ws',homologacao:'https://nfe-homologacao.svrs.rs.gov.br/ws'},caminhos:SVRS_CAMINHOS},
 an:{base:{producao:'https://www.nfe.fazenda.gov.br',homologacao:'https://hom1.nfe.fazenda.gov.br'},caminhos:{evento:'NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',distribuicao:'NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx'}},
}
const AN_DISTRIBUICAO:Record<AmbienteSefaz,string>={producao:'https://www1.nfe.fazenda.gov.br',homologacao:'https://hom1.nfe.fazenda.gov.br'}

/** Operação de cada serviço: namespace do WSDL e nome da operação (vai no action do SOAP 1.2). */
export const OPERACOES:Record<ServicoSefaz,{wsdl:string;operacao:string}>={
 autorizacao:{wsdl:'NFeAutorizacao4',operacao:'nfeAutorizacaoLote'},consulta:{wsdl:'NFeConsultaProtocolo4',operacao:'nfeConsultaNF'},status:{wsdl:'NFeStatusServico4',operacao:'nfeStatusServicoNF'},
 inutilizacao:{wsdl:'NFeInutilizacao4',operacao:'nfeInutilizacaoNF'},evento:{wsdl:'NFeRecepcaoEvento4',operacao:'nfeRecepcaoEvento'},distribuicao:{wsdl:'NFeDistribuicaoDFe',operacao:'nfeDistDFeInteresse'},
}

type Estado={codigo:string;nome:string;fuso:string;/** Endereço do QR Code e da consulta por chave da NFC-e. */ nfce:{qr:Record<AmbienteSefaz,string>;consulta:Record<AmbienteSefaz,string>}}
const enderecosNfce=(qrProducao:string,qrHomologacao:string,consulta:string,consultaHomologacao=consulta)=>({qr:{producao:qrProducao,homologacao:qrHomologacao},consulta:{producao:consulta,homologacao:consultaHomologacao}})
// Os endereços da NFC-e são publicados por cada estado e as listas divergem em alguns; aqui vale o da maioria das fontes.
// Um endereço errado aparece logo no teste em homologação: a SEFAZ recusa com 395 (QR Code) ou 878 (consulta por chave).
export const ESTADOS:Record<string,Estado>={
 AC:{codigo:'12',nome:'Acre',fuso:'-05:00',nfce:enderecosNfce('http://www.sefaznet.ac.gov.br/nfce/qrcode','http://www.hml.sefaznet.ac.gov.br/nfce/qrcode','http://www.sefaznet.ac.gov.br/nfce/consulta')},
 AL:{codigo:'27',nome:'Alagoas',fuso:'-03:00',nfce:enderecosNfce('http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp','http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp','http://www.sefaz.al.gov.br/nfce/consulta')},
 AP:{codigo:'16',nome:'Amapá',fuso:'-03:00',nfce:enderecosNfce('https://www.sefaz.ap.gov.br/nfce/nfcep.php','https://www.sefaz.ap.gov.br/nfcehml/nfce.php','https://www.sefaz.ap.gov.br/nfce/consulta')},
 CE:{codigo:'23',nome:'Ceará',fuso:'-03:00',nfce:enderecosNfce('http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html','http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html','http://www.sefaz.ce.gov.br/nfce/consulta')},
 DF:{codigo:'53',nome:'Distrito Federal',fuso:'-03:00',nfce:enderecosNfce('http://www.fazenda.df.gov.br/nfce/qrcode','http://www.fazenda.df.gov.br/nfce/qrcode','http://www.fazenda.df.gov.br/nfce/consulta')},
 ES:{codigo:'32',nome:'Espírito Santo',fuso:'-03:00',nfce:enderecosNfce('http://app.sefaz.es.gov.br/ConsultaNFCe','http://homologacao.sefaz.es.gov.br/ConsultaNFCe','http://www.sefaz.es.gov.br/nfce/consulta')},
 PA:{codigo:'15',nome:'Pará',fuso:'-03:00',nfce:enderecosNfce('https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam','https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam','http://www.sefa.pa.gov.br/nfce/consulta')},
 PB:{codigo:'25',nome:'Paraíba',fuso:'-03:00',nfce:enderecosNfce('http://www.sefaz.pb.gov.br/nfce','http://www.sefaz.pb.gov.br/nfcehom','http://www.sefaz.pb.gov.br/nfce/consulta','http://www.sefaz.pb.gov.br/nfcehom')},
 PE:{codigo:'26',nome:'Pernambuco',fuso:'-03:00',nfce:enderecosNfce('http://nfce.sefaz.pe.gov.br/nfce/consulta','http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta','http://nfce.sefaz.pe.gov.br/nfce/consulta')},
 PI:{codigo:'22',nome:'Piauí',fuso:'-03:00',nfce:enderecosNfce('http://www.sefaz.pi.gov.br/nfce/qrcode','http://www.sefaz.pi.gov.br/nfce/qrcode','http://www.sefaz.pi.gov.br/nfce/consulta')},
 RJ:{codigo:'33',nome:'Rio de Janeiro',fuso:'-03:00',nfce:enderecosNfce('http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode','http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode','http://www.fazenda.rj.gov.br/nfce/consulta')},
 RN:{codigo:'24',nome:'Rio Grande do Norte',fuso:'-03:00',nfce:enderecosNfce('http://nfce.set.rn.gov.br/consultarNFCe.aspx','http://hom.nfce.set.rn.gov.br/consultarNFCe.aspx','http://www.set.rn.gov.br/nfce/consulta')},
 RO:{codigo:'11',nome:'Rondônia',fuso:'-04:00',nfce:enderecosNfce('http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp','http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp','http://www.sefin.ro.gov.br/nfce/consulta')},
 RR:{codigo:'14',nome:'Roraima',fuso:'-04:00',nfce:enderecosNfce('https://www.sefaz.rr.gov.br/nfce/servlet/qrcode','http://200.174.88.103:8080/nfce/servlet/qrcode','http://www.sefaz.rr.gov.br/nfce/consulta')},
 SC:{codigo:'42',nome:'Santa Catarina',fuso:'-03:00',nfce:enderecosNfce('https://sat.sef.sc.gov.br/nfce/consulta','https://hom.sat.sef.sc.gov.br/nfce/consulta','https://sat.sef.sc.gov.br/nfce/consulta','https://hom.sat.sef.sc.gov.br/nfce/consulta')},
 SE:{codigo:'28',nome:'Sergipe',fuso:'-03:00',nfce:enderecosNfce('http://www.nfce.se.gov.br/nfce/qrcode','http://www.hom.nfe.se.gov.br/nfce/qrcode','http://www.nfce.se.gov.br/nfce/consulta','http://www.hom.nfe.se.gov.br/nfce/consulta')},
 TO:{codigo:'17',nome:'Tocantins',fuso:'-03:00',nfce:enderecosNfce('http://www.sefaz.to.gov.br/nfce/qrcode','http://homologacao.sefaz.to.gov.br/nfce/qrcode','http://www.sefaz.to.gov.br/nfce/consulta','http://homologacao.sefaz.to.gov.br/nfce/consulta.jsf')},
}
export const estadoAtendido=(uf:unknown)=>Object.hasOwn(ESTADOS,String(uf??'').trim().toUpperCase())
export const LISTA_ESTADOS=Object.keys(ESTADOS).sort().join(', ')
export const ESTADO_NAO_ATENDIDO=(uf:unknown)=>`Por enquanto o ERP emite nota de produto nestes estados: ${LISTA_ESTADOS}. ${String(uf??'').trim()?`${String(uf).trim().toUpperCase()} ainda não é atendido.`:'Informe o estado da empresa nos dados fiscais.'}`
/** Estados em que a SEFAZ exige os dados do responsável técnico pelo sistema na nota (rejeição 972). */
export const EXIGE_RESPONSAVEL_TECNICO=['PE','SC','TO']
/** Estados que encerraram o serviço de inutilização: lá o número pulado não precisa ser informado. */
export const SEM_INUTILIZACAO=['AC']

export const autorizadorDe=(uf:string,modelo:ModeloNota):Autorizador=>modelo===65?'svrsNfce':uf==='PE'?'pe':'svrs'
/** Contingência da NF-e: o autorizador reserva do estado e o tipo de emissão que vai na nota. */
export const contingenciaDe=(uf:string):{autorizador:Autorizador;tpEmis:6|7}=>uf==='PE'?{autorizador:'svcRs',tpEmis:7}:{autorizador:'svcAn',tpEmis:6}
/** O autorizador que recebeu a nota, pelo tipo de emissão gravado na chave (posição 35). */
export const autorizadorDaChave=(uf:string,chave:string):Autorizador=>chave[34]==='6'?'svcAn':chave[34]==='7'?'svcRs':autorizadorDe(uf,chave.slice(20,22)==='65'?65:55)
export const ufDoCodigo=(codigo:string)=>Object.keys(ESTADOS).find(uf=>ESTADOS[uf].codigo===codigo)??null

export function enderecoServico(autorizador:Autorizador,servico:ServicoSefaz,ambiente:AmbienteSefaz){
 const teste=process.env.ERP_SEFAZ_URL?.replace(/\/+$/,'')
 if(teste)return `${teste}/${autorizador}/${servico}`
 const alvo=SERVICOS[autorizador],caminho=alvo.caminhos[servico]
 if(!caminho)throw new Error(`Serviço ${servico} não existe em ${autorizador}.`)
 return `${servico==='distribuicao'?AN_DISTRIBUICAO[ambiente]:alvo.base[ambiente]}/${caminho}`
}
