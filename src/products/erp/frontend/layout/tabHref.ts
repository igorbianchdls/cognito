import type { ErpTab } from '@/products/erp/shared/navigation'

const PERIOD = ['from', 'to', 'compare', 'includeForecast']

/** O endereço de uma aba. De um painel para outro, o período escolhido vai junto (os relatórios têm período próprio). */
export function hrefWithPeriod(tab: ErpTab) {
  if (tab.section !== 'dashboards') return tab.href
  const current = new URLSearchParams(window.location.search), kept = new URLSearchParams()
  if (!/^\/erp(\/dashboards\/[^/]+)?$/.test(window.location.pathname)) return tab.href
  for (const key of PERIOD) { const value = current.get(key); if (value) kept.set(key, value) }
  return kept.size ? `${tab.href}?${kept}` : tab.href
}
