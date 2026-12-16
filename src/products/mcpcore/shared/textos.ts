/**
 * Textos repetidos em muitas ferramentas do conector, num lugar só. As regras completas estão nas instruções do
 * servidor; aqui fica o mínimo que a ferramenta precisa dizer quando o cliente corta essas instruções.
 */
export const EMPRESA_ID_DESCRICAO = 'ID da empresa (de meu_acesso). Se desconhecido, omita; em COMPANY_REQUIRED, peça a escolha. Nunca invente.'
export const DUAS_ETAPAS_DESCRICAO = 'Prévia primeiro (chave_operacao e dados); só após confirmação explícita da pessoa, chame com empresa_id e rascunho_id. Só status saved com registro_id confirma. Se a pessoa permitiu gravar direto, a primeira chamada já volta etapa executado (sem_previa); somente_previa: true força a prévia.'
