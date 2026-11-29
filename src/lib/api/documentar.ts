// Dá uma descrição a todo campo de um esquema que não tem (pelo glossário do ERP ou pelo nome do campo), sem mudar o
// que o esquema aceita: os mesmos validadores, padrões e refinamentos. Usado na especificação OpenAPI e nas ferramentas
// do conector geradas da API (que exigem explicação em cada campo, em todos os níveis).
import { z } from 'zod'

const GLOSSARIO: Record<string, string> = {
  values: 'Os campos do registro.', expectedVersion: 'Versão atual do registro (campo versao da leitura).', versao: 'Versão atual do registro.', motivo: 'Motivo (fica no histórico).',
  id: 'Identificador.', itens: 'Itens.', quantidade: 'Quantidade, na unidade do produto.', valor: 'Valor em reais.', valor_unitario: 'Valor unitário em reais.', preco: 'Preço em reais.',
  percentual: 'Percentual (0 a 100).', status: 'Situação.', nome: 'Nome.', descricao: 'Descrição.', observacoes: 'Observações.', ativo: 'Ativo (true ou false).', tipo: 'Tipo, conforme as opções.',
  inicio: 'Início (AAAA-MM-DD).', fim: 'Fim, incluído (AAAA-MM-DD).', ano: 'Ano.', mes: 'Mês (1 a 12).', acao: 'Ação, conforme as opções.', action: 'Ação, conforme as opções.',
  chave_operacao: 'UUID que identifica o pedido (repetir o mesmo não grava duas vezes).', cenario: 'Simulação: o que o provedor responde.', modulo: 'Módulo do ERP.',
  periodo_inicio: 'Primeiro dia do período (AAAA-MM-DD).', periodo_fim: 'Último dia do período (AAAA-MM-DD).', rows: 'As linhas a importar (cada uma com as colunas do CSV).', fileName: 'Nome do arquivo de origem.',
  items: 'Itens e quantidades.', item_id: 'Item (id).', sku: 'Código do produto (SKU).', unidade: 'Unidade de medida.', desconto: 'Desconto em reais.', juros: 'Juros em reais.', multa: 'Multa em reais.',
  vigencia_inicio: 'Começo da vigência (AAAA-MM-DD).', vigencia_fim: 'Fim da vigência (AAAA-MM-DD).', faixas: 'Faixas de quantidade com preço próprio.', minimo: 'Mínimo.', maximo: 'Máximo.',
  base: 'Base de cálculo, conforme as opções.', alcance: 'A quem a regra vale.', prioridade: 'Prioridade (maior vale primeiro).', cnpj: 'CNPJ.', cpf: 'CPF.', email: 'E-mail.', telefone: 'Telefone.',
  ignored: 'true ignora, false volta a considerar.', hash_sha256: 'SHA-256 do arquivo enviado (confere a integridade).', conteudo: 'Conteúdo do arquivo.', arquivo: 'Arquivo.', formato: 'Formato do arquivo.',
}
const humano = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim()
export function descreverCampo(campo: string): string {
  if (GLOSSARIO[campo]) return GLOSSARIO[campo]
  if (/_ids?$/.test(campo)) return `Id de ${humano(campo.replace(/_ids?$/, ''))} (de uma consulta desta empresa).`
  if (/^data_/.test(campo)) return `Data de ${humano(campo.slice(5))} (AAAA-MM-DD).`
  if (/^(valor|total)_/.test(campo)) return `${humano(campo)[0].toUpperCase()}${humano(campo).slice(1)}, em reais.`
  if (/^(percentual|aliquota)_?/.test(campo)) return `${humano(campo)[0].toUpperCase()}${humano(campo).slice(1)} (%).`
  const h = humano(campo)
  return h ? `${h[0].toUpperCase()}${h.slice(1)}.` : 'Valor.'
}

export function documentarTudo<T extends z.ZodTypeAny>(esquema: T): T {
  const visitar = (no: z.ZodTypeAny, campo: string): z.ZodTypeAny => {
    let r: z.ZodTypeAny = no
    if (no instanceof z.ZodObject) {
      const forma = Object.fromEntries(Object.entries(no.shape as z.ZodRawShape).map(([k, v]) => [k, visitar(v as z.ZodTypeAny, k)]))
      r = new z.ZodObject({ ...no._def, shape: () => forma })
    } else if (no instanceof z.ZodOptional) r = new z.ZodOptional({ ...no._def, innerType: visitar(no.unwrap(), campo) })
    else if (no instanceof z.ZodNullable) r = new z.ZodNullable({ ...no._def, innerType: visitar(no.unwrap(), campo) })
    else if (no instanceof z.ZodDefault) r = new z.ZodDefault({ ...no._def, innerType: visitar(no.removeDefault(), campo) })
    else if (no instanceof z.ZodEffects) r = new z.ZodEffects({ ...no._def, schema: visitar(no.innerType(), campo) })
    else if (no instanceof z.ZodArray) r = new z.ZodArray({ ...no._def, type: visitar(no.element, campo) })
    else if (no instanceof z.ZodUnion) r = new z.ZodUnion({ ...no._def, options: (no.options as z.ZodTypeAny[]).map(o => visitar(o, campo)) as unknown as [z.ZodTypeAny, ...z.ZodTypeAny[]] })
    else if (no instanceof z.ZodDiscriminatedUnion) {
      const opcoes = [...(no.options as z.ZodObject<z.ZodRawShape>[])].map(o => visitar(o, campo) as z.ZodObject<z.ZodRawShape>)
      r = z.discriminatedUnion(no.discriminator, opcoes as [z.ZodObject<z.ZodRawShape>, ...z.ZodObject<z.ZodRawShape>[]])
    } else if (no instanceof z.ZodRecord) r = new z.ZodRecord({ ...no._def, valueType: visitar(no._def.valueType, campo) })
    else if (no instanceof z.ZodIntersection) r = new z.ZodIntersection({ ...no._def, left: visitar(no._def.left, campo), right: visitar(no._def.right, campo) })
    else if (no instanceof z.ZodPipeline) r = new z.ZodPipeline({ ...no._def, in: visitar(no._def.in, campo) })
    else if (no instanceof z.ZodCatch) r = new z.ZodCatch({ ...no._def, innerType: visitar(no._def.innerType, campo) })
    const descricao = no.description ?? (campo ? descreverCampo(campo) : undefined)
    return descricao ? r.describe(descricao) : r
  }
  return visitar(esquema, '') as T
}
