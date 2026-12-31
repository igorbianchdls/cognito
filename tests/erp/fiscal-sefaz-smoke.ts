// NF-e e NFC-e direto na SEFAZ, sem rede e sem banco: contas dos impostos, XML validado no XSD oficial (xmllint, quando
// instalado), chave, assinatura, QR Code da NFC-e, eventos e leitura das respostas.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash,createVerify,X509Certificate} from 'node:crypto'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {SignedXml} from 'xml-crypto'
import {abrirCertificado} from '../../src/products/erp/server/fiscal/governo/assinatura'
import {buildNfePayload,type NfeInput} from '../../src/products/erp/server/fiscal/nfe/nfePayload'
import {chaveValida,digitoVerificador,lerChave} from '../../src/products/erp/server/fiscal/sefaz/chave'
import {enderecoServico} from '../../src/products/erp/server/fiscal/sefaz/enderecos'
import {ESTADOS,autorizadorDaChave,autorizadorDe,contingenciaDe} from '../../src/products/erp/server/fiscal/sefaz/estados'
import {calcularNota} from '../../src/products/erp/server/fiscal/sefaz/impostos'
import {csrtDo,prepararNota,responsavelTecnico,type EntradaXml} from '../../src/products/erp/server/fiscal/sefaz/xmlNfe'
import {montarDistribuicao,montarEvento,montarInutilizacao} from '../../src/products/erp/server/fiscal/sefaz/eventos'
import {notasProdutoSefaz as sefaz} from '../../src/products/erp/server/fiscal/sefaz/notaProduto'
import type {ProductInvoiceContext} from '../../src/products/erp/shared/fiscalContracts'
import {CNPJ_TESTE,pfxDeTeste} from './fiscal-certificado-teste'
import {notaDeFornecedor,sefazFalsa} from './sefaz-falsa.mjs'

type Row=Record<string,unknown>
let feitos=0
const check=(nome:string,fn:()=>void)=>{fn();feitos++;console.log('PASS',nome)}
const pfx=pfxDeTeste(),cert=abrirCertificado(pfx,'segredo')
const ESQUEMAS=resolve('src/products/erp/server/fiscal/sefaz/esquemas')
let xmllint=true
try{execFileSync('xmllint',['--version'],{stdio:'ignore'})}catch{xmllint=false;console.log('xmllint ausente: validação pelo XSD pulada.')}
const pasta=mkdtempSync(join(tmpdir(),'sefaz-'))
function validarXsd(xml:string,esquema:string){
 if(!xmllint)return
 const arquivo=join(pasta,'doc.xml');writeFileSync(arquivo,xml)
 try{execFileSync('xmllint',['--noout','--nonet','--schema',join(ESQUEMAS,esquema),arquivo],{stdio:'pipe'})}
 catch(error){assert.fail(`XSD recusou o XML: ${String((error as {stderr?:Buffer}).stderr||error).slice(0,1500)}\n${xml}`)}
}
function assinaturaConfere(xml:string){
 const assinatura=/<Signature[\s\S]*<\/Signature>/.exec(xml)![0],sig=new SignedXml({publicCert:cert.certificadoPem,getCertFromKeyInfo:()=>null})
 sig.loadSignature(assinatura);return sig.checkSignature(xml)
}

const emitente:Row={cnpj:CNPJ_TESTE,razao_social:'Empresa Teste & Filhos Ltda',nome_fantasia:'Teste',inscricao_estadual:'0123456-89',regime_tributario:'lucro_presumido',endereco_logradouro:'Rua A',endereco_numero:'10',
 endereco_bairro:'Centro',endereco_codigo_municipio:'2611606',endereco_municipio:'Recife',endereco_uf:'PE',endereco_cep:'50000-000',serie_nfe:2,percentual_tributos_aproximado:18.45}
const product:Row={id:7,nome:'Cadeira – de "ferro"',sku:'CAD-01',ncm:'9403.60.00',cfop:'5102',cst_icms:'00',aliquota_icms:18,origem:'0',unidade_medida:'un',codigo_barras:'7891234567895',cst_pis_cofins:'01',ibscbs_cst:'000',ibscbs_classificacao:'000001'}
const customer:Row={nome:'Cliente Ltda',documento:'11.444.777/0001-61',indicador_inscricao_estadual:'contribuinte',inscricao_estadual:'99887766',email:'c@x.com',telefone:'(81) 99999-0000',logradouro:'Rua B',numero:'20',bairro:'Centro',cidade:'Recife',uf:'PE',cep:'50010-000',codigo_municipio:'2611606'}
const consumidor={...customer,documento:'529.982.247-25',nome:'Maria Silva',indicador_inscricao_estadual:null,inscricao_estadual:null}
const entrada=(extra:Partial<NfeInput>={}):NfeInput=>({modelo:55,referencia:'nfe-abc',config:emitente,hoje:'2026-12-26',customer,carrier:null,
 sale:{numero:'V-10',total:290,frete:10,modalidade_frete:'emitente',volumes:2,especie_volumes:'CAIXA',peso_bruto:5,peso_liquido:4},
 items:[{descricao:'Cadeira de "ferro"',quantidade:2,valor_unitario:150,desconto:0,produto:product}],parcels:[{numero:1,vencimento:'2027-01-12',valor:290,metodo:'boleto'}],...extra})
const TECNICO={cnpj:'11444777000161',contato:'Suporte',email:'suporte@teste.com.br',telefone:'8133330000'}
const EMISSAO=new Date('2026-12-26T13:20:30Z')
function nota(input:NfeInput,extra:Partial<EntradaXml>={}){
 const built=buildNfePayload(input);assert.deepEqual(built.issues.filter(i=>i.gravidade==='erro'),[])
 const pronta=prepararNota({payload:built.payload,emitente:input.config!,ambiente:'homologacao',serie:2,numero:1234,emissao:EMISSAO,codigo:'82619473',responsavelTecnico:TECNICO,...extra},cert)
 validarXsd(pronta.xml,'nfe_v4.00.xsd');assert.ok(assinaturaConfere(pronta.xml),'assinatura');assert.ok(chaveValida(pronta.chave));assert.doesNotMatch(pronta.xml,/>\s+</)
 return pronta
}
const tag=(xml:string,nome:string)=>new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1]

check('chave de acesso: dígito verificador, partes e CNPJ com letras',()=>{
 assert.equal(digitoVerificador('5206043300991100250655012000000780026730161'),5)
 const p=nota(entrada()),lida=lerChave(p.chave)
 assert.deepEqual(lida,{codigoUf:'26',anoMes:'2612',cnpj:CNPJ_TESTE,modelo:55,serie:2,numero:1234,tpEmis:1,codigo:'82619473'})
 assert.equal(chaveValida(p.chave.slice(0,43)+(Number(p.chave[43])+1)%10),false)
 assert.ok(digitoVerificador('26261212ABC34501DE35550020000012341826194')>=0)
})
check('NF-e de regime normal: cliente contribuinte, ICMS, PIS/COFINS sem o ICMS na base, IBS/CBS, frete, cobrança',()=>{
 const {xml}=nota(entrada())
 assert.equal(tag(xml,'dhEmi'),'2026-12-26T10:20:30-03:00');assert.equal(tag(xml,'idDest'),'1');assert.equal(tag(xml,'tpAmb'),'2')
 assert.match(xml,/<dest><CNPJ>11444777000161<\/CNPJ><xNome>NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL<\/xNome>/)
 // 300 − 20 de desconto + 10 de frete = 290; ICMS 18% = 52,20; PIS sobre 237,80.
 assert.match(xml,/<ICMS00><orig>0<\/orig><CST>00<\/CST><modBC>3<\/modBC><vBC>290.00<\/vBC><pICMS>18.0000<\/pICMS><vICMS>52.20<\/vICMS><\/ICMS00>/)
 assert.match(xml,/<PISAliq><CST>01<\/CST><vBC>237.80<\/vBC><pPIS>0.6500<\/pPIS><vPIS>1.55<\/vPIS><\/PISAliq>/)
 assert.match(xml,/<COFINSAliq><CST>01<\/CST><vBC>237.80<\/vBC><pCOFINS>3.0000<\/pCOFINS><vCOFINS>7.13<\/vCOFINS>/)
 // Base do IBS/CBS: 290 − 52,20 − 1,55 − 7,13 = 229,12.
 assert.match(xml,/<gIBSCBS><vBC>229.12<\/vBC><gIBSUF><pIBSUF>0.1000<\/pIBSUF><vIBSUF>0.23<\/vIBSUF><\/gIBSUF>.*<gCBS><pCBS>0.9000<\/pCBS><vCBS>2.06<\/vCBS>/)
 assert.equal(tag(xml,'vNF'),'290.00');assert.equal(tag(xml,'indPag'),'1');assert.match(xml,/<dup><nDup>001<\/nDup><dVenc>2027-01-12<\/dVenc><vDup>290.00<\/vDup>/)
 assert.doesNotMatch(xml,/vNFTot|vTotTrib/);assert.match(xml,/<infRespTec><CNPJ>11444777000161/);assert.match(xml,/xProd>Cadeira de "ferro"</)
})
check('venda pela internet: intermediador, entrega em outro endereço, frete e acréscimo somam o que o comprador pagou',()=>{
 const sale={numero:'V-11',total:125,frete:25,acrescimo:10,desconto:0,modalidade_frete:'terceiros',volumes:1,especie_volumes:'Volume',presenca_comprador:2,intermediador_cnpj:'03007331000141',intermediador_id:'5005',
  entrega_endereco:{destinatario:'Beto Lima',logradouro:'Rua C',numero:'5',bairro:'Lapa',cidade:'São Paulo',uf:'SP',cep:'05000000'}}
 const dois=[{descricao:'Caneca',quantidade:1,valor_unitario:70,desconto:0,produto:product},{descricao:'Copo',quantidade:1,valor_unitario:30,desconto:0,produto:{...product,id:8,sku:'COPO'}}]
 const {xml}=nota(entrada({customer:consumidor,sale,items:dois,parcels:[{numero:1,vencimento:'2027-01-12',valor:125,metodo:null}]}))
 assert.equal(tag(xml,'indPres'),'2');assert.equal(tag(xml,'indIntermed'),'1');assert.match(xml,/<infIntermed><CNPJ>03007331000141<\/CNPJ><idCadIntTran>5005<\/idCadIntTran><\/infIntermed>/)
 assert.match(xml,/<entrega><CPF>52998224725<\/CPF><xNome>Beto Lima<\/xNome><xLgr>Rua C<\/xLgr>.*<cMun>3550308<\/cMun>/);assert.equal(tag(xml,'modFrete'),'2')
 assert.match(xml,/<vProd>100.00<\/vProd><vFrete>15.00<\/vFrete>.*<vOutro>10.00<\/vOutro><vNF>125.00<\/vNF>/);assert.equal([...xml.matchAll(/<vOutro>([\d.]+)</g)].slice(0,-1).reduce((t,x)=>t+Number(x[1]),0),10,'o acréscimo é repartido entre os itens')
 // Loja própria: pela internet, sem intermediador. Mesmo endereço do cliente: sem o grupo de entrega.
 const propria=nota(entrada({customer:consumidor,sale:{...sale,intermediador_cnpj:null,intermediador_id:null,entrega_endereco:{...consumidor,destinatario:'Maria Silva'}},items:dois,parcels:[]})).xml
 assert.equal(tag(propria,'indIntermed'),'0');assert.doesNotMatch(propria,/<entrega>|<infIntermed>/)
})
check('NF-e para consumidor de outro estado: 6xxx, DIFAL e tributos aproximados',()=>{
 const regra={id:'r1',nome:'DIFAL SP',operacao:'venda',destino:'interestadual',gerar_difal:true,aliquota_icms_uf_destino:18,aliquota_interestadual:12,percentual_fcp_uf_destino:2,ativo:true,aliquota_icms:12}
 const built=buildNfePayload(entrada({customer:{...consumidor,uf:'BA',codigo_municipio:'2927408',cidade:'Salvador'}}))
 const item=(built.payload.items as Row[])[0];Object.assign(item,{gerarDifal:true,aliquotaIcmsUfDest:20.5,aliquotaInterestadual:12,percentualFcpUfDest:2,aliquotaIcms:12});void regra
 const p=prepararNota({payload:built.payload,emitente,ambiente:'producao',serie:2,numero:9,emissao:EMISSAO,responsavelTecnico:TECNICO},cert);validarXsd(p.xml,'nfe_v4.00.xsd')
 assert.equal(tag(p.xml,'idDest'),'2');assert.equal(tag(p.xml,'CFOP'),'6102');assert.equal(tag(p.xml,'indFinal'),'1')
 assert.match(p.xml,/<vFCPUFDest>5.80<\/vFCPUFDest><vICMSUFDest>24.65<\/vICMSUFDest>/);assert.equal(p.totais.tributos,53.51);assert.match(p.xml,/<xNome>Maria Silva</)
 // DIFAL e FCP saem da base do IBS/CBS.
 assert.equal(p.itens[0].ibscbs!.regular!.base,Math.round((290-34.8-24.65-5.8-p.totais.pis-p.totais.cofins)*100)/100)
})
check('Simples Nacional e MEI: só CSOSN, sem ICMS destacado; IBS/CBS do Simples em 2027',()=>{
 const sn={...emitente,regime_tributario:'simples_nacional'},item=[{descricao:'Cadeira',quantidade:1,valor_unitario:280,desconto:0,produto:{...product,csosn:'102',cst_pis_cofins:null}}],sale={numero:'V-12',total:280,frete:0}
 const atual=nota(entrada({config:sn,items:item,sale,parcels:[]}))
 assert.match(atual.xml,/<CRT>1<\/CRT>/);assert.match(atual.xml,/<ICMSSN102><orig>0<\/orig><CSOSN>102<\/CSOSN><\/ICMSSN102>/);assert.match(atual.xml,/<PISOutr><CST>49<\/CST><vBC>0.00/);assert.doesNotMatch(atual.xml,/IBSCBS/)
 const mei=nota(entrada({config:{...emitente,regime_tributario:'mei'},items:item,sale,parcels:[]}));assert.match(mei.xml,/<CRT>4<\/CRT>/);assert.doesNotMatch(mei.xml,/IBSCBS/)
 const completo={...sn,ibscbs_cst_padrao:'000',ibscbs_classificacao_padrao:'000001',codigo_atividade_simples_padrao:'01',aliquota_cbs:8.7,aliquota_ibs_simples:0.05,aliquota_cbs_simples:2.1}
 const em2027=nota(entrada({hoje:'2027-05-04',config:completo,items:item,sale,parcels:[]}),{emissao:new Date('2027-05-04T15:00:00Z')})
 assert.match(em2027.xml,/<cAtivSN>01<\/cAtivSN>/);assert.match(em2027.xml,/<IBSCBS><CST>000<\/CST><cClassTrib>000001<\/cClassTrib><gTribSN><gIBSSN><pIBSSN>0.0500<\/pIBSSN><vIBSSN>0.14<\/vIBSSN><\/gIBSSN><gCBSSN><pCBSSN>2.1000<\/pCBSSN><vCBSSN>5.88<\/vCBSSN>/)
 assert.doesNotMatch(em2027.xml,/<PIS>|<gIBSCBS>/);assert.equal(tag(em2027.xml,'vNFTot'),'280.00');assert.equal(tag(em2027.xml,'vItem'),'280.00')
 const excesso=nota(entrada({hoje:'2027-05-04',config:{...completo,regime_tributario:'simples_nacional_excesso'},items:item,sale,parcels:[]}),{emissao:new Date('2027-05-04T15:00:00Z')})
 assert.match(excesso.xml,/<gCBS><pCBS>0.0000<\/pCBS><vCBS>0.00/);assert.match(excesso.xml,/<gTribSN><gCBSSN>/);assert.equal(tag(excesso.xml,'vNFTot'),'280.28')
 const regular=nota(entrada({hoje:'2027-05-04',config:{...completo,ibscbs_regime_regular:true},items:item,sale,parcels:[]}),{emissao:new Date('2027-05-04T15:00:00Z')})
 assert.match(regular.xml,/<tpRegimeIBSCBS>1<\/tpRegimeIBSCBS>/);assert.doesNotMatch(regular.xml,/gTribSN/)
})
check('CSTs e CSOSN: cada um sai no grupo certo e passa no XSD',()=>{
 for(const cst of ['00','10','20','30','40','41','50','51','60','70','90'])for(const pis of ['01','04','06','49','99']){
  const built=buildNfePayload(entrada({items:[{descricao:'Cadeira',quantidade:3,valor_unitario:96.6667,desconto:0,produto:{...product,cst_icms:cst,cst_pis_cofins:pis}}],sale:{numero:'V-1',total:290,frete:0},parcels:[]}))
  const item=(built.payload.items as Row[])[0];if(['10','30','70','90'].includes(cst))Object.assign(item,{percentualMvaSt:40,aliquotaIcmsSt:18});if(['20','70','90'].includes(cst))item.percentualReducaoBc=33.33
  Object.assign(item,{ipi:{cst:'50',codigoEnquadramento:'999',aliquota:5}})
  const p=prepararNota({payload:built.payload,emitente,ambiente:'homologacao',serie:1,numero:1,emissao:EMISSAO,responsavelTecnico:TECNICO},cert);validarXsd(p.xml,'nfe_v4.00.xsd')
  assert.ok(p.xml.includes(cst==='41'||cst==='50'?`<ICMS40><orig>0</orig><CST>${cst}`:`<ICMS${cst}>`),cst)
 }
 for(const csosn of ['101','102','103','202','203','300','400','500','900']){
  const built=buildNfePayload(entrada({config:{...emitente,regime_tributario:'simples_nacional'},items:[{descricao:'Cadeira',quantidade:1,valor_unitario:290,desconto:0,produto:{...product,csosn,cst_pis_cofins:null}}],sale:{numero:'V-1',total:290,frete:0},parcels:[]}))
  const item=(built.payload.items as Row[])[0];if(csosn==='101')item.aliquotaIcms=2.5;if(csosn==='900')Object.assign(item,{aliquotaIcms:18,percentualReducaoBc:10});if(csosn[0]==='2')Object.assign(item,{percentualMvaSt:40,aliquotaIcmsSt:18})
  const p=prepararNota({payload:built.payload,emitente:{...emitente,regime_tributario:'simples_nacional'},ambiente:'homologacao',serie:1,numero:1,emissao:EMISSAO,responsavelTecnico:null},cert);validarXsd(p.xml,'nfe_v4.00.xsd')
  if(csosn==='101')assert.match(p.xml,/<pCredSN>2.5000<\/pCredSN><vCredICMSSN>7.25</)
 }
})
check('ICMS-ST e IPI: base com frete e IPI, desconto do ICMS próprio, total da nota maior que a venda',()=>{
 const built=buildNfePayload(entrada());const item=(built.payload.items as Row[])[0]
 Object.assign(item,{cst:'10',percentualMvaSt:40,aliquotaIcmsSt:18,ipi:{cst:'50',codigoEnquadramento:'999',aliquota:10}})
 const {totais,itens}=calcularNota(built.payload,{regime:'lucro_presumido',dia:'2026-12-26'})
 assert.equal(itens[0].ipi!.valor,29);assert.equal(itens[0].st!.base,446.6);assert.equal(itens[0].st!.valor,28.19);assert.equal(totais.nota,347.19)
})
check('o que o ERP não calcula vira problema claro, sem nota errada',()=>{
 const problemas=(mudar:Row,regime='lucro_presumido')=>{const built=buildNfePayload(entrada());Object.assign((built.payload.items as Row[])[0],mudar);return calcularNota(built.payload,{regime,dia:'2026-12-26'}).problemas.map(p=>p.mensagem).join(' ')}
 assert.match(problemas({cst:'20'}),/base reduzida/);assert.match(problemas({cst:'10'}),/substituição tributária/);assert.match(problemas({csosn:'101',cst:undefined,aliquotaIcms:18},'simples_nacional'),/percentual de crédito/)
 assert.match(problemas({cstPis:undefined}),/CST de PIS\/COFINS/);assert.match(problemas({cstPis:'02'}),/alíquota de PIS/)
 assert.throws(()=>prepararNota({payload:buildNfePayload(entrada()).payload,emitente:{...emitente,endereco_uf:'XX'},ambiente:'homologacao',serie:1,numero:1,emissao:EMISSAO},cert),/Informe o estado/)
})
check('devolução: nota citada no cabeçalho sem IBS/CBS e por item com IBS/CBS, nunca nos dois',()=>{
 const chave='26261211222333000181550010000012341123456780',devolucao={tipo:'venda' as const,chaves:[chave],referencias:[{chaveAcesso:chave,nItem:1}]}
 const com=nota(entrada({devolucao}));assert.match(com.xml,/<DFeReferenciado><chaveAcesso>26261211/);assert.doesNotMatch(com.xml,/NFref/);assert.equal(tag(com.xml,'finNFe'),'4');assert.equal(tag(com.xml,'tpNF'),'0');assert.match(com.xml,/<tPag>90<\/tPag><vPag>0.00</)
 const sem=nota(entrada({devolucao,config:{...emitente,regime_tributario:'simples_nacional'},items:[{descricao:'Cadeira',quantidade:1,valor_unitario:290,desconto:0,produto:{...product,csosn:'102',cst_pis_cofins:null}}],sale:{numero:'V-1',total:290,frete:0}}))
 assert.match(sem.xml,/<NFref><refNFe>26261211/);assert.doesNotMatch(sem.xml,/DFeReferenciado/)
})
check('NFC-e: QR Code versão 3 sem CSC, com e sem cliente; sem a SEFAZ vai assinado',()=>{
 const nfce=entrada({modelo:65,customer:{nome:''},sale:{numero:'V-1',total:290,frete:0},parcels:[],paymentMethod:'pix'}),p=nota(nfce)
 // PDV: vários pagamentos na mesma nota, com bandeira, autorização e troco (o dinheiro vai com o valor entregue).
 const base=buildNfePayload(nfce).payload as Record<string,unknown>,varios=prepararNota({payload:{...base,troco:10,pagamentos:[{tipoPagamento:'01',valor:100,valorInformado:true},{tipoPagamento:'03',valor:80,valorInformado:true,bandeira:'01',autorizacao:'A1B2C3'},{tipoPagamento:'04',valor:60,valorInformado:true},{tipoPagamento:'17',valor:60,valorInformado:true}]},emitente,ambiente:'homologacao',serie:1,numero:7,emissao:EMISSAO,responsavelTecnico:null},cert)
 validarXsd(varios.xml,'nfe_v4.00.xsd');assert.equal((varios.xml.match(/<detPag>/g)??[]).length,4);assert.match(varios.xml,/<card><tpIntegra>2<\/tpIntegra><tBand>01<\/tBand><cAut>A1B2C3<\/cAut><\/card>/);assert.match(varios.xml,/<vTroco>10.00<\/vTroco><\/pag>/)
 assert.equal([...varios.xml.matchAll(/<vPag>([^<]+)</g)].reduce((soma,m)=>soma+Number(m[1]),0)-10,Number(tag(varios.xml,'vNF')))
 assert.equal(p.qrCode,`http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta?p=${p.chave}|3|2`);assert.doesNotMatch(p.xml,/<dest>/);assert.match(p.xml,/<xProd>NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO/)
 assert.equal(tag(p.xml,'tpImp'),'4');assert.match(p.xml,/<tPag>17<\/tPag><vPag>290.00<\/vPag><card><tpIntegra>2/)
 const off=nota({...nfce,customer:consumidor},{contingencia:{tpEmis:9,desde:EMISSAO,motivo:'SEFAZ fora do ar no momento da venda'}})
 const partes=off.qrCode!.split('?p=')[1].split('|');assert.deepEqual(partes.slice(0,7),[off.chave,'3','2','26','290.00','2','52998224725']);assert.equal(tag(off.xml,'tpEmis'),'9');assert.ok(tag(off.xml,'dhCont'))
 assert.ok(createVerify('RSA-SHA1').update(partes.slice(0,7).join('|')).verify(new X509Certificate(cert.certificadoPem).publicKey,partes[7],'base64'))
 for(const uf of Object.keys(ESTADOS)){const x=prepararNota({payload:buildNfePayload({...nfce,config:{...emitente,endereco_uf:uf}}).payload,emitente:{...emitente,endereco_uf:uf},ambiente:'producao',serie:1,numero:5,emissao:EMISSAO,responsavelTecnico:null},cert);validarXsd(x.xml,'nfe_v4.00.xsd')}
})
check('contingência da NF-e e endereços: servidor reserva certo por estado',()=>{
 assert.deepEqual(contingenciaDe('SC'),{autorizador:'svcAn',tpEmis:6});assert.deepEqual(contingenciaDe('PE'),{autorizador:'svcRs',tpEmis:7})
 const p=nota(entrada(),{contingencia:{tpEmis:7,desde:EMISSAO,motivo:'SEFAZ de origem fora do ar'}});assert.equal(autorizadorDaChave('PE',p.chave),'svcRs')
 assert.equal(autorizadorDaChave('PE',nota(entrada()).chave),'pe')
 assert.equal(enderecoServico('pe','autorizacao','producao'),'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeAutorizacao4')
 assert.equal(enderecoServico('svrsNfce','autorizacao','homologacao'),'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx')
 assert.equal(enderecoServico('an','distribuicao','producao'),'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx')
 assert.equal(responsavelTecnico({}),null);assert.deepEqual(responsavelTecnico({ERP_RESPONSAVEL_TECNICO_CNPJ:'11.444.777/0001-61',ERP_RESPONSAVEL_TECNICO_CONTATO:'Suporte',ERP_RESPONSAVEL_TECNICO_EMAIL:'suporte@teste.com.br',ERP_RESPONSAVEL_TECNICO_TELEFONE:'(81) 3333-0000'}),TECNICO)
})
check('contador na NF-e (autXML): vai o informado em qualquer estado; na Bahia, sem contador, vai o CNPJ da SEFAZ; no cupom não vai',()=>{
 const xml=(uf:string,documento_contador:string|null,modelo:55|65=55)=>nota(entrada({modelo,config:{...emitente,endereco_uf:uf,endereco_codigo_municipio:`${ESTADOS[uf].codigo}00000`,documento_contador},...(modelo===65?{customer:{nome:''},sale:{numero:'V-1',total:290,frete:0},parcels:[]}:{})})).xml
 const de=(texto:string)=>texto.match(/<autXML>.*?<\/autXML>/)?.[0]??null
 assert.equal(de(xml('BA',null)),'<autXML><CNPJ>13937073000156</CNPJ></autXML>');assert.equal(de(xml('BA','11222333000181')),'<autXML><CNPJ>11222333000181</CNPJ></autXML>')
 assert.equal(de(xml('PE',null)),null);assert.equal(de(xml('PE','52998224725')),'<autXML><CPF>52998224725</CPF></autXML>');assert.equal(de(xml('BA',null,65)),null)
})
check('os 27 estados: nota e cupom válidos no XSD, código da UF na chave, hora local, autorizador e servidor reserva',()=>{
 const IBGE:Record<string,string>={RO:'11',AC:'12',AM:'13',RR:'14',PA:'15',AP:'16',TO:'17',MA:'21',PI:'22',CE:'23',RN:'24',PB:'25',PE:'26',AL:'27',SE:'28',BA:'29',MG:'31',ES:'32',RJ:'33',SP:'35',PR:'41',SC:'42',RS:'43',MS:'50',MT:'51',GO:'52',DF:'53'}
 assert.deepEqual(Object.fromEntries(Object.entries(ESTADOS).map(([uf,e])=>[uf,e.codigo]).sort()),Object.fromEntries(Object.entries(IBGE).sort()))
 const COM_RS=['AM','BA','GO','MA','MS','MT','PE','PR'],hosts=new Set<string>()
 for(const [uf,estado] of Object.entries(ESTADOS)){
  const config={...emitente,endereco_uf:uf,endereco_codigo_municipio:`${estado.codigo}00000`}
  for(const modelo of [55,65] as const)for(const ambiente of ['homologacao','producao'] as const){
   const p=nota(entrada({modelo,config,...(modelo===65?{customer:{nome:''},sale:{numero:'V-1',total:290,frete:0},parcels:[]}:{})}),{ambiente})
   assert.equal(p.chave.slice(0,2),IBGE[uf]);assert.ok(tag(p.xml,'dhEmi')!.endsWith(estado.fuso),uf);assert.equal(autorizadorDaChave(uf,p.chave),autorizadorDe(uf,modelo))
   if(modelo===65){assert.ok(p.qrCode!.startsWith(`${estado.cupom.qr[ambiente]}?p=${p.chave}|3|`),uf);assert.equal(tag(p.xml,'urlChave'),estado.cupom.consulta[ambiente])}
   for(const servico of ['autorizacao','consulta','status','inutilizacao','evento'] as const){
    const url=new URL(enderecoServico(autorizadorDe(uf,modelo),servico,ambiente));assert.equal(url.protocol,'https:');hosts.add(url.host)
    assert.notEqual(url.href,enderecoServico(autorizadorDe(uf,modelo),servico,ambiente==='producao'?'homologacao':'producao'))
   }
  }
  const reserva=contingenciaDe(uf);assert.deepEqual(reserva,COM_RS.includes(uf)?{autorizador:'svcRs',tpEmis:7}:{autorizador:'svcAn',tpEmis:6},uf)
  // O servidor reserva nunca é o mesmo que saiu do ar.
  assert.notEqual(new URL(enderecoServico(reserva.autorizador,'autorizacao','producao')).host,new URL(enderecoServico(autorizadorDe(uf,55),'autorizacao','producao')).host,uf)
 }
 assert.ok(hosts.size>30)
 // Endereços do cupom que já mudaram: o antigo é recusado com 395.
 assert.equal(ESTADOS.RN.cupom.qr.producao,'https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx');assert.equal(ESTADOS.RJ.cupom.qr.producao,'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode')
 assert.ok(ESTADOS.ES.cupom.qr.producao.endsWith('/ConsultaNFCe/qrcode.aspx'));assert.ok(ESTADOS.RN.beneficioFiscal)
 assert.equal(enderecoServico('sp','autorizacao','producao'),'https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx');assert.equal(enderecoServico('spNfce','evento','homologacao'),'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx')
 assert.equal(enderecoServico('mg','consulta','producao'),'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeConsultaProtocolo4');assert.equal(enderecoServico('mt','evento','producao'),'https://nfe.sefaz.mt.gov.br/nfews/v2/services/RecepcaoEvento4')
})
check('Paraná: o código de segurança do sistema (CSRT) vai só como hash, e só lá',()=>{
 const env={ERP_CSRT_PR_ID:'1',ERP_CSRT_PR:'G8063VRTNDMO886SFNK5LDUDEI24XJ22YIPO',ERP_CSRT_SP_ID:'01',ERP_CSRT_SP:'X'},csrt=csrtDo('PR',env)
 assert.deepEqual(csrt,{id:'01',codigo:env.ERP_CSRT_PR});assert.equal(csrtDo('SP',env),null);assert.equal(csrtDo('PR',{}),null)
 const p=nota(entrada({config:{...emitente,endereco_uf:'PR',endereco_codigo_municipio:'4106902'}}),{csrt})
 assert.match(p.xml,/<fone>8133330000<\/fone><idCSRT>01<\/idCSRT><hashCSRT>/);assert.equal(tag(p.xml,'hashCSRT'),createHash('sha1').update(env.ERP_CSRT_PR+p.chave).digest('base64'));assert.ok(!p.xml.includes(env.ERP_CSRT_PR))
})
check('base reduzida (CST 20 e 70), diferimento e código de benefício: cadastro, regra fiscal, conta e avisos',()=>{
 const itens=(extra:Row)=>[{descricao:'Cadeira',quantidade:1,valor_unitario:300,desconto:0,produto:{...product,...extra}}],sale={numero:'V-1',total:300,frete:0},sp={...emitente,endereco_uf:'SP',endereco_codigo_municipio:'3550308'}
 const base=(extra:Row,config:Row=sp,rules?:Row[])=>entrada({config,items:itens(extra),sale,parcels:[],rules})
 const p=nota(base({cst_icms:'20',reducao_base_icms:'33.33',codigo_beneficio_fiscal:'SP010101'}))
 // 300 − 33,33% = 200,01; 18% = 36,00. O DIFAL e a nota continuam pelo valor cheio.
 assert.match(p.xml,/<NCM>94036000<\/NCM><cBenef>SP010101<\/cBenef><CFOP>/);assert.match(p.xml,/<ICMS20><orig>0<\/orig><CST>20<\/CST><modBC>3<\/modBC><pRedBC>33.3300<\/pRedBC><vBC>200.01<\/vBC><pICMS>18.0000<\/pICMS><vICMS>36.00</)
 assert.equal(p.totais.baseIcms,200.01);assert.equal(p.totais.icms,36);assert.equal(p.totais.nota,300)
 const regra={id:1,nome:'ST reduzida',ativo:true,operacao:'venda',cst_icms:'70',reducao_base_icms:50,codigo_beneficio_fiscal:'RJ802143',st_mva:40,st_aliquota:18},comSt=buildNfePayload(base({},{...sp,endereco_uf:'RJ',endereco_codigo_municipio:'3304557'},[regra]))
 // ST: 300 × 1,4 × 18% = 75,60, menos o ICMS próprio sobre a base reduzida (27,00) = 48,60, na prévia e na conta da nota.
 const conta=calcularNota(comSt.payload,{regime:'lucro_presumido',dia:'2026-12-26'});assert.deepEqual(conta.problemas,[]);assert.equal(conta.itens[0].st!.valor,48.6);assert.equal(conta.totais.nota,348.6);assert.equal((comSt.payload.pagamentos as Row[])[0].valor,348.6)
 assert.match(nota(base({},{...sp,endereco_uf:'RJ'},[regra])).xml,/<cBenef>RJ802143<.*<ICMS70>/)
 const dif=nota(base({cst_icms:'51',codigo_beneficio_fiscal:'PR830001'}));assert.match(dif.xml,/<ICMS51>.*<vBC>300.00<\/vBC><pICMS>18.0000<\/pICMS><vICMSOp>54.00<\/vICMSOp><pDif>100.0000<\/pDif><vICMSDif>54.00<\/vICMSDif><vICMS>0.00</);assert.equal(dif.totais.icms,0);assert.equal(dif.totais.baseIcms,300)
 const avisos=(extra:Row,config:Row=sp)=>buildNfePayload(base(extra,config)).issues.map(i=>`${i.gravidade}: ${i.mensagem}`).join(' ')
 assert.match(avisos({cst_icms:'40'}),/aviso: .*sem código de benefício fiscal: a SEFAZ de SP/);assert.doesNotMatch(avisos({cst_icms:'40'},emitente),/benefício/);assert.doesNotMatch(avisos({cst_icms:'40',codigo_beneficio_fiscal:'SEM CBENEF'}),/benefício/)
 // CST 00 não leva benefício nem redução: a nota sai sem eles e o ERP avisa.
 assert.match(avisos({codigo_beneficio_fiscal:'SP010101'}),/tributação integral/);assert.doesNotMatch(nota(base({codigo_beneficio_fiscal:'SP010101',reducao_base_icms:10})).xml,/cBenef|pRedBC/)
})
check('eventos e pedidos assinados passam no XSD oficial',()=>{
 const {chave}=nota(entrada()),base={ambiente:'homologacao' as const,uf:'PE',cnpj:CNPJ_TESTE,chave}
 const evento=(pedido:Parameters<typeof montarEvento>[0],esquema:string)=>{const {evento:xml,envelope}=montarEvento(pedido,cert);validarXsd(envelope,esquema);assert.ok(assinaturaConfere(xml));return xml}
 evento({...base,evento:'cancelamento',protocolo:'126260000000101',texto:'Venda desfeita a pedido do cliente'},'cancelamento/envEventoCancNFe_v1.00.xsd')
 assert.match(evento({...base,evento:'carta_correcao',sequencial:3,texto:'Transportadora correta: Rápido & Cia'},'carta-correcao/envCCe_v1.00.xsd'),/<nSeqEvento>3<.*Rápido &amp; Cia/)
 for(const tipo of ['ciencia','confirmada','desconhecida'] as const)evento({...base,evento:tipo},'manifestacao/envConfRecebto_v1.00.xsd')
 assert.match(evento({...base,evento:'nao_realizada',texto:'Mercadoria devolvida no ato da entrega'},'manifestacao/envConfRecebto_v1.00.xsd'),/<cOrgao>91</)
 validarXsd(montarDistribuicao({ambiente:'producao',uf:'PE',cnpj:CNPJ_TESTE,ultNSU:'12'}),'distribuicao/distDFeInt_v1.01.xsd');validarXsd(montarDistribuicao({ambiente:'producao',uf:'PE',cnpj:CNPJ_TESTE,chave}),'distribuicao/distDFeInt_v1.01.xsd')
 const inut=montarInutilizacao({ambiente:'homologacao',uf:'PE',cnpj:CNPJ_TESTE,modelo:55,serie:2,ano:2026,inicio:10,fim:12,justificativa:'Números pulados por falha no sistema'},cert)
 assert.match(inut,/Id="ID26261122233300018155002000000010000000012"/);assert.ok(assinaturaConfere(inut))
})

// Conversa com a SEFAZ (servidor local de mentira): nenhuma nota é reenviada sem a certeza de que não chegou.
async function conversa(){
const falsa=await sefazFalsa();process.env.ERP_SEFAZ_URL=falsa.url
const contexto:ProductInvoiceContext={ambiente:'homologacao',uf:'PE',cnpj:CNPJ_TESTE,certificado:{pfx,senha:'segredo'}}
const checkAsync=async(nome:string,fn:()=>Promise<void>)=>{await fn();feitos++;console.log('PASS',nome)}
let numero=100
const preparar=(input:NfeInput=entrada(),contingencia:Parameters<typeof sefaz.prepare>[0]['contingencia']=null)=>sefaz.prepare({contexto,payload:buildNfePayload(input).payload,emitente,serie:2,numero:++numero,emissao:new Date(),contingencia})
process.env.ERP_RESPONSAVEL_TECNICO_CNPJ=TECNICO.cnpj;process.env.ERP_RESPONSAVEL_TECNICO_CONTATO=TECNICO.contato;process.env.ERP_RESPONSAVEL_TECNICO_EMAIL=TECNICO.email;process.env.ERP_RESPONSAVEL_TECNICO_TELEFONE=TECNICO.telefone

await checkAsync('envio autorizado: protocolo, número e arquivo oficial com a assinatura intacta',async()=>{
 const n=preparar(),r=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})
 assert.equal(r.status,'emitida');assert.equal(r.autorizacao?.numero,String(numero));assert.equal(r.autorizacao?.serie,'2');assert.match(r.protocolo!,/^\d{15}$/)
 const arquivo=r.arquivos!.find(a=>a.tipo==='nfe_autorizada')!.xml;assert.match(arquivo,/^<\?xml[^>]*\?><nfeProc /);assert.match(arquivo,/<protNFe/)
 assert.ok(assinaturaConfere(/<NFe\b[\s\S]*<\/NFe>/.exec(arquivo)![0]))
 // Repetir o envio da mesma nota (204) vira consulta e traz a mesma autorização.
 const de_novo=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml});assert.equal(de_novo.status,'emitida');assert.equal(de_novo.protocolo,r.protocolo)
})
await checkAsync('resposta perdida: fica incerta e a consulta resolve, tendo chegado ou não',async()=>{
 const a=preparar();falsa.proxima.autorizacao='queda'
 const r=await sefaz.transmit({contexto,chave:a.chave,xml:a.xml});assert.equal(r.status,'resultado_desconhecido');assert.ok(!r.nao_recebida)
 const c=await sefaz.consult({contexto,chave:a.chave,xml:a.xml});assert.equal(c.status,'emitida');assert.equal(c.arquivos?.[0].tipo,'nfe_autorizada')
 const b=preparar();falsa.proxima.autorizacao='perdida';assert.equal((await sefaz.transmit({contexto,chave:b.chave,xml:b.xml})).status,'resultado_desconhecido')
 const n=await sefaz.consult({contexto,chave:b.chave,xml:b.xml});assert.equal(n.codigo,'NAO_RECEBIDA');assert.equal(n.nao_recebida,true)
 falsa.proxima.consulta='perdida';const q=await sefaz.consult({contexto,chave:b.chave,xml:b.xml});assert.equal(q.status,'resultado_desconhecido');assert.ok(!q.nao_recebida)
})
await checkAsync('SEFAZ fora do ar, rejeição, número repetido e parada',async()=>{
 const n=preparar();falsa.proxima.autorizacao='fora';const fora=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml});assert.equal(fora.codigo,'SEFAZ_FORA_DO_AR');assert.equal(fora.nao_recebida,true)
 falsa.proxima.autorizacao={cStat:'108',xMotivo:'Serviço Paralisado Momentaneamente',lote:true};assert.equal((await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})).codigo,'SEFAZ_FORA_DO_AR')
 falsa.proxima.autorizacao={cStat:'203',xMotivo:'Rejeição: Emissor não habilitado'};const rej=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})
 assert.equal(rej.status,'falha');assert.match(rej.mensagem!,/credenciada.*SEFAZ 203/);assert.ok(!rej.numero_perdido&&!rej.nao_recebida)
 numero=100;const repetida=preparar(entrada({sale:{numero:'V-99',total:290,frete:10}})),dup=await sefaz.transmit({contexto,chave:repetida.chave,xml:repetida.xml});numero=200
 assert.equal(dup.codigo,'SEFAZ_539');assert.equal(dup.numero_perdido,true);assert.match(String((dup.resposta as Row).chave_existente),/^\d{44}$/)
 const porta=process.env.ERP_SEFAZ_URL;process.env.ERP_SEFAZ_URL='http://127.0.0.1:9';assert.equal((await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})).nao_recebida,true);process.env.ERP_SEFAZ_URL=porta
})
await checkAsync('servidor reserva: nota em contingência vai, é consultada e cancelada no lugar certo',async()=>{
 assert.equal(await sefaz.contingencyAvailable(contexto),true);falsa.semReserva=true;assert.equal(await sefaz.contingencyAvailable(contexto),false);falsa.semReserva=false
 const n=preparar(entrada(),{offline:false,desde:new Date(),motivo:'SEFAZ do estado fora do ar'}),r=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})
 assert.equal(r.status,'emitida');assert.equal(falsa.pedidos.at(-1)!.onde,'svcRs')
 assert.equal((await sefaz.consult({contexto,chave:n.chave,xml:n.xml})).status,'emitida')
 // Com o servidor reserva mudo não dá para dizer que a nota não chegou.
 falsa.fora=new Set(['svcRs']);const c=await sefaz.consult({contexto,chave:n.chave,xml:n.xml});assert.equal(c.status,'resultado_desconhecido');assert.ok(!c.nao_recebida);falsa.fora=null
 assert.equal((await sefaz.cancel({contexto,chave:n.chave,protocolo:r.protocolo!,motivo:'Venda desfeita pelo cliente'})).status,'cancelada')
})
await checkAsync('cancelamento e carta de correção: arquivo guardado, repetição sem erro, prazo vencido',async()=>{
 const n=preparar(),r=await sefaz.transmit({contexto,chave:n.chave,xml:n.xml})
 const carta=await sefaz.correct({contexto,chave:n.chave,sequencial:1,correcao:'Transportadora correta: Rápido & Cia'});assert.equal(carta.status,'registrada')
 assert.match(carta.arquivos![0].xml,/<procEventoNFe .*<evento .*<retEvento /)
 assert.equal((await sefaz.correct({contexto,chave:n.chave,sequencial:1,correcao:'Outra correção qualquer'})).codigo,'CARTA_JA_ENVIADA')
 const lida=await sefaz.consult({contexto,chave:n.chave,xml:n.xml});assert.deepEqual(lida.cartas,[{sequencial:1,protocolo:carta.protocolo,correcao:'Transportadora correta: Rápido & Cia'}])
 falsa.proxima.evento={cStat:'501',xMotivo:'Rejeição: Pedido de Cancelamento intempestivo'};const tarde=await sefaz.cancel({contexto,chave:n.chave,protocolo:r.protocolo!,motivo:'Venda desfeita pelo cliente'});assert.match(tarde.mensagem!,/prazo para cancelar/)
 falsa.proxima.evento='queda';assert.equal((await sefaz.cancel({contexto,chave:n.chave,protocolo:r.protocolo!,motivo:'Venda desfeita pelo cliente'})).status,'resultado_desconhecido')
 const de_novo=await sefaz.cancel({contexto,chave:n.chave,protocolo:r.protocolo!,motivo:'Venda desfeita pelo cliente'});assert.equal(de_novo.status,'cancelada');assert.match(de_novo.arquivos!.find(a=>a.tipo==='cancelamento')!.xml,/110111/)
})
await checkAsync('inutilização: feita uma vez, repetida sem duplicar, recusada com número usado',async()=>{
 const faixa={contexto,modelo:55 as const,serie:2,ano:2026,inicio:900,fim:902,justificativa:'Números pulados por falha no sistema'}
 falsa.proxima.inutilizacao='queda';assert.equal((await sefaz.disableNumbers(faixa)).status,'resultado_desconhecido')
 const r=await sefaz.disableNumbers(faixa);assert.equal(r.status,'concluida');assert.equal(r.codigo_status,'563')
 const nova=await sefaz.disableNumbers({...faixa,inicio:905,fim:905});assert.match(nova.xml!,/ProcInutNFe/);assert.ok(nova.protocolo)
 const usada=await sefaz.disableNumbers({...faixa,inicio:201,fim:201});assert.equal(usada.status,'falha')
})
await checkAsync('notas recebidas: resumo, ciência, XML completo, cancelamento e espera de uma hora',async()=>{
 const chave='26261244555666000181550010000000771000000770',doc=notaDeFornecedor({chave,emitente:'44555666000181',destinatario:CNPJ_TESTE,numero:77,valor:120.5})
 falsa.completas.set(chave,doc);falsa.distribuicao.push({esquema:'resNFe_v1.01.xsd',xml:doc.resumo},{esquema:'procNFe_v4.00.xsd',xml:doc.xml},{esquema:'resEvento_v1.01.xsd',xml:`<resEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><cOrgao>26</cOrgao><CNPJ>44555666000181</CNPJ><chNFe>${chave}</chNFe><dhEvento>2026-12-21T10:00:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento></resEvento>`})
 const um=await sefaz.listReceived({contexto,cursor:null});assert.equal(um.status,'ok');if(um.status!=='ok')return
 assert.equal(um.fim,false);assert.deepEqual(um.itens.map(i=>[i.nivel_detalhe,i.numero,i.valor_total,i.papel_empresa]),[['resumo','77',120.5,'destinatario'],['completo','77',120.5,'destinatario']])
 const dois=await sefaz.listReceived({contexto,cursor:um.cursor});assert.ok(dois.status==='ok'&&dois.fim&&dois.eventos[0].codigo==='110111')
 const tres=await sefaz.listReceived({contexto,cursor:dois.status==='ok'?dois.cursor:''});assert.ok(tres.status==='ok'&&tres.fim&&!tres.itens.length)
 falsa.proxima.distribuicao={cStat:'656',xMotivo:'Rejeição: Consumo Indevido'};const espera=await sefaz.listReceived({contexto,cursor:'3'});assert.ok(espera.status==='falha'&&espera.aguardar)
 assert.equal((await sefaz.receivedXml({contexto,chave})).status,'resumo')
 const ciencia=await sefaz.manifestReceived({contexto,chave,evento:'ciencia'});assert.equal(ciencia.status,'registrada');assert.equal((await sefaz.manifestReceived({contexto,chave,evento:'ciencia'})).status,'registrada')
 const xml=await sefaz.receivedXml({contexto,chave});assert.ok(xml.status==='ok'&&xml.xml===doc.xml)
})
await falsa.fechar()
}
void conversa().then(()=>{
rmSync(pasta,{recursive:true,force:true})
console.log(`fiscal-sefaz-smoke: ${feitos} verificações passaram.`)
}).catch(error=>{rmSync(pasta,{recursive:true,force:true});console.error(error);process.exit(1)})
