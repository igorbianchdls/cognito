import type { Metadata } from 'next'
import { CashierPage } from '@/products/erp/frontend/modules/pdv/caixa/CashierPage'

export const metadata: Metadata = { title: 'Frente de caixa · Otto' }

export default function PdvRoute() {
  return <CashierPage />
}
