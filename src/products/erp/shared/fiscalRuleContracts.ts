import {z} from 'zod'
import {findIbsCbsClassification} from './ibsCbs'

// Regra fiscal (cenário) da NF-e: quando vale e o que a nota leva. Campos vazios = qualquer (condição) ou o do produto (resultado).
const code=(size:number,label:string)=>z.string().trim().regex(new RegExp(`^(\\d{${size}})?$`),`${label}: ${size} dígitos.`).optional().default('')
/** Código de benefício fiscal da tabela do estado (cBenef), ou "SEM CBENEF" onde a SEFAZ aceita. */
export const CODIGO_BENEFICIO=/^([A-Z0-9]{8}|[A-Z0-9]{10}|SEM CBENEF)$/
export const MENSAGEM_BENEFICIO='Código de benefício fiscal: 8 ou 10 letras e números, como está na tabela do estado (ex.: SP010101).'
const beneficioFiscalSchema=z.string().trim().toUpperCase().refine(value=>!value||CODIGO_BENEFICIO.test(value),MENSAGEM_BENEFICIO)
const rate=(max=100)=>z.number().min(0).max(max).nullable().optional()
export const fiscalRuleSchema=z.object({
 nome:z.string().trim().min(2,'Dê um nome à regra.').max(120),
 ativo:z.boolean().optional().default(true),
 prioridade:z.number().int().min(0).max(1000).optional().default(100),
 operacao:z.enum(['venda','devolucao_venda','devolucao_compra']).optional().default('venda'),
 destino:z.enum(['','mesmo_estado','outro_estado']).optional().default(''),
 uf_destino:z.string().trim().toUpperCase().regex(/^([A-Z]{2})?$/,'UF com 2 letras.').optional().default(''),
 contribuinte:z.enum(['','contribuinte','nao_contribuinte']).optional().default(''),
 ncm_prefixo:z.string().trim().transform(value=>value.replace(/\D/g,'')).pipe(z.string().regex(/^(\d{2,8})?$/,'Início do NCM: de 2 a 8 dígitos.')).optional().default(''),
 produto_id:z.coerce.number().int().positive().nullable().optional(),
 natureza_operacao:z.string().trim().max(60).optional().default(''),
 cfop:z.string().trim().regex(/^([1-7]\d{3})?$/,'CFOP: 4 dígitos.').optional().default(''),
 cst_icms:code(2,'CST do ICMS'),csosn:code(3,'CSOSN'),aliquota_icms:rate(),
 reducao_base_icms:z.number().gt(0,'Redução da base do ICMS: maior que 0.').lt(100,'Redução da base do ICMS: menor que 100%.').nullable().optional(),codigo_beneficio_fiscal:beneficioFiscalSchema.optional().default(''),
 st_mva:rate(1000),st_aliquota:rate(),st_reducao_bc:rate(),
 difal:z.boolean().optional().default(false),aliquota_icms_uf_destino:rate(),
 aliquota_interestadual:z.union([z.literal(4),z.literal(7),z.literal(12)]).nullable().optional(),fcp_uf_destino:rate(4),
 ipi_cst:code(2,'CST do IPI'),ipi_enquadramento:code(3,'Enquadramento do IPI'),ipi_aliquota:rate(),
 cst_pis:code(2,'CST do PIS'),aliquota_pis:rate(),cst_cofins:code(2,'CST da COFINS'),aliquota_cofins:rate(),
 ibscbs_classificacao:z.string().trim().regex(/^(\d{6})?$/,'Classificação do IBS/CBS: 6 dígitos.').refine(value=>!value||Boolean(findIbsCbsClassification(value)),'Classificação fora da tabela oficial do IBS/CBS.').optional().default(''),
 informacoes_complementares:z.string().trim().max(500).optional().default(''),
}).strict()
 .refine(rule=>!rule.difal||(rule.aliquota_icms_uf_destino!=null&&rule.aliquota_interestadual!=null),{message:'Para o DIFAL, informe a alíquota interna do destino e a interestadual (4, 7 ou 12%).',path:['difal']})
 .refine(rule=>(rule.st_mva==null)===(rule.st_aliquota==null),{message:'Para o ICMS-ST, informe a MVA e a alíquota interna juntas.',path:['st_mva']})
export type FiscalRuleInput=z.input<typeof fiscalRuleSchema>
