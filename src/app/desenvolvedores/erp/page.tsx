// Documentação pública da API do ERP, gerada da especificação (a mesma fonte da API, do CLI e do conector).
import { BASE_ERP, comandoCliErp, especificacaoErp, VERSAO_ERP } from '@/products/erp/api/v1/especificacao'
import { OPERACOES_ERP } from '@/products/erp/api/v1/operacoes'

export const metadata = { title: 'API do ERP · Otto', description: 'Referência da API v1 do ERP do Otto: autenticação, limites, erros, repetição segura e todas as operações.' }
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

export default async function Page() {
  const spec = await especificacaoErp() as unknown as { paths: Record<string, Record<string, { parameters: { name: string; in: string; required: boolean; schema: Prop; description?: string }[]
    requestBody?: { content: { 'application/json': { schema: Prop } } } }>> }
  const grupos = [...new Set(OPERACOES_ERP.map(o => o.grupo))]
  return <main className="min-h-screen bg-white text-[#111]">
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-[220px_1fr] md:px-8">
      <nav aria-label="Seções" className="md:sticky md:top-6 md:h-[calc(100vh-3rem)] md:overflow-y-auto">
        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#888]">Otto ERP API</p>
        <ul className="grid gap-0.5 text-[13.5px]">
          {['Começando', 'Autenticação', 'Gravar com segurança', 'Erros', 'CLI', ...grupos].map(g => <li key={g}><a className="block rounded px-2 py-1 text-[#333] hover:bg-[#f5f5f5]" href={`#${ancora(g)}`}>{g}</a></li>)}
        </ul>
      </nav>
      <article className="grid min-w-0 gap-10">
        <section id="comecando" className="grid gap-3">
          <h1 className="text-[30px] font-semibold tracking-[-0.02em]">API do ERP <span className="text-[15px] font-normal text-[#888]">v{VERSAO_ERP}</span></h1>
          <p className="text-[15px] text-[#444]">Tudo o que o ERP faz nas telas, por HTTP e JSON: {OPERACOES_ERP.length} operações em cadastros, vendas, orçamentos, ordens de serviço, contratos, NFS-e (simulada), compras, estoque,
            financeiro, conciliação, planejamento, relatórios e dados. São as mesmas regras das telas — permissões do perfil, crédito, desconto máximo, período fechado, versão. Endereço base: <code className="rounded bg-[#f4f4f4] px-1.5 py-0.5 text-[13px]">https://ottogestao.com.br{BASE_ERP}</code>.</p>
          <p className="text-[14px] text-[#444]">Especificação OpenAPI 3.1: <a className="text-[#1d5fa8] underline" href={`${BASE_ERP}/openapi.json`}>{BASE_ERP}/openapi.json</a>.</p>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`# clientes
curl -H "Authorization: Bearer $OTTO_API_KEY" https://ottogestao.com.br${BASE_ERP}/clientes?query=silva

# contas a receber
curl -H "Authorization: Bearer $OTTO_API_KEY" https://ottogestao.com.br${BASE_ERP}/titulos/receber

# registrar um recebimento (com Idempotency-Key: repetir não paga duas vezes)
curl -X POST -H "Authorization: Bearer $OTTO_API_KEY" -H "content-type: application/json" \\
  -H "Idempotency-Key: pedido-123-parcela-1" \\
  -d '{"values":{"valor":150,"conta_financeira_id":3,"data_pagamento":"2026-11-29"}}' \\
  https://ottogestao.com.br${BASE_ERP}/parcelas/receber/PARCELA_ID/baixar`}</pre>
        </section>
        <section id="autenticacao" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Autenticação</h2>
          <p>Crie uma chave em <b>Analytics → API e chaves</b> com acesso ao ERP (só lê, ou lê e altera) e envie <code>Authorization: Bearer otto_sk_…</code>. A chave age como a pessoa que a criou, só na empresa em que foi criada,
            com o perfil dela: quem não baixa títulos não baixa pela API; quem é vendedor restrito só vê as próprias vendas. Se a pessoa sair da empresa, a chave para.</p>
          <p>Escopos: <code>erp:leitura</code> (GET) e <code>erp:escrita</code> (o resto). Até 120 pedidos por minuto por chave (acima, 429). Consultas: até 10 s; gravações: até 30 s.</p>
        </section>
        <section id="gravar-com-seguranca" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Gravar com segurança</h2>
          <p><b>Idempotency-Key</b>: envie em toda gravação. Repetir o mesmo pedido com a mesma chave (ex.: depois de um tempo esgotado) devolve a mesma resposta, com o cabeçalho <code>Idempotent-Replayed: true</code>, em vez de gravar de novo.
            A mesma chave com outro corpo responde 409 <code>IDEMPOTENCY_CONFLICT</code>. Respostas guardadas por 2 dias.</p>
          <p><b>Versão</b>: leia o registro, guarde <code>versao</code> e envie em <code>expectedVersion</code> ao alterar ou excluir; nos títulos, use o ETag no cabeçalho <code>If-Match</code>. Se alguém alterou antes, a resposta é 409 <code>VERSION_CONFLICT</code>: leia de novo e refaça.</p>
          <p>Datas em <code>AAAA-MM-DD</code>; valores em reais com ponto (<code>150.5</code>). Corpos de criação vêm em <code>{`{ "values": { … } }`}</code>.</p>
        </section>
        <section id="erros" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">Erros</h2>
          <p><code>{`{ "error": { "code": "…", "message": "mensagem em português", "details": … } }`}</code> com o status: 400 parâmetros, 401 sem chave ou chave revogada, 403 sem escopo ou perfil sem a permissão, 404 não encontrado (ou de outra empresa),
            409 VERSION_CONFLICT, PERIOD_CLOSED, INVALID_STATE ou IDEMPOTENCY_CONFLICT, 422 regra do ERP (ex.: CREDIT_LIMIT_EXCEEDED, PURCHASE_HAS_RECEIPTS), 428 falta If-Match, 429 limite.</p>
        </section>
        <section id="cli" className="grid gap-2 text-[14px] text-[#444]">
          <h2 className="text-[20px] font-semibold text-[#111]">CLI</h2>
          <pre className="overflow-x-auto rounded-xl bg-[#111] p-4 text-[12.5px] leading-relaxed text-[#eee]">{`curl -o otto.mjs https://ottogestao.com.br/sdk/otto-cli.mjs
export OTTO_API_KEY=otto_sk_…
node otto.mjs erp ajuda
node otto.mjs erp clientes-listar --query silva --tabela
node otto.mjs erp vendas-confirmar --id 42 --values '{"expectedVersion":3}'`}</pre>
        </section>
        {grupos.map(g => <section key={g} id={ancora(g)} className="grid gap-4">
          <h2 className="text-[20px] font-semibold">{g}</h2>
          {OPERACOES_ERP.filter(o => o.grupo === g).map(o => {
            const d = spec.paths[o.caminho][o.metodo.toLowerCase()]
            const corpo = d.requestBody?.content['application/json'].schema
            return <div key={o.id} id={o.id} className="grid gap-2 rounded-xl border border-[#ececec] p-4">
              <div className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] font-semibold ${METODO[o.metodo]}`}>{o.metodo}</span>
                <code className="break-all font-mono text-[13px]">{BASE_ERP}{o.caminho}</code>
                <span className="ml-auto text-[11.5px] text-[#888]">erp:{o.escopo}{o.capacidade ? ` · ${o.capacidade}` : ''} · CLI: {comandoCliErp(o)}{o.ferramenta ? ` · MCP: ${o.ferramenta.nome}` : ''}</span></div>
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
