'use client'

// Tokens (Configurações › Tokens): os tokens de API da empresa numa tabela (nome, escopo, tipo, último uso), com filtro,
// seleção para revogar vários e a janela de criação (nome, escopo por produto e validade). O token aparece uma vez.
// Vale para todos os produtos; ?produto=erp (o atalho do ERP) já deixa marcado o acesso de leitura daquele produto.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check, ChevronDown, Copy, KeyRound, ListFilter, Loader2, MoreHorizontal, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

async function api<T>(caminho: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/plataforma/${caminho}`, { method: init.method ?? (init.json ? 'POST' : 'GET'), cache: 'no-store',
    ...(init.json !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.json) } : {}) })
  const corpo = await res.json().catch(() => ({})) as T & { erro?: string }
  if (!res.ok) throw new Error(corpo.erro ?? 'Não foi possível concluir.')
  return corpo
}

const semAssinatura = () => () => undefined
const PRODUTOS = ['erp', 'crm'] as const
type Produto = (typeof PRODUTOS)[number]
const NOME: Record<Produto, string> = { erp: 'ERP', crm: 'CRM' }
type Acesso = 'nenhum' | 'leitura' | 'escrita'
const VALIDADES: Array<[string, string]> = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '1 ano'], ['', 'Sem validade']]

type Chave = { id: string; nome: string; prefixo: string; criado_por: string; escopos: string[]; ultimo_uso: string | null; revogada_em: string | null; expira_em: string | null; created_at: string }
type Situacao = 'ativo' | 'expirado' | 'revogado'

const data = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/ de /g, ' ').replace('.', '')
const situacao = (c: Chave): Situacao => c.revogada_em ? 'revogado' : c.expira_em && new Date(c.expira_em) <= new Date() ? 'expirado' : 'ativo'
function ultimoUso(iso: string | null) {
  if (!iso) return 'Nunca'
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 120) return 'Agora há pouco'
  if (s < 3600) return `há ${Math.round(s / 60)} min`
  if (s < 86400) return `há ${Math.round(s / 3600)} h`
  if (s < 86400 * 7) return `há ${Math.round(s / 86400)} d`
  return new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace(/ de /g, ' ').replace('.', '')
}
function linhaDatas(c: Chave) {
  const criado = `Criado ${data(c.created_at)}`
  const s = situacao(c)
  if (s === 'revogado') return `${criado} · Revogado ${data(c.revogada_em!)}`
  if (!c.expira_em) return `${criado} · Não expira`
  return `${criado} · ${s === 'expirado' ? 'Expirou' : 'Expira'} ${data(c.expira_em)}`
}
const acessos = (c: Chave) => PRODUTOS.filter(p => c.escopos.includes(`${p}:leitura`)).map(p => ({ p, escrita: c.escopos.includes(`${p}:escrita`) }))

const botaoEscuro = 'inline-flex h-9 items-center justify-center gap-2 rounded-md bg-[#111] px-3.5 text-[14px] font-medium text-white transition hover:bg-[#333] disabled:opacity-50'
const botaoClaro = 'inline-flex h-9 items-center justify-center gap-2 rounded-md border border-[#e5e5e5] bg-white px-3.5 text-[14px] font-medium text-[#111] transition hover:bg-[#f5f5f5] disabled:opacity-50'
const campo = 'h-10 w-full rounded-md border border-[#e5e5e5] bg-white px-3 text-[14px] text-[#111] outline-none placeholder:text-[#a1a1a1] focus:border-[#111] focus:ring-2 focus:ring-[#e5e5e5]'

function IconeToken({ s }: { s: Situacao }) {
  return <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${s === 'ativo' ? 'bg-gradient-to-br from-[#38bdf8] to-[#2563eb] text-white' : 'bg-[#ededed] text-[#8f8f8f]'}`}>
    <KeyRound className="size-4" aria-hidden />
  </span>
}

function Escopo({ c }: { c: Chave }) {
  const lista = acessos(c)
  return <div className="flex flex-wrap gap-1.5">{lista.map(({ p, escrita }) =>
    <span key={p} className="inline-flex items-center gap-1 rounded-full border border-[#e5e5e5] bg-white px-2 py-0.5 text-[12px] text-[#333]" title={escrita ? 'Lê e altera' : 'Só lê'}>
      <span className={`size-1.5 rounded-full ${escrita ? 'bg-[#f59e0b]' : 'bg-[#10b981]'}`} aria-hidden />{NOME[p]}<span className="text-[#8f8f8f]">{escrita ? 'lê e altera' : 'só lê'}</span>
    </span>)}</div>
}

export function ChavesView() {
  const produto = useSearchParams().get('produto')
  const acessoInicial = useMemo(() => ({ erp: 'nenhum', crm: 'nenhum', ...(produto && produto in NOME ? { [produto]: 'leitura' } : {}) }) as Record<Produto, Acesso>, [produto])
  const [chaves, setChaves] = useState<Chave[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [filtroSituacao, setFiltroSituacao] = useState<Situacao[]>([])
  const [filtroProduto, setFiltroProduto] = useState<Produto[]>([])
  const [selecionadas, setSelecionadas] = useState<string[]>([])
  const [criando, setCriando] = useState(false)
  const [nome, setNome] = useState(''), [acesso, setAcesso] = useState(acessoInicial), [validade, setValidade] = useState('90')
  const [erroForm, setErroForm] = useState<string | null>(null), [ocupado, setOcupado] = useState(false)
  const [nova, setNova] = useState<string | null>(null), [copiado, setCopiado] = useState(false)
  const [revogar, setRevogar] = useState<Chave[] | null>(null)

  const recarregar = useCallback(async () => {
    try { setChaves((await api<{ chaves: Chave[] }>('chaves')).chaves); setErro(null) } catch (e) { setErro((e as Error).message) }
  }, [])
  useEffect(() => { const t = setTimeout(() => void recarregar(), 0); return () => clearTimeout(t) }, [recarregar])

  const visiveis = useMemo(() => (chaves ?? []).filter(c => (!filtroSituacao.length || filtroSituacao.includes(situacao(c)))
    && (!filtroProduto.length || filtroProduto.some(p => c.escopos.includes(`${p}:leitura`)))), [chaves, filtroSituacao, filtroProduto])
  const ativasVisiveis = visiveis.filter(c => situacao(c) === 'ativo')
  const todasMarcadas = ativasVisiveis.length > 0 && ativasVisiveis.every(c => selecionadas.includes(c.id))

  function abrirCriacao() { setNome(''); setAcesso(acessoInicial); setValidade('90'); setErroForm(null); setNova(null); setCopiado(false); setCriando(true) }
  async function criar() {
    if (!nome.trim()) { setErroForm('Dê um nome ao token (ex.: Planilha do financeiro).'); return }
    const escopos = PRODUTOS.flatMap(p => acesso[p] === 'nenhum' ? [] : acesso[p] === 'escrita' ? [`${p}:leitura`, `${p}:escrita`] : [`${p}:leitura`])
    if (!escopos.length) { setErroForm('Escolha o acesso a pelo menos um produto.'); return }
    setOcupado(true); setErroForm(null)
    try {
      const r = await api<{ segredo: string }>('chaves', { json: { nome, escopos, validade_dias: validade ? Number(validade) : null } })
      setNova(r.segredo); setCopiado(false); await recarregar()
    } catch (e) { setErroForm((e as Error).message) } finally { setOcupado(false) }
  }
  async function confirmarRevogacao() {
    if (!revogar) return
    setOcupado(true)
    try {
      for (const c of revogar) await api(`chaves/${c.id}`, { method: 'DELETE' })
      setSelecionadas(atual => atual.filter(id => !revogar.some(c => c.id === id))); setRevogar(null); await recarregar()
    } catch (e) { setErro((e as Error).message); setRevogar(null) } finally { setOcupado(false) }
  }
  const alternar = <T,>(lista: T[], item: T) => lista.includes(item) ? lista.filter(x => x !== item) : [...lista, item]
  const filtros = filtroSituacao.length + filtroProduto.length
  const origem = useSyncExternalStore(semAssinatura, () => window.location.origin, () => 'https://ottogestao.com.br')

  return <div className="mx-auto w-full max-w-[1040px] px-4 py-10 md:px-8 md:py-14">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#111]">Tokens</h1>
        <p className="mt-1.5 text-[14px] text-[#666]">Cada token age com as suas permissões, só nesta empresa e nos produtos do escopo.</p>
      </div>
      <button type="button" className={botaoEscuro} onClick={abrirCriacao}>Criar token</button>
    </header>

    <div className="mt-6 flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#e5e5e5] bg-white px-3 text-[13px] font-medium text-[#333] hover:bg-[#f5f5f5]">
            <ListFilter className="size-3.5" aria-hidden />{filtros ? `Filtros (${filtros})` : 'Adicionar filtro'}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuLabel>Situação</DropdownMenuLabel>
          {([['ativo', 'Ativos'], ['expirado', 'Expirados'], ['revogado', 'Revogados']] as const).map(([v, rotulo]) =>
            <DropdownMenuCheckboxItem key={v} checked={filtroSituacao.includes(v)} onSelect={e => e.preventDefault()} onCheckedChange={() => setFiltroSituacao(f => alternar(f, v))}>{rotulo}</DropdownMenuCheckboxItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Produto</DropdownMenuLabel>
          {PRODUTOS.map(p => <DropdownMenuCheckboxItem key={p} checked={filtroProduto.includes(p)} onSelect={e => e.preventDefault()} onCheckedChange={() => setFiltroProduto(f => alternar(f, p))}>{NOME[p]}</DropdownMenuCheckboxItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      {[...filtroSituacao.map(s => ({ k: 's' + s, t: { ativo: 'Ativos', expirado: 'Expirados', revogado: 'Revogados' }[s], tirar: () => setFiltroSituacao(f => f.filter(x => x !== s)) })),
        ...filtroProduto.map(p => ({ k: 'p' + p, t: NOME[p], tirar: () => setFiltroProduto(f => f.filter(x => x !== p)) }))].map(f =>
        <span key={f.k} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#f2f2f2] pl-3 pr-1.5 text-[13px] text-[#333]">{f.t}
          <button type="button" aria-label={`Tirar o filtro ${f.t}`} className="rounded-full p-0.5 hover:bg-[#e5e5e5]" onClick={f.tirar}><X className="size-3.5" /></button></span>)}
    </div>

    {erro ? <p role="alert" className="mt-4 text-[13px] text-[#c00]">{erro}</p> : null}

    <div className="mt-5 overflow-hidden rounded-lg border border-[#e5e5e5] bg-white">
      <div className="hidden grid-cols-[1fr_220px_120px_96px_36px] items-center gap-4 border-b border-[#ededed] bg-[#fafafa] px-4 py-2.5 text-[13px] text-[#666] md:grid">
        <label className="flex items-center gap-3">
          <input type="checkbox" className="size-4 accent-[#111]" aria-label="Selecionar todos" checked={todasMarcadas} disabled={!ativasVisiveis.length}
            onChange={() => setSelecionadas(todasMarcadas ? [] : ativasVisiveis.map(c => c.id))} />
          {selecionadas.length ? <span className="flex items-center gap-3 text-[#111]">{selecionadas.length} selecionado(s)
            <button type="button" className="font-medium text-[#c00] hover:underline" onClick={() => setRevogar((chaves ?? []).filter(c => selecionadas.includes(c.id)))}>Revogar</button></span> : 'Selecionar todos'}
        </label>
        <span>Escopo</span><span>Tipo</span><span className="text-right">Último uso</span><span />
      </div>
      {!chaves ? <div className="grid gap-3 p-4">{[0, 1, 2].map(i => <div key={i} className="h-10 animate-pulse rounded bg-[#f2f2f2]" />)}</div>
        : !visiveis.length ? <div className="px-6 py-14 text-center">
          <p className="text-[14px] font-medium text-[#111]">{chaves.length ? 'Nenhum token com esses filtros' : 'Nenhum token ainda'}</p>
          <p className="mt-1 text-[13px] text-[#666]">{chaves.length ? 'Tire um filtro para ver os outros.' : 'Crie um token para usar a API, o servidor MCP ou o CLI.'}</p>
        </div>
        : <ul className="divide-y divide-[#ededed]">{visiveis.map(c => {
          const s = situacao(c), ativa = s === 'ativo'
          return <li key={c.id} data-chave className={`grid grid-cols-[1fr_36px] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[1fr_220px_120px_96px_36px] ${ativa ? '' : 'bg-[#fcfcfc]'}`}>
            <div className="flex min-w-0 items-center gap-3">
              <input type="checkbox" className="size-4 shrink-0 accent-[#111]" aria-label={`Selecionar ${c.nome}`} disabled={!ativa}
                checked={selecionadas.includes(c.id)} onChange={() => setSelecionadas(sel => alternar(sel, c.id))} />
              <IconeToken s={s} />
              <div className="min-w-0">
                <p className="flex items-center gap-2 truncate text-[14px] font-medium text-[#111]">{c.nome}
                  {!ativa ? <span className="rounded-full bg-[#f2f2f2] px-2 py-0.5 text-[11px] font-normal text-[#666]">{s === 'revogado' ? 'revogado' : 'expirado'}</span> : null}</p>
                <p className="truncate text-[13px] text-[#666]">{linhaDatas(c)}</p>
              </div>
            </div>
            <div className="col-start-1 md:col-start-auto"><Escopo c={c} /></div>
            <div className="col-start-1 text-[13px] md:col-start-auto"><p className="text-[#111]">Token de API</p><p className="truncate font-mono text-[12px] text-[#8f8f8f]">{c.prefixo}…</p></div>
            <p className="col-start-1 text-[13px] text-[#666] md:col-start-auto md:text-right">{ultimoUso(c.ultimo_uso)}</p>
            <div className="col-start-2 row-start-1 flex justify-end md:col-start-auto md:row-start-auto">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`Ações de ${c.nome}`} className="rounded-md p-1.5 text-[#666] hover:bg-[#f2f2f2] hover:text-[#111]"><MoreHorizontal className="size-4" /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void navigator.clipboard?.writeText(c.prefixo)}>Copiar o início do token</DropdownMenuItem>
                  {ativa ? <DropdownMenuItem className="text-[#c00] focus:text-[#c00]" onSelect={() => setRevogar([c])}>Revogar</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </li>
        })}</ul>}
    </div>

    <details id="como-usar" className="group mt-8 rounded-lg border border-[#e5e5e5] bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-[14px] font-medium text-[#111]">Como usar os tokens
        <ChevronDown className="size-4 text-[#666] transition group-open:rotate-180" aria-hidden /></summary>
      <div className="grid gap-3 border-t border-[#ededed] px-5 py-4 text-[13px] text-[#333]">
        <p><b>Claude ou ChatGPT:</b> não precisa de token. Adicione o conector do Otto e entre com a sua conta; o que altera dados pede a sua confirmação.</p>
        <p><b>Outros agentes de IA</b> (Cursor, Claude Code, n8n, agentes próprios): use o servidor MCP do Otto com um token. O agente vê só as ferramentas do escopo, e o que altera dados continua em duas etapas (prévia e confirmação).</p>
        <pre className="overflow-x-auto rounded-md bg-[#111] p-3 text-[12px] leading-relaxed text-[#eee]" data-mcp>{`{
  "mcpServers": {
    "otto": {
      "type": "http",
      "url": "${origem}/api/agentes/mcp",
      "headers": { "Authorization": "Bearer otto_sk_…" }
    }
  }
}`}</pre>
        <p><b>Sistemas e scripts</b> (Make, Zapier, planilhas, terminal): envie o token no cabeçalho <code>Authorization</code>.</p>
        <pre className="overflow-x-auto rounded-md bg-[#111] p-3 text-[12px] leading-relaxed text-[#eee]">{`curl -H "Authorization: Bearer otto_sk_…" ${origem}/api/erp/v1/vendas

curl -o otto.mjs ${origem}/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs erp vendas-listar --tabela`}</pre>
        <p className="text-[#666]">No ERP, o token também segue as permissões do seu perfil: se você sair da empresa ou passar a só visualizar, ele perde o acesso junto.</p>
        <div className="flex flex-wrap gap-2">
          {([['/desenvolvedores/erp', 'Documentação: ERP'], ['/desenvolvedores/crm', 'Documentação: CRM'],
            ['/api/erp/v1/openapi.json', 'Especificação OpenAPI: ERP'], ['/api/crm/v1/openapi.json', 'Especificação OpenAPI: CRM']] as const).map(([href, t]) => <a key={href} className={botaoClaro} href={href} target="_blank" rel="noreferrer">{t}</a>)}
          <a className={botaoClaro} href="/sdk/otto-cli.mjs" download>Baixar o CLI</a>
        </div>
      </div>
    </details>

    <Dialog open={criando} onOpenChange={v => { if (!ocupado) setCriando(v) }}>
      <DialogContent className="max-w-[480px] gap-0 overflow-hidden p-0">
        {nova ? <div className="grid gap-4 p-6" data-chave-nova>
          <DialogTitle className="text-[18px] font-semibold">Token criado</DialogTitle>
          <DialogDescription className="text-[14px] text-[#666]">Copie agora: esta é a única vez que o token aparece. Guarde num lugar seguro.</DialogDescription>
          <code className="break-all rounded-md border border-[#e5e5e5] bg-[#fafafa] px-3 py-2.5 font-mono text-[12.5px] text-[#111]" data-segredo>{nova}</code>
          <div className="flex justify-end gap-2">
            <button type="button" className={botaoClaro} onClick={() => { void navigator.clipboard?.writeText(nova).then(() => setCopiado(true)) }}>
              {copiado ? <Check className="size-4" /> : <Copy className="size-4" />}{copiado ? 'Copiado' : 'Copiar'}</button>
            <button type="button" className={botaoEscuro} onClick={() => setCriando(false)}>Pronto</button>
          </div>
        </div> : <>
          <div className="grid gap-5 p-6">
            <div>
              <DialogTitle className="text-[18px] font-semibold">Criar token</DialogTitle>
              <DialogDescription className="mt-1.5 text-[14px] text-[#666]">Dê um nome que diga onde o token vai ser usado e escolha o que ele pode acessar.</DialogDescription>
            </div>
            <label className="grid gap-1.5 text-[13px] font-medium text-[#111]">Nome do token
              <input autoFocus aria-label="Nome do token" placeholder="Novo token" value={nome} maxLength={80} onChange={e => setNome(e.target.value)} className={campo} /></label>
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-[13px] font-medium text-[#111]">Escopo</legend>
              <div className="divide-y divide-[#ededed] rounded-md border border-[#e5e5e5]">
                {PRODUTOS.map(p => <div key={p} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="text-[14px] text-[#111]">{NOME[p]}</span>
                  <select aria-label={`Acesso ao ${NOME[p]}`} value={acesso[p]} onChange={e => setAcesso({ ...acesso, [p]: e.target.value as Acesso })}
                    className="h-8 rounded-md border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111]">
                    <option value="nenhum">Sem acesso</option><option value="leitura">Só lê</option><option value="escrita">Lê e altera</option></select>
                </div>)}
              </div>
            </fieldset>
            <label className="grid gap-1.5 text-[13px] font-medium text-[#111]">Validade
              <select aria-label="Validade" value={validade} onChange={e => setValidade(e.target.value)} className={campo}>
                {VALIDADES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
            <p className="text-[13px] text-[#666]">Saiba mais em <a href="#como-usar" className="text-[#0070f3] hover:underline" onClick={() => setCriando(false)}>Como usar os tokens</a>.</p>
            {erroForm ? <p role="alert" className="text-[13px] text-[#c00]">{erroForm}</p> : null}
          </div>
          <div className="flex items-center justify-between border-t border-[#ededed] bg-[#fafafa] px-6 py-3">
            <button type="button" className={botaoClaro} disabled={ocupado} onClick={() => setCriando(false)}>Cancelar</button>
            <button type="button" className={botaoEscuro} disabled={ocupado} onClick={() => void criar()}>{ocupado ? <Loader2 className="size-4 animate-spin" /> : null}Criar token</button>
          </div>
        </>}
      </DialogContent>
    </Dialog>

    <Dialog open={!!revogar} onOpenChange={v => { if (!v && !ocupado) setRevogar(null) }}>
      <DialogContent className="max-w-[420px] gap-0 overflow-hidden p-0">
        <div className="grid gap-2 p-6">
          <DialogTitle className="text-[18px] font-semibold">{revogar && revogar.length > 1 ? `Revogar ${revogar.length} tokens` : 'Revogar token'}</DialogTitle>
          <DialogDescription className="text-[14px] text-[#666]">
            {revogar && revogar.length === 1 ? `"${revogar[0].nome}" para de funcionar na hora.` : 'Eles param de funcionar na hora.'} O que usa o token (agentes, planilhas, scripts) deixa de acessar o Otto. Não dá para desfazer.
          </DialogDescription>
        </div>
        <div className="flex items-center justify-between border-t border-[#ededed] bg-[#fafafa] px-6 py-3">
          <button type="button" className={botaoClaro} disabled={ocupado} onClick={() => setRevogar(null)}>Cancelar</button>
          <button type="button" className="inline-flex h-9 items-center gap-2 rounded-md bg-[#d00] px-3.5 text-[14px] font-medium text-white hover:bg-[#b00] disabled:opacity-50" disabled={ocupado} onClick={() => void confirmarRevogacao()}>
            {ocupado ? <Loader2 className="size-4 animate-spin" /> : null}Revogar</button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
}
