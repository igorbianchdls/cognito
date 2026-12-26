// Montagem de XML por texto: a SEFAZ recusa espaço entre elementos, elemento vazio e prefixo de namespace.

export const escapar=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
/** Texto livre no formato aceito pelo leiaute: sem quebra de linha, espaço repetido ou caractere fora do Latin-1. */
export const limpar=(value:unknown,max?:number)=>{
 const limpo=String(value??'').normalize('NFC').replace(/[–—]/g,'-').replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/…/g,'...').replace(/[^\x20-\x7E\xA1-\xFF]+/g,' ').replace(/ {2,}/g,' ').trim()
 return max?limpo.slice(0,max).trim():limpo
}
/** Elemento com texto; vazio, null e undefined somem. */
export const el=(tag:string,value:string|number|null|undefined)=>value===null||value===undefined||value===''?'':`<${tag}>${escapar(String(value))}</${tag}>`
/** Grupo com filhos já montados; sem filho nenhum, some. */
export const grupo=(tag:string,...filhos:(string|null|undefined|false)[])=>{const dentro=filhos.filter(Boolean).join('');return dentro?`<${tag}>${dentro}</${tag}>`:''}
export const valor2=(value:number)=>value.toFixed(2)
export const aliquota4=(value:number)=>value.toFixed(4)
/** Quantidade (até 4 casas) e valor unitário (até 10), sem zeros sobrando. */
export const decimal=(value:number,casas:number)=>{const fixo=value.toFixed(casas);return fixo.includes('.')?fixo.replace(/0+$/,'').replace(/\.$/,''):fixo}
/** Data e hora no fuso do estado, no formato 2026-12-26T10:20:30-03:00. */
export const dataHora=(quando:Date,fuso:string)=>{
 const [,sinal,h,m]=/^([+-])(\d{2}):(\d{2})$/.exec(fuso)!,minutos=(sinal==='-'?-1:1)*(Number(h)*60+Number(m))
 return new Date(quando.getTime()+minutos*60000).toISOString().slice(0,19)+fuso
}
