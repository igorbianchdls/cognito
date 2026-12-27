// Endereços dos serviços da SEFAZ para NF-e (modelo 55) e NFC-e (65), por autorizador. Qual autorizador atende cada
// estado está em estados.ts. Fonte: portal da SEFAZ Virtual do RS (relação de serviços de todos os estados); conferência
// em README desta pasta, "Estados".
//
// ERP_SEFAZ_URL (só para testes): troca a base de todos os serviços, ex. http://127.0.0.1:4020 → <base>/<autorizador>/<serviço>.

export type AmbienteSefaz='homologacao'|'producao'
export type ModeloNota=55|65
export type ServicoSefaz='autorizacao'|'consulta'|'status'|'inutilizacao'|'evento'|'distribuicao'
/** Siglas: servidor próprio do estado (com Nfce quando o do cupom é outro). svrs e svan: SEFAZ virtuais; svcAn/svcRs: contingência da NF-e; an: Ambiente Nacional. */
export type Autorizador='svrs'|'svrsNfce'|'svan'|'am'|'amNfce'|'ba'|'go'|'mg'|'mgNfce'|'ms'|'msNfce'|'mt'|'mtNfce'|'pe'|'pr'|'prNfce'|'rs'|'rsNfce'|'sp'|'spNfce'|'svcAn'|'svcRs'|'an'

const SVRS_CAMINHOS={autorizacao:'NfeAutorizacao/NFeAutorizacao4.asmx',consulta:'NfeConsulta/NfeConsulta4.asmx',status:'NfeStatusServico/NfeStatusServico4.asmx',
 inutilizacao:'nfeinutilizacao/nfeinutilizacao4.asmx',evento:'recepcaoevento/recepcaoevento4.asmx'}
const SVAN_CAMINHOS={autorizacao:'NFeAutorizacao4/NFeAutorizacao4.asmx',consulta:'NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',status:'NFeStatusServico4/NFeStatusServico4.asmx',
 inutilizacao:'NFeInutilizacao4/NFeInutilizacao4.asmx',evento:'NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx'}
// Servidores em Java: o nome do serviço, sem pasta.
const NOMES={autorizacao:'NFeAutorizacao4',consulta:'NFeConsultaProtocolo4',status:'NFeStatusServico4',inutilizacao:'NFeInutilizacao4',evento:'NFeRecepcaoEvento4'}
const NOMES_AM_MT={autorizacao:'NfeAutorizacao4',consulta:'NfeConsulta4',status:'NfeStatusServico4',inutilizacao:'NfeInutilizacao4',evento:'RecepcaoEvento4'}
const comAsmx=(nomes:typeof NOMES)=>Object.fromEntries(Object.entries(nomes).map(([servico,nome])=>[servico,`${nome}.asmx`])) as typeof NOMES
const minusculas=(nomes:typeof NOMES)=>Object.fromEntries(Object.entries(nomes).map(([servico,nome])=>[servico,nome.toLowerCase()])) as typeof NOMES
const proprio=(producao:string,homologacao:string,caminhos:typeof NOMES)=>({base:{producao:`https://${producao}`,homologacao:`https://${homologacao}`},caminhos})
const SERVICOS:Record<Autorizador,{base:Record<AmbienteSefaz,string>;caminhos:Partial<Record<ServicoSefaz,string>>}>={
 svrs:{base:{producao:'https://nfe.svrs.rs.gov.br/ws',homologacao:'https://nfe-homologacao.svrs.rs.gov.br/ws'},caminhos:SVRS_CAMINHOS},
 svrsNfce:{base:{producao:'https://nfce.svrs.rs.gov.br/ws',homologacao:'https://nfce-homologacao.svrs.rs.gov.br/ws'},caminhos:SVRS_CAMINHOS},
 svan:{base:{producao:'https://www.sefazvirtual.fazenda.gov.br',homologacao:'https://hom.sefazvirtual.fazenda.gov.br'},caminhos:SVAN_CAMINHOS},
 am:proprio('nfe.sefaz.am.gov.br/services2/services','homnfe.sefaz.am.gov.br/services2/services',NOMES_AM_MT),
 amNfce:proprio('nfce.sefaz.am.gov.br/nfce-services/services','homnfce.sefaz.am.gov.br/nfce-services/services',NOMES_AM_MT),
 ba:proprio('nfe.sefaz.ba.gov.br/webservices','hnfe.sefaz.ba.gov.br/webservices',SVAN_CAMINHOS),
 go:proprio('nfe.sefaz.go.gov.br/nfe/services','homolog.sefaz.go.gov.br/nfe/services',NOMES),
 mg:proprio('nfe.fazenda.mg.gov.br/nfe2/services','hnfe.fazenda.mg.gov.br/nfe2/services',NOMES),
 mgNfce:proprio('nfce.fazenda.mg.gov.br/nfce/services','hnfce.fazenda.mg.gov.br/nfce/services',NOMES),
 ms:proprio('nfe.sefaz.ms.gov.br/ws','hom.nfe.sefaz.ms.gov.br/ws',NOMES),
 msNfce:proprio('nfce.sefaz.ms.gov.br/ws','hom.nfce.sefaz.ms.gov.br/ws',NOMES),
 mt:proprio('nfe.sefaz.mt.gov.br/nfews/v2/services','homologacao.sefaz.mt.gov.br/nfews/v2/services',NOMES_AM_MT),
 mtNfce:proprio('nfce.sefaz.mt.gov.br/nfcews/services','homologacao.sefaz.mt.gov.br/nfcews/services',NOMES_AM_MT),
 pe:proprio('nfe.sefaz.pe.gov.br/nfe-service/services','nfehomolog.sefaz.pe.gov.br/nfe-service/services',NOMES),
 pr:proprio('nfe.sefa.pr.gov.br/nfe','homologacao.nfe.sefa.pr.gov.br/nfe',NOMES),
 prNfce:proprio('nfce.sefa.pr.gov.br/nfce','homologacao.nfce.sefa.pr.gov.br/nfce',NOMES),
 rs:proprio('nfe.sefazrs.rs.gov.br/ws','nfe-homologacao.sefazrs.rs.gov.br/ws',SVRS_CAMINHOS),
 rsNfce:proprio('nfce.sefazrs.rs.gov.br/ws','nfce-homologacao.sefazrs.rs.gov.br/ws',SVRS_CAMINHOS),
 sp:proprio('nfe.fazenda.sp.gov.br/ws','homologacao.nfe.fazenda.sp.gov.br/ws',minusculas(comAsmx(NOMES))),
 spNfce:proprio('nfce.fazenda.sp.gov.br/ws','homologacao.nfce.fazenda.sp.gov.br/ws',comAsmx(NOMES)),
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

export function enderecoServico(autorizador:Autorizador,servico:ServicoSefaz,ambiente:AmbienteSefaz){
 const teste=process.env.ERP_SEFAZ_URL?.replace(/\/+$/,'')
 if(teste)return `${teste}/${autorizador}/${servico}`
 const alvo=SERVICOS[autorizador],caminho=alvo.caminhos[servico]
 if(!caminho)throw new Error(`Serviço ${servico} não existe em ${autorizador}.`)
 return `${servico==='distribuicao'?AN_DISTRIBUICAO[ambiente]:alvo.base[ambiente]}/${caminho}`
}
