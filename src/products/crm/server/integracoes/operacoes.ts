// Operações do CRM de integrações (ERP e webhooks de saída). Formato e ajudantes em ../api/operacao.ts; a lista completa em ../api/operacoes.ts.
import { z } from 'zod'
import { InboxError } from '../core/db'
import { ponteErpPadrao } from './erp'
import { criarWebhook, EVENTOS_CRM, testarWebhook } from './webhooksSaida'
import { type OperacaoCrm, op, uuid, limite, comoPessoa, escrevendo, naoAchou, invalido, num, semVazios, limparDocumento, montarUpdate, precisaContato } from '../api/operacao'

// ---------------------------------------------------------------- ERP

export const OPERACOES_ERP: OperacaoCrm[] = [
  op({ id: 'erp.itens', ferramenta: 'crm_produtos_do_erp', grupo: 'ERP', titulo: 'Buscar produtos e serviços do ERP', metodo: 'GET', caminho: '/erp/itens', escopo: 'leitura',
    descricao: 'Produtos e serviços ativos do ERP pelo nome ou código, com o preço do cadastro: para pôr no negócio (produto_erp_id ou servico_erp_id) e depois gerar o orçamento.',
    entrada: () => z.object({ busca: z.string().trim().min(1).max(80).describe('Parte do nome ou do código.') }).strict(),
    executar: async x => {
      const ponte = x.d.erp ?? ponteErpPadrao
      if (!ponte.buscarItens) return { itens: [] }
      return { itens: await ponte.buscarItens(x.p, x.e.busca) }
    } }),

  op({ id: 'erp.contato', ferramenta: 'crm_contato_no_erp', grupo: 'ERP', titulo: 'Ligar contato ao cliente do ERP', metodo: 'POST', caminho: '/contatos/{id}/erp', escopo: 'escrita',
    descricao: 'Liga o contato a um cliente do ERP: a um existente (cliente_erp_id) ou cadastrando um novo com CPF/CNPJ. Depois os negócios dele podem virar orçamento ou venda no ERP.',
    entrada: () => z.object({ id: uuid('Contato.'), cliente_erp_id: z.number().int().positive().optional().describe('Cliente que já existe no ERP.'),
      cpf_cnpj: z.string().max(20).optional().describe('CPF ou CNPJ, para cadastrar no ERP.') }).strict(),
    executar: async x => {
      const ponte = x.d.erp ?? ponteErpPadrao
      const k = await escrevendo(x, q => precisaContato(q, x.p.orgId, x.e.id))
      let clienteId = x.e.cliente_erp_id
      if (clienteId) { if (!(await ponte.lerCliente(x.p, clienteId))) throw new InboxError('NOT_FOUND', 'Cliente não encontrado no ERP.', 404) }
      else {
        if (k.erp_cliente_id) return { contato_id: k.id, cliente_erp_id: Number(k.erp_cliente_id), ja_ligado: true }
        const doc = limparDocumento(x.e.cpf_cnpj ?? null)
        if (!doc) throw invalido('Informe o CPF/CNPJ para cadastrar no ERP, ou o cliente_erp_id de um cliente que já existe.')
        clienteId = (await ponte.criarCliente(x.p, { nome: k.name, tipo: doc.length === 14 ? 'PJ' : 'PF', documento: doc, email: k.email, telefone: k.phone }, `crm-contato-${k.id}`)).id
      }
      await escrevendo(x, q => q('UPDATE crm.contacts SET erp_cliente_id = $2 WHERE id = $1', [k.id, clienteId]))
      return { contato_id: k.id, cliente_erp_id: clienteId, link_erp: `${x.origem}/erp/cadastros/clientes?id=${clienteId}` }
    } }),

  op({ id: 'erp.empresa', ferramenta: 'crm_empresa_no_erp', grupo: 'ERP', titulo: 'Ligar empresa ao cliente do ERP', metodo: 'POST', caminho: '/empresas/{id}/erp', escopo: 'escrita',
    descricao: 'Liga a empresa a um cliente do ERP (existente, pelo cliente_erp_id) ou cadastra a empresa no ERP com o CNPJ dela.',
    entrada: () => z.object({ id: uuid('Empresa.'), cliente_erp_id: z.number().int().positive().optional().describe('Cliente que já existe no ERP.') }).strict(),
    executar: async x => {
      const ponte = x.d.erp ?? ponteErpPadrao
      const [c] = await comoPessoa(x, q => q<{ id: string; name: string; document: string | null; email: string | null; phone: string | null; erp_cliente_id: string | null }>(
        'SELECT id, name, document, email, phone, erp_cliente_id::text FROM crm.companies WHERE id = $1 AND workspace_id = $2', [x.e.id, x.p.orgId]))
      if (!c) throw naoAchou('Empresa')
      let clienteId = x.e.cliente_erp_id
      if (clienteId) { if (!(await ponte.lerCliente(x.p, clienteId))) throw new InboxError('NOT_FOUND', 'Cliente não encontrado no ERP.', 404) }
      else {
        if (c.erp_cliente_id) return { empresa_id: c.id, cliente_erp_id: Number(c.erp_cliente_id), ja_ligada: true }
        if (!c.document) throw invalido('Cadastre o CNPJ/CPF da empresa antes (crm_alterar_empresa), ou informe o cliente_erp_id.')
        clienteId = (await ponte.criarCliente(x.p, { nome: c.name, tipo: c.document.length === 14 ? 'PJ' : 'PF', documento: c.document, email: c.email, telefone: c.phone }, `crm-empresa-${c.id}`)).id
      }
      await escrevendo(x, q => q('UPDATE crm.companies SET erp_cliente_id = $2 WHERE id = $1', [c.id, clienteId]))
      return { empresa_id: c.id, cliente_erp_id: clienteId }
    } }),

  op({ id: 'erp.negocio', ferramenta: 'crm_negocio_no_erp', grupo: 'ERP', titulo: 'Gerar orçamento ou venda no ERP', metodo: 'POST', caminho: '/negocios/{id}/erp', escopo: 'escrita',
    descricao: 'Cria no ERP um orçamento ou uma venda (rascunho) com os produtos do negócio, para o cliente do ERP da empresa ou do contato. Os itens precisam ter o produto/serviço do ERP.',
    entrada: () => z.object({ id: uuid('Negócio.'), tipo: z.enum(['orcamento', 'venda']).default('orcamento').describe('O que criar no ERP.') }).strict(),
    impacto: e => `Criar ${e.tipo === 'venda' ? 'uma venda' : 'um orçamento'} no ERP com os produtos do negócio.`,
    executar: async x => {
      const ponte = x.d.erp ?? ponteErpPadrao
      const dados = await escrevendo(x, async q => {
        const [d] = await q<{ id: string; title: string; erp_venda_id: string | null; erp_tipo: string | null; co: string | null; k: string | null; notes: string | null }>(`SELECT d.id, d.title, d.erp_venda_id::text, d.erp_tipo,
            co.erp_cliente_id::text AS co, k.erp_cliente_id::text AS k, d.notes FROM crm.deals d LEFT JOIN crm.companies co ON co.id = d.company_id LEFT JOIN crm.contacts k ON k.id = d.contact_id
          WHERE d.id = $1 AND d.workspace_id = $2`, [x.e.id, x.p.orgId])
        if (!d) throw naoAchou('Negócio')
        const itens = await q<{ name: string; quantity: string; unit_price: string; discount: string; erp_produto_id: string | null; erp_servico_id: string | null }>(
          'SELECT name, quantity::text, unit_price::text, discount::text, erp_produto_id::text, erp_servico_id::text FROM crm.deal_items WHERE deal_id = $1 ORDER BY position', [d.id])
        return { d, itens }
      })
      const { d, itens } = dados
      if (d.erp_venda_id) throw new InboxError('ALREADY', `Este negócio já gerou ${d.erp_tipo === 'venda' ? 'a venda' : 'o orçamento'} ${d.erp_venda_id} no ERP.`, 409)
      const cliente = Number(d.co ?? d.k)
      if (!cliente) throw invalido('Ligue a empresa ou o contato do negócio a um cliente do ERP antes (crm_empresa_no_erp ou crm_contato_no_erp).')
      if (!itens.length) throw invalido('Adicione os produtos do negócio (crm_produtos_do_negocio) com o produto do ERP de cada um.')
      const sem = itens.filter(i => !i.erp_produto_id && !i.erp_servico_id)
      if (sem.length) throw invalido(`Estes itens não têm produto/serviço do ERP: ${sem.map(i => i.name).join(', ')}.`)
      const venda = await ponte.criarVenda(x.p, { cliente_id: cliente, tipo: x.e.tipo, observacoes: `Negócio do CRM: ${d.title}`.slice(0, 500),
        itens: itens.map(i => semVazios({ produto_id: num(i.erp_produto_id), servico_id: num(i.erp_servico_id), quantidade: Number(i.quantity), valor_unitario: Number(i.unit_price),
          desconto_percentual: Number(i.discount) || undefined })) as never }, `crm-negocio-${d.id}-${x.e.tipo}`)
      await x.d.db.service('UPDATE crm.deals SET erp_venda_id = $2, erp_tipo = $3 WHERE id = $1 AND workspace_id = $4', [d.id, venda.id, x.e.tipo, x.p.orgId])
      return { negocio_id: d.id, tipo: x.e.tipo, erp_id: venda.id, link_erp: `${x.origem}/erp/vendas/${x.e.tipo === 'venda' ? 'pedidos' : 'orcamentos'}?id=${venda.id}` }
    } }),
]
// O ERP grava erp_venda_id/erp_tipo pelo servidor do CRM (a pessoa não tem essas colunas na permissão do navegador).

// ---------------------------------------------------------------- webhooks de saída

export const OPERACOES_WEBHOOKS: OperacaoCrm[] = [
  op({ id: 'webhooks.listar', grupo: 'Webhooks', titulo: 'Webhooks', metodo: 'GET', caminho: '/webhooks', escopo: 'leitura',
    descricao: `Os endereços que recebem os eventos do CRM, com a última entrega. Eventos: ${EVENTOS_CRM.join(', ')}.`, entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ webhooks: (await q<{ id: string; url: string; events: string[]; active: boolean; last_status: number | null; last_error: string | null; last_at: string | null }>(
      'SELECT id, url, events, active, last_status, last_error, last_at FROM crm.webhooks WHERE workspace_id = $1 ORDER BY created_at', [x.p.orgId])).map(w => semVazios({ id: w.id, url: w.url, eventos: w.events, ativo: w.active,
      ultima_entrega: w.last_at ? semVazios({ em: w.last_at, status: w.last_status, erro: w.last_error }) : undefined })), eventos_disponiveis: EVENTOS_CRM })) }),

  op({ id: 'webhooks.criar', grupo: 'Webhooks', titulo: 'Criar webhook', metodo: 'POST', caminho: '/webhooks', escopo: 'escrita',
    descricao: 'Cadastra um endereço https que recebe os eventos escolhidos (POST JSON {evento, empresa_id, em, dados}), assinados no cabeçalho X-Otto-Assinatura (t=<segundos>,v1=<HMAC-SHA256 de "t.corpo" com o segredo>). O segredo aparece só nesta resposta.',
    entrada: () => z.object({ url: z.string().url().max(500).describe('Endereço https.'), eventos: z.array(z.enum(EVENTOS_CRM)).min(1).max(20).describe('Eventos.') }).strict(),
    executar: async x => { await escrevendo(x, async () => undefined); return criarWebhook(x.d.db.service, x.p.orgId, x.e.url, x.e.eventos, x.p.userId) } }),

  op({ id: 'webhooks.alterar', grupo: 'Webhooks', titulo: 'Alterar webhook', metodo: 'PATCH', caminho: '/webhooks/{id}', escopo: 'escrita', descricao: 'Troca o endereço ou os eventos, ou pausa/ativa.',
    entrada: () => z.object({ id: uuid('Webhook.'), url: z.string().url().max(500).optional().describe('Endereço https.'), eventos: z.array(z.enum(EVENTOS_CRM)).min(1).max(20).optional().describe('Eventos.'),
      ativo: z.boolean().optional().describe('Pausar (false) ou ativar.') }).strict(),
    executar: x => escrevendo(x, async q => {
      if (x.e.url && !x.e.url.startsWith('https://')) throw invalido('Use um endereço https://.')
      const { sets, vals } = montarUpdate([['url', x.e.url], ['events', x.e.eventos], ['active', x.e.ativo]])
      if (!sets.length) throw invalido('Nada para alterar.')
      const r = await q(`UPDATE crm.webhooks SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, [x.e.id, ...vals])
      if (!r.length) throw naoAchou('Webhook')
      return { webhook_id: x.e.id, alterado: true }
    }) }),

  op({ id: 'webhooks.excluir', grupo: 'Webhooks', titulo: 'Excluir webhook', metodo: 'DELETE', caminho: '/webhooks/{id}', escopo: 'escrita', descricao: 'Apaga o webhook e a fila dele.',
    entrada: () => z.object({ id: uuid('Webhook.') }).strict(),
    executar: x => escrevendo(x, async q => { const r = await q('DELETE FROM crm.webhooks WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId]); if (!r.length) throw naoAchou('Webhook'); return { webhook_id: x.e.id, excluido: true } }) }),

  op({ id: 'webhooks.entregas', grupo: 'Webhooks', titulo: 'Entregas do webhook', metodo: 'GET', caminho: '/webhooks/{id}/entregas', escopo: 'leitura', descricao: 'As últimas entregas: evento, situação, tentativas e erro.',
    entrada: () => z.object({ id: uuid('Webhook.'), limite: limite(200, 50) }).strict(),
    executar: async x => {
      await comoPessoa(x, async q => { const [w] = await q('SELECT 1 FROM crm.webhooks WHERE id = $1 AND workspace_id = $2', [x.e.id, x.p.orgId]); if (!w) throw naoAchou('Webhook') })
      const rows = await x.d.db.service<{ id: string; event: string; status: string; attempts: number; last_error: string | null; created_at: string; delivered_at: string | null; next_at: string }>(
        'SELECT id::text, event, status, attempts, last_error, created_at, delivered_at, next_at FROM crm_private.outbox WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT $2', [x.e.id, x.e.limite])
      return { entregas: rows.map(r => semVazios({ id: r.id, evento: r.event, situacao: r.status, tentativas: r.attempts, erro: r.last_error, criada_em: r.created_at, entregue_em: r.delivered_at,
        proxima_tentativa: r.status === 'pendente' ? r.next_at : undefined })) }
    } }),

  op({ id: 'webhooks.testar', grupo: 'Webhooks', titulo: 'Testar webhook', metodo: 'POST', caminho: '/webhooks/{id}/testar', escopo: 'escrita', externo: true,
    descricao: 'Manda agora um evento "teste" para o endereço e diz o que ele respondeu.', entrada: () => z.object({ id: uuid('Webhook.') }).strict(),
    executar: async x => { await escrevendo(x, async () => undefined); return testarWebhook(x.d.db.service, x.p.orgId, x.e.id, x.d.send) } }),
]
