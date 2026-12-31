import type {AmbienteSefaz,Autorizador,ModeloNota} from './enderecos'

// Ficha de cada estado: quem autoriza a NF-e e a NFC-e, o servidor reserva da NF-e, os endereços do cupom e as exigências
// próprias. Tudo o mais (XML, assinatura, impostos, DANFE) é igual para os 27. Fontes e como conferir: README, "Estados".

export type Estado={codigo:string;nome:string;/** Hora local, usada nas datas da nota. */fuso:string
 /** Autorizador da NF-e (55) e da NFC-e (65). */nfe:Autorizador;nfce:Autorizador;/** Contingência da NF-e. */reserva:'svcAn'|'svcRs'
 /** Exige os dados da empresa que faz o sistema (rejeição 972). */responsavelTecnico?:true
 /** Exige também o código de segurança que a SEFAZ dá a quem faz o sistema (rejeição 975). */csrt?:true
 /** Tem tabela de código de benefício fiscal e recusa isenção ou redução sem ele (rejeição 930). */beneficioFiscal?:true
 /** Recusa a NF-e sem o contador autorizado a baixar o XML (rejeição 486); sem contador, vai este CNPJ, o da própria SEFAZ. */contador?:string
 /** Encerrou a inutilização: lá o número pulado não precisa ser informado. */semInutilizacao?:true
 /** Endereço do QR Code e da consulta por chave da NFC-e. */cupom:{qr:Record<AmbienteSefaz,string>;consulta:Record<AmbienteSefaz,string>}}
const enderecosNfce=(qrProducao:string,qrHomologacao:string,consulta:string,consultaHomologacao=consulta)=>({qr:{producao:qrProducao,homologacao:qrHomologacao},consulta:{producao:consulta,homologacao:consultaHomologacao}})
// Os endereços do cupom são publicados por cada estado e as listas divergem em alguns; aqui vale o da maioria das fontes.
// Um endereço errado aparece logo no teste em homologação: a SEFAZ recusa com 395 (QR Code) ou 878 (consulta por chave).
export const ESTADOS:Record<string,Estado>={
 AC:{codigo:'12',nome:'Acre',fuso:'-05:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',semInutilizacao:true,cupom:enderecosNfce('http://www.sefaznet.ac.gov.br/nfce/qrcode','http://www.hml.sefaznet.ac.gov.br/nfce/qrcode','http://www.sefaznet.ac.gov.br/nfce/consulta')},
 AL:{codigo:'27',nome:'Alagoas',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp','http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp','http://www.sefaz.al.gov.br/nfce/consulta')},
 AM:{codigo:'13',nome:'Amazonas',fuso:'-04:00',nfe:'am',nfce:'amNfce',reserva:'svcRs',responsavelTecnico:true,cupom:enderecosNfce('https://sistemas.sefaz.am.gov.br/nfceweb/consultarNFCe.jsp','https://sistemas.sefaz.am.gov.br/nfceweb-hom/consultarNFCe.jsp','http://www.sefaz.am.gov.br/nfce/consulta')},
 AP:{codigo:'16',nome:'Amapá',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('https://www.sefaz.ap.gov.br/nfce/nfcep.php','https://www.sefaz.ap.gov.br/nfcehml/nfce.php','https://www.sefaz.ap.gov.br/nfce/consulta')},
 BA:{codigo:'29',nome:'Bahia',fuso:'-03:00',nfe:'ba',nfce:'svrsNfce',reserva:'svcRs',contador:'13937073000156',cupom:enderecosNfce('http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx','http://hnfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx','http://www.sefaz.ba.gov.br/nfce/consulta','http://hinternet.sefaz.ba.gov.br/nfce/consulta')},
 CE:{codigo:'23',nome:'Ceará',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html','http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html','http://www.sefaz.ce.gov.br/nfce/consulta')},
 DF:{codigo:'53',nome:'Distrito Federal',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('http://www.fazenda.df.gov.br/nfce/qrcode','http://www.fazenda.df.gov.br/nfce/qrcode','http://www.fazenda.df.gov.br/nfce/consulta')},
 ES:{codigo:'32',nome:'Espírito Santo',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('http://app.sefaz.es.gov.br/ConsultaNFCe/qrcode.aspx','http://homologacao.sefaz.es.gov.br/ConsultaNFCe/qrcode.aspx','http://www.sefaz.es.gov.br/nfce/consulta')},
 GO:{codigo:'52',nome:'Goiás',fuso:'-03:00',nfe:'go',nfce:'go',reserva:'svcRs',beneficioFiscal:true,cupom:enderecosNfce('https://nfeweb.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe','https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe','http://www.sefaz.go.gov.br/nfce/consulta','http://www.nfce.go.gov.br/post/ver/214413/consulta-nfc-e-homologacao')},
 MA:{codigo:'21',nome:'Maranhão',fuso:'-03:00',nfe:'svan',nfce:'svrsNfce',reserva:'svcRs',cupom:enderecosNfce('http://www.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp','http://homologacao.sefaz.ma.gov.br/portal/consultarNFCe.jsp','http://www.sefaz.ma.gov.br/nfce/consulta')},
 MG:{codigo:'31',nome:'Minas Gerais',fuso:'-03:00',nfe:'mg',nfce:'mgNfce',reserva:'svcAn',cupom:enderecosNfce('https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml','https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml','https://portalsped.fazenda.mg.gov.br/portalnfce','https://hportalsped.fazenda.mg.gov.br/portalnfce')},
 MS:{codigo:'50',nome:'Mato Grosso do Sul',fuso:'-04:00',nfe:'ms',nfce:'msNfce',reserva:'svcRs',responsavelTecnico:true,cupom:enderecosNfce('http://www.dfe.ms.gov.br/nfce/qrcode','http://www.dfe.ms.gov.br/nfce/qrcode','http://www.dfe.ms.gov.br/nfce/consulta')},
 MT:{codigo:'51',nome:'Mato Grosso',fuso:'-04:00',nfe:'mt',nfce:'mtNfce',reserva:'svcRs',cupom:enderecosNfce('http://www.sefaz.mt.gov.br/nfce/consultanfce','http://homologacao.sefaz.mt.gov.br/nfce/consultanfce','http://www.sefaz.mt.gov.br/nfce/consultanfce','http://homologacao.sefaz.mt.gov.br/nfce/consultanfce')},
 PA:{codigo:'15',nome:'Pará',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam','https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam','http://www.sefa.pa.gov.br/nfce/consulta')},
 PB:{codigo:'25',nome:'Paraíba',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://www.sefaz.pb.gov.br/nfce','http://www.sefaz.pb.gov.br/nfcehom','http://www.sefaz.pb.gov.br/nfce/consulta','http://www.sefaz.pb.gov.br/nfcehom')},
 PE:{codigo:'26',nome:'Pernambuco',fuso:'-03:00',nfe:'pe',nfce:'svrsNfce',reserva:'svcRs',responsavelTecnico:true,cupom:enderecosNfce('http://nfce.sefaz.pe.gov.br/nfce/consulta','http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta','http://nfce.sefaz.pe.gov.br/nfce/consulta')},
 PI:{codigo:'22',nome:'Piauí',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://www.sefaz.pi.gov.br/nfce/qrcode','http://www.sefaz.pi.gov.br/nfce/qrcode','http://www.sefaz.pi.gov.br/nfce/consulta')},
 PR:{codigo:'41',nome:'Paraná',fuso:'-03:00',nfe:'pr',nfce:'prNfce',reserva:'svcRs',responsavelTecnico:true,csrt:true,beneficioFiscal:true,cupom:enderecosNfce('http://www.fazenda.pr.gov.br/nfce/qrcode','http://www.fazenda.pr.gov.br/nfce/qrcode','http://www.fazenda.pr.gov.br/nfce/consulta')},
 RJ:{codigo:'33',nome:'Rio de Janeiro',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode','http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode','http://www.fazenda.rj.gov.br/nfce/consulta')},
 RN:{codigo:'24',nome:'Rio Grande do Norte',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx','https://hom.nfce.sefaz.rn.gov.br/consultarNFCe.aspx','http://www.set.rn.gov.br/nfce/consulta')},
 RO:{codigo:'11',nome:'Rondônia',fuso:'-04:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp','http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp','http://www.sefin.ro.gov.br/nfce/consulta')},
 RR:{codigo:'14',nome:'Roraima',fuso:'-04:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('https://www.sefaz.rr.gov.br/nfce/servlet/qrcode','http://200.174.88.103:8080/nfce/servlet/qrcode','http://www.sefaz.rr.gov.br/nfce/consulta')},
 RS:{codigo:'43',nome:'Rio Grande do Sul',fuso:'-03:00',nfe:'rs',nfce:'rsNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx','https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx','http://www.sefaz.rs.gov.br/nfce/consulta')},
 SC:{codigo:'42',nome:'Santa Catarina',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',responsavelTecnico:true,beneficioFiscal:true,cupom:enderecosNfce('https://sat.sef.sc.gov.br/nfce/consulta','https://hom.sat.sef.sc.gov.br/nfce/consulta','https://sat.sef.sc.gov.br/nfce/consulta','https://hom.sat.sef.sc.gov.br/nfce/consulta')},
 SE:{codigo:'28',nome:'Sergipe',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',cupom:enderecosNfce('http://www.nfce.se.gov.br/nfce/qrcode','http://www.hom.nfe.se.gov.br/nfce/qrcode','http://www.nfce.se.gov.br/nfce/consulta','http://www.hom.nfe.se.gov.br/nfce/consulta')},
 SP:{codigo:'35',nome:'São Paulo',fuso:'-03:00',nfe:'sp',nfce:'spNfce',reserva:'svcAn',beneficioFiscal:true,cupom:enderecosNfce('https://www.nfce.fazenda.sp.gov.br/qrcode','https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode','https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica','https://www.homologacao.nfce.fazenda.sp.gov.br/NFCeConsultaPublica')},
 TO:{codigo:'17',nome:'Tocantins',fuso:'-03:00',nfe:'svrs',nfce:'svrsNfce',reserva:'svcAn',responsavelTecnico:true,cupom:enderecosNfce('http://www.sefaz.to.gov.br/nfce/qrcode','http://homologacao.sefaz.to.gov.br/nfce/qrcode','http://www.sefaz.to.gov.br/nfce/consulta','http://homologacao.sefaz.to.gov.br/nfce/consulta.jsf')},
}
export const estadoValido=(uf:unknown)=>Object.hasOwn(ESTADOS,String(uf??'').trim().toUpperCase())
export const ESTADO_INVALIDO='Informe o estado (UF) da empresa nos dados fiscais.'

export const autorizadorDe=(uf:string,modelo:ModeloNota):Autorizador=>ESTADOS[uf][modelo===65?'nfce':'nfe']
/** Contingência da NF-e: o servidor reserva do estado e o tipo de emissão que vai na nota. */
export const contingenciaDe=(uf:string):{autorizador:Autorizador;tpEmis:6|7}=>ESTADOS[uf].reserva==='svcRs'?{autorizador:'svcRs',tpEmis:7}:{autorizador:'svcAn',tpEmis:6}
/** O autorizador que recebeu a nota, pelo tipo de emissão gravado na chave (posição 35). */
export const autorizadorDaChave=(uf:string,chave:string):Autorizador=>chave[34]==='6'?'svcAn':chave[34]==='7'?'svcRs':autorizadorDe(uf,chave.slice(20,22)==='65'?65:55)
