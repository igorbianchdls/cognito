// Documentação pública da API do CRM, gerada da especificação (a mesma fonte da API, do CLI e do conector).
import { BASE_CRM, comandoCliCrm, VERSAO_CRM } from '@/products/crm/server/api/apiV1'
import { especificacaoCrm, OPERACOES } from '@/products/plataforma/server/apiV1'
import { EVENTOS_CRM } from '@/products/crm/server/integracoes/webhooksSaida'

export const metadata = { title: 'API do CRM · Otto', description: 'Referência da API v1 do CRM do Otto: atendimento, contatos, empresas, negócios, atividades, campos personalizados, ERP e webhooks.' }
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
  const spec = especificacaoCrm() as unknown as { paths: Record<string, Record<string, { parameters: { name: string; in: string; required: boolean; schema: Prop; description?: string }[]
    requestBody?: { content: { 'application/json': { schema: Prop } } } }>> }
  const grupos = [...new Set(OPERACOES.map(o => o.grupo))]
  return <main className="min-h-screen bg-white text-[#111]">
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-[220px_1fr] md:px-8">
      <nav aria-label="Seções" className="md:sticky md:top-6 md:h-[calc(100vh-3rem)] md:overflow-y-auto">
        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Otto CRM API</p>
        <ul className="grid gap-0.5 text-[13.5px]">
          {['Começando', 'Autenticação', 'Gravar com segurança', 'Webhooks de saída', 'Erros', 'CLI', ...grupos].map(g => <li key={g}><a className="block rounded px-2 py-1 text-[#333] hover:bg-[#f5f5f5]" href={`#${ancora(g)}`}>{g}</a></li>)}
        </ul>
      </nav>
      <article className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10 break-words">
        <section id="comecando" className="grid gap-3">
          <h1 className="text-[30px] font-semibold tracking-[-0.02em]">API do CRM <span className="text-[15px] font-normal text-[#888]">v{VERSAO_CRM}</span></h1>
          <p className="text-[15px] text-[#444]">Atendimento de WhatsApp, Instagram e Messenger, contatos, empresas, negócios, atividades, campos personalizados, pontuação, segmentos, ligação com o ERP e webhooks, por HTTP e JSON: {OPERACOES.length} operações,
            as mesmas do conector do Claude e do ChatGPT, do CLI e das telas do CRM. Endereço base: <code className="rounded bg-[#f4f4f4] px-1.5 py-0.5 text-[13px]">https://ottogestao.com.br{BASE_CRM}</code>.</p>
          <p className="text-[14px] text-[#444]">Especificação OpenAPI 3.1: <a className="text-[#1d5fa8] underline" href={`${BASE_CRM}/openapi.json`}>{BASE_CRM}/openapi.json</a>.</p>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`# buscar contatos
curl -H "Authorization: Bearer $OTTO_API_KEY" "https://ottogestao.com.br${BASE_CRM}/contatos?busca=maria"

# criar um negócio com produtos
curl -X POST -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" -H "Idempotency-Key: pedido-123" \\
  -d '{"titulo":"Plano anual","contato_id":"CONTATO_ID","itens":[{"nome":"Plano anual","quantidade":1,"valor_unitario":4800}]}' \\
  https://ottogestao.com.br${BASE_CRM}/negocios

# mover para Ganho
curl -X PATCH -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" \\
  -d '{"etapa":"Ganho"}' https://ottogestao.com.br${BASE_CRM}/negocios/NEGOCIO_ID`}</pre>
        </section>
        <section id="autenticacao" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Autenticação</h2>
          <p>Crie uma chave em <b>Configurações › Tokens</b> com acesso ao CRM (só lê, ou lê e altera) e envie <code>Authorization: Bearer otto_sk_…</code>. A chave age como a pessoa que a criou, com o perfil dela na empresa
            (quem só visualiza não altera nada). Até 120 pedidos por minuto por chave.</p>
        </section>
        <section id="gravar-com-seguranca" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Gravar com segurança</h2>
          <p><b>Idempotency-Key</b> em toda gravação: repetir com a mesma chave devolve a mesma resposta (<code>Idempotent-Replayed: true</code>) em vez de gravar de novo — use em integrações que podem repetir o envio.</p>
          <p><b>Sem duplicar:</b> criar contato ou empresa com o mesmo telefone, e-mail, nome ou CNPJ de um existente responde 409 com o id dele (envie <code>mesmo_se_duplicado</code> para criar assim mesmo). A importação atualiza quem já existe.</p>
          <p><b>Mensagens ao cliente</b> (<code>POST /conversas/{'{id}'}/mensagens</code>) saem de verdade pelo WhatsApp, Instagram ou Messenger e só dentro da janela de 24 h da Meta.</p>
          <p><b>Campos personalizados</b> vão em <code>campos</code>, pela chave ou pelo nome (<code>{`{"Data de aniversário": "1990-05-02"}`}</code>), e são conferidos pelo tipo.</p>
        </section>
        <section id="webhooks-de-saida" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Webhooks de saída</h2>
          <p>Cadastre um endereço https (<code>POST {BASE_CRM}/webhooks</code>) para receber os eventos: {EVENTOS_CRM.map(e => <span key={e}><code>{e}</code> </span>)}.
            Cada entrega é um POST JSON <code>{`{ "evento", "empresa_id", "em", "dados" }`}</code> com o cabeçalho <code>X-Otto-Assinatura: t=&lt;segundos&gt;,v1=&lt;HMAC-SHA256 de &quot;t.corpo&quot; com o segredo&gt;</code>.
            Responda 2xx em até 10 s; senão tentamos de novo (1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h). O segredo aparece só ao criar.</p>
        </section>
        <section id="erros" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Erros</h2>
          <p><code>{`{ "erro": "mensagem em português", "codigo": "…" }`}</code> com o status: 400 dados inválidos, 401 sem chave ou revogada, 403 sem escopo ou perfil só de visualização, 404 não encontrado, 409 duplicado ou conflito (janela de 24 h, etapa com negócios), 429 limite.</p>
        </section>
        <section id="cli" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">CLI</h2>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`curl -o otto.mjs https://ottogestao.com.br/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs crm ajuda
node otto.mjs crm buscar-contatos --busca maria --tabela
node otto.mjs crm previsao-vendas --meses 3`}</pre>
        </section>
        {grupos.map(g => <section key={g} id={ancora(g)} className="grid gap-4">
          <h2 className="text-[20px] font-semibold">{g}</h2>
          {OPERACOES.filter(o => o.grupo === g).map(o => {
            const d = spec.paths[o.caminho][o.metodo.toLowerCase()]
            const corpo = d.requestBody?.content['application/json'].schema
            return <div key={o.id} id={o.id} className="grid gap-2 rounded-xl border border-[#ececec] p-4">
              <div className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] font-semibold ${METODO[o.metodo]}`}>{o.metodo}</span>
                <code className="break-all font-mono text-[13px]">{BASE_CRM}{o.caminho}</code>
                <span className="ml-auto text-[11.5px] text-[#888]">crm:{o.escopo} · CLI: {comandoCliCrm(o)}{o.ferramenta ? ` · MCP: ${o.ferramenta}` : ''}</span></div>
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
