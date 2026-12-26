import {create as createQr} from 'qrcode'
import {escape,fit,measure} from './serviceInvoicePdf'

// Desenho de PDF em pontos, com a origem no canto de cima da página (como se lê). Fontes Helvetica, várias páginas.

const PRETO='0 0 0'
export type Alinhamento='esquerda'|'centro'|'direita'
// Padrões do Code 128 (barra, espaço, barra…), do símbolo 0 ao 106 (parada).
const CODE128='212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ')

/** Símbolos do Code 128: dígitos aos pares (conjunto C); CNPJ com letras alterna com o conjunto B. */
export function simbolosCode128(texto:string){
 const out:number[]=[];let conjunto='',i=0
 while(i<texto.length){
  const digitos=/^\d*/.exec(texto.slice(i))![0].length,usarC=digitos>=4||(digitos>=2&&conjunto==='C')
  if(usarC){if(conjunto!=='C')out.push(conjunto?99:105);conjunto='C';for(let pares=Math.floor(digitos/2);pares>0;pares--,i+=2)out.push(Number(texto.slice(i,i+2)))}
  else{if(conjunto!=='B')out.push(conjunto?100:104);conjunto='B';out.push(texto.charCodeAt(i)-32);i++}
 }
 const verificador=out.reduce((soma,valor,posicao)=>soma+valor*Math.max(1,posicao),0)%103
 return [...out,verificador,106]
}

export function criarDocumento(largura:number,altura:number){
 const paginas:string[][]=[[]],n=(v:number)=>v.toFixed(2)
 let alturaFinal=altura,ops=paginas[0]
 // A altura do cupom só se sabe no fim: as posições são gravadas a partir do topo e viradas com uma matriz por página.
 const doc={
  novaPagina(){ops=[];paginas.push(ops)},
  get paginas(){return paginas.length},
  irPara(pagina:number){ops=paginas[pagina]},
  definirAltura(valor:number){alturaFinal=valor},
  texto(x:number,y:number,s:string,size:number,o:{negrito?:boolean;cor?:string;largura?:number;alinhar?:Alinhamento}={}){
   const v=o.largura?fit(s,size,o.largura,o.negrito):s,w=measure(v,size,o.negrito)
   const px=o.largura&&o.alinhar==='centro'?x+(o.largura-w)/2:o.largura&&o.alinhar==='direita'?x+o.largura-w:x
   if(v)ops.push(`BT /${o.negrito?'F2':'F1'} ${size} Tf ${o.cor??PRETO} rg 1 0 0 1 ${n(px)} ${n(-y)} Tm (${escape(v)}) Tj ET`)
  },
  caixa(x:number,y:number,w:number,h:number,esp=0.5){ops.push(`${esp} w 0 0 0 RG ${n(x)} ${n(-y-h)} ${n(w)} ${n(h)} re S`)},
  fundo(x:number,y:number,w:number,h:number,cor='0.93 0.93 0.93'){ops.push(`${cor} rg ${n(x)} ${n(-y-h)} ${n(w)} ${n(h)} re f`)},
  linha(x1:number,y1:number,x2:number,y2:number,o:{esp?:number;tracejada?:boolean}={}){ops.push(`q ${o.tracejada?'[3 2] 0 d ':''}${o.esp??0.5} w 0 0 0 RG ${n(x1)} ${n(-y1)} m ${n(x2)} ${n(-y2)} l S Q`)},
  codigoBarras(x:number,y:number,w:number,h:number,valor:string){
   const larguras=simbolosCode128(valor).map(simbolo=>CODE128[simbolo]).join(''),modulo=w/[...larguras].reduce((soma,item)=>soma+Number(item),0)
   ops.push(PRETO+' rg');let cx=x
   ;[...larguras].forEach((item,i)=>{const passo=Number(item)*modulo;if(i%2===0)ops.push(`${cx.toFixed(3)} ${n(-y-h)} ${passo.toFixed(3)} ${n(h)} re f`);cx+=passo})
  },
  qrCode(x:number,y:number,lado:number,valor:string){
   const qr=createQr(valor,{errorCorrectionLevel:'M'}).modules,m=lado/qr.size
   ops.push(PRETO+' rg')
   for(let r=0;r<qr.size;r++)for(let c=0;c<qr.size;c++)if(qr.data[r*qr.size+c])ops.push(`${(x+c*m).toFixed(3)} ${(-y-(r+1)*m).toFixed(3)} ${(m+0.02).toFixed(3)} ${(m+0.02).toFixed(3)} re f`)
  },
  /** Marca d'água na diagonal, atrás de nada: é clara e transparente. */
  marca(s:string,size:number){
   const w=measure(s,size),cx=largura/2,cy=-alturaFinal/2
   ops.push(`q /GS1 gs BT /F1 ${size} Tf 0.6 0.6 0.6 rg 0.7071 0.7071 -0.7071 0.7071 ${n(cx-w*0.3536+size*0.25)} ${n(cy-w*0.3536-size*0.25)} Tm (${escape(s)}) Tj ET Q`)
  },
  pdf(){
   const objetos=['<< /Type /Catalog /Pages 2 0 R >>',`<< /Type /Pages /Kids [${paginas.map((_,i)=>`${5+i*2} 0 R`).join(' ')}] /Count ${paginas.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']
   paginas.forEach((conteudo,i)=>{
    const corpo=`1 0 0 1 0 ${n(alturaFinal)} cm\n${conteudo.join('\n')}`
    objetos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(largura)} ${n(alturaFinal)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GS1 << /Type /ExtGState /ca 0.45 /CA 0.45 >> >> >> /Contents ${6+i*2} 0 R >>`,
     `<< /Length ${Buffer.byteLength(corpo,'latin1')} >>\nstream\n${corpo}\nendstream`)
   })
   const partes:Buffer[]=[Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n','latin1')],offsets:number[]=[]
   let tamanho=partes[0].length
   objetos.forEach((corpo,i)=>{offsets.push(tamanho);const b=Buffer.from(`${i+1} 0 obj\n${corpo}\nendobj\n`,'latin1');partes.push(b);tamanho+=b.length})
   partes.push(Buffer.from(`xref\n0 ${objetos.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objetos.length+1} /Root 1 0 R >>\nstartxref\n${tamanho}\n%%EOF\n`,'latin1'))
   return Buffer.concat(partes)
  },
 }
 return doc
}
export type Documento=ReturnType<typeof criarDocumento>
