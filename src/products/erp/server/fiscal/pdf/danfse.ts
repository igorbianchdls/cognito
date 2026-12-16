import {create as createQr} from 'qrcode'
import type {NfseLida,Pessoa} from '../governo/nfseXml'
import {LOGO_NFSE} from './logoNfse'
import {escape,fit,measure,wrap} from './serviceInvoicePdf'

// DANFSe v2.0 no leiaute da NT 008/2026 (SE/CGNFS-e), gerado a partir do XML autorizado (governo/nfseXml.ts).
// Página única A4 em retrato; posições do item 2.4.5 (em cm, a partir da margem) e disposição do Anexo I:
// grade de 4 colunas, título de cada bloco na 1ª coluna, rótulo em cima e conteúdo embaixo, linha entre blocos.
// Fontes: Helvetica (métrica da Arial) para rótulos e conteúdo. O canhoto (opcional, item 2.3.3) não é impresso:
// o espaço vai para a descrição do serviço e as informações complementares.

export type SituacaoDanfse='valida'|'cancelada'|'substituida'

const CM=28.3465,PAGE_W=595.28,PAGE_H=841.89
const X0=0.30,COL=[0.30,5.41,10.51,15.62],LARG=5.09,PASSO=5.105,FIM=20.70,BASE=29.40
const CINZA='0.95 0.95 0.95',PRETO='0 0 0',VERMELHO='1 0 0',SUAVE='0.35 0.35 0.35'
const pt=(cm:number)=>cm*CM
const traco=(v:string|null|undefined)=>v===null||v===undefined||v===''?'-':v

type Celula={col:number;span?:number;rotulo:string;valor:string|null|undefined;caixaAlta?:boolean;destaque?:boolean}
type Linha={celulas:Celula[];altura?:number}

export function renderDanfsePdf(nota:NfseLida,opcoes:{situacao?:SituacaoDanfse}={}):Buffer{
 const ops:string[]=[],n=(v:number)=>v.toFixed(3)
 const y=(cm:number)=>PAGE_H-pt(cm)
 const texto=(xCm:number,yCm:number,s:string,size:number,bold=false,cor=PRETO)=>ops.push(`BT /${bold?'F2':'F1'} ${size} Tf ${cor} rg ${n(pt(xCm))} ${n(y(yCm))} Td (${escape(s)}) Tj ET`)
 const centro=(xCm:number,largCm:number,yCm:number,s:string,size:number,bold=false,cor=PRETO)=>{const v=fit(s,size,pt(largCm)-6,bold);texto(xCm+(largCm-measure(v,size,bold)/CM)/2,yCm,v,size,bold,cor)}
 const linhaH=(yCm:number,esp=0.5)=>ops.push(`${esp} w 0 0 0 RG ${n(pt(X0))} ${n(y(yCm))} m ${n(pt(FIM))} ${n(y(yCm))} l S`)
 const fundo=(xCm:number,yCm:number,wCm:number,hCm:number)=>ops.push(`${CINZA} rg ${n(pt(xCm))} ${n(y(yCm+hCm))} ${n(pt(wCm))} ${n(pt(hCm))} re f`)
 // Conteúdo em 7 pt; o que não cabe desce para 6 pt antes de ser cortado.
 const valor=(xCm:number,yCm:number,s:string,larg:number)=>{const size=measure(s,7)<=larg?7:6;texto(xCm,yCm,fit(s,size,larg),size)}
 const largura=(c:Celula)=>LARG+((c.span??1)-1)*PASSO

 // Cabeçalho (2.4.3), com fundo cinza (2.2.3).
 fundo(X0,0.30,FIM-X0,1.16)
 const logoH=4.0*LOGO_NFSE.altura/LOGO_NFSE.largura
 ops.push(`q ${n(pt(4.0))} 0 0 ${n(pt(logoH))} ${n(pt(0.49))} ${n(y(0.44+logoH))} cm /Im1 Do Q`)
 const teste=nota.ambiente==='homologacao'
 centro(5.41,10.19,teste?0.72:0.80,'DANFSe v2.0',9,true)
 centro(5.41,10.19,teste?1.07:1.18,'Documento Auxiliar da NFS-e',9,true)
 if(teste)centro(5.41,10.19,1.40,'NFS-e SEM VALIDADE JURÍDICA',9,true,VERMELHO)
 const mun=wrap(`Município: ${traco(nota.municipioEmissor)}`,8,pt(FIM-15.72)).slice(0,2),ultima=0.60+(mun.length-1)*0.29
 mun.forEach((s,i)=>texto(15.72,0.60+i*0.29,s,8))
 texto(15.72,ultima+0.27,fit(`Ambiente Gerador: ${traco(nota.ambienteGerador)}`,6,pt(FIM-15.72)-4),6)
 texto(15.72,ultima+0.50,`Tipo de Ambiente: ${teste?'Homologação':'Produção'}`,6)
 linhaH(1.46)

 // Dados da NFS-e (2.1.2): rótulos em caixa alta, 7 pt.
 texto(0.40,1.78,'CHAVE DE ACESSO DA NFS-E',7,true);texto(0.40,2.10,nota.chave,7)
 const ident:[string,string|null][][]=[
  [['NÚMERO DA NFS-E',nota.numero],['COMPETÊNCIA DA NFS-E',nota.competencia],['DATA E HORA DA EMISSÃO DA NFS-E',nota.emitidaEm]],
  [['NÚMERO DA DPS',nota.dps.numero],['SÉRIE DA DPS',nota.dps.serie],['DATA E HORA DA EMISSÃO DA DPS',nota.dps.emitidaEm]],
  [['EMITENTE DA NFS-E',nota.emitente],['SITUAÇÃO DA NFS-E',nota.situacao],['FINALIDADE',nota.finalidade]],
 ]
 ident.forEach((linha,r)=>linha.forEach(([rotulo,v],c)=>{const top=2.27+r*0.69;texto(COL[c]+0.10,top+0.28,rotulo,7,true);texto(COL[c]+0.10,top+0.58,fit(traco(v),7,pt(LARG)-6),7)}))
 // QR Code (2.4.3): consulta pública pela chave de acesso.
 const qr=createQr(`https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${nota.chave}`,{errorCorrectionLevel:'M'}).modules
 const lado=1.62,modulo=pt(lado)/qr.size,qx=pt(17.43),qTop=y(1.58)
 ops.push(PRETO+' rg')
 for(let r=0;r<qr.size;r++)for(let c=0;c<qr.size;c++)if(qr.data[r*qr.size+c])ops.push(`${n(qx+c*modulo)} ${n(qTop-(r+1)*modulo)} ${n(modulo+0.01)} ${n(modulo+0.01)} re f`)
 wrap('A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e',6,pt(FIM-15.72)-4)
  .slice(0,3).forEach((s,i)=>texto(15.72,3.48+i*0.24,s,6))
 linhaH(4.32)

 // Blocos de campos (2.1.3 a 2.1.11).
 let atual=4.32
 const bloco=(nome:string,linhas:Linha[])=>{
  linhas.forEach((linha,i)=>{
   const h=linha.altura??0.63
   if(i===0){fundo(X0,atual,LARG,h);texto(COL[0]+0.10,atual+0.40,fit(nome,7,pt(LARG)-6,true),7,true)}
   for(const c of linha.celulas){
    const w=largura(c)
    if(c.destaque)fundo(COL[c.col],atual,w,h)
    texto(COL[c.col]+0.10,atual+0.25,fit(c.rotulo,c.caixaAlta?7:6,pt(w)-6,true),c.caixaAlta?7:6,true)
    valor(COL[c.col]+0.10,atual+0.53,traco(c.valor),pt(w)-6)
   }
   atual+=h
  })
  linhaH(atual)
 }
 const aviso=(s:string)=>{fundo(X0,atual,FIM-X0,0.42);texto(COL[0]+0.10,atual+0.29,s,7,true);atual+=0.42;linhaH(atual)}
 const pessoa=(nome:string,p:Pessoa,comIm=true,extra:Linha[]=[])=>bloco(nome,[
  {celulas:[{col:1,rotulo:'CNPJ / CPF / NIF',valor:p.documento},...(comIm?[{col:2,rotulo:'Indicador Municipal (Inscrição)',valor:p.inscricaoMunicipal}]:[]),{col:3,rotulo:'Telefone',valor:p.telefone}]},
  {celulas:[{col:0,span:2,rotulo:'Nome / Nome Empresarial',valor:p.nome},{col:2,rotulo:'Município / Sigla UF',valor:p.endereco.municipio},
   {col:3,rotulo:'Código IBGE / CEP',valor:[p.endereco.codigoMunicipio,p.endereco.cep].filter(Boolean).join(' / ')||null}]},
  {celulas:[{col:0,span:2,rotulo:'Endereço',valor:p.endereco.logradouro},{col:2,span:2,rotulo:'E-mail',valor:p.email}]},
  ...extra,
 ])
 const prest=nota.prestador
 pessoa('PRESTADOR / FORNECEDOR',prest,true,[{celulas:[{col:0,rotulo:'Simples Nacional na Data de Competência',valor:prest.simplesNacional},
  {col:1,span:3,rotulo:'Regime de Apuração Tributária pelo SN',valor:prest.regimeApuracaoSN}]}])
 if(nota.tomador)pessoa('TOMADOR / ADQUIRENTE',nota.tomador);else aviso('TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
 if(nota.destinatario==='tomador')aviso('O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO')
 else if(nota.destinatario)pessoa('DESTINATÁRIO DA OPERAÇÃO',nota.destinatario,false);else aviso('DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
 if(nota.intermediario)pessoa('INTERMEDIÁRIO DA OPERAÇÃO',nota.intermediario);else aviso('INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')

 // Serviço prestado (2.1.7). A descrição do serviço cresce; o espaço sai das informações complementares.
 const s=nota.servico
 fundo(X0,atual,LARG,0.63);texto(COL[0]+0.10,atual+0.40,'SERVIÇO PRESTADO',7,true)
 ;([[1,'Código de Tributação Nacional / Municipal',s.codigoTributacao],[2,'Código da NBS',s.codigoNbs],[3,'Local da Prestação / Sigla UF / País',s.localPrestacao]] as const)
  .forEach(([c,r,v])=>{texto(COL[c]+0.10,atual+0.25,r,6,true);valor(COL[c]+0.10,atual+0.53,traco(v),pt(LARG)-6)})
 atual+=0.63
 // Descrição do código (até 170 caracteres): no máximo duas linhas.
 const codigo=wrap(traco(s.descricaoCodigo),6,pt(FIM-X0)-8).slice(0,2)
 codigo.forEach((l,i)=>texto(COL[0]+0.10,atual+0.27+i*0.23,l,6,false,SUAVE));atual+=0.15+codigo.length*0.23
 texto(COL[0]+0.10,atual+0.25,'Descrição do Serviço',6,true)
 // Reserva o que vem depois para caber em uma página (2.2): ISSQN, federal, IBS/CBS, totais e ao menos 3 linhas de complemento.
 const depois=(nota.issqn?0.63*4:0.42)+0.63*2+0.63*4+0.67*2+0.39+0.30*4+0.10
 const linhasDesc=wrap(traco(s.descricao),7,pt(FIM-X0)-8)
 const cabemDesc=Math.max(1,Math.floor((BASE-atual-0.45-depois)/0.30))
 const desc=linhasDesc.length>cabemDesc?[...linhasDesc.slice(0,cabemDesc-1),fit(linhasDesc[cabemDesc-1]+'...',7,pt(FIM-X0)-8)]:linhasDesc
 desc.forEach((l,i)=>texto(COL[0]+0.10,atual+0.55+i*0.30,l,7))
 atual+=Math.max(0.63,0.45+desc.length*0.30);linhaH(atual)

 // Tributação municipal (2.1.8). Linhas com * só saem quando há dado (nota 5).
 const iss=nota.issqn
 if(iss){
  const linhas:Linha[]=[{celulas:[{col:1,rotulo:'Tipo de Tributação do ISSQN',valor:iss.tributacao},{col:2,span:2,rotulo:'Município / Sigla UF / País de Incidência do ISSQN',valor:iss.incidencia}]}]
  if(iss.regimeEspecial||iss.imunidade||iss.suspensao||iss.processoSuspensao)linhas.push({celulas:[{col:0,rotulo:'Regime Especial de Tributação do ISSQN',valor:iss.regimeEspecial},
   {col:1,rotulo:'Tipo de Imunidade do ISSQN',valor:iss.imunidade},{col:2,rotulo:'Suspensão da Exigibilidade do ISSQN',valor:iss.suspensao},{col:3,rotulo:'Número Processo Suspensão',valor:iss.processoSuspensao}]})
  if(iss.beneficio||iss.calculoBeneficio||iss.deducoes||iss.descontoIncondicionado)linhas.push({celulas:[{col:0,rotulo:'Benefício Municipal',valor:iss.beneficio},
   {col:1,rotulo:'Cálculo do BM',valor:iss.calculoBeneficio},{col:2,rotulo:'Total Deduções/Reduções',valor:iss.deducoes},{col:3,rotulo:'Desconto Incondicionado',valor:iss.descontoIncondicionado}]})
  linhas.push({celulas:[{col:0,rotulo:'BC ISSQN',valor:iss.baseCalculo},{col:1,rotulo:'Alíquota Aplicada',valor:iss.aliquota},{col:2,rotulo:'Retenção do ISSQN',valor:iss.retencao},{col:3,rotulo:'ISSQN Apurado',valor:iss.apurado}]})
  // O título ocupa a 1ª coluna da 1ª linha; as demais linhas começam na 1ª coluna.
  bloco('TRIBUTAÇÃO MUNICIPAL (ISSQN)',linhas)
 }else aviso('TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN')

 // Tributação federal (2.1.9). A 2ª linha só para competência até 2026 (nota 6).
 const f=nota.federal,ano=Number(String(nota.competencia??'').slice(-4))
 bloco('TRIBUTAÇÃO FEDERAL (EXCETO CBS)',[
  {celulas:[{col:1,rotulo:'IRRF',valor:f.irrf},{col:2,rotulo:'Contribuição Previdenciária - Retida',valor:f.previdenciaria},{col:3,rotulo:'Contribuições Sociais - Retidas',valor:f.sociais}]},
  ...(!ano||ano<=2026?[{celulas:[{col:0,rotulo:'PIS - Débito Apuração Própria',valor:f.pis},{col:1,rotulo:'COFINS - Débito Apuração Própria',valor:f.cofins},
   {col:2,span:2,rotulo:'Descrição Contrib. Sociais - Retidas',valor:f.descricaoSociais}]}]:[]),
 ])

 // IBS/CBS (2.1.10).
 const t=nota.ibsCbs
 bloco('TRIBUTAÇÃO IBS / CBS',[
  {celulas:[{col:1,rotulo:'CST / cClassTrib',valor:t?.cstClass},{col:2,span:2,rotulo:'Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF',valor:t?.operacao}]},
  {celulas:[{col:0,rotulo:'Exclusões e Reduções da Base de Cálculo',valor:t?.exclusoes},{col:1,rotulo:'Base de Cálculo Após Exclusões e Reduções',valor:t?.baseCalculo},
   {col:2,rotulo:'Red. Alíquota IBS / Red. Alíquota CBS',valor:t?.reducoes},{col:3,rotulo:'Alíquota - IBS UF / IBS Mun',valor:t?.aliquotasIbs}]},
  {celulas:[{col:0,rotulo:'Alíq. Efetiva Municipal - IBS',valor:t?.efetivaMun},{col:1,rotulo:'Valor Apurado Municipal - IBS',valor:t?.valorMun},
   {col:2,rotulo:'Alíq. Efetiva Estadual - IBS',valor:t?.efetivaUf},{col:3,rotulo:'Valor Apurado Estadual - IBS',valor:t?.valorUf}]},
  {celulas:[{col:0,rotulo:'Valor Total Apurado - IBS',valor:t?.totalIbs},{col:1,rotulo:'Alíquota - CBS',valor:t?.aliquotaCbs},{col:2,rotulo:'Alíquota Efetiva - CBS',valor:t?.efetivaCbs},{col:3,rotulo:'Valor Total Apurado - CBS',valor:t?.totalCbs}]},
 ])

 // Valor total (2.1.11): "Valor líquido da NFS-e + IBS/CBS" com fundo cinza (2.2.3).
 const v=nota.totais
 bloco('VALOR TOTAL DA NFS-E',[
  {altura:0.67,celulas:[{col:1,rotulo:'VALOR DA OPERAÇÃO / SERVIÇO',valor:v.servico,caixaAlta:true},{col:2,rotulo:'Desconto Incondicionado',valor:v.descontoIncondicionado},{col:3,rotulo:'Desconto Condicionado',valor:v.descontoCondicionado}]},
  {altura:0.67,celulas:[{col:0,rotulo:'Total das Retenções (ISSQN / Federais)',valor:v.retencoes},{col:1,rotulo:'VALOR LÍQUIDO DA NFS-e',valor:v.liquido,caixaAlta:true},
   {col:2,rotulo:'Total do IBS/CBS',valor:v.ibsCbs},{col:3,rotulo:'VALOR LÍQUIDO DA NFS-e + IBS/CBS',valor:v.liquidoComIbsCbs,caixaAlta:true,destaque:true}]},
 ])

 // Informações complementares (2.1.12): ocupam o resto da página; a linha dos totais aproximados é fixa (nota 10).
 fundo(X0,atual,FIM-X0,0.39);texto(COL[0]+0.10,atual+0.28,'INFORMAÇÕES COMPLEMENTARES',7,true);atual+=0.39
 const partes=nota.informacoes.split(' | '),aproximados=partes.pop()!
 const corpo=partes.length?wrap(partes.join(' | '),7,pt(FIM-X0)-8):[]
 const fixa=wrap(aproximados,7,pt(FIM-X0)-8)
 const cabem=Math.max(0,Math.floor((BASE-atual-0.15)/0.30)-fixa.length)
 const mostrar=corpo.length>cabem?[...corpo.slice(0,Math.max(0,cabem-1)),...(cabem?[fit(corpo[cabem-1]+'...',7,pt(FIM-X0)-8)]:[])]:corpo
 ;[...mostrar,...fixa].forEach((l,i)=>texto(COL[0]+0.10,atual+0.32+i*0.30,l,7))

 // Borda da página (2.2.3: 1 pt).
 ops.push(`1 w 0 0 0 RG ${n(pt(X0))} ${n(y(BASE))} ${n(pt(FIM-X0))} ${n(pt(BASE-0.30))} re S`)
 // Marca d'água de cancelada ou substituída (2.5): diagonal, Arial ≥ 50 pt, cinza K35.
 const marca=opcoes.situacao==='cancelada'?'CANCELADA':opcoes.situacao==='substituida'?'SUBSTITUÍDA':null
 if(marca){const size=78,w=measure(marca,size)
  ops.push(`q /GS1 gs BT /F1 ${size} Tf 0.65 0.65 0.65 rg 0.7071 0.7071 -0.7071 0.7071 ${n(PAGE_W/2-w*0.3536+size*0.25)} ${n(PAGE_H/2-w*0.3536-size*0.25)} Tm (${escape(marca)}) Tj ET Q`)}

 return montarPdf(ops.join('\n'))
}

function montarPdf(conteudo:string){
 const logo=Buffer.from(LOGO_NFSE.dados,'base64')
 const objetos:(string|Buffer)[]=[
  '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /XObject << /Im1 7 0 R >> /ExtGState << /GS1 << /Type /ExtGState /ca 0.55 /CA 0.55 >> >> >> /Contents 4 0 R >>`,
  `<< /Length ${Buffer.byteLength(conteudo,'latin1')} >>\nstream\n${conteudo}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${LOGO_NFSE.largura} /Height ${LOGO_NFSE.altura} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.length} >>\nstream\n`,'latin1'),logo,Buffer.from('\nendstream','latin1')]),
 ]
 const partes:Buffer[]=[Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n','latin1')],offsets:number[]=[]
 let tamanho=partes[0].length
 objetos.forEach((corpo,i)=>{offsets.push(tamanho);const b=Buffer.concat([Buffer.from(`${i+1} 0 obj\n`,'latin1'),typeof corpo==='string'?Buffer.from(corpo,'latin1'):corpo,Buffer.from('\nendobj\n','latin1')]);partes.push(b);tamanho+=b.length})
 partes.push(Buffer.from(`xref\n0 ${objetos.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objetos.length+1} /Root 1 0 R >>\nstartxref\n${tamanho}\n%%EOF\n`,'latin1'))
 return Buffer.concat(partes)
}
