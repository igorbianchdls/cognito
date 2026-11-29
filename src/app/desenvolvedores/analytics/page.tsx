// Documentação pública da API do Analytics, gerada das operações (a mesma fonte da API, do conector e do CLI).
import { BASE, comandoCli, especificacao, VERSAO } from '@/products/analytics/server/api'
import { OPERACOES } from '@/products/analytics/server/operacoes'

export const metadata = { title: 'API do Analytics · Otto', description: 'Referência da API v1 do Otto Analytics: autenticação, limites, erros e todas as operações.' }
export const dynamic = 'force-static'

type Prop = { type?: string; description?: string; enum?: string[]; default?: unknown; format?: string; items?: Prop; properties?: Record<string, Prop>; minimum?: number; maximum?: number }
const tipo = (p: Prop): string => p.enum ? p.enum.map(v => `"${v}"`).join(' | ') : p.type === 'array' ? `${p.items ? tipo(p.items) : 'valor'}[]` : p.format ? `${p.type} (${p.format})` : p.type ?? 'qualquer'
const METODO: Record<string, string> = { GET: 'bg-[#e8f3ff] text-[#1d5fa8]', POST: 'bg-[#e9f7ec] text-[#22743a]', PUT: 'bg-[#fff4e0] text-[#8a5a00]', PATCH: 'bg-[#fff4e0] text-[#8a5a00]', DELETE: 'bg-[#fdecec] text-[#a33]' }

function Campos({ props, req, nivel = 0 }: { props: Record<string, Prop>; req: string[]; nivel?: number }) {
  return <ul className={`grid gap-1.5 ${nivel ? 'mt-1.5 border-l border-[#eee] pl-3' : ''}`}>{Object.entries(props).map(([k, p]) => <li key={k} className="text-[13px] leading-relaxed">
    <code className="font-mono text-[12.5px] font-semibold text-[#111]">{k}</code> <span className="font-mono text-[11.5px] text-[#888]">{tipo(p)}</span>
    {req.includes(k) ? <span className="ml-1 text-[11px] font-medium text-[#a33]">obrigatório</span> : null}
    {p.default !== undefined ? <span className="ml-1 text-[11px] text-[#888]">padrão {JSON.stringify(p.default)}</span> : null}
    {p.description ? <span className="block text-[#555]">{p.description}</span> : null}
    {p.items?.properties ? <Campos props={p.items.properties} req={(p.items as { required?: string[] }).required ?? []} nivel={nivel + 1} /> : null}
    {p.properties ? <Campos props={p.properties} req={(p as { required?: string[] }).required ?? []} nivel={nivel + 1} /> : null}
  </li>)}</ul>
}

export default function Page() {
  const spec = especificacao() as unknown as { paths: Record<string, Record<string, { parameters: { name: string; in: string; required: boolean; schema: Prop; description?: string }[]
    requestBody?: { content: { 'application/json': { schema: { properties: Record<string, Prop>; required?: string[] } } } } }>> }
  const grupos = [...new Set(OPERACOES.map(o => o.grupo))]
  return <main className="min-h-screen bg-white text-[#111]">
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-[220px_1fr] md:px-8">
      <nav aria-label="Seções" className="md:sticky md:top-6 md:h-[calc(100vh-3rem)] md:overflow-y-auto">
        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Otto Analytics API</p>
        <ul className="grid gap-0.5 text-[13.5px]">
          {['Começando', 'Autenticação', 'Limites e erros', 'CLI', ...grupos].map(g => <li key={g}><a className="block rounded px-2 py-1 text-[#333] hover:bg-[#f5f5f5]" href={`#${g.toLowerCase().replace(/\s+/g, '-')}`}>{g}</a></li>)}
        </ul>
      </nav>
      <article className="grid min-w-0 gap-10">
        <section id="começando" className="grid gap-3">
          <h1 className="text-[30px] font-semibold tracking-[-0.02em]">API do Analytics <span className="text-[15px] font-normal text-[#888]">v{VERSAO}</span></h1>
          <p className="text-[15px] text-[#444]">Tudo o que o Analytics faz nas telas — relatórios, funis, retenção, pessoas, coortes, flags, experimentos, pesquisas, gravações e SQL — por HTTP e JSON. São {OPERACOES.length} operações,
            as mesmas do conector do Claude e do ChatGPT e do CLI. Endereço base: <code className="rounded bg-[#f4f4f4] px-1.5 py-0.5 text-[13px]">https://ottogestao.com.br{BASE}</code>.</p>
          <p className="text-[14px] text-[#444]">Especificação OpenAPI 3.1 (para gerar clientes, Postman, Insomnia): <a className="text-[#1d5fa8] underline" href={`${BASE}/openapi.json`}>{BASE}/openapi.json</a>.</p>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`# 1. os sites da empresa
curl -H "Authorization: Bearer $OTTO_API_KEY" https://ottogestao.com.br${BASE}/sites

# 2. canais dos últimos 30 dias
curl -H "Authorization: Bearer $OTTO_API_KEY" https://ottogestao.com.br${BASE}/sites/SITE_ID/relatorios/canais

# 3. um funil
curl -X POST -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" \\
  -d '{"passos":[{"evento":"$pageview"},{"evento":"compra"}]}' \\
  https://ottogestao.com.br${BASE}/sites/SITE_ID/consultas/funil`}</pre>
        </section>
        <section id="autenticação" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Autenticação</h2>
          <p>Crie uma chave em <b>Analytics → API e chaves</b> e envie no cabeçalho <code>Authorization: Bearer otto_sk_…</code>. A chave aparece uma vez; o Otto guarda só uma impressão dela.</p>
          <p>A chave age como a pessoa que a criou, só na empresa em que foi criada, com as mesmas regras de acesso das telas: se a pessoa sair da empresa ou passar a só visualizar, a chave perde o acesso junto.
            Escopos: <code>analytics:leitura</code> (consultas) e <code>analytics:escrita</code> (criar, alterar e apagar). Revogar para na hora.</p>
          <p>Dentro do Otto (navegador com login) as mesmas rotas funcionam sem chave.</p>
        </section>
        <section id="limites-e-erros" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Limites e erros</h2>
          <p>Até 120 pedidos por minuto por chave (acima disso, 429). Cada consulta tem até 20 segundos; o SQL, 15 segundos e 1000 linhas. Períodos de até 400 dias.</p>
          <p>Datas em <code>AAAA-MM-DD</code>, no horário de Brasília, com o fim incluído. Sem datas: os últimos 30 dias. Em GET, listas e objetos vão na URL em JSON (ex.: <code>segmento=[{`{"campo":"aparelho","valor":"mobile"}`}]</code>).</p>
          <p>Erros vêm como <code>{`{ "erro": "mensagem em português" }`}</code> com o status: 400 dados inválidos, 401 sem chave ou chave revogada, 403 sem o escopo ou perfil só de leitura, 404 não encontrado (ou de outra empresa), 409 nome repetido, 429 limite, 504 consulta lenta.</p>
        </section>
        <section id="cli" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">CLI</h2>
          <p>Um arquivo, sem instalar nada além do Node 18+. Os comandos saem da especificação (sempre em dia com a API).</p>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`curl -o otto.mjs https://ottogestao.com.br/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs ajuda                 # todos os comandos
node otto.mjs listar-sites
node otto.mjs relatorio --site SITE_ID --nome canais --de 2026-11-01
node otto.mjs funil --site SITE_ID --passos '[{"evento":"$pageview"},{"evento":"compra"}]'
node otto.mjs sql --site SITE_ID --sql "SELECT count(*) FROM eventos"`}</pre>
        </section>
        {grupos.map(g => <section key={g} id={g.toLowerCase().replace(/\s+/g, '-')} className="grid gap-4">
          <h2 className="text-[20px] font-semibold">{g}</h2>
          {OPERACOES.filter(o => o.grupo === g).map(o => {
            const d = spec.paths[o.caminho][o.metodo.toLowerCase()]
            const corpo = d.requestBody?.content['application/json'].schema
            return <div key={o.id} id={o.id} className="grid gap-2 rounded-xl border border-[#ececec] p-4">
              <div className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] font-semibold ${METODO[o.metodo]}`}>{o.metodo}</span>
                <code className="break-all font-mono text-[13px]">{BASE}{o.caminho}</code><span className="ml-auto text-[11.5px] text-[#888]">analytics:{o.escopo} · CLI: {comandoCli(o)} · MCP: {o.ferramenta}</span></div>
              <h3 className="text-[15px] font-semibold">{o.titulo}</h3>
              <p className="text-[13.5px] text-[#555]">{o.descricao}</p>
              {d.parameters.length ? <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Parâmetros</p>
                <Campos props={Object.fromEntries(d.parameters.map(p => [p.name + (p.in === 'path' ? ' (caminho)' : ''), { ...p.schema, description: p.description }]))} req={d.parameters.filter(p => p.required).map(p => p.name + (p.in === 'path' ? ' (caminho)' : ''))} /></div> : null}
              {corpo && Object.keys(corpo.properties).length ? <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Corpo (JSON)</p><Campos props={corpo.properties} req={corpo.required ?? []} /></div> : null}
            </div>
          })}
        </section>)}
      </article>
    </div>
  </main>
}
