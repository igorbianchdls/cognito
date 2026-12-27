import {assinarNota} from './assinatura'
import {lerChave} from './chave'
import {NFE_NS,type Certificado} from './cliente'
import type {AmbienteSefaz,ModeloNota} from './enderecos'
import {ESTADOS} from './estados'
import {dataHora,el,grupo,limpar} from './xml'

// Pedidos à SEFAZ depois da nota pronta, já assinados: cancelamento, carta de correção, manifestação e inutilização.

type Evento='cancelamento'|'carta_correcao'|'ciencia'|'confirmada'|'desconhecida'|'nao_realizada'
export const TIPO_EVENTO:Record<Evento,string>={cancelamento:'110111',carta_correcao:'110110',ciencia:'210210',confirmada:'210200',desconhecida:'210220',nao_realizada:'210240'}
const DESCRICAO:Record<Evento,string>={cancelamento:'Cancelamento',carta_correcao:'Carta de Correcao',ciencia:'Ciencia da Operacao',confirmada:'Confirmacao da Operacao',desconhecida:'Desconhecimento da Operacao',nao_realizada:'Operacao nao Realizada'}
// Texto fixo, exigido palavra por palavra pelo leiaute da carta de correção.
const CONDICAO_USO='A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.'
const tpAmb=(ambiente:AmbienteSefaz)=>ambiente==='producao'?1:2

export type PedidoEvento={evento:Evento;ambiente:AmbienteSefaz;uf:string;cnpj:string;chave:string;sequencial?:number;quando?:Date;protocolo?:string;texto?:string}
/** Envelope com um evento assinado, e o evento assinado sozinho (vai junto com o protocolo no arquivo guardado). */
export function montarEvento(p:PedidoEvento,certificado:Certificado){
 const tipo=TIPO_EVENTO[p.evento],sequencial=p.sequencial??1,manifestacao=tipo.startsWith('2102')
 const detalhe=el('descEvento',DESCRICAO[p.evento])+(p.evento==='cancelamento'?el('nProt',p.protocolo)+el('xJust',limpar(p.texto,255))
  :p.evento==='carta_correcao'?el('xCorrecao',limpar(p.texto,1000))+el('xCondUso',CONDICAO_USO):p.evento==='nao_realizada'?el('xJust',limpar(p.texto,255)):'')
 const xml=`<evento xmlns="${NFE_NS}" versao="1.00"><infEvento Id="ID${tipo}${p.chave}${String(sequencial).padStart(2,'0')}">`
  +el('cOrgao',manifestacao?'91':lerChave(p.chave).codigoUf)+el('tpAmb',tpAmb(p.ambiente))+el('CNPJ',p.cnpj)+el('chNFe',p.chave)+el('dhEvento',dataHora(p.quando??new Date(),ESTADOS[p.uf]?.fuso??'-03:00'))
  +el('tpEvento',tipo)+el('nSeqEvento',sequencial)+el('verEvento','1.00')+`<detEvento versao="1.00">${detalhe}</detEvento></infEvento></evento>`
 const evento=assinarNota(xml,'infEvento',certificado)
 return {evento,envelope:`<envEvento xmlns="${NFE_NS}" versao="1.00"><idLote>${idLote()}</idLote>${evento}</envEvento>`}
}
/** Arquivo do evento para guardar: o evento assinado e o recibo da SEFAZ. */
export const arquivoEvento=(evento:string,retorno:string)=>`<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NFE_NS}" versao="1.00">${evento}${retorno}</procEventoNFe>`
export const arquivoNota=(nota:string,protocolo:string)=>`<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NFE_NS}" versao="4.00">${nota}${protocolo}</nfeProc>`

export function montarInutilizacao(p:{ambiente:AmbienteSefaz;uf:string;cnpj:string;modelo:ModeloNota;serie:number;ano:number;inicio:number;fim:number;justificativa:string},certificado:Certificado){
 const cUF=ESTADOS[p.uf].codigo,ano=String(p.ano%100).padStart(2,'0')
 const id=`ID${cUF}${ano}${p.cnpj}${p.modelo}${String(p.serie).padStart(3,'0')}${String(p.inicio).padStart(9,'0')}${String(p.fim).padStart(9,'0')}`
 const xml=`<inutNFe xmlns="${NFE_NS}" versao="4.00"><infInut Id="${id}">${el('tpAmb',tpAmb(p.ambiente))}${el('xServ','INUTILIZAR')}${el('cUF',cUF)}${el('ano',ano)}${el('CNPJ',p.cnpj)}${el('mod',p.modelo)}${el('serie',p.serie)}${el('nNFIni',p.inicio)}${el('nNFFin',p.fim)}${el('xJust',limpar(p.justificativa,255))}</infInut></inutNFe>`
 return assinarNota(xml,'infInut',certificado)
}
export const montarConsulta=(chave:string,ambiente:AmbienteSefaz)=>`<consSitNFe xmlns="${NFE_NS}" versao="4.00">${el('tpAmb',tpAmb(ambiente))}<xServ>CONSULTAR</xServ>${el('chNFe',chave)}</consSitNFe>`
export const montarStatus=(uf:string,ambiente:AmbienteSefaz)=>`<consStatServ xmlns="${NFE_NS}" versao="4.00">${el('tpAmb',tpAmb(ambiente))}${el('cUF',ESTADOS[uf].codigo)}<xServ>STATUS</xServ></consStatServ>`
export const montarLote=(nota:string)=>`<enviNFe xmlns="${NFE_NS}" versao="4.00"><idLote>${idLote()}</idLote><indSinc>1</indSinc>${nota.replace(/^<\?xml[^>]*\?>/,'')}</enviNFe>`
export const montarDistribuicao=(p:{ambiente:AmbienteSefaz;uf:string;cnpj:string;ultNSU?:string;chave?:string})=>`<distDFeInt xmlns="${NFE_NS}" versao="1.01">${el('tpAmb',tpAmb(p.ambiente))}${el('cUFAutor',ESTADOS[p.uf].codigo)}${el('CNPJ',p.cnpj)}${p.chave?grupo('consChNFe',el('chNFe',p.chave)):grupo('distNSU',el('ultNSU',(p.ultNSU??'0').padStart(15,'0')))}</distDFeInt>`
/** Número do lote: só identifica o envio, precisa ser numérico e não repetir. */
const idLote=()=>String(Date.now()).slice(-13)+String(Math.floor(Math.random()*100)).padStart(2,'0')
