import {formatarDocumento} from '../../../shared/cpfCnpj'
import {lerXml,lista,no,texto,type No} from '../sefaz/cliente'

// O XML da NF-e/NFC-e lido para os documentos impressos (danfe.ts e danfeNfce.ts), e os formatos brasileiros dos valores.

export type SituacaoDanfe='valida'|'cancelada'|'contingencia'
export type NotaLida={inf:No;ide:No;emit:No;dest:No|null;itens:No[];icms:No|null;total:No|null;transp:No|null;cobr:No|null;pagamentos:No[];protocolo:No|null;chave:string;qrCode:string;urlConsulta:string;teste:boolean}

export function lerNotaProduto(xml:string):NotaLida{
 const raiz=lerXml(xml),nfe=no(raiz,'nfeProc','NFe')??no(raiz,'NFe'),inf=no(nfe,'infNFe'),ide=no(inf,'ide'),emit=no(inf,'emit')
 if(!inf||!ide||!emit)throw new Error('XML da nota sem os dados principais.')
 const supl=no(nfe,'infNFeSupl')
 return {inf,ide,emit,dest:no(inf,'dest'),itens:lista(inf.det),icms:no(inf,'total','ICMSTot'),total:no(inf,'total'),transp:no(inf,'transp'),cobr:no(inf,'cobr'),pagamentos:lista(no(inf,'pag')?.detPag),
  protocolo:no(raiz,'nfeProc','protNFe','infProt'),chave:texto(inf,'@Id').replace(/^NFe/,''),qrCode:texto(supl,'qrCode'),urlConsulta:texto(supl,'urlChave'),teste:texto(ide,'tpAmb')==='2'}
}
export const valorBr=(value:unknown,casas=2)=>Number(value||0).toLocaleString('pt-BR',{minimumFractionDigits:casas,maximumFractionDigits:casas})
export const quantidadeBr=(value:unknown)=>Number(value||0).toLocaleString('pt-BR',{maximumFractionDigits:4})
/** Data e hora como estão no XML (já no fuso do estado), sem converter. */
export const dataBr=(value:string)=>/^\d{4}-\d{2}-\d{2}/.test(value)?`${value.slice(8,10)}/${value.slice(5,7)}/${value.slice(0,4)}`:''
export const horaBr=(value:string)=>value.length>=19?value.slice(11,19):''
export const chaveEmBlocos=(chave:string)=>chave.match(/.{1,4}/g)?.join(' ')??chave
export const documentoDe=(pessoa:No|null)=>{const v=texto(pessoa,'CNPJ')||texto(pessoa,'CPF');return v?formatarDocumento(v):''}
export function enderecoDe(end:No|null){
 const rua=[texto(end,'xLgr'),texto(end,'nro')].filter(Boolean).join(', '),complemento=texto(end,'xCpl')
 return {rua:[rua,complemento].filter(Boolean).join(' - '),bairro:texto(end,'xBairro'),cidade:texto(end,'xMun'),uf:texto(end,'UF'),cep:texto(end,'CEP').replace(/^(\d{5})(\d{3})$/,'$1-$2'),fone:texto(end,'fone')}
}
