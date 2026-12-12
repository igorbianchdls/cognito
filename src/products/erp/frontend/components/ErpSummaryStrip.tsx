/** Faixa de totais só para leitura (os cartões de KPI do ERP filtram listas; aqui não há o que filtrar). */
export function ErpSummaryStrip({ cards, loading }: { cards: Array<{ id: string; label: string; value: string; tone?: 'danger' | 'success' | 'warning' }>; loading?: boolean }) {
  const tones = { danger: 'text-red-700', success: 'text-emerald-700', warning: 'text-amber-700' }
  return <dl className="mx-5 mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#e7e7e4] bg-[#e7e7e4] sm:grid-cols-3 lg:grid-cols-5 md:mx-8 lg:mx-10">
    {cards.map(card => <div key={card.id} className="bg-white px-4 py-3">
      <dt className="text-xs text-gray-500">{card.label}</dt>
      <dd className={`mt-1 text-lg font-semibold tabular-nums ${card.tone ? tones[card.tone] : ''}`}>{loading ? '—' : card.value}</dd>
    </div>)}
  </dl>
}
