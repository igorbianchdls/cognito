'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, Minus, Plus, Search, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import type { ProdutoPdv, VendaDoPdv } from '@/products/erp/shared/pdv'
import { NativeSelect, currency, erpJson, errorMessage } from '../../vendas/commercialUi'
import { quantidade, textoValor } from '../comum'
import { SalesDialog } from '../SaleDetails'
import { CloseShiftDialog } from '../CloseShiftDialog'
import { adicionar, apagarGuardados, guardar, lerBusca, lerGuardados, mudarItem, novoCarrinho, retirar, totais, type Guardados } from './carrinho'
import { CustomerDialog, DiscountDialog, HeldDialog, MovementDialog } from './SaleDialogs'
import { ReceiveDialog } from './ReceiveDialog'
import { SaleDone } from './SaleDone'

type Painel = 'cliente' | 'desconto' | 'espera' | 'movimento' | 'receber' | 'vendas' | 'fechar'
const TECLAS: Record<string, Painel> = { F3: 'cliente', F4: 'desconto', F6: 'espera', F8: 'movimento', F9: 'receber' }

export function SaleScreen({ sessao, recarregar }: { sessao: SessaoPdv; recarregar: () => void }) {
  const { empresa_id: empresa, pessoa_id: pessoa } = sessao, caixa = sessao.caixa!, confirmar = useErpConfirmation()
  const [g, setG] = useState<Guardados>(() => lerGuardados(empresa, pessoa)), carrinho = g.atual, conta = totais(carrinho)
  const setCarrinho = useCallback((mudar: (c: Guardados['atual']) => Guardados['atual']) => setG(x => ({ ...x, atual: mudar(x.atual) })), [])
  useEffect(() => guardar(empresa, pessoa, g), [empresa, pessoa, g])
  // O documento da nota fica só na memória da tela.
  const [documento, setDocumento] = useState(''), [painel, setPainel] = useState<Painel | null>(null), [itemDoDesconto, setItemDoDesconto] = useState<string | null>(null)
  const [feita, setFeita] = useState<VendaDoPdv | null>(null), [erro, setErro] = useState<string | null>(null), [aviso, setAviso] = useState<string | null>(null)
  const [texto, setTexto] = useState(''), [lista, setLista] = useState<{ termo: string; quantidade: number; registros: ProdutoPdv[]; marcado: number } | null>(null), [buscando, setBuscando] = useState(0)
  const campo = useRef<HTMLInputElement>(null), pedido = useRef(0)
  const focar = useCallback(() => setTimeout(() => campo.current?.focus(), 0), [])
  const fechar = useCallback(() => { setPainel(null); setItemDoDesconto(null); focar() }, [focar])
  const abrir = useCallback((p: Painel) => {
    setErro(null); setAviso(null); setLista(null)
    if (p === 'receber' && !carrinho.itens.length) { setErro('Inclua um produto antes de receber.'); return }
    if (p === 'desconto' && !carrinho.itens.length) { setErro('Inclua um produto antes de dar desconto.'); return }
    setPainel(p)
  }, [carrinho.itens.length])
  const novaVenda = useCallback(() => { setFeita(null); setErro(null); setAviso(null); recarregar(); focar() }, [recarregar, focar])

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'F2' && !TECLAS[e.key]) return
      e.preventDefault()
      if (painel || document.querySelector('[role="dialog"]')) return
      if (feita) { novaVenda(); return }
      if (e.key === 'F2') campo.current?.focus(); else abrir(TECLAS[e.key])
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [painel, feita, abrir, novaVenda])

  const buscar = useCallback((termo: string) => erpJson<{ exato: boolean; registros: ProdutoPdv[] }>(`/api/erp/pdv/produtos?${new URLSearchParams({ busca: termo, ...(carrinho.cliente ? { cliente: carrinho.cliente.id } : {}) })}`), [carrinho.cliente])
  // Sugestões enquanto a pessoa digita. O leitor termina com Enter e não passa por aqui.
  useEffect(() => {
    const { termo, quantidade: qtd } = lerBusca(texto)
    if (termo.length < 2) return
    const vez = ++pedido.current, timer = setTimeout(() => {
      buscar(termo).then(r => { if (vez === pedido.current) setLista({ termo, quantidade: qtd, registros: r.registros, marcado: 0 }) }).catch(() => undefined)
    }, 250)
    return () => clearTimeout(timer)
  }, [texto, buscar])

  const incluir = useCallback((p: ProdutoPdv, qtd: number) => {
    setErro(p.preco > 0 ? null : `"${p.nome}" está sem preço de venda. Acerte no cadastro do produto.`); setLista(null); pedido.current++
    if (p.preco > 0) setCarrinho(c => adicionar(c, p, qtd))
    focar()
  }, [setCarrinho, focar])
  async function enviarBusca(e: React.FormEvent) {
    e.preventDefault()
    const { termo, quantidade: qtd } = lerBusca(texto)
    if (!termo) return
    if (lista?.termo === termo && lista.registros.length) { setTexto(''); incluir(lista.registros[lista.marcado], qtd); return }
    // Libera o campo na hora: o leitor pode mandar o próximo código antes da resposta.
    setTexto(''); const vez = ++pedido.current; setBuscando(n => n + 1); setErro(null)
    try {
      const r = await buscar(termo)
      if (r.exato || r.registros.length === 1) incluir(r.registros[0], qtd)
      else if (r.registros.length) { if (vez === pedido.current) setLista({ termo, quantidade: qtd, registros: r.registros, marcado: 0 }) }
      else setErro(`Nenhum produto encontrado para "${termo}".`)
    } catch (x) { setErro(errorMessage(x, 'Não foi possível buscar o produto.')) } finally { setBuscando(n => n - 1) }
  }
  function teclaNaBusca(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { setTexto(''); setLista(null); pedido.current++ }
    if (!lista?.registros.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const total = lista.registros.length; setLista({ ...lista, marcado: (lista.marcado + (e.key === 'ArrowDown' ? 1 : total - 1)) % total }) }
    if (e.key === 'Enter' && !texto.trim()) { e.preventDefault(); incluir(lista.registros[lista.marcado], lista.quantidade) }
  }

  // O preço pode depender da quantidade e do cliente (tabela de preço): o servidor cota de novo a cada mudança.
  const assinatura = useMemo(() => JSON.stringify({ cliente_id: carrinho.cliente ? Number(carrinho.cliente.id) : null, itens: carrinho.itens.map(i => ({ produto_id: Number(i.produto_id), quantidade: i.quantidade })) }), [carrinho.cliente, carrinho.itens])
  const novosPrecos = useCallback((itens: { produto_id: number; preco: number }[]) => setCarrinho(c => itens.reduce((x, i) => x.itens.some(y => y.produto_id === String(i.produto_id) && y.preco !== i.preco) ? mudarItem(x, String(i.produto_id), { preco: i.preco }) : x, c)), [setCarrinho])
  useEffect(() => {
    const corpo = JSON.parse(assinatura) as { itens: unknown[] }
    if (!corpo.itens.length) return
    let vivo = true
    const timer = setTimeout(() => { erpJson<{ itens: { produto_id: number; preco: number }[] }>('/api/erp/pdv/precos', { method: 'POST', body: corpo }).then(r => { if (vivo) novosPrecos(r.itens) }).catch(e => { if (vivo) setErro(errorMessage(e, 'Não foi possível conferir os preços.')) }) }, 300)
    return () => { vivo = false; clearTimeout(timer) }
  }, [assinatura, novosPrecos])

  const contar = (tipo: 'item_removido' | 'carrinho_descartado', dados: Record<string, unknown>) => void erpJson('/api/erp/pdv/eventos', { method: 'POST', body: { tipo, dados } }).catch(() => undefined)
  function tirar(produto: string) {
    const item = carrinho.itens.find(i => i.produto_id === produto)
    if (!item) return
    setCarrinho(c => retirar(c, produto)); contar('item_removido', { produto: item.nome.slice(0, 200), quantidade: item.quantidade }); focar()
  }
  async function descartar() {
    if (!await confirmar({ title: 'Descartar esta venda?', description: 'Os produtos saem da tela. O descarte fica no histórico do caixa.', confirmLabel: 'Descartar', destructive: true })) return
    contar('carrinho_descartado', { itens: carrinho.itens.length, total: conta.total }); setCarrinho(() => novoCarrinho()); setDocumento(''); focar()
  }
  function esperar() {
    setG(x => ({ atual: novoCarrinho(), espera: [...x.espera, { ...x.atual, guardado_em: new Date().toISOString() }] })); setDocumento(''); setPainel(null); setAviso('Venda guardada em espera. F6 recupera.'); focar()
  }

  if (feita) return <SaleDone venda={feita} sessao={sessao} onNova={novaVenda} />
  const semNota = sessao.estado.nota_configurada ? null : 'A nota fiscal ainda não está configurada: as vendas ficam registradas, mas sem NFC-e.'
  return <>
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#e3e3de] bg-white px-4 py-2.5">
      <h1 className="text-[15px] font-semibold">{caixa.nome}</h1><span className="text-sm text-gray-500">{sessao.pessoa}</span><span className="flex-1" />
      <Button variant="ghost" size="sm" onClick={() => abrir('vendas')}>Últimas vendas</Button><Button variant="ghost" size="sm" onClick={() => abrir('movimento')}>Sangria e suprimento <Tecla t="F8" /></Button>
      <Button variant="outline" size="sm" onClick={() => abrir('fechar')}>Fechar o caixa</Button>
      {sessao.supervisor ? <Button variant="ghost" size="sm" asChild><Link href="/erp/pdv/turnos">Gestão</Link></Button> : null}
    </header>
    {semNota ? <p role="status" className="bg-amber-50 px-4 py-2 text-sm text-amber-900">{semNota}</p> : null}
    {sessao.pedir_sangria ? <p role="status" className="bg-amber-50 px-4 py-2 text-sm text-amber-900">Há bastante dinheiro na gaveta. Faça uma sangria (F8).</p> : null}
    <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-1">
      <main className="flex min-h-0 flex-col gap-3 p-4">
        <form onSubmit={enviarBusca} className="relative" role="search">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-gray-400" />
          <input ref={campo} autoFocus autoComplete="off" aria-label="Produto: código de barras, código ou nome" placeholder="Código de barras, código ou nome (3* lança três unidades)" value={texto}
            onChange={e => { setTexto(e.target.value); setLista(null) }} onKeyDown={teclaNaBusca} className="h-14 w-full rounded-lg border border-[#d5d5d0] bg-white pl-12 pr-16 text-lg outline-none focus:border-[#111]" />
          <span className="absolute right-4 top-1/2 -translate-y-1/2">{buscando ? <Loader2 className="size-5 animate-spin" /> : <Tecla t="F2" />}</span>
          {lista ? <ul role="listbox" aria-label="Produtos encontrados" className="absolute inset-x-0 top-full z-20 mt-1 max-h-[50vh] overflow-y-auto rounded-lg border border-[#d5d5d0] bg-white py-1 shadow-lg">
            {lista.registros.map((p, i) => <li key={p.id} role="option" aria-selected={i === lista.marcado}><button type="button" tabIndex={-1} onMouseEnter={() => setLista({ ...lista, marcado: i })} onClick={() => { setTexto(''); incluir(p, lista.quantidade) }}
              className={`flex w-full items-center gap-4 px-4 py-3 text-left ${i === lista.marcado ? 'bg-[#f2f2ef]' : ''}`}>
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.nome}</span><span className="text-xs text-gray-500">{[p.sku ?? p.codigo_barras, p.controla_estoque ? `${quantidade(p.disponivel ?? 0)} em estoque` : null].filter(Boolean).join(' · ')}</span></span>
              <span className="font-medium tabular-nums">{currency(p.preco)}</span></button></li>)}
            {!lista.registros.length ? <li className="px-4 py-3 text-sm text-gray-500">Nenhum produto encontrado.</li> : null}
          </ul> : null}
        </form>
        {erro ? <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">{erro}</p> : aviso ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{aviso}</p> : null}
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-[#e3e3de] bg-white">
          {carrinho.itens.length ? <ul aria-label="Itens da venda" className="divide-y divide-[#ecece8]">{carrinho.itens.map((i, n) => {
            const falta = i.disponivel !== null && i.quantidade > i.disponivel, bruto = totais({ ...carrinho, itens: [i], desconto: 0 })
            return <li key={i.produto_id} className="flex flex-wrap items-center gap-x-2 md:gap-x-4 gap-y-2 px-4 py-3">
              <span className="w-6 text-sm tabular-nums text-gray-400">{n + 1}</span>
              <span className="min-w-[160px] flex-1"><span className="block font-medium">{i.nome}</span><span className="text-xs text-gray-500">{currency(i.preco)} / {i.unidade}{i.codigo ? ` · ${i.codigo}` : ''}</span>
                {falta ? <span className="block text-xs text-amber-700">Só {quantidade(Math.max(0, i.disponivel!))} em estoque</span> : null}</span>
              <span className="flex items-center gap-1"><Button type="button" size="icon" variant="outline" className="size-10" aria-label={`Diminuir ${i.nome}`} onClick={() => i.quantidade > 1 ? setCarrinho(c => mudarItem(c, i.produto_id, { quantidade: i.quantidade - 1 })) : tirar(i.produto_id)}><Minus className="size-4" /></Button>
                <Quantidade key={i.quantidade} nome={i.nome} valor={i.quantidade} onChange={q => q > 0 ? setCarrinho(c => mudarItem(c, i.produto_id, { quantidade: q })) : tirar(i.produto_id)} />
                <Button type="button" size="icon" variant="outline" className="size-10" aria-label={`Aumentar ${i.nome}`} onClick={() => setCarrinho(c => mudarItem(c, i.produto_id, { quantidade: i.quantidade + 1 }))}><Plus className="size-4" /></Button></span>
              <span className="w-28 text-right"><span className="block font-semibold tabular-nums">{currency(bruto.total)}</span>
                <button type="button" className="text-xs text-[#245ea6] hover:underline" onClick={() => { setItemDoDesconto(i.produto_id); setPainel('desconto') }}>{i.desconto ? `desconto ${textoValor(i.desconto)}` : 'dar desconto'}</button></span>
              <Button type="button" size="icon" variant="ghost" className="size-10" aria-label={`Retirar ${i.nome}`} onClick={() => tirar(i.produto_id)}><Trash2 className="size-4" /></Button>
            </li>
          })}</ul> : <div className="grid h-full min-h-32 place-items-center p-6 text-center text-gray-500"><div><p className="text-lg">Caixa livre</p><p className="text-sm">Passe o leitor ou digite o nome do produto.</p></div></div>}
        </div>
      </main>
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-t border-[#e3e3de] bg-white p-4 md:border-l md:border-t-0">
        <Botao tecla="F3" titulo="Cliente e CPF na nota" valor={[carrinho.cliente?.nome, documento && `CPF/CNPJ ${documento}`].filter(Boolean).join(' · ') || 'Consumidor final'} onClick={() => abrir('cliente')} />
        {sessao.vendedores.length ? <label className="grid gap-1 text-xs font-medium text-gray-600">Vendedor<NativeSelect label="Vendedor" value={carrinho.vendedor_id} placeholder="Sem vendedor" options={sessao.vendedores.map(v => ({ id: String(v.id), nome: String(v.nome) }))} onChange={vendedor_id => setCarrinho(c => ({ ...c, vendedor_id }))} /></label> : null}
        <div className="grid grid-cols-2 gap-2"><Botao tecla="F4" titulo="Desconto" valor={conta.desconto ? currency(conta.desconto) : 'Nenhum'} onClick={() => abrir('desconto')} /><Botao tecla="F6" titulo="Em espera" valor={g.espera.length ? String(g.espera.length) : 'Nenhuma'} onClick={() => abrir('espera')} /></div>
        <span className="hidden flex-1 md:block" />
        {conta.desconto ? <p className="flex justify-between text-sm text-gray-600"><span>Produtos</span><span className="tabular-nums">{currency(conta.bruto)}</span></p> : null}
        <p className="flex items-baseline justify-between"><span className="text-gray-600">Total</span><strong aria-label="Total da venda" className="text-4xl font-semibold tabular-nums">{currency(conta.total)}</strong></p>
        <Button className="h-16 bg-[#c9f20a] text-xl font-semibold text-[#142000] hover:bg-[#b9df09]" disabled={!carrinho.itens.length || conta.total <= 0} onClick={() => abrir('receber')}>Receber <Tecla t="F9" /></Button>
        {carrinho.itens.length ? <Button variant="ghost" className="text-red-700" onClick={() => void descartar()}>Descartar venda</Button> : null}
      </aside>
    </div>
    {painel === 'cliente' ? <CustomerDialog cliente={carrinho.cliente} documento={documento} onClose={fechar} onSave={(cliente, doc) => { setCarrinho(c => ({ ...c, cliente })); setDocumento(doc); fechar() }} /> : null}
    {painel === 'desconto' ? <DiscountDialog carrinho={carrinho} produto={itemDoDesconto} limite={sessao.supervisor ? null : sessao.limite_desconto} onClose={fechar} onSave={valor => { setCarrinho(c => itemDoDesconto ? mudarItem(c, itemDoDesconto, { desconto: valor }) : { ...c, desconto: valor }); fechar() }} /> : null}
    {painel === 'espera' ? <HeldDialog atual={carrinho} espera={g.espera} onClose={fechar} onGuardar={esperar} onRecuperar={chave => { setG(x => { const volta = x.espera.find(c => c.chave === chave); return volta ? { atual: volta, espera: [...x.espera.filter(c => c.chave !== chave), ...(x.atual.itens.length ? [{ ...x.atual, guardado_em: new Date().toISOString() }] : [])] } : x }); setDocumento(''); fechar() }} /> : null}
    {painel === 'movimento' ? <MovementDialog onClose={fechar} onDone={texto => { fechar(); setAviso(texto); recarregar() }} /> : null}
    {painel === 'receber' ? <ReceiveDialog sessao={sessao} carrinho={carrinho} documento={documento} onClose={fechar} onPrecos={(itens, mensagem) => { novosPrecos(itens); fechar(); setErro(mensagem) }}
      onDone={venda => { setPainel(null); setFeita(venda); setCarrinho(() => novoCarrinho()); setDocumento('') }} /> : null}
    {painel === 'vendas' ? <SalesDialog turno={sessao.turno!.id} supervisor={sessao.supervisor} onClose={fechar} /> : null}
    {painel === 'fechar' ? <CloseShiftDialog turno={sessao.turno!.id} titulo={caixa.nome} aberta={carrinho.itens.length > 0 || g.espera.length > 0} onClose={fechar} onDone={() => { apagarGuardados(empresa, pessoa); recarregar() }} /> : null}
  </>
}

export const Tecla = ({ t }: { t: string }) => <kbd className="rounded border border-current/25 px-1.5 py-0.5 text-[11px] font-medium opacity-60">{t}</kbd>
function Botao({ tecla, titulo, valor, onClick }: { tecla: string; titulo: string; valor: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="min-w-0 rounded-md border border-[#dfdfdc] px-3 py-2.5 text-left hover:bg-[#fafaf8]"><span className="flex items-center justify-between gap-2 text-xs text-gray-600">{titulo}<Tecla t={tecla} /></span><span className="mt-1 block truncate text-sm font-medium">{valor}</span></button>
}
function Quantidade({ nome, valor, onChange }: { nome: string; valor: number; onChange: (q: number) => void }) {
  const [texto, setTexto] = useState(String(valor).replace('.', ','))
  const aplicar = () => { const q = Number(texto.replace(',', '.')); if (Number.isFinite(q) && texto.trim() && q >= 0 && q <= 1e6 && q !== valor) onChange(Math.round(q * 10000) / 10000); else setTexto(String(valor).replace('.', ',')) }
  return <input aria-label={`Quantidade de ${nome}`} inputMode="decimal" className="h-10 w-16 rounded-md border border-[#dfdfdc] text-center tabular-nums" value={texto} onFocus={e => e.target.select()} onChange={e => setTexto(e.target.value)} onBlur={aplicar} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); aplicar() } }} />
}
