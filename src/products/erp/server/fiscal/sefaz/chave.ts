import {randomInt} from 'node:crypto'
import type {ModeloNota} from './enderecos'

// Chave de acesso da NF-e/NFC-e: 44 posições. UF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) tpEmis(1) cNF(8) DV(1).
// O CNPJ pode ter letras (CNPJ alfanumérico); no dígito verificador cada caractere vale o código ASCII menos 48.

export const CHAVE_NOTA=/^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/

export function digitoVerificador(base:string){
 let soma=0
 for(let i=base.length-1,peso=2;i>=0;i--,peso=peso===9?2:peso+1)soma+=(base.charCodeAt(i)-48)*peso
 const resto=soma%11
 return resto<2?0:11-resto
}
/** Código numérico aleatório (8 dígitos), diferente do número da nota e das sequências que a SEFAZ recusa. */
export function codigoNumerico(numero:number){
 for(;;){
  const codigo=String(randomInt(1,99_999_999)).padStart(8,'0')
  if(Number(codigo)!==numero&&!/^(\d)\1{7}$/.test(codigo)&&!['12345678','23456789','34567890','45678901','56789012','67890123','78901234','89012345','90123456','01234567'].includes(codigo))return codigo
 }
}
export function montarChave(input:{codigoUf:string;anoMes:string;cnpj:string;modelo:ModeloNota;serie:number;numero:number;tpEmis:number;codigo:string}){
 const base=`${input.codigoUf}${input.anoMes}${input.cnpj}${input.modelo}${String(input.serie).padStart(3,'0')}${String(input.numero).padStart(9,'0')}${input.tpEmis}${input.codigo}`
 return base+digitoVerificador(base)
}
export const lerChave=(chave:string)=>({codigoUf:chave.slice(0,2),anoMes:chave.slice(2,6),cnpj:chave.slice(6,20),modelo:Number(chave.slice(20,22)),serie:Number(chave.slice(22,25)),numero:Number(chave.slice(25,34)),
 tpEmis:Number(chave[34]),codigo:chave.slice(35,43)})
export const chaveValida=(chave:string)=>CHAVE_NOTA.test(chave)&&digitoVerificador(chave.slice(0,43))===Number(chave[43])
