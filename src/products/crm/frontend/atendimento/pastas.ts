// Pastas pessoais da caixa de entrada, direto no Supabase: as regras de acesso do banco deixam cada pessoa ver e mexer
// só nas próprias pastas (crm.folders e crm.folder_conversations), dentro da empresa da sessão.
import { deniedMessage, supabase, type Folder } from '../data'

export async function carregarPastas(orgId: string): Promise<Folder[]> {
  const r = await supabase().from('folders').select('id, name, color, position').eq('workspace_id', orgId).order('position').order('created_at')
  return (r.data ?? []) as Folder[]
}

export async function criarPasta(orgId: string, nome: string, cor: string, posicao: number) {
  const r = await supabase().from('folders').insert({ workspace_id: orgId, name: nome.trim().slice(0, 60), color: cor, position: posicao }).select('id, name, color, position').single()
  if (r.error) throw new Error(deniedMessage(r.error, 'Não foi possível criar a pasta.'))
  return r.data as Folder
}

export async function alterarPasta(id: string, mudanca: Partial<Pick<Folder, 'name' | 'color' | 'position'>>) {
  const r = await supabase().from('folders').update(mudanca).eq('id', id)
  if (r.error) throw new Error(deniedMessage(r.error, 'Não foi possível mudar a pasta.'))
}

/** Exclui a pasta; as conversas continuam onde estavam, só saem dela. */
export async function excluirPasta(id: string) {
  const r = await supabase().from('folders').delete().eq('id', id)
  if (r.error) throw new Error(deniedMessage(r.error, 'Não foi possível excluir a pasta.'))
}

/** Põe a conversa na pasta ou tira dela. */
export async function marcarPasta(orgId: string, pasta: string, conversa: string, dentro: boolean) {
  const r = dentro
    ? await supabase().from('folder_conversations').upsert({ workspace_id: orgId, folder_id: pasta, conversation_id: conversa }, { onConflict: 'folder_id,conversation_id', ignoreDuplicates: true })
    : await supabase().from('folder_conversations').delete().eq('folder_id', pasta).eq('conversation_id', conversa)
  if (r.error) throw new Error(deniedMessage(r.error, 'Não foi possível mudar a pasta da conversa.'))
}

/** As pastas (da pessoa) de cada conversa. */
export async function pastasDasConversas(orgId: string, conversas: string[]) {
  const porConversa = new Map<string, string[]>()
  if (!conversas.length) return porConversa
  const r = await supabase().from('folder_conversations').select('conversation_id, folder_id').eq('workspace_id', orgId).in('conversation_id', conversas)
  for (const x of (r.data ?? []) as { conversation_id: string; folder_id: string }[]) porConversa.set(x.conversation_id, [...(porConversa.get(x.conversation_id) ?? []), x.folder_id])
  return porConversa
}
