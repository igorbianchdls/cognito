// Jornadas prontas: cada modelo cria a jornada em rascunho (com os blocos, as posições e o gatilho) e os modelos de e-mail
// que ela usa. Nada roda antes de a pessoa revisar e publicar.
import { requireWriter, type Db, type Person, type Query } from '@/products/crm/server/core/db'
import type { FlowNode, Graph } from '@/products/automacoes/shared/fluxos'
import { STARTER_TEMPLATES, type EmailBlock } from '../shared/email'
import { AutomacaoError } from './http'

type Modelo = { nome: string; descricao: string; canal: 'email' | 'sms' | 'whatsapp' | 'instagram' | 'chat'; gatilho: { kind: string; config: Record<string, unknown> } | null
  nos: (email: (nome: string) => Promise<string>) => Promise<FlowNode[]> }

const EXTRA_EMAILS: Record<string, { assunto: string; blocos: EmailBlock[] }> = {
  'Obrigado pela compra': { assunto: 'Obrigado pela compra, {{primeiro_nome}}!', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Obrigado pela compra!' },
    { id: 'b2', tipo: 'texto', texto: 'Esperamos que goste. Qualquer dúvida, é só responder este e-mail.' },
    { id: 'b3', tipo: 'botao', texto: 'Avaliar a compra', link: 'https://' }] },
  'Sentimos sua falta': { assunto: '{{primeiro_nome}}, faz tempo que você não aparece', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Sentimos sua falta' },
    { id: 'b2', tipo: 'texto', texto: 'Separamos novidades que combinam com você. Dá uma olhada!' },
    { id: 'b3', tipo: 'botao', texto: 'Ver novidades', link: 'https://' }] },
}

export const MODELOS_JORNADA: Record<string, Modelo> = {
  boas_vindas: { nome: 'Boas-vindas por e-mail', descricao: 'Contato novo recebe boas-vindas, espera 2 dias e recebe uma oferta.', canal: 'email', gatilho: { kind: 'cliente_novo', config: {} },
    nos: async email => [
      { id: 'n1', type: 'email', modelo: await email('Boas-vindas'), next: 'n2' },
      { id: 'n2', type: 'esperar', minutos: 2 * 1440, next: 'n3' },
      { id: 'n3', type: 'email', modelo: await email('Oferta'), next: null }] },
  aniversario: { nome: 'Aniversário', descricao: 'No dia do aniversário (campo "aniversario"), às 9h, um e-mail com presente.', canal: 'email', gatilho: { kind: 'data', config: { campo: 'aniversario', hora: '09:00' } },
    nos: async email => [{ id: 'n1', type: 'email', modelo: await email('Aniversário'), next: null }] },
  carrinho: { nome: 'Carrinho abandonado', descricao: 'Uma hora depois, e-mail lembrando; no dia seguinte, um SMS.', canal: 'email', gatilho: { kind: 'carrinho_abandonado', config: {} },
    nos: async email => [
      { id: 'n1', type: 'esperar', minutos: 60, next: 'n2' },
      { id: 'n2', type: 'email', modelo: await email('Carrinho abandonado'), next: 'n3' },
      { id: 'n3', type: 'esperar', minutos: 1440, next: 'n4' },
      { id: 'n4', type: 'sms', texto: '{{primeiro_nome}}, seus itens ainda estão no carrinho. Finalize quando quiser!', next: null }] },
  pos_compra: { nome: 'Pós-compra (ERP)', descricao: 'Venda confirmada no ERP: 3 dias depois, agradecimento e pedido de avaliação.', canal: 'email', gatilho: { kind: 'erp_compra', config: {} },
    nos: async email => [
      { id: 'n1', type: 'esperar', minutos: 3 * 1440, next: 'n2' },
      { id: 'n2', type: 'email', modelo: await email('Obrigado pela compra'), next: null }] },
  lead_anuncio: { nome: 'Lead de anúncio', descricao: 'Lead do formulário da Meta: boas-vindas na hora e teste A/B entre e-mail e SMS no dia seguinte.', canal: 'email', gatilho: { kind: 'lead_anuncio', config: {} },
    nos: async email => [
      { id: 'n1', type: 'email', modelo: await email('Boas-vindas'), next: 'n2' },
      { id: 'n2', type: 'esperar', minutos: 1440, next: 'n3' },
      { id: 'n3', type: 'ab', percentual: 50, a: 'n4', b: 'n5' },
      { id: 'n4', type: 'email', modelo: await email('Oferta'), next: null },
      { id: 'n5', type: 'sms', texto: '{{primeiro_nome}}, separamos uma oferta para você. Fale com a gente!', next: null }] },
  reengajamento: { nome: 'Reengajamento', descricao: 'Quem entrar no público escolhido recebe um "sentimos sua falta".', canal: 'email', gatilho: null,
    nos: async email => [{ id: 'n1', type: 'email', modelo: await email('Sentimos sua falta'), next: null }] },
  instagram_comentario: { nome: 'Comentou, recebe no Direct', descricao: 'Quem comentar "quero" no post recebe o link no Direct e uma resposta pública.', canal: 'instagram',
    gatilho: { kind: 'comentario', config: { palavras: ['quero', 'link', 'eu'], resposta_publica: 'Te mandei no Direct! 📩' } },
    nos: async () => [{ id: 'n1', type: 'mensagem', texto: 'Oi {{primeiro_nome}}! Aqui está o link que você pediu: https://', next: null }] },
  instagram_story: { nome: 'Respondeu o story', descricao: 'Quem responde ou menciona o story recebe uma mensagem com botões.', canal: 'instagram', gatilho: { kind: 'story', config: {} },
    nos: async () => [
      { id: 'n1', type: 'mensagem', texto: 'Que bom que você curtiu! 💜 Quer receber a novidade em primeira mão?', botoes: [{ id: 'a', label: 'Quero!', next: 'n2' }, { id: 'b', label: 'Agora não', next: null }] },
      { id: 'n2', type: 'pergunta', texto: 'Qual é o seu e-mail?', campo: 'email', validar: 'email', next: 'n3' },
      { id: 'n3', type: 'mensagem', texto: 'Prontinho, {{primeiro_nome}}! Você vai receber tudo por lá.', next: null }] },
  whatsapp_vip: { nome: 'Lista VIP no WhatsApp', descricao: 'Quem recebe a etiqueta escolhida ganha um modelo aprovado no WhatsApp.', canal: 'whatsapp', gatilho: null,
    nos: async () => [{ id: 'n1', type: 'whatsapp', canal: '', modelo: '', next: null }] },
}

async function emailTemplate(q: Query, ws: string, nome: string) {
  const [ja] = await q<{ id: string }>('SELECT id FROM crm.email_templates WHERE workspace_id = $1 AND name = $2 ORDER BY created_at LIMIT 1', [ws, nome])
  if (ja) return ja.id
  const base = STARTER_TEMPLATES.find(t => t.nome === nome)
  const t = base ? { assunto: base.assunto, blocos: base.blocos } : EXTRA_EMAILS[nome]
  const [r] = await q<{ id: string }>('INSERT INTO crm.email_templates (workspace_id, name, subject, blocks) VALUES ($1, $2, $3, $4) RETURNING id', [ws, nome, t.assunto, JSON.stringify(t.blocos)])
  return r.id
}

/** GET: a lista de modelos (para a tela). */
export const listaModelosJornada = () => Object.entries(MODELOS_JORNADA).map(([id, m]) => ({ id, nome: m.nome, descricao: m.descricao, canal: m.canal }))

/** POST /api/automacoes/jornadas/modelo { modelo }: cria a jornada em rascunho e devolve o id. */
export async function criarJornada(quem: Person, modeloId: string, db: Db) {
  const m = MODELOS_JORNADA[modeloId]
  if (!m && modeloId !== 'vazia') throw new AutomacaoError('Modelo de jornada desconhecido.')
  return db.asPerson(quem, async q => {
    await requireWriter(q, quem.orgId)
    const nos = m ? await m.nos(nome => emailTemplate(q, quem.orgId, nome)) : [{ id: 'n1', type: 'esperar', minutos: 60, next: null } as FlowNode]
    const positions = Object.fromEntries(nos.map((n, i) => [n.id, { x: 60 + i * 320, y: 80 + (i % 2) * 40 }]))
    const draft: Graph = { start: nos[0].id, nodes: nos, positions }
    const [f] = await q<{ id: string }>('INSERT INTO crm.flows (workspace_id, name, draft) VALUES ($1, $2, $3) RETURNING id', [quem.orgId, m?.nome ?? 'Nova jornada', draft])
    if (m?.gatilho) await q('INSERT INTO crm.triggers (workspace_id, flow_id, kind, config) VALUES ($1, $2, $3::crm.trigger_kind, $4)', [quem.orgId, f.id, m.gatilho.kind, m.gatilho.config])
    return { id: f.id }
  })
}
