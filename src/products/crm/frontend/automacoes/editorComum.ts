// Tipos e constantes comuns do editor de jornadas (blocos, formulários e gatilhos).
import { type FlowNode, type Graph, type NodeType, type TriggerKind } from '../../shared/fluxos'
import { type Channel, type Tag } from '@/products/crm/frontend/data'

export type FlowRow = { id: string; name: string; status: 'rascunho' | 'ativo' | 'pausado'; draft: Graph; graph: Graph | null; version: number }
export type Trigger = { id: string; kind: TriggerKind; channel_id: string | null; config: Record<string, unknown>; active: boolean }
export type Stats = Record<string, { entrou: number; erro: number; enviou: number; ignorado: number; clicou: Record<string, number> }>
export type Ctx = { tags: Tag[]; flows: { id: string; name: string }[]; pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[]
  emails: { id: string; name: string; subject: string }[]; waTemplates: { id: string; channel_id: string; name: string; status: string }[]; channels: Channel[]
  segments: { id: string; name: string }[]; forms: { id: string; name: string }[] }
export type BlockData = { node: FlowNode; isStart: boolean; stats?: Stats[string]; tagName: (id: string) => string; names: (id: string) => string }

export const COLOR: Record<NodeType, string> = {
  mensagem: '#2563eb', pergunta: '#7c3aed', condicao: '#d97706', etiqueta: '#db2777', campo: '#0891b2', prioridade: '#dc2626', esperar: '#64748b',
  humano: '#16a34a', webhook: '#475569', ir_para: '#0f766e', ia: '#9333ea', negocio: '#b45309',
  email: '#0369a1', sms: '#0d9488', whatsapp: '#15803d', ab: '#c2410c', esperar_ate: '#475569',
}
/** Blocos de conversa (só no chat) e de marketing (fora da conversa), para o menu "+ Bloco". */
export const GRUPOS: { titulo: string; tipos: NodeType[] }[] = [
  { titulo: 'Marketing', tipos: ['email', 'sms', 'whatsapp', 'ab', 'esperar', 'esperar_ate'] },
  { titulo: 'Contato e CRM', tipos: ['condicao', 'etiqueta', 'campo', 'prioridade', 'negocio', 'webhook', 'ir_para'] },
  { titulo: 'Conversa (chat)', tipos: ['mensagem', 'pergunta', 'humano', 'ia'] },
]
export const newId = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
export const input = 'mt-1 w-full rounded-lg border border-[#e2e2e2] px-2.5 py-1.5 text-[13px] text-[#111]'
