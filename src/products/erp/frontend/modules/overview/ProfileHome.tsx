'use client'

// Início de quem não vê relatórios (perfis Vendas, Compras e Estoque): atalhos das áreas do perfil, no lugar do painel
// de indicadores, que responderia "sem permissão".
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { getErpSection } from '@/products/erp/shared/navigation'
import type { ErpCapability } from '@/products/erp/shared/professionalContracts'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'

const AREAS: Array<{ section: ErpSectionId; capability: ErpCapability; modules: ErpModuleId[] }> = [
  { section: 'vendas', capability: 'erp.vendas.visualizar', modules: ['pedidos', 'vendas-servicos', 'orcamentos', 'ordens-servico', 'contratos', 'documentos-fiscais'] },
  { section: 'compras', capability: 'erp.compras.visualizar', modules: ['pedidos-compra', 'sugestao-compra', 'notas-compra'] },
  { section: 'estoque', capability: 'erp.estoque.visualizar', modules: ['posicao-estoque', 'movimentacoes', 'inventarios'] },
  { section: 'financeiro', capability: 'erp.financeiro.visualizar', modules: ['contas-a-receber', 'contas-a-pagar', 'extrato'] },
  { section: 'cadastros', capability: 'erp.cadastros.visualizar', modules: ['clientes', 'fornecedores', 'produtos', 'servicos'] },
]

export function ProfileHome() {
  const access = useErpAccess()
  const areas = AREAS.filter(area => access.can(area.capability))
  return <div className="space-y-8 px-5 py-6 md:px-8 lg:px-10">
    <header>
      <h1 className="text-[22px] font-semibold text-[#1f2328]">Início</h1>
      <p className="mt-1 text-[14px] text-[#5b6470]">{areas.length ? 'Atalhos das áreas do seu perfil.' : 'O seu perfil ainda não inclui nenhuma área do ERP. Peça a quem administra a empresa para ajustar em Configurações.'}</p>
    </header>
    {areas.map(area => {
      const section = getErpSection(area.section)
      return <section key={area.section} aria-label={section.label} className="space-y-3">
        <h2 className="text-[15px] font-semibold text-[#1f2328]">{section.label}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{section.modules.filter(module => area.modules.includes(module.id)).map(module => <li key={module.id}>
          <Link href={module.href} className="group flex h-full items-start gap-3 rounded-md border border-[#e3e6ea] bg-white p-4 hover:border-[#245ea6] hover:bg-[#f7f9fc]">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-[#1f2328]">{module.label}</span>
              <span className="mt-1 block text-[13px] leading-5 text-[#5b6470]">{module.description}</span>
            </span>
            <ChevronRight className="mt-0.5 size-4 shrink-0 text-[#9aa3ad] group-hover:text-[#245ea6]" />
          </Link>
        </li>)}</ul>
      </section>
    })}
  </div>
}
