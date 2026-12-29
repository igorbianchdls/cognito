import type { Metadata } from 'next'
import { CashierPage } from '@/products/erp/frontend/modules/pdv/caixa/CashierPage'

export const metadata: Metadata = { title: 'PDV · Otto' }

export default function PdvRoute() {
  return <CashierPage />
}
