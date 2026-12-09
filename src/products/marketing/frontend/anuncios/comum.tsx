'use client'
// Peças comuns das telas de Anúncios: estado da conexão (com o aviso do modo simulado), confirmação em duas etapas e formatos.
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { Notice, primario, secundario } from '@/products/analytics/frontend/ui'
import { useApi } from '@/products/automacoes/frontend/api'

export type Estado = {
  modo: 'simulado' | 'real'; modo_servidor: 'simulado' | 'real'; aguardando_meta: boolean; papel: { papel: string | null; editar: boolean; gerente: boolean }
  conexao: null | { status: 'pendente' | 'conectado' | 'erro'; modo: string; usuario: string | null; conta: { id: string; nome: string; moeda: string } | null; pagina: { id: string; nome: string } | null
    instagram: { id: string; nome: string } | null; pixel_id: string | null; conectado_em: string | null; sincronizado_em: string | null; erro: string | null
    opcoes?: { usuario?: string; contas?: { id: string; nome: string; moeda: string; ativa: boolean }[]; paginas?: { id: string; nome: string; instagram: { id: string; nome: string } | null }[]; pixels?: Record<string, { id: string; nome: string }[]> } }
  limite_diario?: number | null
}
export const useEstado = () => useApi<Estado>('/api/marketing/anuncios/estado')

export const OBJETIVOS = {
  leads: { nome: 'Gerar leads', desc: 'Formulário dentro do Facebook/Instagram; cada lead vira contato no CRM e entra numa jornada.' },
  trafego: { nome: 'Levar ao site', desc: 'Mais cliques para a loja, a página de vendas ou o link que você escolher.' },
  vendas: { nome: 'Vendas', desc: 'Otimiza para compras registradas pelo pixel e pelas vendas do ERP (API de Conversões).' },
  mensagens: { nome: 'Mensagens no WhatsApp', desc: 'Abre uma conversa no WhatsApp, que cai no atendimento do CRM.' },
  reconhecimento: { nome: 'Alcance', desc: 'Mostrar a marca para o maior número de pessoas do público.' },
  engajamento: { nome: 'Engajamento', desc: 'Curtidas, comentários e compartilhamentos.' },
} as const
export const STATUS: Record<string, { nome: string; cls: string }> = {
  ativa: { nome: 'Ativa', cls: 'bg-[#e8f7ee] text-[#166534]' }, pausada: { nome: 'Pausada', cls: 'bg-[#f3f3f3] text-[#555]' }, em_revisao: { nome: 'Em revisão na Meta', cls: 'bg-[#fff4e0] text-[#9a5b00]' },
  rejeitada: { nome: 'Rejeitada', cls: 'bg-[#fdf2f2] text-[#a12b2b]' }, concluida: { nome: 'Concluída', cls: 'bg-[#eef2ff] text-[#3730a3]' }, erro: { nome: 'Erro', cls: 'bg-[#fdf2f2] text-[#a12b2b]' },
}
export const brl = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
export const n0 = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR')
export const pc = (n: number | null | undefined) => (n == null ? '—' : `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`)

/** Aviso fixo enquanto a Meta não libera o app: nada é criado na Meta e nada é gasto. */
export function AvisoSimulado({ estado }: { estado: Estado | null }) {
  if (!estado || estado.modo !== 'simulado') return null
  return (
    <div role="note" className="mb-4 rounded-xl border border-[#f3e2b8] bg-[#fffaf0] px-4 py-3 text-[13px] text-[#7a5200]">
      <b>Aguardando liberação da Meta.</b> Tudo aqui funciona em modo simulado: contas, campanhas e números são de demonstração, nada é criado na Meta e nenhum centavo é gasto.
      Quando a Meta aprovar o app, o modo real é ligado no servidor e você conecta a conta de verdade.
    </div>
  )
}

/** Exige a conexão pronta; senão leva para Campanhas, onde a conexão é feita. */
export function ComConexao({ children }: { children: (e: Estado) => ReactNode }) {
  const { dados, erro } = useEstado()
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  if (dados.conexao?.status !== 'conectado') return <><AvisoSimulado estado={dados} /><Notice>Conecte a conta de anúncios da Meta em <Link href="/marketing/anuncios/campanhas" className="underline">Campanhas</Link> primeiro.</Notice></>
  return <><AvisoSimulado estado={dados} />{children(dados)}</>
}

/** Caixa de confirmação: mostra a prévia e só segue com o clique explícito. */
export function Confirmar({ titulo, linhas, aviso, botao, onConfirmar, onCancelar, ocupado }: { titulo: string; linhas: [string, ReactNode][]; aviso?: ReactNode; botao: string
  onConfirmar: () => void; onCancelar: () => void; ocupado?: boolean }) {
  const [ok, setOk] = useState(false)
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h2 className="text-[16px] font-semibold text-[#111]">{titulo}</h2>
        <dl className="mt-3 grid gap-1.5 text-[13px]">{linhas.map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b border-[#f2f2f4] pb-1.5"><dt className="text-[#777]">{k}</dt><dd className="text-right font-medium text-[#111]">{v}</dd></div>)}</dl>
        {aviso ? <div className="mt-3 rounded-lg bg-[#fafafa] p-3 text-[12.5px] text-[#555]">{aviso}</div> : null}
        <label className="mt-3 flex items-start gap-2 text-[13px] text-[#333]"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} className="mt-0.5" />Revisei os valores e quero continuar.</label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancelar} className={secundario}>Cancelar</button>
          <button type="button" disabled={!ok || ocupado} onClick={onConfirmar} className={primario}>{ocupado ? 'Enviando…' : botao}</button>
        </div>
      </div>
    </div>
  )
}
