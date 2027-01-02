'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpActionBar, ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { TIPOS_PAGAMENTO_PDV, type TipoPagamentoPdv } from '@/products/erp/regras/pdv'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import { CONFIGURACAO_PADRAO, type CaixaPdv, type ConfiguracaoCaixa } from '@/products/erp/shared/pdv'
import { Aviso, Tabela, useLista } from '../ecommerce/comum'
import { DialogActions, DialogError, ErrorBanner, Field, NativeSelect, erpJson, errorMessage, inputClass, type Option } from '../vendas/commercialUi'
import { AvisoValor, lerValor, nomeForma, textoValor } from './comum'

type Opcoes = { contas: (Option & { tipo: string })[]; locais: Option[]; categorias: (Option & { tipo: string })[]; tabelas: Option[]; metodos: (Option & { tipo: string })[] }
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']

export function RegistersPage() {
  const sessao = useLista<SessaoPdv>('/api/erp/pdv/sessao'), { data, loading, error, reload } = useLista<{ registros: CaixaPdv[] }>('/api/erp/pdv/caixas'), opcoes = useLista<Opcoes>('/api/erp/pdv/caixas/opcoes')
  const [editando, setEditando] = useState<CaixaPdv | 'novo' | null>(null), [aviso, setAviso] = useState<string | null>(null), [erro, setErro] = useState<string | null>(null), estado = sessao.data?.estado
  async function alternar(c: CaixaPdv) {
    setErro(null)
    try { await erpJson(`/api/erp/pdv/caixas/${c.id}`, { method: 'PATCH', body: { ativo: !c.ativo, versao: c.versao } }); setAviso(c.ativo ? 'Caixa desativado.' : 'Caixa ativado.'); reload() } catch (e) { setErro(errorMessage(e, 'Não foi possível mudar.')) }
  }
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Frente de caixa" title="Caixas" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpActionBar actions={[{ label: 'Novo caixa', primary: true, disabled: !opcoes.data, onClick: () => setEditando('novo') }]} />
    <ErrorBanner error={erro ?? error ?? opcoes.error ?? sessao.error} />{aviso ? <Aviso>{aviso}</Aviso> : null}
    {estado && !estado.ativo ? <Ativacao estado={estado} onDone={() => { setAviso('Frente de caixa ativada.'); sessao.reload() }} /> : null}
    <Tabela colunas={['Caixa', 'Formas de pagamento', 'Nota', 'Em uso por', 'Situação', '']} loading={loading} tem={Boolean(data?.registros.length)} vazio="Nenhum caixa cadastrado" vazioTexto="Cadastre um caixa para cada gaveta da loja.">
      {data?.registros.map(c => <TableRow key={c.id}><TableCell className="font-medium">{c.nome}</TableCell><TableCell className="whitespace-normal">{c.configuracao.formas.map(f => nomeForma(f.tipo)).join(', ')}</TableCell><TableCell>{c.configuracao.emitir_nota === 'sempre' ? 'Em toda venda' : 'O operador escolhe'}</TableCell><TableCell>{c.operador ?? '—'}</TableCell>
        <TableCell><ErpStatusBadge status={c.ativo ? 'ativo' : 'inativo'} tone={c.ativo ? 'success' : 'default'} /></TableCell><TableCell className="text-right"><ErpRowActions items={[{ label: 'Editar', onClick: () => setEditando(c) }, { label: c.ativo ? 'Desativar' : 'Ativar', destructive: c.ativo, onClick: () => void alternar(c) }]} /></TableCell></TableRow>)}
    </Tabela>
    {editando && opcoes.data ? <Formulario caixa={editando === 'novo' ? null : editando} opcoes={opcoes.data} onClose={() => setEditando(null)} onDone={() => { setEditando(null); setAviso('Caixa salvo.'); reload(); opcoes.reload() }} /> : null}
  </div>
}

function Ativacao({ estado, onDone }: { estado: SessaoPdv['estado']; onDone: () => void }) {
  const [uf, setUf] = useState(estado.uf ?? ''), [confirmo, setConfirmo] = useState(false), [erro, setErro] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  async function ativar() {
    setSalvando(true); setErro(null)
    try { await erpJson('/api/erp/pdv/ativacao', { method: 'POST', body: { uf, confirmo: true } }); onDone() } catch (e) { setErro(errorMessage(e, 'Não foi possível ativar.')); setSalvando(false) }
  }
  return <section aria-label="Ativar a frente de caixa" className="mx-5 my-5 grid max-w-2xl gap-3 rounded-md border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950 md:mx-8 lg:mx-10"><h2 className="text-base font-semibold">Ative a frente de caixa</h2>
    <p>A frente de caixa do Otto não é ligada à maquininha: a pessoa cobra nela e informa a forma de pagamento aqui. {estado.aviso.mensagem}</p>
    {!estado.uf ? <Field label="Estado da empresa" className="max-w-40"><select className={inputClass} value={uf} onChange={e => setUf(e.target.value)}><option value="">Selecione</option>{UFS.map(u => <option key={u}>{u}</option>)}</select></Field> : null}
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4" checked={confirmo} onChange={e => setConfirmo(e.target.checked)} /><span>Confirmei com o contador que a empresa pode usar a maquininha não integrada{uf ? ` em ${uf}` : ''}.</span></label><DialogError error={erro} />
    <Button className="w-fit" disabled={!uf || !confirmo || salvando} onClick={() => void ativar()}>{salvando ? <Loader2 className="size-4 animate-spin" /> : null}Ativar a frente de caixa</Button></section>
}

function Formulario({ caixa, opcoes, onClose, onDone }: { caixa: CaixaPdv | null; opcoes: Opcoes; onClose: () => void; onDone: () => void }) {
  const bancos = opcoes.contas.filter(c => c.tipo !== 'caixa'), dinheiro = opcoes.contas.filter(c => c.tipo === 'caixa')
  const [v, setV] = useState({ nome: caixa?.nome ?? '', local_estoque_id: caixa?.local_estoque_id ?? '', conta_recebimentos_id: caixa?.conta_recebimentos_id ?? (bancos.length === 1 ? bancos[0].id : ''), conta_dinheiro_id: caixa?.conta_dinheiro_id ?? '', conta_cofre_id: caixa?.conta_cofre_id ?? '',
    tabela_preco_id: caixa?.tabela_preco_id ?? '', categoria_id: caixa?.categoria_id ?? '', categoria_saida_id: caixa?.categoria_saida_id ?? '' })
  const [c, setC] = useState<ConfiguracaoCaixa>(caixa?.configuracao ?? CONFIGURACAO_PADRAO), [limite, setLimite] = useState(c.avisar_dinheiro_acima ? textoValor(c.avisar_dinheiro_acima) : ''), [salvando, setSalvando] = useState(false), [erro, setErro] = useState<string | null>(null)
  const campo = (id: keyof typeof v, label: string, lista: Option[], vazio: string) => <div className="grid gap-1.5"><span className="text-xs font-medium text-gray-600">{label}</span><NativeSelect label={label} value={v[id]} placeholder={vazio} options={lista} onChange={x => setV({ ...v, [id]: x })} /></div>
  const metodos = (tipo: TipoPagamentoPdv) => opcoes.metodos.filter(m => tipo === 'dinheiro' ? m.tipo === 'dinheiro' : tipo === 'pix' ? m.tipo === 'pix' : tipo.startsWith('cartao') ? m.tipo.startsWith('cartao') : m.tipo !== 'dinheiro')
  const num = (x: string) => x ? Number(x) : null
  async function salvar() {
    setSalvando(true); setErro(null)
    try {
      const corpo = { nome: v.nome.trim(), local_estoque_id: num(v.local_estoque_id), conta_recebimentos_id: Number(v.conta_recebimentos_id), conta_dinheiro_id: num(v.conta_dinheiro_id), conta_cofre_id: num(v.conta_cofre_id), tabela_preco_id: num(v.tabela_preco_id), categoria_id: num(v.categoria_id), categoria_saida_id: num(v.categoria_saida_id),
        configuracao: { ...c, avisar_dinheiro_acima: limite.trim() ? lerValor(limite) : null } }
      await erpJson(caixa ? `/api/erp/pdv/caixas/${caixa.id}` : '/api/erp/pdv/caixas', caixa ? { method: 'PATCH', body: { ...corpo, versao: caixa.versao } } : { method: 'POST', body: corpo }); onDone()
    } catch (e) { setErro(errorMessage(e, 'Não foi possível salvar.')); setSalvando(false) }
  }
  return <Dialog open onOpenChange={x => { if (!x) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>{caixa ? `Editar ${caixa.nome}` : 'Novo caixa'}</DialogTitle></DialogHeader>
    <div className="grid gap-5 py-1"><div className="grid gap-4 sm:grid-cols-2">
      <Field label="Nome"><input autoFocus className={inputClass} maxLength={60} placeholder="Ex.: Caixa 1" value={v.nome} onChange={e => setV({ ...v, nome: e.target.value })} /></Field>
      {campo('conta_recebimentos_id', 'Conta de cartão e Pix', bancos, 'Selecione')}{campo('conta_dinheiro_id', 'Conta do dinheiro da gaveta', dinheiro, caixa ? 'Manter' : 'Criar para este caixa')}{campo('conta_cofre_id', 'Conta do cofre', opcoes.contas, caixa ? 'Manter' : 'Usar o cofre da loja')}
      {campo('local_estoque_id', 'Local do estoque', opcoes.locais, 'Local padrão da empresa')}{campo('tabela_preco_id', 'Tabela de preço', opcoes.tabelas, 'Preço do cadastro')}
      {campo('categoria_id', 'Categoria das vendas', opcoes.categorias.filter(x => x.tipo === 'receita'), 'Padrão do ERP')}{campo('categoria_saida_id', 'Categoria das devoluções em dinheiro', opcoes.categorias.filter(x => x.tipo === 'despesa'), 'Escolher para poder devolver')}</div>
      <fieldset className="grid gap-2"><legend className="mb-1.5 text-xs font-medium text-gray-600">Formas de pagamento aceitas (e a forma do ERP, com a taxa da maquininha)</legend>{TIPOS_PAGAMENTO_PDV.map(tipo => { const f = c.formas.find(x => x.tipo === tipo), mudar = (nova: typeof f | null) => setC({ ...c, formas: TIPOS_PAGAMENTO_PDV.flatMap(t => t === tipo ? nova ? [nova] : [] : c.formas.filter(x => x.tipo === t)) })
        return <div key={tipo} className="grid items-center gap-2 sm:grid-cols-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={Boolean(f)} onChange={e => mudar(e.target.checked ? { tipo, metodo_pagamento_id: null } : null)} />{nomeForma(tipo)}</label>
          {f ? <NativeSelect label={`Forma do ERP para ${nomeForma(tipo)}`} value={f.metodo_pagamento_id ? String(f.metodo_pagamento_id) : ''} placeholder="Sem taxa" options={metodos(tipo)} onChange={x => mudar({ tipo, metodo_pagamento_id: num(x) })} /> : null}</div> })}</fieldset>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Nota fiscal"><select className={inputClass} value={c.emitir_nota} onChange={e => setC({ ...c, emitir_nota: e.target.value as 'sempre' })}><option value="sempre">Emitir em toda venda</option><option value="perguntar">O operador escolhe em cada venda</option></select></Field>
        <Field label="Como o Pix é recebido (vai na nota)"><select className={inputClass} value={c.pix_codigo} onChange={e => setC({ ...c, pix_codigo: e.target.value as '17' })}><option value="20">Chave ou placa fixa</option><option value="17">QR Code gerado em cada venda</option></select></Field>
        <Field label="Sugerir sangria acima de (R$)"><input className={inputClass} inputMode="decimal" placeholder="Não avisar" value={limite} onChange={e => setLimite(e.target.value)} /></Field><AvisoValor texto={limite} /></div><DialogError error={erro} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={salvando} label="Salvar" disabled={!v.nome.trim() || !v.conta_recebimentos_id || !c.formas.length || (limite.trim() !== '' && lerValor(limite) === null)} />
  </DialogContent></Dialog>
}
