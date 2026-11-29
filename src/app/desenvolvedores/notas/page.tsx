// Documentação pública da API das Notas, gerada da especificação (a mesma fonte da API, do CLI e do conector).
import { BASE_NOTAS, comandoCliNotas, especificacaoNotas, VERSAO_NOTAS } from '@/products/notas/server/apiV1'
import { OPERACOES_NOTAS } from '@/products/notas/server/operacoes'

export const metadata = { title: 'API das Notas · Otto', description: 'Referência da API v1 das Notas do Otto: páginas em Markdown, bases de dados, comentários, histórico, compartilhamento e artefatos.' }
export const dynamic = 'force-static'

type Prop = { type?: string; description?: string; enum?: string[]; default?: unknown; format?: string; items?: Prop; properties?: Record<string, Prop>; required?: string[]; anyOf?: Prop[]; additionalProperties?: unknown }
const tipo = (p: Prop): string => p.enum ? p.enum.map(v => `"${v}"`).join(' | ') : p.anyOf ? p.anyOf.map(tipo).join(' | ') : p.type === 'array' ? `${p.items ? tipo(p.items) : 'valor'}[]` : p.format ? `${p.type} (${p.format})` : p.type ?? 'objeto'
const METODO: Record<string, string> = { GET: 'bg-[#e8f3ff] text-[#1d5fa8]', POST: 'bg-[#e9f7ec] text-[#22743a]', PUT: 'bg-[#fff4e0] text-[#8a5a00]', PATCH: 'bg-[#fff4e0] text-[#8a5a00]', DELETE: 'bg-[#fdecec] text-[#a33]' }
const ancora = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-')

function Campos({ props, req, nivel = 0 }: { props: Record<string, Prop>; req: string[]; nivel?: number }) {
  if (nivel > 3) return null
  return <ul className={`grid gap-1.5 ${nivel ? 'mt-1.5 border-l border-[#eee] pl-3' : ''}`}>{Object.entries(props).map(([k, p]) => <li key={k} className="text-[13px] leading-relaxed">
    <code className="font-mono text-[12.5px] font-semibold text-[#111]">{k}</code> <span className="font-mono text-[11.5px] text-[#888]">{tipo(p)}</span>
    {req.includes(k) ? <span className="ml-1 text-[11px] font-medium text-[#a33]">obrigatório</span> : null}
    {p.default !== undefined ? <span className="ml-1 text-[11px] text-[#888]">padrão {JSON.stringify(p.default)}</span> : null}
    {p.description ? <span className="block text-[#555]">{p.description}</span> : null}
    {p.items?.properties ? <Campos props={p.items.properties} req={p.items.required ?? []} nivel={nivel + 1} /> : null}
    {p.properties ? <Campos props={p.properties} req={p.required ?? []} nivel={nivel + 1} /> : null}
  </li>)}</ul>
}

export default function Page() {
  const spec = especificacaoNotas() as unknown as { paths: Record<string, Record<string, { parameters: { name: string; in: string; required: boolean; schema: Prop; description?: string }[]
    requestBody?: { content: { 'application/json': { schema: Prop } } } }>> }
  const grupos = [...new Set(OPERACOES_NOTAS.map(o => o.grupo))]
  return <main className="min-h-screen bg-white text-[#111]">
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-[220px_1fr] md:px-8">
      <nav aria-label="Seções" className="md:sticky md:top-6 md:h-[calc(100vh-3rem)] md:overflow-y-auto">
        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Otto Notas API</p>
        <ul className="grid gap-0.5 text-[13.5px]">
          {['Começando', 'Autenticação', 'Gravar com segurança', 'Erros', 'CLI', ...grupos].map(g => <li key={g}><a className="block rounded px-2 py-1 text-[#333] hover:bg-[#f5f5f5]" href={`#${ancora(g)}`}>{g}</a></li>)}
        </ul>
      </nav>
      <article className="grid min-w-0 gap-10">
        <section id="comecando" className="grid gap-3">
          <h1 className="text-[30px] font-semibold tracking-[-0.02em]">API das Notas <span className="text-[15px] font-normal text-[#888]">v{VERSAO_NOTAS}</span></h1>
          <p className="text-[15px] text-[#444]">Páginas, bases de dados, comentários, histórico, compartilhamento e artefatos das Notas, por HTTP e JSON: {OPERACOES_NOTAS.length} operações, as mesmas do conector do Claude e do ChatGPT e do CLI.
            O conteúdo entra e sai em <b>Markdown</b>. Endereço base: <code className="rounded bg-[#f4f4f4] px-1.5 py-0.5 text-[13px]">https://ottogestao.com.br{BASE_NOTAS}</code>.</p>
          <p className="text-[14px] text-[#444]">Especificação OpenAPI 3.1: <a className="text-[#1d5fa8] underline" href={`${BASE_NOTAS}/openapi.json`}>{BASE_NOTAS}/openapi.json</a>.</p>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`# buscar
curl -H "Authorization: Bearer $OTTO_API_KEY" "https://ottogestao.com.br${BASE_NOTAS}/busca?q=reunião"

# criar uma página com Markdown
curl -X POST -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" \\
  -d '{"titulo":"Plano de dezembro","conteudo":"## Metas\\n- [ ] Lançar a campanha\\n- [ ] Fechar o mês"}' \\
  https://ottogestao.com.br${BASE_NOTAS}/paginas

# tarefas em andamento de uma base
curl -X POST -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" \\
  -d '{"filtros":[{"propriedade":"Status","valor":"Em andamento"}]}' \\
  https://ottogestao.com.br${BASE_NOTAS}/bases/BASE_ID/consulta`}</pre>
        </section>
        <section id="autenticacao" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Autenticação</h2>
          <p>Crie uma chave em <b>Analytics → API e chaves</b> com acesso às Notas (só lê, ou lê e altera) e envie <code>Authorization: Bearer otto_sk_…</code>. A chave age como a pessoa que a criou:
            vê o espaço Equipe, o Particular dela e as páginas restritas em que ela é convidada — nada mais. Até 120 pedidos por minuto por chave.</p>
        </section>
        <section id="gravar-com-seguranca" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Gravar com segurança</h2>
          <p><b>Sem derrubar quem está editando:</b> acrescentar, substituir trecho e trocar o conteúdo entram no documento colaborativo da página; quem está com ela aberta vê o texto chegar, sem recarregar e sem perder o que escrevia. O antes fica no histórico.</p>
          <p><b>Idempotency-Key</b> em toda gravação: repetir com a mesma chave devolve a mesma resposta (<code>Idempotent-Replayed: true</code>) em vez de gravar de novo.</p>
          <p><b>Bases:</b> filtros e valores usam os nomes das propriedades e das opções, como na tela (<code>{`{"Status": "Feito"}`}</code>).</p>
        </section>
        <section id="erros" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Erros</h2>
          <p><code>{`{ "erro": "mensagem em português" }`}</code> com o status: 400 dados inválidos, 401 sem chave ou revogada, 403 sem escopo ou sem permissão na página, 404 não encontrada (ou sem acesso), 409 conflito (versão, página bloqueada, trecho repetido), 429 limite.</p>
        </section>
        <section id="cli" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">CLI</h2>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`curl -o otto.mjs https://ottogestao.com.br/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs notas ajuda
node otto.mjs notas buscar --q reunião
node otto.mjs notas acrescentar --id PAGINA_ID --conteudo "- [ ] nova tarefa"`}</pre>
        </section>
        {grupos.map(g => <section key={g} id={ancora(g)} className="grid gap-4">
          <h2 className="text-[20px] font-semibold">{g}</h2>
          {OPERACOES_NOTAS.filter(o => o.grupo === g).map(o => {
            const d = spec.paths[o.caminho][o.metodo.toLowerCase()]
            const corpo = d.requestBody?.content['application/json'].schema
            return <div key={o.id} id={o.id} className="grid gap-2 rounded-xl border border-[#ececec] p-4">
              <div className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] font-semibold ${METODO[o.metodo]}`}>{o.metodo}</span>
                <code className="break-all font-mono text-[13px]">{BASE_NOTAS}{o.caminho}</code>
                <span className="ml-auto text-[11.5px] text-[#888]">notas:{o.escopo} · CLI: {comandoCliNotas(o)}{o.ferramenta ? ` · MCP: ${o.ferramenta}` : ''}</span></div>
              <h3 className="text-[15px] font-semibold">{o.titulo}</h3>
              <p className="text-[13.5px] text-[#555]">{o.descricao}</p>
              {d.parameters.length ? <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Parâmetros</p>
                <Campos props={Object.fromEntries(d.parameters.map(p => [`${p.name}${p.in === 'path' ? ' (caminho)' : p.in === 'header' ? ' (cabeçalho)' : ''}`, { ...p.schema, description: p.description }]))}
                  req={d.parameters.filter(p => p.required).map(p => `${p.name}${p.in === 'path' ? ' (caminho)' : p.in === 'header' ? ' (cabeçalho)' : ''}`)} /></div> : null}
              {corpo?.properties && Object.keys(corpo.properties).length ? <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Corpo (JSON)</p><Campos props={corpo.properties} req={corpo.required ?? []} /></div> : null}
            </div>
          })}
        </section>)}
      </article>
    </div>
  </main>
}
