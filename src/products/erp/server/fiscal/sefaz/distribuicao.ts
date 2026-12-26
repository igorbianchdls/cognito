import {gunzipSync} from 'node:zlib'
import type {FiscalManifestation,FiscalReceivedEvent,FiscalReceivedInvoice} from '../../../shared/fiscalContracts'
import {lerChave} from './chave'
import {lerXml,lista,no,texto,type No} from './cliente'

// Notas emitidas contra o CNPJ da empresa (serviço nacional de distribuição, vale para fornecedor de qualquer estado).
// Antes da manifestação a SEFAZ manda só o resumo (resNFe); depois da ciência, manda o XML completo (procNFe).

const TIPO_MANIFESTACAO:Record<string,FiscalManifestation>={'210210':'ciencia','210200':'confirmada','210220':'desconhecida','210240':'nao_realizada'}
const MAX_DOCUMENTO=10*1024*1024
export const manifestacaoDoEvento=(tipo:string):FiscalManifestation|null=>TIPO_MANIFESTACAO[tipo]??null

/** Documentos do lote (base64 + gzip), com o tipo dado pelo nome do esquema. */
export function abrirLote(retorno:No){
 return lista(no(retorno,'loteDistDFeInt')?.docZip).map(doc=>({nsu:texto(doc,'@NSU'),esquema:texto(doc,'@schema'),xml:gunzipSync(Buffer.from(texto(doc,'#text'),'base64'),{maxOutputLength:MAX_DOCUMENTO}).toString('utf8')}))
}
const data=(value:string)=>value&&!Number.isNaN(Date.parse(value))?value:null

export function lerDocumento(doc:{nsu:string;esquema:string;xml:string},cnpj:string):{nota?:FiscalReceivedInvoice;evento?:FiscalReceivedEvent}{
 const raiz=lerXml(doc.xml)
 if(doc.esquema.startsWith('resNFe')){
  const r=no(raiz,'resNFe'),chave=texto(r,'chNFe')
  if(!r||chave.length!==44)return {}
  const partes=lerChave(chave)
  return {nota:{tipo:partes.modelo===65?'nfce':'nfe',chave,papel_empresa:'destinatario',emitente_documento:texto(r,'CNPJ')||texto(r,'CPF')||null,emitente_nome:texto(r,'xNome').slice(0,200)||null,serie:String(partes.serie),numero:String(partes.numero),
   data_emissao:data(texto(r,'dhEmi')),valor_total:Number(texto(r,'vNF'))||0,nsu:doc.nsu||null,nivel_detalhe:'resumo',tipo_operacao:texto(r,'tpNF')||null,finalidade:null,situacao:texto(r,'cSitNFe')==='3'?'cancelada':'autorizada',manifestacao:null,xml:null,dados:{}}}
 }
 if(doc.esquema.startsWith('procNFe'))return {nota:lerNotaCompleta(doc.xml,cnpj,doc.nsu)??undefined}
 const evento=no(raiz,'resEvento')??no(raiz,'procEventoNFe','evento','infEvento')
 const chave=texto(evento,'chNFe')
 return evento&&chave.length===44?{evento:{chave,codigo:texto(evento,'tpEvento'),data:data(texto(evento,'dhEvento')),autor:texto(evento,'CNPJ')||texto(evento,'CPF')||null,nsu:doc.nsu||null}}:{}
}

export function lerNotaCompleta(xml:string,cnpj:string,nsu=''):FiscalReceivedInvoice|null{
 const inf=no(lerXml(xml),'nfeProc','NFe','infNFe')
 if(!inf)return null
 const ide=no(inf,'ide'),emit=no(inf,'emit'),chave=texto(inf,'@Id').replace(/^NFe/,'')
 if(chave.length!==44)return null
 const papel=texto(no(inf,'dest'),'CNPJ')===cnpj?'destinatario':texto(no(inf,'transp','transporta'),'CNPJ')===cnpj?'transportador':'terceiro'
 return {tipo:texto(ide,'mod')==='65'?'nfce':'nfe',chave,papel_empresa:papel,emitente_documento:texto(emit,'CNPJ')||texto(emit,'CPF')||null,emitente_nome:texto(emit,'xNome').slice(0,200)||null,serie:texto(ide,'serie')||null,numero:texto(ide,'nNF')||null,
  data_emissao:data(texto(ide,'dhEmi')),valor_total:Number(texto(no(inf,'total','ICMSTot'),'vNF'))||0,nsu:nsu||null,nivel_detalhe:'completo',tipo_operacao:texto(ide,'tpNF')||null,finalidade:texto(ide,'finNFe')||null,situacao:'autorizada',manifestacao:null,
  xml,dados:{referencias:lista(ide?.NFref).map(ref=>texto(ref,'refNFe')).filter(Boolean).slice(0,50)}}
}
