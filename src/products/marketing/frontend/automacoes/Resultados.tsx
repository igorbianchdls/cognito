'use client'
// Resultados das automações: envios e o que aconteceu depois (aberturas, cliques, devoluções, descadastros), por canal,
// jornada, campanha (com o teste A/B) e dia, os motivos de quem ficou de fora e as vendas de quem recebeu.
import { useState } from 'react'
import { Card, Notice } from '@/products/analytics/frontend/ui'
import { brl, num, pct, useApi } from './api'

type Linha = Record<string, string | number | null>
type Dados = { totais: Record<string, number>; por_canal: Linha[]; por_jornada: Linha[]; por_campanha: Linha[]; por_dia: { dia: string; enviados: number; cliques: number }[]
  motivos: { motivo: string; n: number }[]; vendas: { integracoes: { vendas: number; valor: number }; erp: { vendas: number; valor: number }; total: number } }
const CANAL: Record<string, string> = { email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp', instagram: 'Instagram' }

function Kpi({ rotulo, valor, sub }: { rotulo: string; valor: string; sub?: string }) {
  return <div className="rounded-xl border border-[#ececef] bg-white p-3"><p className="text-[12px] text-[#777]">{rotulo}</p><p className="mt-0.5 text-[22px] font-semibold tabular-nums text-[#111]">{valor}</p>{sub ? <p className="text-[12px] text-[#888]">{sub}</p> : null}</div>
}

function Tabela({ cab, linhas, vazio }: { cab: string[]; linhas: (string | number)[][]; vazio: string }) {
  if (!linhas.length) return <p className="text-[13px] text-[#777]">{vazio}</p>
  return (
    <div className="overflow-x-auto"><table className="w-full text-left text-[13px]">
      <thead className="text-[12px] text-[#888]"><tr>{cab.map((c, i) => <th key={c} className={`py-1.5 pr-3 font-medium ${i ? 'text-right' : ''}`}>{c}</th>)}</tr></thead>
      <tbody>{linhas.map((l, i) => <tr key={i} className="border-t border-[#f2f2f4]">{l.map((v, j) => <td key={j} className={`py-1.5 pr-3 ${j ? 'text-right tabular-nums' : ''}`}>{v}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

export function Resultados({ canal }: { canal?: 'email' | 'sms' | 'whatsapp' | 'instagram' }) {
  const [dias, setDias] = useState(30)
  const { dados, erro } = useApi<Dados>(`/api/marketing/automacoes/resultados?dias=${dias}${canal ? `&canal=${canal}` : ''}`)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  const t = dados.totais, max = Math.max(1, ...dados.por_dia.map(d => d.enviados))
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-2 text-[13px]"><span className="text-[#777]">Período</span>
        <select value={dias} onChange={e => setDias(Number(e.target.value))} aria-label="Período" className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2">{[7, 30, 90].map(d => <option key={d} value={d}>Últimos {d} dias</option>)}</select>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <Kpi rotulo="Enviados" valor={num(t.enviados)} sub={`${num(t.ignorados)} fora (regras) · ${num(t.falhas)} falhas`} />
        {canal === 'sms' ? null : <Kpi rotulo={canal === 'whatsapp' ? 'Lidos' : 'Aberturas'} valor={num(canal === 'whatsapp' ? t.lidos : t.aberturas)} sub={pct(canal === 'whatsapp' ? t.lidos : t.aberturas, t.enviados)} />}
        <Kpi rotulo="Cliques" valor={num(t.cliques)} sub={pct(t.cliques, t.enviados)} />
        {!canal || canal === 'email' ? <Kpi rotulo="Devolvidos" valor={num(t.devolvidos)} sub={`${num(t.reclamacoes)} reclamação(ões)`} /> : <Kpi rotulo="Entregues" valor={num(t.entregues)} sub={pct(t.entregues, t.enviados)} />}
        <Kpi rotulo="Descadastros" valor={num(t.descadastros)} sub={pct(t.descadastros, t.enviados)} />
        <Kpi rotulo="Vendas de quem recebeu" valor={brl(dados.vendas.total)} sub={`${num(dados.vendas.erp.vendas + dados.vendas.integracoes.vendas)} venda(s) em até 7 dias`} />
      </div>
      <Card title="Envios por dia">
        {!dados.por_dia.length ? <p className="text-[13px] text-[#777]">Nada enviado no período.</p> : (
          <div className="flex h-32 items-end gap-1" role="img" aria-label="Envios por dia">
            {dados.por_dia.map(d => <div key={d.dia} title={`${d.dia}: ${d.enviados} enviados, ${d.cliques} cliques`} className="min-w-[4px] flex-1 rounded-t bg-[#2563eb]" style={{ height: `${Math.max(3, (100 * d.enviados) / max)}%` }} />)}
          </div>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {!canal ? <Card title="Por canal"><Tabela cab={['Canal', 'Enviados', 'Aberturas', 'Cliques']} vazio="Sem envios." linhas={dados.por_canal.map(l => [CANAL[String(l.canal)] ?? String(l.canal), num(Number(l.enviados)), num(Number(l.aberturas)), num(Number(l.cliques))])} /></Card> : null}
        <Card title="Por jornada"><Tabela cab={['Jornada', 'Enviados', 'Aberturas', 'Cliques', 'Fora']} vazio="Nenhuma jornada enviou no período." linhas={dados.por_jornada.map(l => [String(l.nome), num(Number(l.enviados)), num(Number(l.aberturas)), num(Number(l.cliques)), num(Number(l.ignorados))])} /></Card>
        <Card title="Por campanha"><Tabela cab={['Campanha', 'Enviados', 'Aberturas', 'Cliques', 'A/B (aberturas)']} vazio="Nenhuma campanha no período." linhas={dados.por_campanha.map(l => [String(l.nome), num(Number(l.enviados)), num(Number(l.aberturas)), num(Number(l.cliques)),
          Number(l.enviados_b) ? `A ${pct(Number(l.aberturas_a), Number(l.enviados_a))} · B ${pct(Number(l.aberturas_b), Number(l.enviados_b))}` : '—'])} /></Card>
        <Card title="Quem ficou de fora e por quê"><Tabela cab={['Motivo', 'Mensagens']} vazio="Ninguém ficou de fora." linhas={dados.motivos.map(m => [m.motivo, num(m.n)])} /></Card>
        <Card title="Vendas atribuídas"><Tabela cab={['Origem', 'Vendas', 'Valor']} vazio="" linhas={[['ERP', num(dados.vendas.erp.vendas), brl(dados.vendas.erp.valor)], ['Integrações de venda', num(dados.vendas.integracoes.vendas), brl(dados.vendas.integracoes.valor)]]} />
          <p className="mt-2 text-[12px] text-[#888]">Venda de um contato que recebeu mensagem {canal ? `de ${CANAL[canal]} ` : ''}até 7 dias antes.</p></Card>
      </div>
    </div>
  )
}
