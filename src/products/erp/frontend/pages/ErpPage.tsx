'use client'

import type { ErpCapability } from '@/products/erp/shared/professionalContracts'
import { getErpPageCapabilities } from '@/products/erp/shared/moduleAccess'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Suspense, useEffect } from 'react'
import { ErpConfirmationProvider } from '@/products/erp/frontend/components/ErpConfirmation'
import { DashboardRouter } from '@/products/erp/frontend/modules/dashboards/DashboardRouter'
import { DashboardRecordsPage } from '@/products/erp/frontend/modules/dashboards/components/DashboardRecordsPage'
import { DASHBOARD_IDS, type DashboardId } from '@/products/erp/shared/dashboardContracts'

import PageContainer from '@/components/layout/PageContainer'
import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import { ErpEntityPage } from '@/products/erp/frontend/components/ErpEntityPage'
import { ErpImportExportPage } from '@/products/erp/frontend/components/ErpImportExportPage'
import { ErpOperationsWorkspacePage } from '@/products/erp/frontend/components/ErpOperationsWorkspacePage'
import { ErpShell } from '@/products/erp/frontend/layout/ErpShell'
import { PurchaseWorkspacePage } from '@/products/erp/frontend/modules/compras/PurchaseWorkspacePage'
import { PurchaseInvoicesPage } from '@/products/erp/frontend/modules/compras/PurchaseInvoicesPage'
import { CommissionsPage } from '@/products/erp/frontend/modules/vendas/CommissionsPage'
import { PriceTablesPage } from '@/products/erp/frontend/modules/vendas/PriceTablesPage'
import {ServiceInvoicesPage} from '@/products/erp/frontend/modules/vendas/ServiceInvoicesPage'
import { FiscalSettingsPage } from '@/products/erp/frontend/modules/vendas/FiscalSettingsPage'
import { PayablesWorkspacePage } from '@/products/erp/frontend/modules/financeiro/PayablesWorkspacePage'
import { ReceivablesWorkspacePage } from '@/products/erp/frontend/modules/financeiro/ReceivablesWorkspacePage'
import { BankReconciliationPage } from '@/products/erp/frontend/modules/financeiro/BankReconciliationPage'
import { PeriodClosuresPage } from '@/products/erp/frontend/modules/financeiro/PeriodClosuresPage'
import { PaymentMethodsPage } from '@/products/erp/frontend/modules/financeiro/PaymentMethodsPage'
import { BudgetPage } from '@/products/erp/frontend/modules/financeiro/BudgetPage'
import { SalesGoalsPage } from '@/products/erp/frontend/modules/vendas/SalesGoalsPage'
import { FiscalRulesPage } from '@/products/erp/frontend/modules/vendas/FiscalRulesPage'
import { FiscalDocumentsPage } from '@/products/erp/frontend/modules/vendas/FiscalDocumentsPage'
import { ApprovalsPage } from '@/products/erp/frontend/modules/financeiro/ApprovalsPage'
import { ProjectedCashFlowPage } from '@/products/erp/frontend/modules/financeiro/ProjectedCashFlowPage'
import { CollectionRemindersPage } from '@/products/erp/frontend/modules/financeiro/CollectionRemindersPage'
import { CorporateCardsPage } from '@/products/erp/frontend/modules/financeiro/CorporateCardsPage'
import { PurchaseSuggestionsPage } from '@/products/erp/frontend/modules/compras/PurchaseSuggestionsPage'
import { StockAnalysisPage } from '@/products/erp/frontend/modules/estoque/StockAnalysisPage'
import { LotsPage } from '@/products/erp/frontend/modules/estoque/LotsPage'
import { AdsPage } from '@/products/erp/frontend/modules/ecommerce/AdsPage'
import { PayoutsPage } from '@/products/erp/frontend/modules/ecommerce/PayoutsPage'
import { ShippingPage } from '@/products/erp/frontend/modules/ecommerce/ShippingPage'
import { StoreOrdersPage } from '@/products/erp/frontend/modules/ecommerce/StoreOrdersPage'
import { StoresPage } from '@/products/erp/frontend/modules/ecommerce/StoresPage'
import { SerialNumbersPage } from '@/products/erp/frontend/modules/estoque/SerialNumbersPage'
import { ReceivedInvoicesPage } from '@/products/erp/frontend/modules/compras/ReceivedInvoicesPage'
import { SalesWorkspacePage } from '@/products/erp/frontend/modules/vendas/SalesWorkspacePage'
import { StatementPage } from '@/products/erp/frontend/modules/financeiro/StatementPage'
import { CostCentersPage } from '@/products/erp/frontend/modules/cadastros/CostCentersPage'
import { BrandsPage, UnitsPage } from '@/products/erp/frontend/modules/cadastros/SimpleCatalogPage'
import { ServiceOrdersWorkspacePage } from '@/products/erp/frontend/modules/vendas/ServiceOrdersWorkspacePage'
import { AutomationWorkspacePage } from '@/products/erp/frontend/components/ErpRoutineWorkspacePage'
import {
  isProfessionalReport,
  ProfessionalReportPage,
} from '@/products/erp/frontend/modules/relatorios/ProfessionalReportPage'
import { DreReportPage } from '@/products/erp/frontend/modules/relatorios/DreReportPage'
import { ErpReportsIndex } from '@/products/erp/frontend/modules/relatorios/ErpReportsIndex'
import { GroupedReportPage, isGroupedReport } from '@/products/erp/frontend/modules/relatorios/GroupedReportPage'
import { getErpEntityConfig } from '@/products/erp/frontend/modules/entityRegistry'
import { OverviewPage } from '@/products/erp/frontend/modules/overview/OverviewPage'
import { AuthorizationsPage } from '@/products/erp/frontend/modules/pdv/AuthorizationsPage'
import { PdvSalesPage } from '@/products/erp/frontend/modules/pdv/PdvSalesPage'
import { RegistersPage } from '@/products/erp/frontend/modules/pdv/RegistersPage'
import { ShiftsPage } from '@/products/erp/frontend/modules/pdv/ShiftsPage'
import { getErpModule, getErpSection } from '@/products/erp/shared/navigation'
import { ERP_OPERATION_CONFIGS } from '@/products/erp/shared/operations'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'

function ErpPlaceholderPage({
  sectionId,
  moduleId,
}: {
  sectionId: ErpSectionId
  moduleId?: ErpModuleId
}) {
  const section = getErpSection(sectionId)
  const selectedModule = getErpModule(sectionId, moduleId)

  return (
    <div className="flex min-h-[420px] flex-col justify-center rounded-md border border-dashed border-gray-200 bg-gray-50/70 px-8">
      <div className="max-w-xl">
        <div className="text-xs font-medium uppercase tracking-normal text-gray-500">ERP</div>
        <h1 className="mt-2 text-2xl font-semibold tracking-normal text-gray-950">
          {selectedModule?.label ?? section.label}
        </h1>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          Este módulo ainda não faz parte da versão operacional. Quando for ativado, usara os mesmos
          contratos, controles de acesso e componentes reutilizaveis dos demais módulos do ERP.
        </p>
      </div>
    </div>
  )
}

function ErpNoAccess({ area }: { area: string }) {
  return <div className="grid min-h-[60vh] place-items-center px-6">
    <div className="max-w-md text-center">
      <h1 className="text-[20px] font-semibold text-[#1f2328]">Sem acesso a {area}</h1>
      <p className="mt-2 text-[14px] text-[#5f6670]">O seu perfil de acesso não inclui esta área. Se precisar dela, peça a quem administra a empresa para ajustar o seu perfil em Configurações.</p>
      <Link href="/erp" className="mt-5 inline-block rounded-md border border-[#d8dde4] px-4 py-2 text-[14px] font-medium text-[#1f2328] hover:bg-[#f6f8fb]">Voltar ao início</Link>
    </div>
  </div>
}

function ErpPageContent({
  section = 'overview',
  module,
  dashboardRecords,
  reportsIndex,
}: {
  section?: ErpSectionId
  module?: ErpModuleId
  dashboardRecords?: boolean
  reportsIndex?: boolean
}) {
  const entityConfig = getErpEntityConfig(section, module)
  const sectionConfig = getErpSection(section)
  const moduleConfig = getErpModule(section, module)
  const operationConfig = moduleConfig ? ERP_OPERATION_CONFIGS[moduleConfig.id] : undefined
  // Área que o perfil não pode ver: uma tela clara de "sem acesso" (e não a lista vazia com erro).
  const access = useErpAccess()
  const [areaCapability, pageCapability] = getErpPageCapabilities(reportsIndex ? 'relatorios' : sectionConfig.id, moduleConfig?.id)
  const denied = (capability?: ErpCapability) => Boolean(capability && !access.loading && !access.error && !access.can(capability))
  const blocked = denied(areaCapability) || denied(pageCapability)
  // No Início, as outras abas são os relatórios: quem não os vê fica só com os atalhos do perfil.
  const homeWithoutReports = sectionConfig.id === 'overview' && !access.loading && !access.error && !access.can('erp.relatorios.visualizar')
  // Quem só opera o caixa (perfil Caixa) não tem nada no ERP: o Início dele é a tela de venda.
  const router = useRouter(), soCaixa = !access.loading && access.can('erp.pdv.operar') && access.capabilities.every(item => item.startsWith('erp.pdv.'))
  useEffect(() => { if (soCaixa) router.replace('/pdv') }, [soCaixa, router])
  const usesWorkspaceChrome =
    (sectionConfig.id === 'financeiro' && ['contas-a-pagar', 'contas-a-receber', 'extrato', 'formas-pagamento', 'orcamento', 'fechamentos', 'aprovacoes', 'fluxo-projetado', 'lembretes-cobranca', 'cartoes-corporativos'].includes(moduleConfig?.id ?? '')) ||
    (sectionConfig.id === 'cadastros' && ['centros-custo', 'unidades-medida', 'marcas'].includes(moduleConfig?.id ?? '')) ||
    (sectionConfig.id === 'vendas' && ['orcamentos', 'pedidos', 'orcamentos-servicos', 'vendas-servicos', 'contratos-produtos', 'parcelas', 'parcelas-produtos', 'parcelas-servicos', 'notas-produto', 'notas-consumidor', 'ordens-servico', 'contratos','notas-fiscais', 'dados-fiscais', 'documentos-fiscais', 'regras-fiscais', 'tabelas-preco', 'gestao-comissoes', 'metas-vendas'].includes(moduleConfig?.id ?? '')) ||
    ['compras', 'estoque', 'ecommerce', 'pdv'].includes(sectionConfig.id) || Boolean(entityConfig)

  return (
    <ErpConfirmationProvider><AppShell insetClassName="h-screen overflow-hidden">
        <PageContainer className="h-auto min-h-0 flex-1 bg-white">
          <ErpShell
            sectionId={sectionConfig.id}
            moduleId={reportsIndex ? undefined : moduleConfig?.id}
            hideSectionTabs={blocked || homeWithoutReports || reportsIndex || usesWorkspaceChrome || ['overview', 'dashboards'].includes(sectionConfig.id)}
          >
            {blocked ? <ErpNoAccess area={!denied(areaCapability) && moduleConfig ? moduleConfig.label : sectionConfig.label} /> : reportsIndex ? <ErpReportsIndex /> : sectionConfig.id === 'overview' ? (
              <OverviewPage />
            ) : sectionConfig.id === 'dashboards' &&
              DASHBOARD_IDS.includes(moduleConfig?.id as DashboardId) ? (
              dashboardRecords ? (
                <DashboardRecordsPage key={moduleConfig?.id} id={moduleConfig!.id as DashboardId} />
              ) : (
                <DashboardRouter key={moduleConfig?.id} id={moduleConfig!.id as DashboardId} />
              )
            ) : sectionConfig.id === 'pdv' ? (
              moduleConfig?.id === 'vendas-caixa' ? <PdvSalesPage /> : moduleConfig?.id === 'autorizacoes' ? <AuthorizationsPage /> : moduleConfig?.id === 'caixas' ? <RegistersPage /> : <ShiftsPage />
            ) : sectionConfig.id === 'ecommerce' ? (
              moduleConfig?.id === 'lojas' ? <StoresPage /> : moduleConfig?.id === 'anuncios' ? <AdsPage /> : moduleConfig?.id === 'repasses' ? <PayoutsPage /> : moduleConfig?.id === 'expedicao' ? <ShippingPage /> : <StoreOrdersPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'aprovacoes' ? (
              <ApprovalsPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'fluxo-projetado' ? (
              <ProjectedCashFlowPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'lembretes-cobranca' ? (
              <CollectionRemindersPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'cartoes-corporativos' ? (
              <CorporateCardsPage />
            ) : sectionConfig.id === 'compras' && moduleConfig?.id === 'sugestao-compra' ? (
              <PurchaseSuggestionsPage />
            ) : sectionConfig.id === 'estoque' && moduleConfig?.id === 'analise-estoque' ? (
              <StockAnalysisPage />
            ) : sectionConfig.id === 'estoque' && moduleConfig?.id === 'lotes' ? (
              <LotsPage />
            ) : sectionConfig.id === 'estoque' && moduleConfig?.id === 'numeros-serie' ? (
              <SerialNumbersPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'dados-fiscais' ? (
              <FiscalSettingsPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'notas-fiscais' ? (
              <ServiceInvoicesPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'documentos-fiscais' ? (
              <FiscalDocumentsPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'regras-fiscais' ? (
              <FiscalRulesPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'tabelas-preco' ? (
              <PriceTablesPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'gestao-comissoes' ? (
              <CommissionsPage />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'pedidos' ? (
              <SalesWorkspacePage key="vendas" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'orcamentos' ? (
              <SalesWorkspacePage key="orcamentos" initialDocumentType="orcamento" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'vendas-servicos' ? (
              <SalesWorkspacePage key="vendas-servicos" itemType="servico" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'orcamentos-servicos' ? (
              <SalesWorkspacePage key="orcamentos-servicos" initialDocumentType="orcamento" itemType="servico" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'parcelas-produtos' ? (
              <ReceivablesWorkspacePage key="produto" salesOnly saleType="produto" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'parcelas' ? (
              <ReceivablesWorkspacePage key="vendas" salesOnly />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'parcelas-servicos' ? (
              <ReceivablesWorkspacePage key="servico" salesOnly saleType="servico" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'notas-produto' ? (
              <FiscalDocumentsPage key="nfe" kind="nfe" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'notas-consumidor' ? (
              <FiscalDocumentsPage key="nfce" kind="nfce" />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'ordens-servico' ? (
              <ServiceOrdersWorkspacePage />
            ) : sectionConfig.id === 'compras' && moduleConfig?.id === 'pedidos-compra' ? (
              <PurchaseWorkspacePage />
            ) : sectionConfig.id === 'compras' && moduleConfig?.id === 'parcelas-a-pagar' ? (
              <PayablesWorkspacePage purchaseOnly />
            ) : sectionConfig.id === 'compras' && moduleConfig?.id === 'notas-recebidas' ? (
              <ReceivedInvoicesPage />
            ) : sectionConfig.id === 'compras' && moduleConfig?.id === 'notas-compra' ? (
              <PurchaseInvoicesPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'contas-a-pagar' ? (
              <PayablesWorkspacePage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'contas-a-receber' ? (
              <ReceivablesWorkspacePage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'extrato' ? (
              <StatementPage />
            ) : sectionConfig.id === 'cadastros' && moduleConfig?.id === 'unidades-medida' ? (
              <UnitsPage />
            ) : sectionConfig.id === 'cadastros' && moduleConfig?.id === 'marcas' ? (
              <BrandsPage />
            ) : sectionConfig.id === 'cadastros' && moduleConfig?.id === 'centros-custo' ? (
              <CostCentersPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'conciliacao-bancaria' ? (
              <BankReconciliationPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'orcamento' ? (
              <BudgetPage />
            ) : sectionConfig.id === 'relatorios' && moduleConfig?.id === 'orcado-realizado' ? (
              <BudgetPage comparisonOnly />
            ) : sectionConfig.id === 'vendas' && moduleConfig?.id === 'metas-vendas' ? (
              <SalesGoalsPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'formas-pagamento' ? (
              <PaymentMethodsPage />
            ) : sectionConfig.id === 'financeiro' && moduleConfig?.id === 'fechamentos' ? (
              <PeriodClosuresPage />
            ) : sectionConfig.id === 'cadastros' && moduleConfig?.id === 'importacoes' ? (
              <ErpImportExportPage />
            ) : sectionConfig.id === 'cadastros' && moduleConfig?.id === 'automacoes' ? (
              <AutomationWorkspacePage />
            ) : sectionConfig.id === 'relatorios' && moduleConfig?.id === 'dre' ? (
              <DreReportPage />
            ) : sectionConfig.id === 'relatorios' && isGroupedReport(moduleConfig?.id) ? (
              <GroupedReportPage id={moduleConfig.id} />
            ) : sectionConfig.id === 'relatorios' && isProfessionalReport(moduleConfig?.id) ? (
              <ProfessionalReportPage reportId={moduleConfig.id} />
            ) : operationConfig ? (
              <ErpOperationsWorkspacePage config={operationConfig} />
            ) : entityConfig ? (
              <ErpEntityPage config={entityConfig} />
            ) : (
              <ErpPlaceholderPage sectionId={sectionConfig.id} moduleId={moduleConfig?.id} />
            )}
          </ErpShell>
        </PageContainer>
    </AppShell></ErpConfirmationProvider>
  )
}

export default function ErpPage(props: {
  section?: ErpSectionId
  module?: ErpModuleId
  dashboardRecords?: boolean
  reportsIndex?: boolean
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">Carregando ERP…</div>}>
      <ErpPageContent {...props} />
    </Suspense>
  )
}
