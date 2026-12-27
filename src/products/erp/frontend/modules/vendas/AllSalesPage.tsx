'use client'

import { useMemo } from 'react'

import { ErpOperationsWorkspacePage } from '@/products/erp/frontend/components/ErpOperationsWorkspacePage'
import { ReceivablesWorkspacePage } from '@/products/erp/frontend/modules/financeiro/ReceivablesWorkspacePage'
import { ERP_OPERATION_CONFIGS } from '@/products/erp/shared/operations'
import { FiscalDocumentsPage } from './FiscalDocumentsPage'
import { SalesWorkspacePage } from './SalesWorkspacePage'
import { ServiceInvoicesPage } from './ServiceInvoicesPage'
import { ServiceOrdersWorkspacePage } from './ServiceOrdersWorkspacePage'
import { useSaleTypeFilter } from './saleTypeFilter'

export const ALL_SALES_MODULES = ['todas-vendas', 'todos-orcamentos', 'todos-contratos', 'todas-ordens', 'todas-parcelas', 'todas-notas']

/** Menu Vendas: as mesmas telas dos menus Produtos e Serviços numa lista só, com o filtro Todos | Produtos | Serviços. */
export function AllSalesPage({ moduleId }: { moduleId: string }) {
  const typeFilter = useSaleTypeFilter()
  const type = typeFilter.value
  const contracts = useMemo(() => ({
    ...ERP_OPERATION_CONFIGS['todos-contratos'], fixedFilters: type ? { tipo_item: type } : undefined,
  }), [type])

  if (moduleId === 'todos-orcamentos') return <SalesWorkspacePage initialDocumentType="orcamento" itemType={type || 'produto'} typeFilter={typeFilter} />
  if (moduleId === 'todos-contratos') return <ErpOperationsWorkspacePage config={contracts} typeFilter={typeFilter} />
  if (moduleId === 'todas-ordens') return <ServiceOrdersWorkspacePage menuLabel="Vendas" />
  if (moduleId === 'todas-parcelas') return <ReceivablesWorkspacePage typeFilter={typeFilter} />
  // NFS-e tem emissão e ações próprias: em Serviços abre a tela dela; em Todos e Produtos, a lista de notas emitidas.
  if (moduleId === 'todas-notas') return type === 'servico' ? <ServiceInvoicesPage typeFilter={typeFilter} /> : <FiscalDocumentsPage typeFilter={typeFilter} />
  return <SalesWorkspacePage initialDocumentType="venda" itemType={type || 'produto'} typeFilter={typeFilter} />
}
