// Lembrete de consulta pelo WhatsApp (parte do relógio de um minuto): um modelo aprovado do CRM, só para pacientes que
// aceitaram mensagens. O texto leva data, hora e o link de confirmação; nada sobre o motivo da consulta.
import { sendWhatsApp, type Template } from '@/products/crm/server/automacoes/disparos'
import type { Query } from '@/products/crm/server/core/db'
import { diaLocal, horaLocal } from '../../shared/regras'

type Linha = { id: string; empresa_id: number; workspace_id: string; empresa: string; inicio: Date; token: string; paciente_id: string; contato_id: string | null; nome: string; telefone: string; profissional: string; fuso: string; modelo_id: string }
export type EnviarModelo = typeof sendWhatsApp

export async function enviarLembretesClinica(servico: Query, o: { baseUrl?: string; enviar?: EnviarModelo; limite?: number } = {}) {
  // A linha é reservada antes do envio: dois relógios ao mesmo tempo não repetem a mensagem.
  const linhas = await servico<Linha>(`UPDATE clinica.agendamentos a SET lembrete_em = now(), lembrete_erro = NULL FROM (
      SELECT a.id, e.clerk_organization_id AS workspace_id, e.name AS empresa, p.id AS paciente_id, p.contato_id, coalesce(p.nome_social, p.nome) AS nome, p.telefone, pr.nome AS profissional, u.fuso, c.lembrete_modelo_id AS modelo_id
      FROM clinica.configuracoes c JOIN clinica.agendamentos a ON a.empresa_id = c.empresa_id AND a.status = 'agendado' AND a.lembrete_em IS NULL AND a.inicio > now() + interval '15 minutes' AND a.inicio <= now() + make_interval(hours => c.lembrete_horas)
        -- Marcado em cima da hora: a pessoa acabou de combinar, não precisa de lembrete.
        AND a.criado_em < now() - interval '1 hour'
      JOIN clinica.pacientes p ON p.empresa_id = a.empresa_id AND p.id = a.paciente_id AND p.aceita_mensagens AND p.telefone IS NOT NULL
      JOIN clinica.profissionais pr ON pr.empresa_id = a.empresa_id AND pr.id = a.profissional_id JOIN clinica.unidades u ON u.empresa_id = a.empresa_id AND u.id = a.unidade_id
      JOIN shared.empresas e ON e.id = a.empresa_id AND e.status = 'active' AND e.clerk_organization_id IS NOT NULL
      WHERE c.lembrete_ativo AND c.lembrete_modelo_id IS NOT NULL ORDER BY a.inicio LIMIT $1 FOR UPDATE OF a SKIP LOCKED) x
    WHERE a.id = x.id RETURNING a.id, a.empresa_id, a.inicio, a.token, x.workspace_id, x.empresa, x.paciente_id, x.contato_id, x.nome, x.telefone, x.profissional, x.fuso, x.modelo_id`, [o.limite ?? 50])
  let enviados = 0, falhas = 0
  const base = (o.baseUrl ?? 'https://ottogestao.com.br').replace(/\/+$/, '')
  for (const l of linhas) {
    try {
      const [t] = await servico<Template>(`SELECT * FROM crm.wa_templates WHERE id = $1 AND workspace_id = $2 AND status::text = 'aprovado'`, [l.modelo_id, l.workspace_id])
      if (!t) throw new Error('O modelo do lembrete não está aprovado.')
      const contato = await contatoDoCrm(servico, l)
      const [saiu] = await servico(`SELECT 1 FROM crm.optouts WHERE workspace_id = $1 AND contact_id = $2 AND kind::text = 'whatsapp'`, [l.workspace_id, contato.id])
      if (saiu) throw new Error('O paciente pediu para não receber mensagens.')
      const [a, m, d] = diaLocal(l.inicio, l.fuso).split('-')
      await (o.enviar ?? sendWhatsApp)({ service: servico }, { workspace_id: l.workspace_id, channel_id: t.channel_id }, t, { id: contato.id, name: l.nome, phone: l.telefone, email: null, source: 'clinica',
        fields: { consulta_data: `${d}/${m}/${a}`, consulta_hora: horaLocal(l.inicio, l.fuso), consulta_profissional: l.profissional, consulta_link: `${base}/agendar/c/${l.token}`, clinica: l.empresa } })
      enviados++
    } catch (e) {
      falhas++
      await servico('UPDATE clinica.agendamentos SET lembrete_erro = $2 WHERE id = $1', [l.id, (e as Error).message.slice(0, 300)])
    }
  }
  return { enviados, falhas }
}
/** O contato do CRM com este telefone (ou um novo), para a resposta do paciente cair na caixa de entrada. */
async function contatoDoCrm(servico: Query, l: Linha): Promise<{ id: string }> {
  if (l.contato_id) { const [c] = await servico<{ id: string }>('SELECT id FROM crm.contacts WHERE id = $1 AND workspace_id = $2', [l.contato_id, l.workspace_id]); if (c) return c }
  let [c] = await servico<{ id: string }>(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND regexp_replace(phone, '\\D', '', 'g') = ANY($2::text[]) ORDER BY created_at LIMIT 1`, [l.workspace_id, [l.telefone, l.telefone.replace(/^55/, '')]])
  if (!c) [c] = await servico<{ id: string }>(`INSERT INTO crm.contacts (workspace_id, name, phone, source) VALUES ($1, $2, $3, 'clinica') RETURNING id`, [l.workspace_id, l.nome.slice(0, 120), '+' + l.telefone])
  await servico('UPDATE clinica.pacientes SET contato_id = $2 WHERE id = $1', [l.paciente_id, c.id])
  return c
}
