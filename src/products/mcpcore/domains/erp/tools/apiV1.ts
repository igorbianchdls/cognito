// Ferramentas do conector que nascem da API v1 do ERP (operações marcadas com ferramenta nova em
// src/products/erp/api/v1/operacoes.ts): tabelas de preço, comissões, metas, devoluções, inventário, transferência
// entre locais, kits, orçamento anual, fechamento, recorrências, formas de pagamento, histórico, importação e anexos.
// Cada uma chama a mesma operação da API, como a pessoa da conexão na empresa escolhida: mesmas permissões e regras.
// Gravações seguem o fluxo das ações do ERP: chave_operacao + dados geram a prévia (um rascunho no servidor); só a
// chamada com rascunho_id, depois da confirmação, executa — uma vez, com a chave_operacao como Idempotency-Key.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { runDryRun } from '@/lib/dryRun'
import { runWithErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { runWithErpTransactionClient, withTransaction } from '@/lib/postgres'
import { createRenegotiation } from '@/products/erp/server/financeiro/financeRepository'
// Função de servidor (não é um hook do React); o apelido evita a confusão da regra de lint.
import { useCustomerCredit as aplicarCredito } from '@/products/erp/server/vendas/returnsRepository'
import { creditUseSchema } from '@/products/erp/shared/commercialPolicyContracts'
import { documentarTudo } from '@/lib/api/documentar'
import { base } from '@/lib/api/esquemas'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { executarOperacaoErp } from '@/products/erp/api/v1/executar'
import { OPERACOES_ERP, type OperacaoErp } from '@/products/erp/api/v1/operacoes'
import { sessaoErpDaPessoa } from '@/products/erp/server/core/sessaoDaPessoa'
import { doServidor } from '@/products/plataforma/server/pg'
import type { ErpCapability } from '@/products/erp/shared/professionalContracts'
import type { ToolDefinition } from './catalog'
import { gravacaoPrecisaPrevia } from '@/products/mcpcore/application/confirmacoes'
import { DUAS_ETAPAS_DESCRICAO, EMPRESA_ID_DESCRICAO } from '@/products/mcpcore/shared/textos'

// Prévias conferidas de verdade: a operação roda numa transação que é desfeita, como nas demais ações do ERP. Assim a
// prévia recusa com a mesma mensagem da confirmação (crédito acima do disponível, soma que não fecha, período fechado…).
type Ensaio = (base: { tenantId: number; actorId: number; idempotencyKey: string }, dados: Record<string, unknown>) => Promise<unknown>
const ENSAIOS: Record<string, Ensaio> = {
  usar_credito_devolucao: (b, d) => aplicarCredito({ ...b, returnId: Number(d.id), values: creditUseSchema.parse(d.values) }),
  renegociar_parcelas: (b, d) => createRenegotiation({ ...b, values: d.values as Record<string, unknown> }),
}
async function ensaiar(nome: string, tenantId: number, actorId: number, dados: Record<string, unknown>) {
  const ensaio = ENSAIOS[nome]
  if (!ensaio) return
  await runWithErpDatabaseContext({ tenantId, userId: actorId, statementTimeoutMs: 10000 }, () => runDryRun(desfazer => withTransaction(async client => {
    // Aplica o contexto da empresa e da pessoa antes das conferências de permissão.
    await client.query('SELECT 1 FROM erp.contas_financeiras WHERE empresa_id=$1 LIMIT 1', [tenantId])
    await runWithErpTransactionClient(client, () => ensaio({ tenantId, actorId, idempotencyKey: `dryrun:${randomUUID()}` }, dados))
    desfazer()
  })))
}

const empresa = z.number().int().positive().optional().describe(EMPRESA_ID_DESCRICAO)
const saida = z.object({}).passthrough().describe('Resposta da operação do ERP, como na API v1.')

function ferramenta(op: OperacaoErp): ToolDefinition {
  const params = op.parametros?.().shape ?? {}
  const c = op.corpo?.()
  // O formato do corpo (sem os refinamentos, que a rota confere de qualquer forma).
  const corpo = c ? base(c) instanceof z.ZodObject ? base(c) as z.AnyZodObject : undefined : undefined
  if (c && !corpo) throw new Error(`${op.id}: o corpo da ferramenta precisa ser um objeto`)
  const escrita = op.escopo === 'escrita'
  const campos = { ...params, ...(corpo?.shape ?? {}) }
  // Consultas: os campos direto. Gravações: o fluxo das ações do ERP (chave_operacao + dados geram a prévia;
  // rascunho_id executa depois da confirmação).
  const schema = documentarTudo(escrita
    ? z.object({ empresa_id: empresa,
        chave_operacao: z.string().uuid().optional().describe('UUID novo para cada pedido, obrigatório na prévia; reenviar o mesmo pedido preserva a chave e não grava duas vezes.'),
        dados: z.object(campos).strict().optional().describe('Os dados da operação, obrigatórios na prévia.'),
        rascunho_id: z.string().uuid().optional().describe('Somente depois da confirmação explícita da pessoa: o rascunho_id da prévia, sem repetir os dados.'),
        somente_previa: z.boolean().optional().describe('true para mostrar a prévia mesmo quando as configurações da pessoa permitem gravar direto.') }).strict()
    : z.object({ empresa_id: empresa, ...campos }).strict())
  const separar = (entrada: Record<string, unknown>) => {
    const caminho: Record<string, string> = {}, query = new URLSearchParams(), dados: Record<string, unknown> = {}
    const noCaminho = new Set([...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1]))
    for (const [k, v] of Object.entries(entrada)) {
      if (v === undefined) continue
      if (noCaminho.has(k)) caminho[k] = String(v)
      else if (k in params) query.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      else dados[k] = v
    }
    return { caminho, query, corpo: corpo ? dados : undefined }
  }
  return {
    name: op.ferramenta!.nome, title: op.titulo, write: escrita, output: saida, capabilities: op.capacidade ? [op.capacidade] : [],
    description: `${op.descricao}${escrita ? ' ' + DUAS_ETAPAS_DESCRICAO : ''} (API: ${op.metodo} /api/erp/v1${op.caminho})`,
    schema,
    execute: async (_q, companyId, input, ctx) => {
      if (!ctx.principal) throw new ErpDomainError('AUTH_REQUIRED', 'Conexão sem pessoa identificada.', 401)
      const dono = [String(companyId), String(ctx.principal.userId), op.ferramenta!.nome]
      let entrada: Record<string, unknown> = {}, chave: string | undefined, semPrevia = false
      if (escrita) {
        if (input.rascunho_id) {
          const [r] = await doServidor(db => db.query<{ dados: Record<string, unknown>; chave_operacao: string }>(`UPDATE chaves.rascunhos SET usado_em = now()
            WHERE id = $1 AND empresa = $2 AND usuario = $3 AND ferramenta = $4 AND usado_em IS NULL AND criado_em > now() - interval '30 minutes' RETURNING dados, chave_operacao`, [input.rascunho_id, ...dono]))
          if (!r) throw new ErpDomainError('DRAFT_EXPIRED', 'Rascunho não encontrado, já usado ou com mais de 30 minutos. Prepare uma nova prévia com uma nova chave_operacao.', 409)
          entrada = r.dados; chave = r.chave_operacao
        } else {
          if (!input.chave_operacao || !input.dados) throw new ErpDomainError('VALIDATION_ERROR', 'Na prévia, envie chave_operacao (UUID) e dados.', 422)
          // Configurações › IA e chat: quem escolheu assim grava direto; a chave_operacao segue como Idempotency-Key.
          const direto = !input.somente_previa && !(await gravacaoPrecisaPrevia(companyId, ctx.principal.userId, op.ferramenta!.nome))
          if (!direto) await ensaiar(op.ferramenta!.nome, companyId, ctx.principal.userId, input.dados as Record<string, unknown>)
          const [r] = await doServidor(db => db.query<{ id: string }>(`INSERT INTO chaves.rascunhos (empresa, usuario, ferramenta, chave_operacao, dados${direto ? ', usado_em' : ''}) VALUES ($1, $2, $3, $4, $5::jsonb${direto ? ', now()' : ''}) RETURNING id`,
            [...dono, input.chave_operacao, JSON.stringify(input.dados)]))
          if (Math.random() < 0.05) await doServidor(db => db.query("DELETE FROM chaves.rascunhos WHERE criado_em < now() - interval '2 days'")).catch(() => undefined)
          if (direto) { entrada = input.dados as Record<string, unknown>; chave = String(input.chave_operacao); semPrevia = true }
          else return { status: 'preview', operacao: op.titulo, resumo: `${op.titulo}: ${op.descricao}`, dados: input.dados, rascunho_id: r.id, expira_em_minutos: 30,
            confirmar: { tool: op.ferramenta!.nome, argumentos: { empresa_id: companyId, rascunho_id: r.id } } }
        }
      } else { const { empresa_id: _e, ...resto } = input; entrada = resto }
      const sessao = await sessaoErpDaPessoa(ctx.principal.clerkUserId, { empresaId: companyId })
      if (!sessao) throw new ErpDomainError('ACCESS_DENIED', 'Sem acesso ao ERP desta empresa.', 403)
      const r = await executarOperacaoErp(op, sessao, { ...separar(entrada), cabecalhos: new Headers(chave ? { 'idempotency-key': chave } : {}), origem: ctx.origin })
      const json = await r.json().catch(() => ({})) as { error?: { code?: string; message?: string; details?: unknown }; record?: { id?: unknown }; id?: unknown } & Record<string, unknown>
      if (!r.ok) throw new ErpDomainError(json.error?.code ?? 'VALIDATION_ERROR', json.error?.message ?? 'Não foi possível concluir no ERP.', r.status, json.error?.details)
      if (!escrita) return json
      const registro = json.record?.id ?? json.id
      return { status: 'saved', operacao: op.titulo, ...(semPrevia ? { etapa: 'executado', sem_previa: true, dados: entrada } : {}), ...(registro !== undefined ? { registro_id: String(registro) } : {}), ...(r.headers.get('idempotent-replayed') ? { repetido: true } : {}), resultado: json }
    },
    requiredCapabilities: () => (op.capacidade ? [op.capacidade] : []) as ErpCapability[],
  }
}

export const ferramentasDaApi: ToolDefinition[] = OPERACOES_ERP.filter(o => o.ferramenta?.nova).map(ferramenta)
