'use client'

import type { ReactNode } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, MoreVertical, Search, SlidersHorizontal } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export function ErpWorkspaceHeader({
  section,
  title,
  primaryAction,
  secondaryAction,
  menuItems = [],
}: {
  section: string
  title: string
  primaryAction?: ReactNode
  secondaryAction?: ReactNode
  menuItems?: Array<{ label: string; onSelect: () => void }>
}) {
  // Como no Conta Azul: título em cima e os botões da tela numa linha logo abaixo (ação principal primeiro).
  return (
    <>
      <header className="erp-workspace-header">
        <div className="flex min-w-0 items-start gap-3">
          <div className="min-w-0">
            <p className="erp-workspace-eyebrow">{section}</p>
            <h1 className="erp-workspace-title">{title}</h1>
          </div>
        </div>
        {menuItems.length ? <div className="erp-workspace-header-actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Mais ações"><MoreVertical className="size-5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {menuItems.map((item) => <DropdownMenuItem key={item.label} onSelect={item.onSelect}>{item.label}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div> : null}
      </header>
      {primaryAction || secondaryAction ? <div className="erp-actions erp-actions-legacy">{primaryAction}{secondaryAction}</div> : null}
    </>
  )
}

export function ErpSearchToolbar({ query, onQueryChange, placeholder, resultLabel, children, endActions }: {
  query: string
  onQueryChange: (value: string) => void
  placeholder: string
  resultLabel: ReactNode
  children?: ReactNode
  endActions?: ReactNode
}) {
  // Mesmo visual da caixa de filtros das listas: "Pesquisar" com rótulo em cima, os campos da tela e a contagem à direita.
  return <div className="erp-filterbar">
    <div className="erp-filterbar-fields">
      <div className="erp-filterfield erp-filterfield-grow">
        <span className="erp-filterfield-label">Pesquisar</span>
        <div className="erp-search">
          <input aria-label={placeholder} value={query} placeholder={placeholder} onChange={event => onQueryChange(event.target.value)} />
          <span className="erp-search-icon"><Search className="size-4" /></span>
        </div>
      </div>
      {children ? <div className="erp-workspace-toolbar-controls">{children}</div> : null}
      <div className="erp-workspace-toolbar-end"><span className="erp-workspace-result-count">{resultLabel}</span>{endActions}</div>
    </div>
  </div>
}

export type ErpSummaryMetric = {
  label: string
  value: string
  tone?: 'default' | 'danger' | 'success'
}

export function ErpPeriodSummary({ title, description, metrics }: {
  title: string
  description: string
  metrics: ErpSummaryMetric[]
}) {
  return (
    <section className="erp-workspace-summary">
      <h2 className="erp-workspace-summary-title">{title}</h2>
      <p className="erp-workspace-summary-description">{description}</p>
      <div className="erp-workspace-metrics">
        {metrics.map((metric) => (
          <div key={metric.label} className="erp-workspace-metric">
            <p className="erp-workspace-metric-label">{metric.label}</p>
            <p className={cn(
              'erp-workspace-metric-value',
              metric.tone === 'danger' && 'erp-workspace-metric-danger',
              metric.tone === 'success' && 'erp-workspace-metric-success',
            )}>{metric.value}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

export type ErpKpiCard = {
  id: string
  label: string
  value: string
  count: number
  tone?: 'danger' | 'warning' | 'success' | 'info'
}

/**
 * Faixa de cartões que também filtram a tabela, colados lado a lado: em cima o nome com a quantidade entre parênteses,
 * embaixo o valor colorido (ou só a quantidade, nas listas sem dinheiro). O cartão escolhido ganha uma linha colorida em
 * cima. Clicar no escolhido volta para o último cartão (todos). Os números vêm do servidor e não mudam ao escolher.
 */
export function ErpKpiCards({ cards, activeId, onSelect, loading, countOnly }: {
  cards: ErpKpiCard[]
  activeId: string
  onSelect: (id: string) => void
  /** Mantido por compatibilidade; o nome já leva a quantidade. */
  noun?: [string, string]
  loading?: boolean
  /** Só quantidade: o número grande é a quantidade e o nome vai sem parênteses. */
  countOnly?: boolean
}) {
  const allId = cards[cards.length - 1]?.id
  return <div className="erp-kpis" role="group" aria-label="Filtrar pelos totais">
    {cards.map(card => {
      const active = card.id === activeId
      return <button key={card.id} type="button" aria-pressed={active}
        className={cn('erp-kpi', active && 'erp-kpi-on', `erp-kpi-${card.tone ?? 'default'}`)}
        onClick={() => onSelect(active && card.id !== allId ? allId : card.id)}>
        <span className="erp-kpi-label">{countOnly || loading ? card.label : `${card.label} (${card.count.toLocaleString('pt-BR')})`}</span>
        <span className="erp-kpi-value">{loading ? '—' : countOnly ? card.count.toLocaleString('pt-BR') : card.value}</span>
      </button>
    })}
  </div>
}

export function ErpPeriodControl({ month, onPrevious, onNext }: {
  month: Date
  onPrevious: () => void
  onNext: () => void
}) {
  const label = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(month)
  const normalizedLabel = label.charAt(0).toLocaleUpperCase('pt-BR') + label.slice(1)
  return (
    <div className="erp-workspace-period">
      <div className="flex items-center gap-2 px-3 text-[13px] text-[#292929]">
        <CalendarDays className="size-4 text-[#666]" /><span>{normalizedLabel}</span>
      </div>
      <Button type="button" variant="ghost" size="icon" className="size-8 rounded-none" onClick={onPrevious} aria-label="Mês anterior"><ChevronLeft className="size-4" /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-8 rounded-none" onClick={onNext} aria-label="Próximo mês"><ChevronRight className="size-4" /></Button>
    </div>
  )
}

export function ErpFilterButton({ active, onClick }: { active?: boolean; onClick?: () => void }) {
  return (
    <Button type="button" variant="outline" onClick={onClick} className={cn('erp-workspace-filter', active && 'erp-workspace-filter-active')}>
      <SlidersHorizontal className="size-4" />Mais filtros{active ? <span className="size-1.5 rounded-full bg-[#151515]" /> : null}
    </Button>
  )
}

/** `pill`: etiqueta larga e centralizada, para a coluna Situação das listas. */
export function ErpStatusBadge({ status, label: customLabel, tone, pill }: { status: string; label?: string; tone?: 'default' | 'success' | 'warning' | 'danger'; pill?: boolean }) {
  const normalized = status.toLocaleLowerCase('pt-BR')
  const label: Record<string, string> = {
    aberto: 'Em aberto', parcial: 'Pago parcial', vencido: 'Vencido',
    pago: 'Pago', cancelado: 'Cancelado', renegociado: 'Renegociado',
    previsao: 'Previsão',
    rascunho: 'Rascunho', confirmada: 'Confirmada', cancelada: 'Cancelada',
    em_andamento: 'Em andamento', enviada: 'Enviada', aprovado: 'Aprovado', recusado: 'Recusado', convertido: 'Convertido',
    pendente: 'Pendente', atendido: 'Atendido', emitida: 'Emitida', nao_aplicavel: 'Não aplicável',
    orcamento_pendente: 'Orçamento pendente', aprovada: 'Aprovada', em_execucao: 'Em execução', concluida: 'Concluída',
    ativo: 'Ativo', inativo: 'Inativo', pausado: 'Pausado', encerrado: 'Encerrado', bloqueada: 'Bloqueada',
    cotacao: 'Cotação', pedido_compra: 'Pedido de compra', pedido_recorrente: 'Pedido recorrente', compra: 'Compra',
    importada: 'Importada', recebida: 'Recebida', parcialmente_recebida: 'Recebida parcialmente',
    normal: 'Normal', repor: 'Repor', finalizado: 'Finalizado', finalizada: 'Finalizada', em_contagem: 'Em contagem',
    entrada: 'Entrada', saida: 'Saída', ajuste_entrada: 'Ajuste de entrada', ajuste_saida: 'Ajuste de saída', ajuste_custo: 'Ajuste de custo médio',
    credito: 'Crédito', debito: 'Débito', conciliada: 'Conciliada', ignorada: 'Ignorada',
  }
  return (
    <span className={cn(
      'erp-workspace-status inline-flex items-center rounded px-2 text-[12px] font-normal',
      pill && 'erp-status-pill',
      (tone ? tone === 'success' : ['pago', 'confirmada', 'aprovado', 'aprovada', 'atendido', 'emitida', 'concluida', 'ativo', 'convertido', 'compra', 'recebida', 'importada', 'normal', 'finalizado', 'finalizada', 'entrada', 'ajuste_entrada'].includes(normalized)) && 'bg-[#e4f6e7] text-[#21683a]',
      (tone ? tone === 'danger' : ['vencido', 'recusado', 'bloqueada', 'repor'].includes(normalized)) && 'bg-[#fbe9e7] text-[#9b392a]',
      !tone && ['parcial', 'em_execucao', 'parcialmente_recebida'].includes(normalized) && 'bg-[#e7f0fb] text-[#285d96]',
      (tone ? tone === 'warning' : ['aberto', 'previsao', 'rascunho', 'pendente', 'em_andamento', 'orcamento_pendente', 'pausado', 'cotacao', 'pedido_compra', 'pedido_recorrente', 'em_contagem'].includes(normalized)) && 'bg-[#fff4d9] text-[#71541a]',
      !tone && normalized === 'renegociado' && 'bg-[#eee9fb] text-[#604a96]',
      (tone ? tone === 'default' : ['cancelado', 'cancelada', 'encerrado', 'inativo', 'nao_aplicavel', 'saida', 'ajuste_saida'].includes(normalized)) && 'bg-[#eeeeec] text-[#666]',
    )}>
      {customLabel ?? label[normalized] ?? status.replaceAll('_', ' ')}
    </span>
  )
}

export function ErpBulkActionBar({ count, totalLabel, children }: {
  count: number
  totalLabel: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="erp-workspace-bulk-bar sticky bottom-0 z-20">
      <div className="flex items-center gap-4 text-[14px] text-[#686868]">
        <span>{count} selecionado{count === 1 ? '' : 's'}</span>
        {children}
      </div>
      <div className="text-right text-[14px] text-[#686868]">{totalLabel}</div>
    </div>
  )
}
