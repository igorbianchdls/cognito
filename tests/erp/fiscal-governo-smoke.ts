// NFS-e pela API do governo, sem rede e sem banco: XML da DPS montado pelas regras do leiaute 1.02 e validado contra o
// XSD oficial (xmllint, quando instalado), assinatura conferida, cancelamento, regras por regime e a escolha da rota.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import forge from 'node-forge'
import {buildDps,type DpsInput} from '../../src/products/erp/server/fiscal/nfse/dps'
import {montarXmlDps,idDps,dataHoraBrasilia,tipoRetencaoPisCofins} from '../../src/products/erp/server/fiscal/governo/xmlDps'
import {CHAVE_NFSE,montarXmlCancelamento,cnpjDaChave,lerNfse} from '../../src/products/erp/server/fiscal/governo/eventos'
import {abrirCertificado,assinarXml,conferirAssinatura} from '../../src/products/erp/server/fiscal/governo/assinatura'
import {readPfx} from '../../src/products/erp/server/fiscal/certificados'
import {decidirRota} from '../../src/products/erp/server/fiscal/nfse/rotaEmissao'
import {lerNfseXml,NfseXmlInvalido} from '../../src/products/erp/server/fiscal/governo/nfseXml'
import {codigoMunicipioIbge,municipioIbge} from '../../src/products/erp/server/fiscal/governo/municipiosIbge'
import {renderDanfsePdf} from '../../src/products/erp/server/fiscal/pdf/danfse'

const CNPJ='11222333000181'
export function pfxDeTeste(cnpj=CNPJ,senha='segredo'){
 const keys=forge.pki.rsa.generateKeyPair(2048),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber='0a1b2c3d'
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+365*86400000)
 cert.setSubject([{name:'commonName',value:`EMPRESA TESTE LTDA:${cnpj}`},{name:'countryName',value:'BR'}]);cert.setIssuer([{name:'commonName',value:'AC TESTE'}])
 cert.sign(keys.privateKey,forge.md.sha256.create())
 return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})).getBytes(),'binary')
}

const config={cnpj:CNPJ,razao_social:'Empresa Teste Ltda',inscricao_municipal:'123456',regime_tributario:'simples_nacional',endereco_codigo_municipio:'2611606',
 endereco_logradouro:'Rua A',endereco_numero:'10',endereco_bairro:'Centro',endereco_cep:'50000000'}
const customer={documento:'11444777000161',nome:'Cliente & Filhos <Ltda>',email:'cliente@teste.com.br',codigo_municipio:'2611606',cep:'50010000',logradouro:'Av. B',numero:'200',bairro:'Boa Vista'}
const base=(over:Partial<DpsInput>={}):DpsInput=>({ambiente:'homologacao',serie:'901',numero:7,competencia:'2026-12-10',emitidaEm:'2026-12-13T15:00:00.000Z',hoje:'2026-12-13',
 municipioPrestacao:'2611606',config,customer,items:[{descricao:'Manutenção preventiva',quantidade:2,valor_unitario:500,desconto:0,total:1000,
  servico:{id:1,nome:'Manutenção',codigo_tributacao_nacional:'140101',codigo_servico_municipal:'001',codigo_nbs:'120012000',ibscbs_cst:'000',ibscbs_classificacao:'000001',ibscbs_indicador_operacao:'050101'}}],
 totals:{total:1000,valor_iss:50,retencao_iss:0},aliquotaIss:5,issRetido:false,retencoesFederais:{},...over})
const dpsDe=(over:Partial<DpsInput>={})=>{const built=buildDps(base(over));assert.deepEqual(built.issues,[]);return built.dps as unknown as {infDPS:Record<string,unknown>}}

// XSD oficial: valida quando há xmllint (CI e máquina local); sem ele, só avisa.
const esquemas=resolve('src/products/erp/server/fiscal/governo/esquemas')
let xmllint=true
try{execFileSync('xmllint',['--version'],{stdio:'ignore'})}catch{xmllint=false;console.log('xmllint ausente: validação pelo XSD pulada.')}
const pasta=mkdtempSync(join(tmpdir(),'dps-'))
function validarXsd(xml:string,esquema:string){
 if(!xmllint)return
 const arquivo=join(pasta,'doc.xml');writeFileSync(arquivo,xml)
 try{execFileSync('xmllint',['--noout','--nonet','--schema',join(esquemas,esquema),arquivo],{stdio:'pipe'})}
 catch(error){assert.fail(`XSD recusou o XML: ${String((error as {stderr?:Buffer}).stderr||error)}\n${xml}`)}
}

// 1. ME/EPP no Simples: sem xNome/end do prestador, sem IM (não está no CNC), sem pAliq (sem retenção), pTotTribSN.
const pfx=pfxDeTeste(),cert=abrirCertificado(pfx,'segredo')
const simples=montarXmlDps(dpsDe(),{regime:'simples_nacional',informarIm:false,percentualTributos:6})
assert.deepEqual(simples.problemas,[])
assert.equal(simples.id,'DPS261160621122233300018100901000000000000007')
assert.equal(simples.id.length,45)
assert.match(simples.xml,/<prest><CNPJ>11222333000181<\/CNPJ><regTrib><opSimpNac>3<\/opSimpNac><regApTribSN>1<\/regApTribSN><regEspTrib>0<\/regEspTrib><\/regTrib><\/prest>/)
assert.doesNotMatch(simples.xml,/<pAliq>/)
assert.match(simples.xml,/<totTrib><pTotTribSN>6.00<\/pTotTribSN><\/totTrib>/)
assert.match(simples.xml,/<xNome>Cliente &amp; Filhos &lt;Ltda&gt;<\/xNome>/)
assert.match(simples.xml,/<dhEmi>2026-12-13T11:59:30-03:00<\/dhEmi>/)
assert.match(simples.xml,/<IBSCBS><indFinal>0<\/indFinal><cIndOp>050101<\/cIndOp><valores><trib><CST>000<\/CST><cClassTrib>000001<\/cClassTrib><\/trib><\/valores><\/IBSCBS>/)
validarXsd(simples.xml,'DPS_v1.02.xsd')
const assinado=assinarXml(simples.xml,'infDPS',cert)
assert.match(assinado,/<\/infDPS><Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/)
assert.match(assinado,/<Reference URI="#DPS261160621122233300018100901000000000000007">/)
assert.match(assinado,/rsa-sha256/);assert.match(assinado,/xml-exc-c14n#/);assert.match(assinado,/<X509Certificate>/)
validarXsd(assinado,'DPS_v1.02.xsd')
assert.equal(conferirAssinatura(assinado,cert.certificadoPem),true)
assert.equal(conferirAssinatura(assinado.replace('<vServ>1000.00</vServ>','<vServ>1.00</vServ>'),cert.certificadoPem),false,'XML alterado não pode passar na assinatura')

// 2. ME/EPP com ISS retido e tributos federais: pAliq vai; IM vai quando a empresa diz que está no CNC.
const retido=montarXmlDps(dpsDe({issRetido:true,totals:{total:1000,valor_iss:50,retencao_iss:50},retencoesFederais:{irrf:15,pis:6.5,cofins:30,csll:10}}),{regime:'simples_nacional',informarIm:true,percentualTributos:6})
assert.deepEqual(retido.problemas,[])
assert.match(retido.xml,/<IM>123456<\/IM>/)
assert.match(retido.xml,/<tpRetISSQN>2<\/tpRetISSQN><pAliq>5.00<\/pAliq>/)
assert.match(retido.xml,/<piscofins><CST>01<\/CST><vBCPisCofins>1000.00<\/vBCPisCofins><pAliqPis>0.65<\/pAliqPis><pAliqCofins>3.00<\/pAliqCofins><vPis>6.50<\/vPis><vCofins>30.00<\/vCofins><tpRetPisCofins>3<\/tpRetPisCofins><\/piscofins><vRetIRRF>15.00<\/vRetIRRF><vRetCSLL>10.00<\/vRetCSLL>/)
validarXsd(retido.xml,'DPS_v1.02.xsd')

// 3. Não optante: sem pAliq (E0617), pTotTrib com o ISS no municipal; sem regApTribSN.
const presumido=montarXmlDps(dpsDe({config:{...config,regime_tributario:'lucro_presumido'}}),{regime:'lucro_presumido',informarIm:false,percentualTributos:13.45})
assert.deepEqual(presumido.problemas,[])
assert.match(presumido.xml,/<regTrib><opSimpNac>1<\/opSimpNac><regEspTrib>0<\/regEspTrib><\/regTrib>/)
assert.match(presumido.xml,/<pTotTrib><pTotTribFed>13.45<\/pTotTribFed><pTotTribEst>0.00<\/pTotTribEst><pTotTribMun>5.00<\/pTotTribMun><\/pTotTrib>/)
assert.doesNotMatch(presumido.xml,/<pAliq>/)
validarXsd(presumido.xml,'DPS_v1.02.xsd')
// Sem o percentual de tributos, o governo recusaria: vira problema antes do envio.
assert.match(montarXmlDps(dpsDe(),{regime:'lucro_presumido',informarIm:false,percentualTributos:null}).problemas[0].mensagem,/percentual aproximado de tributos/)

// 4. MEI: indTotTrib 0, sem código municipal, sem IBS/CBS; retenção vira problema.
const mei=montarXmlDps(dpsDe({config:{...config,regime_tributario:'mei'}}),{regime:'mei',informarIm:true,percentualTributos:null})
assert.deepEqual(mei.problemas,[])
assert.match(mei.xml,/<opSimpNac>2<\/opSimpNac><regEspTrib>0<\/regEspTrib>/)
assert.match(mei.xml,/<totTrib><indTotTrib>0<\/indTotTrib><\/totTrib>/)
assert.doesNotMatch(mei.xml,/<cTribMun>|<IM>|<IBSCBS>/)
validarXsd(mei.xml,'DPS_v1.02.xsd')
// O ERP aceita a nota (buildDps), mas o governo não aceita retenção no MEI.
const meiRetido=buildDps(base({config:{...config,regime_tributario:'mei'},issRetido:true,totals:{total:1000,valor_iss:50,retencao_iss:50}}))
assert.match(montarXmlDps(meiRetido.dps as never,{regime:'mei',informarIm:false,percentualTributos:null}).problemas[0].mensagem,/MEI não tem retenção/)

// 5. Tomador pessoa física sem endereço; produção (tpAmb 1).
const pf=montarXmlDps(dpsDe({ambiente:'producao',customer:{documento:'52998224725',nome:'Maria'}}),{regime:'simples_nacional',informarIm:false,percentualTributos:6})
assert.match(pf.xml,/<tpAmb>1<\/tpAmb>/);assert.match(pf.xml,/<toma><CPF>52998224725<\/CPF><xNome>Maria<\/xNome><\/toma>/)
validarXsd(pf.xml,'DPS_v1.02.xsd')

// 5b. IBS/CBS pela data (NS-35), dados que o grupo exige e endereço do cliente (NS-37).
{
 const opcoes={regime:'simples_nacional',informarIm:false,percentualTributos:6},doMei={regime:'mei',informarIm:false,percentualTributos:null},mei={...config,regime_tributario:'mei'}
 const servico=(over:Record<string,unknown>)=>{const item=base().items[0];return [{...item,servico:{...item.servico,...over}}]}
 const semClasse=servico({ibscbs_cst:null,ibscbs_classificacao:null,ibscbs_indicador_operacao:null}),janeiro={competencia:'2027-01-02',emitidaEm:'2027-01-02T15:00:00.000Z',hoje:'2027-01-02'}
 const campos=(over:Partial<DpsInput>,o:Parameters<typeof montarXmlDps>[1]=opcoes)=>montarXmlDps(dpsDe(over),o).problemas.map(p=>p.campo)
 // Sem classificação: em 2026 sai com aviso; em janeiro não sai; software (1.05) ganha prazo até março; MEI só é avisado.
 const dezembro=montarXmlDps(dpsDe({items:semClasse}),opcoes)
 assert.deepEqual(dezembro.problemas,[]);assert.match(dezembro.avisos.join(' '),/A partir de 01\/01\/2027/)
 assert.deepEqual(campos({items:semClasse,...janeiro}),['IBSCBS'])
 const software=montarXmlDps(dpsDe({items:servico({codigo_tributacao_nacional:'010501',ibscbs_cst:null,ibscbs_classificacao:null,ibscbs_indicador_operacao:null}),...janeiro}),opcoes)
 assert.deepEqual(software.problemas,[]);assert.match(software.avisos.join(' '),/01\/03\/2027/)
 const meiSem=montarXmlDps(dpsDe({config:mei,items:semClasse,governo:true,...janeiro}),doMei)
 assert.deepEqual(meiSem.problemas,[]);assert.match(meiSem.avisos.join(' '),/MEI precisa informar/)
 // Com classificação: NBS e indicador obrigatórios; indicador fora da tabela da NFS-e recusado; CST 410 dispensa indicador.
 assert.deepEqual(campos({items:servico({codigo_nbs:null,ibscbs_indicador_operacao:null})}),['serv.cServ.cNBS','IBSCBS.cIndOp'])
 assert.deepEqual(campos({items:servico({ibscbs_indicador_operacao:'110101'})}),['IBSCBS.cIndOp'])
 assert.deepEqual(campos({items:servico({ibscbs_cst:'410',ibscbs_classificacao:'410999',ibscbs_indicador_operacao:null})}),[])
 // MEI em 2027: completo leva o grupo; incompleto sai sem ele, com aviso.
 const meiCompleto=montarXmlDps(dpsDe({config:mei,governo:true,...janeiro}),doMei)
 assert.deepEqual(meiCompleto.problemas,[]);assert.match(meiCompleto.xml,/<IBSCBS>/);validarXsd(meiCompleto.xml,'DPS_v1.02.xsd')
 const meiFalta=montarXmlDps(dpsDe({config:mei,governo:true,items:servico({codigo_nbs:null}),...janeiro}),doMei)
 assert.deepEqual(meiFalta.problemas,[]);assert.doesNotMatch(meiFalta.xml,/<IBSCBS>/);assert.match(meiFalta.avisos.join(' '),/código NBS/)
 // Fora do governo (Notaas), o MEI continua sem o grupo.
 assert.equal(dpsDe({config:mei,...janeiro}).infDPS.IBSCBS,undefined)
 // Endereço: exigido quando o consumo é no domicílio do cliente ou o ISS é retido; senão, só aviso.
 const semEndereco={...customer,cep:null},noCliente=servico({ibscbs_indicador_operacao:'100301'})
 assert.deepEqual(campos({items:noCliente,customer:semEndereco}),['toma.end']);assert.deepEqual(campos({items:noCliente}),[])
 assert.deepEqual(campos({customer:semEndereco,issRetido:true,totals:{total:1000,valor_iss:50,retencao_iss:50}}),['toma.end'])
 const avisado=montarXmlDps(dpsDe({customer:semEndereco}),opcoes)
 assert.deepEqual(avisado.problemas,[]);assert.match(avisado.avisos.join(' '),/sem o endereço do cliente/)
 // Sem código IBGE no cadastro, vale a cidade e a UF (com ou sem acento).
 const pelaCidade=montarXmlDps(dpsDe({customer:{...customer,codigo_municipio:null,cidade:'JABOATAO DOS GUARARAPES',uf:'pe'}}),opcoes)
 assert.match(pelaCidade.xml,/<endNac><cMun>2607901<\/cMun>/);assert.deepEqual(pelaCidade.avisos,[])
 assert.equal(codigoMunicipioIbge('Bom Jesus','RS'),'4302303');assert.equal(codigoMunicipioIbge('Bom Jesus','PB'),'2502201');assert.equal(codigoMunicipioIbge('Cidade Inventada','SP'),'')
}

// 5c. CNPJ com letras (NS-36) no prestador, no cliente, no Id da DPS, no certificado e no cancelamento, válido no XSD.
{
 const LETRAS='12ABC34501DE35'
 const nota=montarXmlDps(dpsDe({config:{...config,cnpj:'12.ABC.345/01DE-35'},customer:{...customer,documento:'12.abc.345/01de-35'}}),{regime:'simples_nacional',informarIm:false,percentualTributos:6})
 assert.deepEqual(nota.problemas,[]);assert.equal(nota.id,'DPS26116062'+LETRAS+'00901000000000000007')
 assert.equal(nota.xml.split(`<CNPJ>${LETRAS}</CNPJ>`).length,3)
 validarXsd(nota.xml,'DPS_v1.02.xsd')
 assert.equal(readPfx(pfxDeTeste(LETRAS),'segredo').cnpj,LETRAS)
 const chaveLetras='2611606'+'2'+'2'+LETRAS+'0000000000007'+'2612'+'00000'+'TZ5Y'+'6'
 const pedido=montarXmlCancelamento({chave:chaveLetras,cnpj:cnpjDaChave(chaveLetras),ambiente:'homologacao',codigoMotivo:1,motivo:'Erro no valor do serviço informado',agora:'2026-12-13T15:00:00.000Z'})
 assert.match(pedido.xml,new RegExp(`<CNPJAutor>${LETRAS}</CNPJAutor>`));validarXsd(assinarXml(pedido.xml,'infPedReg',cert),'pedRegEvento_v1.02.xsd')
}

// 6. Cancelamento (evento 101101) assinado e válido no XSD.
// Chave no formato real do governo, com letras no fim (TSChaveNFSe), como 260790122594415810001400000000000002261200901G6W04.
const chave='2611606'+'2'+'2'+CNPJ+'0000000000007'+'2612'+'00000'+'TZ5Y'+'6'
assert.equal(chave.length,50);assert.match(chave,CHAVE_NFSE);assert.match('260790122594415810001400000000000002261200901G6W04',CHAVE_NFSE);assert.doesNotMatch('2607901225944158100014',CHAVE_NFSE)
const cancelamento=montarXmlCancelamento({chave,cnpj:CNPJ,ambiente:'homologacao',codigoMotivo:1,motivo:'Erro no valor do serviço informado',agora:'2026-12-13T15:00:00.000Z'})
assert.equal(cancelamento.id,'PRE'+chave+'101101')
const cancelamentoAssinado=assinarXml(cancelamento.xml,'infPedReg',cert)
validarXsd(cancelamentoAssinado,'pedRegEvento_v1.02.xsd')
assert.equal(conferirAssinatura(cancelamentoAssinado,cert.certificadoPem),true)
assert.equal(cnpjDaChave(chave),CNPJ)

// 7. Auxiliares.
assert.equal(idDps({cLocEmi:'2611606',cnpj:CNPJ,serie:'900',numero:1}),'DPS261160621122233300018100900000000000000001')
assert.equal(dataHoraBrasilia('2026-01-01T02:00:00.000Z'),'2025-12-31T22:59:30-03:00')
assert.deepEqual(['0','4','3','5','6','7','8','9'],[tipoRetencaoPisCofins(false,false,false),tipoRetencaoPisCofins(true,true,false),tipoRetencaoPisCofins(true,true,true),
 tipoRetencaoPisCofins(true,false,false),tipoRetencaoPisCofins(false,true,false),tipoRetencaoPisCofins(false,true,true),tipoRetencaoPisCofins(false,false,true),tipoRetencaoPisCofins(true,false,true)])
assert.deepEqual(lerNfse('<NFSe><infNFSe><nNFSe>42</nNFSe><dhProc>2026-12-13T12:00:00-03:00</dhProc><DPS><infDPS Id="DPS1">x</infDPS></DPS></infNFSe></NFSe>'),
 {numero:'42',dataProcessamento:'2026-12-13T12:00:00-03:00',codigoStatus:null,idDps:'DPS1'})

// 8. Rota: governo só quando tudo está pronto; o motivo diz por quê.
const pronto={ativo:true,rota:'automatico' as const,provedorEmpresa:'notaas',ambiente:'producao' as const,regime:'lucro_presumido',percentualTributos:6,homologadoEm:'2026-12-01T00:00:00Z',
 certificado:{situacao:'valido' as const,cnpj:CNPJ},cnpjEmpresa:CNPJ,municipio:{aderente_emissor_nacional:true,regimes_permitidos:null as string[]|null}}
assert.equal(decidirRota(pronto).destino,'governo')
const casos:Array<[Partial<typeof pronto>,RegExp]>=[
 [{ativo:false},/desligada/],[{rota:'provedor' as never},/sempre pelo provedor/],[{provedorEmpresa:'simulador_local'},/simulador/],
 [{certificado:{situacao:'ausente' as never,cnpj:null as never}},/certificado/],[{certificado:{situacao:'vencido' as never,cnpj:CNPJ}},/venceu/],
 [{certificado:{situacao:'valido',cnpj:'99999999000199'}},/CNPJ/],[{municipio:null as never},/não foi verificado/],
 [{municipio:{aderente_emissor_nacional:false,regimes_permitidos:null}},/não emite pelo/],[{municipio:{aderente_emissor_nacional:true,regimes_permitidos:['mei']}},/regime/],
 [{percentualTributos:null as never},/percentual/],[{homologadoEm:null as never},/homologação/],
]
for(const [over,motivo] of casos){const rota=decidirRota({...pronto,...over});assert.equal(rota.destino,'provedor',String(motivo));assert.match(rota.motivo,motivo)}
// Em homologação a rota automática já usa o governo (é o teste que libera a produção); MEI não precisa do percentual.
assert.equal(decidirRota({...pronto,ambiente:'homologacao',homologadoEm:null}).destino,'governo')
assert.equal(decidirRota({...pronto,regime:'mei',percentualTributos:null}).destino,'governo')
// Rota "governo" forçada: vai mesmo sem homologação, mas nunca sem certificado ou com a API desligada.
assert.equal(decidirRota({...pronto,rota:'governo',homologadoEm:null,municipio:null}).destino,'governo')
assert.equal(decidirRota({...pronto,rota:'governo',certificado:{situacao:'ausente',cnpj:null}}).destino,'bloqueada')
assert.equal(decidirRota({...pronto,rota:'governo',ativo:false}).destino,'bloqueada')
// MEI e Simples emitem pelo Emissor Nacional em qualquer município: o município não é conferido.
for(const regime of ['mei','simples_nacional']){
 const r=decidirRota({...pronto,regime,municipio:{aderente_emissor_nacional:false,regimes_permitidos:null}})
 assert.equal(r.destino,'governo',regime);assert.match(r.motivo,regime==='mei'?/MEI/:/Simples/)
 assert.equal(decidirRota({...pronto,regime,municipio:null}).destino,'governo',regime)
}
// Provedor "API do governo": sempre pelo governo, ignora a rota "provedor" e nunca cai na Notaas.
const soGov={...pronto,provedorEmpresa:'governo_nacional',regime:'mei',percentualTributos:null as number|null}
assert.equal(decidirRota({...soGov,ambiente:'homologacao',homologadoEm:null}).destino,'governo')
assert.equal(decidirRota({...soGov,rota:'provedor'}).destino,'governo')
for(const over of [{ativo:false},{certificado:{situacao:'ausente' as const,cnpj:null}},{homologadoEm:null}] as Array<Partial<typeof soGov>>){
 const r=decidirRota({...soGov,...over});assert.equal(r.destino,'bloqueada',JSON.stringify(over));assert.match(r.motivo,/ligue a Notaas/)
}
assert.equal(decidirRota({...soGov,regime:'lucro_presumido',percentualTributos:13,municipio:{aderente_emissor_nacional:false,regimes_permitidos:null}}).destino,'bloqueada')

rmSync(pasta,{recursive:true,force:true})
// ---------------- DANFSe (NT 008): leitor do XML autorizado e PDF de uma página
{
 const CHAVE='26116062211222333000181000000000004226120000000019'
 const nfse=(over:{dps?:string;inf?:string;desc?:string;compl?:string;tpAmb?:string}={})=>`<?xml version="1.0" encoding="utf-8"?><NFSe versao="1.02" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}">`+
  `<xLocEmi>Recife</xLocEmi><xLocPrestacao>Recife</xLocPrestacao><nNFSe>42</nNFSe><cLocIncid>2611606</cLocIncid><xLocIncid>Recife</xLocIncid><xTribNac>Manutenção de máquinas.</xTribNac>`+
  `<ambGer>2</ambGer><cStat>100</cStat><dhProc>2026-12-15T20:49:00-03:00</dhProc><emit><CNPJ>11222333000181</CNPJ><IM>123456</IM><xNome>Empresa Teste Ltda</xNome><enderNac><xLgr>Rua A</xLgr><nro>10</nro>`+
  `<xBairro>Centro</xBairro><cMun>2611606</cMun><UF>PE</UF><CEP>50000000</CEP></enderNac><fone>8132221111</fone></emit>`+
  `<valores><vBC>1000.00</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>50.00</vISSQN><vTotalRet>155.50</vTotalRet><vLiq>844.50</vLiq></valores>${over.inf??''}`+
  `<DPS versao="1.02"><infDPS Id="DPS261160621122233300018100901000000000000007"><tpAmb>${over.tpAmb??'2'}</tpAmb><dhEmi>2026-12-15T20:38:21-03:00</dhEmi><serie>901</serie><nDPS>7</nDPS>`+
  `<dCompet>2026-12-15</dCompet><tpEmit>1</tpEmit><cLocEmi>2611606</cLocEmi><prest><CNPJ>11222333000181</CNPJ><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib></prest>`+
  `<toma><CNPJ>11444777000161</CNPJ><xNome>Cliente &amp; Filhos</xNome><end><endNac><cMun>3550308</cMun><CEP>01001000</CEP></endNac><xLgr>Praça da Sé</xLgr><nro>1</nro><xBairro>Sé</xBairro></end></toma>${over.dps??'<indDest>0</indDest>'}`+
  `<serv><locPrest><cLocPrestacao>2611606</cLocPrestacao></locPrest><cServ><cTribNac>140101</cTribNac><cNBS>120012000</cNBS><xDescServ>${over.desc??'Manutenção preventiva'}</xDescServ></cServ>${over.compl??''}</serv>`+
  `<valores><vServPrest><vServ>1000.00</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>2</tpRetISSQN></tribMun><tribFed><piscofins><CST>01</CST><vPis>6.50</vPis><vCofins>30.00</vCofins>`+
  `<tpRetPisCofins>1</tpRetPisCofins></piscofins><vRetCP>44.00</vRetCP><vRetIRRF>15.00</vRetIRRF><vRetCSLL>10.00</vRetCSLL></tribFed><totTrib><vTotTrib><vTotTribFed>80.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst>`+
  `<vTotTribMun>50.00</vTotTribMun></vTotTrib></totTrib></trib></valores></infDPS></DPS></infNFSe></NFSe>`

 assert.deepEqual(municipioIbge('2611606'),{nome:'Recife',uf:'PE'});assert.equal(municipioIbge('9999999'),null)
 const n=lerNfseXml(nfse())
 assert.deepEqual([n.chave,n.numero,n.competencia,n.ambiente,n.situacao,n.emitente],[CHAVE,'42','15/12/2026','homologacao','NFS-e Gerada','Prestador'])
 assert.deepEqual([n.dps.numero,n.dps.serie],['7','901'])
 assert.deepEqual([n.prestador.documento,n.prestador.telefone,n.prestador.simplesNacional,n.prestador.endereco.municipio],['11.222.333/0001-81','(81) 3222-1111','Optante - ME/EPP','Recife / PE'])
 assert.deepEqual([n.tomador?.nome,n.tomador?.endereco.municipio,n.tomador?.endereco.cep,n.destinatario,n.intermediario],['Cliente & Filhos','São Paulo / SP','01.001-000','tomador',null])
 assert.deepEqual([n.servico.codigoTributacao,n.servico.localPrestacao,n.servico.descricaoCodigo],['14.01.01','Recife / PE / BR','Manutenção de máquinas.'])
 assert.deepEqual([n.issqn?.baseCalculo,n.issqn?.aliquota,n.issqn?.retencao,n.issqn?.apurado],['R$ 1.000,00','5,00%','Retido pelo Tomador','R$ 50,00'])
 assert.deepEqual([n.federal.irrf,n.federal.previdenciaria,n.federal.sociais,n.federal.pis],['R$ 15,00','R$ 44,00','R$ 46,50','R$ 0,00'],'PIS/COFINS retidos entram nas contribuições retidas')
 assert.deepEqual([n.totais.servico,n.totais.retencoes,n.totais.liquido,n.ibsCbs],['R$ 1.000,00','R$ 155,50','R$ 844,50',null])
 assert.equal(n.informacoes,'Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: R$ 80,00 ; Estaduais: R$ 0,00 ; Municipais: R$ 50,00')
 assert.throws(()=>lerNfseXml('<NFSe><infNFSe/></NFSe>'),NfseXmlInvalido)

 const cheia=lerNfseXml(nfse({tpAmb:'1',desc:'Serviço '.repeat(300),compl:`<infoCompl><xInfComp>${'Contrato 1/2026. '.repeat(150)}</xInfComp><xPed>PED-7</xPed></infoCompl>`,
  dps:'<indDest>1</indDest><dest><CPF>12345678909</CPF><xNome>Destinatário</xNome></dest><interm><CNPJ>11444777000161</CNPJ><xNome>Intermediária</xNome></interm>',
  inf:'<IBSCBS><cLocalidadeIncid>2611606</cLocalidadeIncid><xLocalidadeIncid>Recife</xLocalidadeIncid><valores><vBC>913.50</vBC><uf><pIBSUF>0.10</pIBSUF></uf><fed><pCBS>0.90</pCBS></fed></valores>'+
   '<totCIBS><vTotNF>853.64</vTotNF><gIBS><vIBSTot>0.91</vIBSTot></gIBS><gCBS><vCBS>8.22</vCBS></gCBS></totCIBS></IBSCBS>'}))
 assert.deepEqual([cheia.ambiente,typeof cheia.destinatario==='object'&&cheia.destinatario?.documento,cheia.intermediario?.nome],['producao','123.456.789-09','Intermediária'])
 assert.deepEqual([cheia.ibsCbs?.baseCalculo,cheia.ibsCbs?.totalIbs,cheia.ibsCbs?.totalCbs,cheia.totais.ibsCbs,cheia.totais.liquidoComIbsCbs],['R$ 913,50','R$ 0,91','R$ 8,22','R$ 9,13','R$ 853,64'])
 assert.match(cheia.informacoes,/^Inf\. Cont\.: Contrato .* \| Núm\. Ped\.: PED-7 \| Totais Aproximados/)

 const texto=(pdf:Buffer)=>pdf.toString('latin1'),paginas=(pdf:Buffer)=>(texto(pdf).match(/\/Type \/Page\b/g)||[]).length
 const simples=renderDanfsePdf(n)
 assert.equal(paginas(simples),1);assert.match(texto(simples),/^%PDF-1\.4/);assert.match(texto(simples),/\(DANFSe v2\.0\) Tj/);assert.match(texto(simples),/\(NFS-e SEM VALIDADE JUR.DICA\) Tj/)
 assert.match(texto(simples),new RegExp(`\\(${CHAVE}\\) Tj`));assert.match(texto(simples),/\(O DESTINAT.RIO . O PR.PRIO TOMADOR\/ADQUIRENTE DA OPERA..O\) Tj/)
 assert.match(texto(simples),/\(INTERMEDI.RIO DA OPERA..O N.O IDENTIFICADO NA NFS-e\) Tj/);assert.match(texto(simples),/\/Im1 Do/,'logo da NFS-e');assert.doesNotMatch(texto(simples),/CANCELADA/)
 const grande=renderDanfsePdf(cheia,{situacao:'cancelada'})
 assert.equal(paginas(grande),1,'descrição e informações longas cabem numa página (cortadas)');assert.doesNotMatch(texto(grande),/SEM VALIDADE/,'produção');assert.match(texto(grande),/\(CANCELADA\) Tj/)
 assert.match(texto(grande),/\(DESTINAT.RIO DA OPERA..O\) Tj/);assert.match(texto(grande),/Totais Aproximados dos Tributos/,'a linha dos totais aproximados nunca é cortada')
 assert.match(texto(renderDanfsePdf(cheia,{situacao:'substituida'})),/\(SUBSTITU.DA\) Tj/)
}

console.log(`NFS-e pelo governo: XML da DPS (${xmllint?'validado no XSD 1.02':'sem xmllint'}), assinatura, cancelamento, rota e DANFSe ok.`)
