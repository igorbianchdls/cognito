import type {FiscalManifestationResult,FiscalNoteFile,FiscalNumberDisableResult,FiscalProductInvoiceAdapter,FiscalProviderResult,ProductInvoiceContext} from '../../../shared/fiscalContracts'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {abrirCertificado,type CertificadoAberto} from '../governo/assinatura'
import {CHAVE_NOTA,lerChave} from './chave'
import {CertificadoRecusado,FalhaRedeSefaz,SefazForaDoAr,chamarSefaz,lista,no,texto,trecho,type No} from './cliente'
import {abrirLote,lerDocumento} from './distribuicao'
import type {Autorizador} from './enderecos'
import {autorizadorDaChave,autorizadorDe,contingenciaDe} from './estados'
import {arquivoEvento,arquivoNota,montarConsulta,montarDistribuicao,montarEvento,montarInutilizacao,montarLote,montarStatus} from './eventos'
import {AUTORIZADA,EVENTO_ACEITO,INCERTO,NUMERO_PERDIDO,PARADA,chaveNoMotivo,mensagemSefaz} from './retornos'
import {conferirNota,prepararNota} from './xmlNfe'

// NF-e e NFC-e direto na SEFAZ do estado, com o certificado A1 da empresa e sem intermediário. Aqui fica a conversa com a
// SEFAZ; quem numera, grava e decide reenviar é ../nfe/productInvoiceRepository.ts. Regra que nunca muda: sem saber se a
// SEFAZ recebeu, a nota não é reenviada nem renumerada, só consultada pela chave.

const semResposta=(mensagem:string,resposta:Record<string,unknown>={}):FiscalProviderResult=>({status:'resultado_desconhecido',codigo:'SEFAZ_SEM_RESPOSTA',mensagem,resposta})
const falha=(codigo:string,mensagem:string,resposta:Record<string,unknown>={}):FiscalProviderResult=>({status:'falha',codigo,mensagem,resposta,erros:[{codigo,campo:'',mensagem}]})
const foraDoAr=(mensagem:string):FiscalProviderResult=>({status:'falha',codigo:'SEFAZ_FORA_DO_AR',nao_recebida:true,mensagem:`${mensagem} A nota não foi enviada: tente de novo em alguns minutos.`,resposta:{}})

function abrir(contexto:ProductInvoiceContext):CertificadoAberto{return abrirCertificado(contexto.certificado.pfx,contexto.certificado.senha)}
/** Erros de comunicação viram resultado; o resto (defeito do ERP) sobe. */
function resultadoDoErro(error:unknown):FiscalProviderResult{
 if(error instanceof SefazForaDoAr)return foraDoAr(error.message)
 if(error instanceof CertificadoRecusado)return {...falha('CERTIFICADO_RECUSADO',error.message),nao_recebida:true}
 if(error instanceof FalhaRedeSefaz)return semResposta(`Sem resposta da SEFAZ: ${error.message} A nota fica aguardando e é consultada de novo.`)
 throw error
}

/** Autorização a partir do protocolo (protNFe) e do XML assinado que foi enviado. */
function autorizada(chave:string,protocolo:No|null,protocoloXml:string|null,nota:string|null|undefined,extra:Partial<FiscalProviderResult>={}):FiscalProviderResult{
 const partes=lerChave(chave),cStat=texto(protocolo,'cStat'),numero=texto(protocolo,'nProt'),motivo=texto(protocolo,'xMotivo')
 // O arquivo oficial junta a nota assinada com o protocolo; o digest confere que o protocolo é deste XML.
 const digest=/<DigestValue>([^<]+)</.exec(nota??'')?.[1],confere=!texto(protocolo,'digVal')||texto(protocolo,'digVal')===digest
 const arquivos:FiscalNoteFile[]=nota&&protocoloXml&&confere?[{tipo:'nfe_autorizada',xml:arquivoNota(nota.replace(/^<\?xml[^>]*\?>/,''),protocoloXml)}]:[]
 return {status:'emitida',documento_provedor:chave,protocolo:numero,codigo:'AUTORIZADA',mensagem:motivo||'Autorizado o uso da NF-e.',
  autorizacao:{numero:String(partes.numero),serie:String(partes.serie),chave_acesso:chave,...(numero?{protocolo:numero}:{})},
  resposta:{cStat,xMotivo:motivo,...(texto(protocolo,'dhRecbto')?{dhRecbto:texto(protocolo,'dhRecbto')}:{})},...(extra.arquivos||arquivos.length?{arquivos:[...arquivos,...(extra.arquivos??[])]}:{}),...(extra.cartas?{cartas:extra.cartas}:{})}
}

/** Consulta a situação da nota pela chave, no servidor que a recebeu (o reserva, quando saiu em contingência). */
async function consultarChave(contexto:ProductInvoiceContext,certificado:CertificadoAberto,chave:string,nota?:string|null):Promise<FiscalProviderResult>{
 const partes=lerChave(chave),normal=autorizadorDe(contexto.uf,partes.modelo===65?65:55),onde=autorizadorDaChave(contexto.uf,chave)
 let ultimo:FiscalProviderResult=semResposta('A SEFAZ não respondeu à consulta.')
 for(const autorizador of [...new Set<Autorizador>([normal,onde])]){
  try{
   const {corpo,xml}=await chamarSefaz({autorizador,servico:'consulta',ambiente:contexto.ambiente,dados:montarConsulta(chave,contexto.ambiente),resposta:'retConsSitNFe',certificado})
   const cStat=texto(corpo,'cStat'),motivo=texto(corpo,'xMotivo')
   // 217: a nota não está na base. Só depois de perguntar também ao servidor reserva dá para dizer que não chegou.
   if(cStat==='217'){ultimo={status:'resultado_desconhecido',codigo:'NAO_RECEBIDA',nao_recebida:true,mensagem:'A SEFAZ não recebeu esta nota.',resposta:{cStat,xMotivo:motivo}};continue}
   const eventos=lerEventos(xml,corpo),protocolo=no(corpo,'protNFe','infProt'),protocoloXml=trecho(xml,'protNFe')
   const cancelamento=eventos.find(e=>e.tipo==='110111'&&EVENTO_ACEITO.includes(e.cStat))
   if(cancelamento||['101','151','155'].includes(cStat)){
    return {...autorizada(chave,protocolo,protocoloXml,nota),status:'cancelada',codigo:'CANCELADA',mensagem:'Cancelamento homologado pela SEFAZ.',resposta:{cStat,xMotivo:motivo,cancelProt:cancelamento?.protocolo??null},
     arquivos:[...(autorizada(chave,protocolo,protocoloXml,nota).arquivos??[]),...(cancelamento?[{tipo:'cancelamento' as const,xml:cancelamento.xml}]:[])]}
   }
   if(AUTORIZADA.includes(cStat)&&protocolo){
    const cartas=eventos.filter(e=>e.tipo==='110110'&&EVENTO_ACEITO.includes(e.cStat))
    return autorizada(chave,protocolo,protocoloXml,nota,{cartas:cartas.map(({sequencial,protocolo:nProt,correcao})=>({sequencial,protocolo:nProt,correcao})),arquivos:cartas.map(c=>({tipo:'carta_correcao' as const,sequencial:c.sequencial,xml:c.xml}))})
   }
   if(['110','301','302','303','205'].includes(cStat))return falha(`SEFAZ_${cStat}`,mensagemSefaz(cStat,motivo),{cStat,xMotivo:motivo})
   ultimo=semResposta(mensagemSefaz(cStat,motivo),{cStat,xMotivo:motivo})
  }catch(error){
   const erro=resultadoDoErro(error)
   // Um dos dois servidores fora do ar: não dá para afirmar que a nota não chegou.
   if(autorizador===onde||ultimo.codigo!=='NAO_RECEBIDA')ultimo=erro.codigo==='CERTIFICADO_RECUSADO'?{...erro,status:'resultado_desconhecido',nao_recebida:false}:semResposta(erro.mensagem??'Sem resposta da SEFAZ.')
   if(autorizador===onde)return ultimo
  }
 }
 return ultimo
}
type EventoLido={tipo:string;cStat:string;sequencial:number;protocolo:string|null;correcao:string;xml:string}
function lerEventos(xml:string,corpo:No):EventoLido[]{
 const partes=[...xml.matchAll(/<procEventoNFe\b[\s\S]*?<\/procEventoNFe>/g)].map(m=>m[0])
 return lista(corpo.procEventoNFe).map((evento,i)=>{
  const pedido=no(evento,'evento','infEvento'),retorno=no(evento,'retEvento','infEvento')
  return {tipo:texto(pedido,'tpEvento')||texto(retorno,'tpEvento'),cStat:texto(retorno,'cStat'),sequencial:Number(texto(pedido,'nSeqEvento')||1),protocolo:texto(retorno,'nProt')||null,correcao:texto(no(pedido,'detEvento'),'xCorrecao'),
   xml:`<?xml version="1.0" encoding="UTF-8"?>${partes[i]??''}`}
 })
}

/** Envia um evento e devolve o recibo dele. */
async function enviarEvento(contexto:ProductInvoiceContext,certificado:CertificadoAberto,autorizador:Autorizador,pedido:Parameters<typeof montarEvento>[0]){
 const {evento,envelope}=montarEvento(pedido,certificado)
 const {corpo,xml}=await chamarSefaz({autorizador,servico:'evento',ambiente:contexto.ambiente,dados:envelope,resposta:'retEnvEvento',certificado})
 const retorno=no(corpo,'retEvento','infEvento'),cStat=texto(retorno,'cStat')||texto(corpo,'cStat'),motivo=texto(retorno,'xMotivo')||texto(corpo,'xMotivo')
 if(PARADA.includes(cStat))throw new SefazForaDoAr(`A SEFAZ está parada no momento (${motivo}).`)
 return {cStat,motivo,protocolo:texto(retorno,'nProt')||undefined,arquivo:retorno&&EVENTO_ACEITO.includes(cStat)?arquivoEvento(evento,trecho(xml,'retEvento')??''):null}
}
/** O evento vai para a SEFAZ do estado; nota emitida no servidor reserva e ainda não repassada vai para o reserva. */
async function eventoNaNota(contexto:ProductInvoiceContext,certificado:CertificadoAberto,pedido:Parameters<typeof montarEvento>[0]){
 const normal=autorizadorDe(contexto.uf,lerChave(pedido.chave).modelo===65?65:55),onde=autorizadorDaChave(contexto.uf,pedido.chave)
 if(onde===normal)return enviarEvento(contexto,certificado,normal,pedido)
 try{
  const primeiro=await enviarEvento(contexto,certificado,normal,pedido)
  if(!['217','494'].includes(primeiro.cStat))return primeiro
 }catch(error){if(!(error instanceof SefazForaDoAr))throw error}
 return enviarEvento(contexto,certificado,onde,pedido)
}

export const notasProdutoSefaz:FiscalProductInvoiceAdapter={
 check({payload,emitente,emissao}){const conta=conferirNota(payload,emitente,emissao);return {problemas:conta.problemas,totais:conta.totais}},

 prepare(input){
  const pronta=prepararNota({payload:input.payload,emitente:input.emitente,ambiente:input.contexto.ambiente,serie:input.serie,numero:input.numero,emissao:input.emissao,codigo:input.codigo,
   contingencia:input.contingencia?{...input.contingencia,tpEmis:input.contingencia.offline?9:contingenciaDe(input.contexto.uf).tpEmis}:null},abrir(input.contexto))
  return {chave:pronta.chave,xml:pronta.xml,total:pronta.totais.nota,qr_code:pronta.qrCode}
 },

 async transmit({contexto,chave,xml}){
  try{
   const certificado=abrir(contexto),autorizador=autorizadorDaChave(contexto.uf,chave)
   const {corpo,xml:retorno}=await chamarSefaz({autorizador,servico:'autorizacao',ambiente:contexto.ambiente,dados:montarLote(xml),resposta:'retEnviNFe',certificado})
   const protocolo=no(corpo,'protNFe','infProt'),cStat=texto(protocolo,'cStat')||texto(corpo,'cStat'),motivo=texto(protocolo,'xMotivo')||texto(corpo,'xMotivo'),resposta={cStat,xMotivo:motivo}
   if(protocolo&&AUTORIZADA.includes(cStat))return autorizada(chave,protocolo,trecho(retorno,'protNFe'),xml)
   if(PARADA.includes(cStat))return {...foraDoAr(`A SEFAZ está parada no momento (${motivo}).`),resposta}
   if(INCERTO.includes(cStat)||cStat==='104'||!cStat)return semResposta('A SEFAZ recebeu a nota e ainda não respondeu. Ela é consultada de novo.',resposta)
   // 204: esta mesma nota já está na SEFAZ (envio anterior sem resposta). Vale o que a consulta disser.
   if(cStat==='204')return consultarChave(contexto,certificado,chave,xml)
   return {...falha(`SEFAZ_${cStat}`,mensagemSefaz(cStat,motivo),{...resposta,...(cStat==='539'?{chave_existente:chaveNoMotivo(motivo)}:{})}),...(NUMERO_PERDIDO.includes(cStat)?{numero_perdido:true}:{})}
  }catch(error){return resultadoDoErro(error)}
 },

 async contingencyAvailable(contexto){
  try{
   const {corpo}=await chamarSefaz({autorizador:contingenciaDe(contexto.uf).autorizador,servico:'status',ambiente:contexto.ambiente,dados:montarStatus(contexto.uf,contexto.ambiente),resposta:'retConsStatServ',certificado:abrir(contexto),tempoLimiteMs:10_000})
   return texto(corpo,'cStat')==='107'
  }catch{return false}
 },

 async consult({contexto,chave,xml}){
  if(!CHAVE_NOTA.test(chave))return semResposta('A nota não tem chave de acesso.')
  return consultarChave(contexto,abrir(contexto),chave,xml)
 },

 async cancel({contexto,chave,protocolo,motivo}){
  try{
   const certificado=abrir(contexto),r=await eventoNaNota(contexto,certificado,{evento:'cancelamento',ambiente:contexto.ambiente,uf:contexto.uf,cnpj:limparDocumento(contexto.cnpj),chave,protocolo,texto:motivo})
   const resposta={cStat:r.cStat,xMotivo:r.motivo,cancelProt:r.protocolo??null}
   if(r.arquivo)return {status:'cancelada',documento_provedor:chave,codigo:'CANCELADA',mensagem:'Cancelamento homologado pela SEFAZ.',resposta,arquivos:[{tipo:'cancelamento',xml:r.arquivo}]}
   // Já cancelada (pedido repetido) ou evento duplicado: confere a situação antes de dizer que falhou.
   if(['573','218','420'].includes(r.cStat)){const atual=await consultarChave(contexto,certificado,chave);if(atual.status==='cancelada')return atual}
   return falha(`SEFAZ_${r.cStat}`,mensagemSefaz(r.cStat,r.motivo),resposta)
  }catch(error){const r=resultadoDoErro(error);return {...r,mensagem:r.codigo==='SEFAZ_FORA_DO_AR'?'A SEFAZ está fora do ar: o cancelamento não foi enviado. Tente de novo em alguns minutos.':r.mensagem}}
 },

 async correct({contexto,chave,sequencial,correcao}){
  try{
   const r=await eventoNaNota(contexto,abrir(contexto),{evento:'carta_correcao',ambiente:contexto.ambiente,uf:contexto.uf,cnpj:limparDocumento(contexto.cnpj),chave,sequencial,texto:correcao})
   if(r.arquivo)return {status:'registrada',sequencial,...(r.protocolo?{protocolo:r.protocolo}:{}),codigo:'CARTA_CORRECAO_REGISTRADA',mensagem:'Carta de correção registrada na SEFAZ.',arquivos:[{tipo:'carta_correcao',sequencial,xml:r.arquivo}]}
   // 573: esta carta (mesmo número de sequência) já chegou num envio sem resposta. A consulta traz o texto e o protocolo.
   if(r.cStat==='573')return {status:'resultado_desconhecido',codigo:'CARTA_JA_ENVIADA',mensagem:'A SEFAZ já tem uma carta com esta sequência. Consulte a nota.'}
   return {status:'falha',codigo:`SEFAZ_${r.cStat}`,mensagem:mensagemSefaz(r.cStat,r.motivo)}
  }catch(error){const r=resultadoDoErro(error);return {status:r.status==='falha'?'falha':'resultado_desconhecido',codigo:r.codigo,mensagem:(r.mensagem??'').replace(/A nota (não foi enviada|fica aguardando).*/,'').trim()||'Sem resposta da SEFAZ.'}}
 },

 async disableNumbers({contexto,modelo,serie,ano,inicio,fim,justificativa}):Promise<FiscalNumberDisableResult>{
  try{
   const certificado=abrir(contexto),pedido=montarInutilizacao({ambiente:contexto.ambiente,uf:contexto.uf,cnpj:limparDocumento(contexto.cnpj),modelo,serie,ano,inicio,fim,justificativa},certificado)
   const {corpo,xml}=await chamarSefaz({autorizador:autorizadorDe(contexto.uf,modelo),servico:'inutilizacao',ambiente:contexto.ambiente,dados:pedido,resposta:'retInutNFe',certificado})
   const inf=no(corpo,'infInut'),cStat=texto(inf,'cStat'),motivo=texto(inf,'xMotivo'),protocolo=texto(inf,'nProt')||undefined
   // 563: a mesma faixa já foi inutilizada (pedido repetido depois de um envio sem resposta).
   if(cStat==='102'||cStat==='563')return {status:'concluida',codigo_status:cStat,protocolo,mensagem:motivo||'Numeração inutilizada na SEFAZ.',...(cStat==='102'?{xml:`<?xml version="1.0" encoding="UTF-8"?><ProcInutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${pedido}${xml}</ProcInutNFe>`}:{})}
   if(PARADA.includes(cStat))return {status:'falha',codigo_status:cStat,codigo:'SEFAZ_FORA_DO_AR',mensagem:'A SEFAZ está parada no momento. Tente de novo em alguns minutos.'}
   return {status:'falha',codigo_status:cStat,codigo:'INUTILIZACAO_RECUSADA',mensagem:mensagemSefaz(cStat,motivo)}
  }catch(error){const r=resultadoDoErro(error);return r.status==='falha'?{status:'falha',codigo:r.codigo,mensagem:'Não foi possível falar com a SEFAZ. Tente de novo em alguns minutos.'}:{status:'resultado_desconhecido',codigo:r.codigo,mensagem:'Sem resposta da SEFAZ. Tente de novo: pedir a mesma faixa outra vez não duplica.'}}
 },

 async listReceived({contexto,cursor}){
  try{
   const cnpj=limparDocumento(contexto.cnpj)
   const {corpo}=await chamarSefaz({autorizador:'an',servico:'distribuicao',ambiente:contexto.ambiente,dados:montarDistribuicao({ambiente:contexto.ambiente,uf:contexto.uf,cnpj,ultNSU:cursor??'0'}),resposta:'retDistDFeInt',certificado:abrir(contexto)})
   const cStat=texto(corpo,'cStat'),motivo=texto(corpo,'xMotivo'),ultimo=texto(corpo,'ultNSU')||cursor||'0',maximo=texto(corpo,'maxNSU')||ultimo
   // 137: nada novo. 656: consultou demais; a resposta traz o ponto certo para continuar. Nos dois, esperar uma hora.
   if(cStat==='137')return {status:'ok',itens:[],eventos:[],cursor:ultimo,fim:true}
   if(cStat==='656')return {status:'falha',codigo:'CONSUMO_INDEVIDO',mensagem:'A SEFAZ pede uma hora de espera entre as consultas de notas recebidas. Tente de novo mais tarde.',aguardar:true,...(texto(corpo,'ultNSU')?{cursor:ultimo}:{})}
   if(cStat!=='138')return {status:'falha',codigo:`SEFAZ_${cStat}`,mensagem:mensagemSefaz(cStat,motivo)}
   const lidos=abrirLote(corpo).map(doc=>lerDocumento(doc,cnpj))
   return {status:'ok',itens:lidos.flatMap(d=>d.nota?[d.nota]:[]),eventos:lidos.flatMap(d=>d.evento?[d.evento]:[]),cursor:ultimo,fim:BigInt(ultimo)>=BigInt(maximo)}
  }catch(error){const r=resultadoDoErro(error);return {status:'falha',codigo:r.codigo??'SEFAZ',mensagem:r.codigo==='CERTIFICADO_RECUSADO'?r.mensagem!:'O serviço nacional de notas recebidas não respondeu. Tente de novo em alguns minutos.'}}
 },

 async receivedXml({contexto,chave}){
  if(!CHAVE_NOTA.test(chave))return {status:'falha',mensagem:'Nota recebida inválida.'}
  try{
   const cnpj=limparDocumento(contexto.cnpj)
   const {corpo}=await chamarSefaz({autorizador:'an',servico:'distribuicao',ambiente:contexto.ambiente,dados:montarDistribuicao({ambiente:contexto.ambiente,uf:contexto.uf,cnpj,chave}),resposta:'retDistDFeInt',certificado:abrir(contexto)})
   const cStat=texto(corpo,'cStat')
   if(cStat==='138'){
    const docs=abrirLote(corpo),completo=docs.find(doc=>doc.esquema.startsWith('procNFe'))
    return completo?{status:'ok',xml:completo.xml}:{status:'resumo',mensagem:'A SEFAZ só entregou o resumo desta nota. Registre a ciência da operação e tente de novo em alguns minutos.'}
   }
   return {status:'falha',mensagem:cStat==='656'?'A SEFAZ pede uma hora de espera entre as consultas. Tente de novo mais tarde.':mensagemSefaz(cStat,texto(corpo,'xMotivo'))}
  }catch(error){const r=resultadoDoErro(error);return {status:'falha',mensagem:r.codigo==='CERTIFICADO_RECUSADO'?r.mensagem!:'O serviço nacional de notas recebidas não respondeu. Tente de novo em alguns minutos.'}}
 },

 async manifestReceived({contexto,chave,evento,justificativa}):Promise<FiscalManifestationResult>{
  try{
   const r=await enviarEvento(contexto,abrir(contexto),'an',{evento,ambiente:contexto.ambiente,uf:contexto.uf,cnpj:limparDocumento(contexto.cnpj),chave,texto:justificativa})
   // 573: a mesma manifestação já estava registrada.
   if(EVENTO_ACEITO.includes(r.cStat)||r.cStat==='573')return {status:'registrada',codigo_status:r.cStat,...(r.protocolo?{protocolo:r.protocolo}:{}),mensagem:'Manifestação registrada na SEFAZ.'}
   return {status:'falha',codigo_status:r.cStat,codigo:'MANIFESTACAO_RECUSADA',mensagem:mensagemSefaz(r.cStat,r.motivo)}
  }catch(error){const r=resultadoDoErro(error);return r.status==='falha'?{status:'falha',codigo:r.codigo,mensagem:r.codigo==='CERTIFICADO_RECUSADO'?r.mensagem!:'O serviço nacional não respondeu. Tente de novo em alguns minutos.'}:{status:'resultado_desconhecido',codigo:r.codigo,mensagem:'Sem resposta da SEFAZ. Tente de novo: o mesmo evento não é registrado duas vezes.'}}
 },
}
