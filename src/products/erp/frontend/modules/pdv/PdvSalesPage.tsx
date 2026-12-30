'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { TableCell, TableRow } from '@/components/ui/table'
import { ErpFilterBar, ErpSearchField, ErpSegmentedField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import type { VendaDoPdv } from '@/products/erp/shared/pdv'
import { Paginas, Tabela, dataHora, endereco, useLista } from '../ecommerce/comum'
import { ErrorBanner, currency } from '../vendas/commercialUi'
import { nomeForma } from './comum'
import { SaleDialog, Situacao } from './SaleDetails'

// Vendas do balcão. "A resolver": nota não emitida, cancelamento pela metade ou estorno sem confirmação.
export function PdvSalesPage() {
  const params = useSearchParams(), [filtro, setFiltro] = useState({ busca: '', resolver: params.get('resolver') === '1' ? 1 : 0, turno: params.get('turno') ?? '', pagina: 1 }), [aberta, setAberta] = useState<string | null>(null)
  const { data, loading, error, reload } = useLista<{ registros: VendaDoPdv[]; tem_mais: boolean }>(endereco('/api/erp/pdv/vendas', filtro))
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Frente de caixa" title="Vendas da frente de caixa" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpFilterBar><ErpSegmentedField label="Mostrar" value={filtro.resolver ? 'resolver' : 'todas'} options={[['todas', 'Todas'], ['resolver', 'A resolver']]} onChange={v => setFiltro({ ...filtro, resolver: v === 'resolver' ? 1 : 0, pagina: 1 })} />
      <ErpSearchField label="Pesquisar" placeholder="Número ou cliente" value={filtro.busca} onChange={busca => setFiltro({ ...filtro, busca, pagina: 1 })} /></ErpFilterBar>
    {filtro.turno ? <p className="px-5 pt-3 text-sm text-gray-600 md:px-8 lg:px-10">Só as vendas do turno {filtro.turno}. <button type="button" className="text-[#245ea6] hover:underline" onClick={() => setFiltro({ ...filtro, turno: '', pagina: 1 })}>Ver todas</button></p> : null}
    <ErrorBanner error={error} />
    <Tabela colunas={['Data', 'Venda', 'Cliente', 'Caixa', 'Pagamento', 'Total', 'Situação']} loading={loading} tem={Boolean(data?.registros.length)} vazio={filtro.resolver ? 'Nada a resolver' : 'Nenhuma venda'} vazioTexto={filtro.resolver ? 'Todas as notas saíram e não há estorno esperando.' : 'As vendas feitas no caixa aparecem aqui.'}>
      {data?.registros.map(v => <TableRow key={v.id}><TableCell>{dataHora(v.criado_em)}</TableCell><TableCell><button type="button" className="font-medium text-[#245ea6] hover:underline" onClick={() => setAberta(v.id)}>{v.numero}</button></TableCell><TableCell>{v.cliente}</TableCell>
        <TableCell>{v.caixa}<span className="block text-xs text-gray-500">{v.operador}</span></TableCell><TableCell>{v.formas.map(f => nomeForma(f.tipo)).join(', ')}</TableCell><TableCell className="font-medium tabular-nums">{currency(v.total)}</TableCell><TableCell><Situacao venda={v} /></TableCell></TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.tem_mais} onChange={pagina => setFiltro({ ...filtro, pagina })} />
    {aberta ? <SaleDialog id={aberta} supervisor onClose={() => { setAberta(null); reload() }} /> : null}
  </div>
}
