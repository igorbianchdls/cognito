'use client'

import Link from 'next/link'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ErpConfirmationProvider } from '@/products/erp/frontend/components/ErpConfirmation'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import { useLista } from '../../ecommerce/comum'
import { OpenShift } from './OpenShift'
import { SaleScreen } from './SaleScreen'

/** A tela do caixa (`/pdv`), fora do menu do ERP: abre o caixa, vende e fecha. */
export function CashierPage() {
  const { data, error, loading, reload } = useLista<SessaoPdv>('/api/erp/pdv/sessao')
  return <ErpConfirmationProvider>
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-[#f4f4f1] text-[#1f2328]">
      {data?.turno && data.caixa && data.estado.liberado ? <SaleScreen key={data.turno.id} sessao={data} recarregar={reload} />
        : <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-5">
          {!data && loading ? <Loader2 className="size-7 animate-spin" aria-label="Carregando" />
            : !data ? <Aviso titulo="Não foi possível abrir a frente de caixa" texto={error ?? 'Tente de novo.'}><Button onClick={reload}>Tentar de novo</Button></Aviso>
            : !data.estado.ativo ? <Aviso titulo={data.estado.liberado ? 'Falta ativar a frente de caixa' : 'Frente de caixa indisponível'} texto={!data.estado.liberado ? 'A frente de caixa ainda não está disponível para esta empresa.' : data.supervisor ? 'Confirme a regra do estado da empresa para começar a usar.' : 'Peça a quem administra a empresa para ativar em Frente de caixa › Caixas.'}>
              {data.estado.liberado && data.supervisor ? <Button asChild><Link href="/erp/pdv/caixas">Ativar a frente de caixa</Link></Button> : null}</Aviso>
            : <OpenShift sessao={data} onOpened={reload} />}
        </div>}
    </div>
  </ErpConfirmationProvider>
}

function Aviso({ titulo, texto, children }: { titulo: string; texto: string; children?: React.ReactNode }) {
  return <div className="max-w-md rounded-lg border border-[#e3e3de] bg-white p-8 text-center"><h1 className="text-lg font-semibold">{titulo}</h1><p className="mt-2 text-sm text-gray-600">{texto}</p>
    <div className="mt-5 flex justify-center gap-2">{children}<Button variant="outline" asChild><Link href="/erp">Voltar ao início</Link></Button></div></div>
}
