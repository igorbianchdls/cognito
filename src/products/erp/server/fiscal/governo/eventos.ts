import {limparDocumento} from '../../../shared/cpfCnpj'
import {NAMESPACE_NFSE,VERSAO_APLICATIVO,VERSAO_LEIAUTE,dataHoraBrasilia,xml,type No} from './xmlDps'

// Eventos da NFS-e na API do governo (Anexo II, pedRegEvento 1.02). Por enquanto só o cancelamento (101101).
// Substituição (105102) e os eventos de análise fiscal ficam de fora: README, "Fora do escopo".

export const EVENTO_CANCELAMENTO='101101'
export type MotivoCancelamento=1|2|9

/** Chave de acesso da NFS-e (TSChaveNFSe do XSD 1.02): 50 caracteres, com letras no meio e no fim (ex.: ...0901G6W04). */
export const CHAVE_NFSE=/^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/

/** Pedido de cancelamento. Id = "PRE" + chave de acesso (50) + código do evento (6). */
export function montarXmlCancelamento(input:{chave:string;cnpj:string;ambiente:'homologacao'|'producao';codigoMotivo:MotivoCancelamento;motivo:string;agora?:string}){
 const id='PRE'+input.chave+EVENTO_CANCELAMENTO
 const corpo:No[]=[['tpAmb',input.ambiente==='producao'?1:2],['verAplic',VERSAO_APLICATIVO],['dhEvento',dataHoraBrasilia(input.agora??new Date().toISOString())],
  ['CNPJAutor',limparDocumento(input.cnpj)],['chNFSe',input.chave],
  ['e101101',[['xDesc','Cancelamento de NFS-e'],['cMotivo',input.codigoMotivo],['xMotivo',input.motivo.trim().slice(0,255)]]]]
 return {xml:`<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="${NAMESPACE_NFSE}" versao="${VERSAO_LEIAUTE}"><infPedReg Id="${id}">${xml(corpo)}</infPedReg></pedRegEvento>`,id}
}

/** CNPJ do emitente que está dentro da chave de acesso (posições 10 a 23): município (7), ambiente (1), tipo de inscrição (1). */
export const cnpjDaChave=(chave:string)=>chave.slice(9,23)

/** Número da NFS-e e dados do XML autorizado (sem parser: o XML vem do governo e só lemos estes campos). */
export function lerNfse(xmlNfse:string){
 const campo=(nome:string)=>new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xmlNfse)?.[1]??null
 return {numero:campo('nNFSe'),dataProcessamento:campo('dhProc'),codigoStatus:campo('cStat'),idDps:/<infDPS[^>]*Id="([^"]+)"/.exec(xmlNfse)?.[1]??null}
}
