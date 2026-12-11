'use client'

// API e chaves (Configurações → API e chaves): criar e revogar as chaves de API da empresa (a chave aparece uma vez),
// com o exemplo de uso e os links para a documentação, a especificação OpenAPI e o CLI. Vale para todos os produtos;
// ?produto=erp (o atalho do ERP) já deixa marcado o acesso de leitura daquele produto.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'next/navigation'
import { api } from './api'
import { Card, campoCls, Notice, Page, perigo, primario, quando, secundario, Vazio } from './ui'

const semAssinatura = () => () => undefined
const NOME = { analytics: 'Analytics', erp: 'ERP', notas: 'Notas', crm: 'CRM' } as const

type Chave = { id: string; nome: string; prefixo: string; criado_por: string; escopos: string[]; ultimo_uso: string | null; revogada_em: string | null; created_at: string }

export function ChavesView() {
  const [chaves, setChaves] = useState<Chave[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [nome, setNome] = useState('')
  type Acesso = 'nenhum' | 'leitura' | 'escrita'
  const produto = useSearchParams().get('produto')
  const inicial = { analytics: 'nenhum', erp: 'nenhum', notas: 'nenhum', crm: 'nenhum', ...(produto && produto in NOME ? { [produto]: 'leitura' } : {}) } as { analytics: Acesso; erp: Acesso; notas: Acesso; crm: Acesso }
  const [acesso, setAcesso] = useState(inicial)
  const [nova, setNova] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const recarregar = useCallback(async () => {
    try { setChaves((await api<{ chaves: Chave[] }>('chaves')).chaves); setErro(null) } catch (e) { setErro((e as Error).message) }
  }, [])
  useEffect(() => { const t = setTimeout(() => void recarregar(), 0); return () => clearTimeout(t) }, [recarregar])
  const criar = async () => {
    if (!nome.trim()) { setErro('Dê um nome à chave (ex.: Planilha do financeiro).'); return }
    try {
      const escopos = (['analytics', 'erp', 'notas', 'crm'] as const).flatMap(p => acesso[p] === 'nenhum' ? [] : acesso[p] === 'escrita' ? [`${p}:leitura`, `${p}:escrita`] : [`${p}:leitura`])
      if (!escopos.length) { setErro('Escolha o acesso a pelo menos um produto (ERP, CRM, Notas ou Analytics).'); return }
      const r = await api<{ segredo: string }>('chaves', { json: { nome, escopos } })
      setNova(r.segredo); setCopiado(false); setNome(''); setAcesso(inicial); await recarregar()
    } catch (e) { setErro((e as Error).message) }
  }
  const origem = useSyncExternalStore(semAssinatura, () => window.location.origin, () => 'https://ottogestao.com.br')
  return <Page title="API e chaves" subtitle="Use o ERP, o CRM, as Notas e o Analytics de outros sistemas, agentes de IA, planilhas, scripts e do terminal. A chave age como você, só nesta empresa.">
    <div className="grid gap-4">
      <Card title="Chave ou conector?">
        <div className="grid gap-2 text-[13px] text-[#333]">
          <p><b>Claude ou ChatGPT:</b> não precisa de chave. Adicione o conector do Otto, entre com a sua conta e escolha a empresa; o agente usa as ferramentas do Otto com as suas permissões, e o que altera dados pede a sua confirmação.</p>
          <p><b>Outros agentes de IA</b> (Cursor, Claude Code, n8n, agentes próprios): crie uma chave abaixo e use o servidor MCP do Otto com ela, sem login. O agente recebe as mesmas ferramentas do Claude e do ChatGPT, só as dos escopos da chave, e o que altera dados continua em duas etapas (prévia e confirmação).</p>
          <p><b>Sistemas e scripts</b> (Make, Zapier, planilhas, terminal): chamam a API do Otto com a chave; a especificação OpenAPI de cada produto descreve as operações.</p>
        </div>
      </Card>
      <Card title="Nova chave">
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="Nome da chave" placeholder="Ex.: Planilha do financeiro" value={nome} maxLength={80} onChange={e => setNome(e.target.value)} className={`${campoCls} min-w-[240px] flex-1`} />
          {(['analytics', 'erp', 'notas', 'crm'] as const).map(p => <label key={p} className="flex items-center gap-1.5 text-[13px] text-[#333]">{NOME[p]}
            <select aria-label={`Acesso ao ${NOME[p]}`} value={acesso[p]} onChange={e => setAcesso({ ...acesso, [p]: e.target.value as Acesso })} className={campoCls}>
              <option value="nenhum">sem acesso</option><option value="leitura">só lê</option><option value="escrita">lê e altera</option></select></label>)}
          <button type="button" className={primario} onClick={() => void criar()}>Criar chave</button>
        </div>
        <p className="mt-2 text-[12px] text-[#888]">No ERP, a chave também segue as permissões do seu perfil (ex.: quem não baixa títulos, não baixa pela API). Ela segue o seu perfil: se você sair da empresa ou passar a só visualizar, ela perde o acesso junto.</p>
        {nova ? <div className="mt-3 grid gap-2 rounded-xl border border-[#cfe8d4] bg-[#f3fbf5] p-3" data-chave-nova>
          <p className="text-[13px] font-medium text-[#1f5e2c]">Copie agora: esta é a única vez que a chave aparece.</p>
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-white px-2.5 py-2 font-mono text-[12.5px] text-[#111]" data-segredo>{nova}</code>
            <button type="button" className={secundario} onClick={() => { void navigator.clipboard?.writeText(nova).then(() => setCopiado(true)) }}>{copiado ? 'Copiada' : 'Copiar'}</button>
            <button type="button" className={secundario} onClick={() => setNova(null)}>Pronto</button></div>
        </div> : null}
      </Card>
      {erro ? <p role="alert" className="text-[13px] text-[#a33]">{erro}</p> : null}
      {!chaves ? <div className="h-24 animate-pulse rounded-2xl bg-[#f0f0f0]" /> : !chaves.length ? <Vazio titulo="Nenhuma chave ainda">Crie uma chave para usar a API ou o CLI.</Vazio>
        : <Card className="p-0"><ul className="divide-y divide-[#f2f2f2]">{chaves.map(c => <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3" data-chave>
          <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium text-[#111]">{c.nome} {c.revogada_em ? <span className="ml-1 rounded bg-[#f3f3f3] px-1.5 py-0.5 text-[11px] font-normal text-[#888]">revogada</span> : null}</span>
            <span className="block text-[12px] text-[#888]"><code>{c.prefixo}…</code> · {(['analytics', 'erp', 'notas', 'crm'] as const).filter(p => c.escopos.includes(`${p}:leitura`)).map(p => `${NOME[p]} ${c.escopos.includes(`${p}:escrita`) ? 'lê e altera' : 'só lê'}`).join(' · ')} · criada {quando(c.created_at)} · último uso {c.ultimo_uso ? quando(c.ultimo_uso) : 'nunca'}</span></span>
          {!c.revogada_em ? <button type="button" className={perigo} onClick={async () => { if (!confirm(`Revogar a chave "${c.nome}"? O que usa ela para de funcionar na hora.`)) return
            try { await api(`chaves/${c.id}`, { method: 'DELETE' }); await recarregar() } catch (e) { setErro((e as Error).message) } }}>Revogar</button> : null}
        </li>)}</ul></Card>}
      <Card title="Como usar">
        <div className="grid gap-3 text-[13px] text-[#333]">
          <p>Envie a chave no cabeçalho <code>Authorization</code>. Exemplo: os sites e os totais dos últimos 30 dias.</p>
          <pre className="overflow-x-auto rounded-lg bg-[#111] p-3 text-[12px] leading-relaxed text-[#eee]">{`curl -H "Authorization: Bearer otto_sk_…" ${origem}/api/analytics/v1/sites

curl -H "Authorization: Bearer otto_sk_…" \\
  "${origem}/api/analytics/v1/sites/SITE_ID/relatorios/totais"`}</pre>
          <p>Num agente de IA, como servidor MCP (HTTP). Ele vê só as ferramentas dos escopos da chave; Drive e Editor de vídeo ficam no conector com login.</p>
          <pre className="overflow-x-auto rounded-lg bg-[#111] p-3 text-[12px] leading-relaxed text-[#eee]" data-mcp>{`{
  "mcpServers": {
    "otto": {
      "type": "http",
      "url": "${origem}/api/agentes/mcp",
      "headers": { "Authorization": "Bearer otto_sk_…" }
    }
  }
}`}</pre>
          <p>No terminal, com o CLI (Node 18 ou mais novo):</p>
          <pre className="overflow-x-auto rounded-lg bg-[#111] p-3 text-[12px] leading-relaxed text-[#eee]">{`curl -o otto.mjs ${origem}/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs listar-sites
node otto.mjs relatorio --site SITE_ID --nome canais --de 2026-11-01`}</pre>
          <div className="flex flex-wrap gap-2">
            <a className={secundario} href="/desenvolvedores/analytics" target="_blank" rel="noreferrer">Documentação: Analytics</a>
            <a className={secundario} href="/desenvolvedores/erp" target="_blank" rel="noreferrer">Documentação: ERP</a>
            <a className={secundario} href="/desenvolvedores/notas" target="_blank" rel="noreferrer">Documentação: Notas</a>
            <a className={secundario} href="/desenvolvedores/crm" target="_blank" rel="noreferrer">Documentação: CRM</a>
            <a className={secundario} href="/api/analytics/v1/openapi.json" target="_blank" rel="noreferrer">Especificação OpenAPI</a>
            <a className={secundario} href="/sdk/otto-cli.mjs" download>Baixar o CLI</a>
          </div>
          <Notice>No Claude e no ChatGPT, prefira o conector que entra com a sua conta (sem chave): o MCP com chave é para agentes que não fazem login.</Notice>
        </div>
      </Card>
    </div>
  </Page>
}
