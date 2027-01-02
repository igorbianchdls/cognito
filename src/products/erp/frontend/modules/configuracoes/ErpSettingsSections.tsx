"use client";

// Seções do ERP na página Configurações (como no Conta Azul): Notas fiscais, Vendas, Estoque, Financeiro,
// Contabilidade e Importar e exportar. Vendas (modelo do e-mail) e Estoque (verificar estoque ao criar venda)
// são formulários daqui; as outras levam às telas do ERP que já fazem a configuração.
import { type ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export type ErpSettingsSectionId = "notas" | "vendas" | "estoque" | "financeiro" | "contabilidade" | "importar";

type Config = {
  verificar_estoque_venda: boolean;
  estoque_negativo_padrao?: boolean;
  reembolso_na_hora?: boolean;
  categoria_venda_produto_id?: number | null;
  categoria_venda_servico_id?: number | null;
  numeracao?: { venda?: number; orcamento?: number };
  email_venda_assunto: string;
  email_venda_mensagem: string;
  email_venda_responder_para: string | null;
};
type Numero = { prefixo: string; ano: number; proximo: number; exemplo: string };
type Estado = { config: Config; numeracao: { venda: Numero; orcamento: Numero }; email_ligado: boolean; variaveis: string[]; categorias_receita?: Array<{ id: string; nome: string }> };
type Salvando = "idle" | "saving" | "saved" | "error";

const LINKS: Record<Exclude<ErpSettingsSectionId, "vendas" | "estoque">, { titulo: string; descricao: string; itens: Array<[string, string, string]> }> = {
  notas: {
    titulo: "Notas fiscais",
    descricao: "O que a empresa precisa para emitir NF-e, NFC-e e NFS-e.",
    itens: [
      ["/erp/vendas/dados-fiscais", "Dados fiscais e certificado", "Regime, inscrições, certificado digital A1, provedor de emissão, séries e numeração."],
      ["/erp/vendas/regras-fiscais", "Regras fiscais", "CFOP, ICMS, ST, DIFAL, IPI, PIS/COFINS e IBS/CBS por operação e destino."],
    ],
  },
  financeiro: {
    titulo: "Financeiro",
    descricao: "Regras do contas a pagar e a receber.",
    itens: [
      ["/erp/financeiro/aprovacoes", "Aprovações", "Limites para pagamentos, compras e descontos que pedem aprovação."],
      ["/erp/financeiro/lembretes-cobranca", "Lembretes de cobrança", "E-mail e WhatsApp antes e depois do vencimento."],
      ["/erp/financeiro/formas-pagamento", "Formas de pagamento", "Pix, boleto, cartão e a conta da maquininha (taxa e repasse)."],
    ],
  },
  contabilidade: {
    titulo: "Contabilidade",
    descricao: "Plano de contas e períodos fechados.",
    itens: [
      ["/erp/cadastros/contas-contabeis", "Plano de contas", "Grupos, contas e vínculos contábeis da empresa."],
      ["/erp/financeiro/fechamentos", "Fechamentos", "Bloqueio e reabertura de períodos."],
    ],
  },
  importar: {
    titulo: "Importar e exportar",
    descricao: "Planilhas de cadastros e rotinas automáticas.",
    itens: [
      ["/erp/cadastros/importacoes", "Importar e exportar", "Clientes, fornecedores, produtos e serviços por planilha (CSV)."],
      ["/erp/cadastros/automacoes", "Rotinas e recorrências", "O que roda sozinho todo dia e o resultado de cada execução."],
    ],
  },
};

async function pedir(method: "GET" | "PUT", body?: Config): Promise<Estado> {
  const res = await fetch("/api/erp/configuracoes", {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || "Não foi possível carregar as configurações do ERP.");
  return json as Estado;
}

function Bloco({ titulo, descricao, children, rodape }: { titulo: string; descricao?: ReactNode; children: ReactNode; rodape?: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <header className="px-6 pt-5">
        <h3 className="text-base font-semibold text-slate-950">{titulo}</h3>
        {descricao ? <p className="mt-1 text-sm text-slate-600">{descricao}</p> : null}
      </header>
      <div className="px-6 py-5">{children}</div>
      {rodape ? <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-6 py-3">{rodape}</div> : null}
    </section>
  );
}

function Atalho({ href, titulo, descricao }: { href: string; titulo: string; descricao: string }) {
  return (
    <Link href={href} className="flex items-center gap-4 py-4 first:pt-0 last:pb-0 hover:text-slate-950">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-950">{titulo}</span>
        <span className="block text-sm text-slate-600">{descricao}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-slate-400" aria-hidden />
    </Link>
  );
}

function Situacao({ estado, erro }: { estado: Salvando; erro: string | null }) {
  if (estado === "saved") return <span role="status" className="text-sm text-emerald-700">Salvo.</span>;
  if (estado === "error") return <span role="alert" className="text-sm text-red-600">{erro}</span>;
  return null;
}

/** Formulários de Vendas e Estoque: lê e grava erp.configuracoes_empresa. */
function FormularioErp({ secao }: { secao: "vendas" | "estoque" }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<Salvando>("idle");
  const [numeros, setNumeros] = useState({ venda: "", orcamento: "" });
  const [bloco, setBloco] = useState("");
  const carregar = (json: Estado) => {
    setEstado(json); setConfig(json.config);
    setNumeros({ venda: String(json.numeracao.venda.proximo), orcamento: String(json.numeracao.orcamento.proximo) });
  };

  useEffect(() => {
    let vivo = true;
    pedir("GET")
      .then((json) => { if (vivo) carregar(json); })
      .catch((error: unknown) => { if (vivo) setErro(error instanceof Error ? error.message : "Não foi possível carregar."); });
    return () => { vivo = false; };
  }, []);

  async function salvar(proximo: Config, onde: string) {
    setBloco(onde);
    setSalvando("saving");
    setErro(null);
    try {
      const json = await pedir("PUT", { ...proximo, email_venda_responder_para: proximo.email_venda_responder_para?.trim() || null });
      carregar(json);
      setSalvando("saved");
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível salvar.");
      setSalvando("error");
    }
  }

  if (!config || !estado) {
    return erro ? <p role="alert" className="text-sm text-red-600">{erro}</p>
      : <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 animate-spin" /> Carregando…</p>;
  }

  if (secao === "estoque") {
    return (
      <>
        <Bloco titulo="Venda e estoque" descricao="Como no Conta Azul: decide se a venda pode passar do que há em estoque.">
          <label className="flex items-start justify-between gap-6">
            <span>
              <span className="block text-sm font-medium text-slate-950">Verificar estoque ao criar venda</span>
              <span className="mt-0.5 block text-sm text-slate-600">
                Ligado, a venda não aceita quantidade maior que o disponível (físico menos o reservado) dos produtos que controlam estoque.
                Produtos com &quot;Permitir estoque negativo&quot; e orçamentos não são verificados.
              </span>
            </span>
            <Switch
              aria-label="Verificar estoque ao criar venda"
              checked={config.verificar_estoque_venda}
              disabled={salvando === "saving"}
              onCheckedChange={(ligado) => void salvar({ ...config, verificar_estoque_venda: ligado }, "estoque")}
            />
          </label>
          <label className="mt-5 flex items-start justify-between gap-6 border-t border-slate-100 pt-5">
            <span>
              <span className="block text-sm font-medium text-slate-950">Permitir estoque negativo nos produtos novos</span>
              <span className="mt-0.5 block text-sm text-slate-600">
                Padrão do campo &quot;Permitir estoque negativo&quot; ao cadastrar um produto. Cada produto ainda pode mudar no próprio cadastro.
              </span>
            </span>
            <Switch
              aria-label="Permitir estoque negativo nos produtos novos"
              checked={config.estoque_negativo_padrao === true}
              disabled={salvando === "saving"}
              onCheckedChange={(ligado) => void salvar({ ...config, estoque_negativo_padrao: ligado }, "estoque")}
            />
          </label>
          <div className="mt-3 min-h-5"><Situacao estado={bloco === "estoque" ? salvando : "idle"} erro={erro} /></div>
        </Bloco>
        <Bloco titulo="Mais ajustes do estoque">
          <div className="divide-y divide-slate-100">
            <Atalho href="/erp/estoque/locais-estoque" titulo="Locais de estoque" descricao="Depósitos, lojas e o local padrão das vendas." />
            <Atalho href="/erp/cadastros/produtos" titulo="Estoque mínimo e ponto de reposição" descricao="Ficam no cadastro de cada produto, na seção Estoque." />
          </div>
        </Bloco>
      </>
    );
  }

  const numeroValido = (valor: string) => /^\d{1,8}$/.test(valor) && Number(valor) >= 1;
  const exemplo = (tipo: "venda" | "orcamento") => {
    const atual = estado.numeracao[tipo];
    return numeroValido(numeros[tipo]) ? `${atual.prefixo}-${atual.ano}-${numeros[tipo].padStart(4, "0")}` : "—";
  };
  return (
    <>
    <Bloco
      titulo="Numeração"
      descricao={<>Próximo número da venda e do orçamento em {estado.numeracao.venda.ano}. Número já usado nunca se repete: o sistema pula para o seguinte livre.</>}
      rodape={<>
        <Situacao estado={bloco === "numeracao" ? salvando : "idle"} erro={erro} />
        <Button type="button" variant="outline" disabled={salvando === "saving" || !numeroValido(numeros.venda) || !numeroValido(numeros.orcamento)}
          onClick={() => void salvar({ ...config, numeracao: { venda: Number(numeros.venda), orcamento: Number(numeros.orcamento) } }, "numeracao")}>
          Salvar numeração
        </Button>
      </>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {(["venda", "orcamento"] as const).map((tipo) => (
          <label key={tipo} className="grid gap-1.5 text-sm">
            <span className="font-medium text-slate-900">{tipo === "venda" ? "Próximo número da venda" : "Próximo número do orçamento"}</span>
            <Input aria-label={tipo === "venda" ? "Próximo número da venda" : "Próximo número do orçamento"} inputMode="numeric"
              value={numeros[tipo]} onChange={(e) => setNumeros({ ...numeros, [tipo]: e.target.value.replace(/\D/g, "") })} />
            <span className="text-xs text-slate-500">Fica assim: {exemplo(tipo)}</span>
          </label>
        ))}
      </div>
    </Bloco>
    <Bloco
      titulo="Categoria padrão das vendas"
      descricao="Usada quando a venda é criada sem categoria, inclusive a que vem de uma ordem de serviço ou de um contrato. Sem ela, a receita aparece como “Não classificado” na DRE."
      rodape={<>
        <Situacao estado={bloco === "categorias" ? salvando : "idle"} erro={erro} />
        <Button type="button" variant="outline" disabled={salvando === "saving"} onClick={() => void salvar(config, "categorias")}>Salvar categorias</Button>
      </>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {([["categoria_venda_produto_id", "Vendas com produtos"], ["categoria_venda_servico_id", "Vendas só de serviços"]] as const).map(([campo, rotulo]) => (
          <label key={campo} className="grid gap-1.5 text-sm">
            <span className="font-medium text-slate-900">{rotulo}</span>
            <select aria-label={`Categoria: ${rotulo}`} className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm" value={config[campo] ?? ""}
              onChange={(e) => setConfig({ ...config, [campo]: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Sem categoria padrão</option>
              {(estado.categorias_receita ?? []).map((categoria) => <option key={categoria.id} value={categoria.id}>{categoria.nome}</option>)}
            </select>
          </label>
        ))}
      </div>
    </Bloco>
    <Bloco titulo="Devolução de dinheiro" descricao="Vale para a devolução de venda e para a frente de caixa.">
      <label className="flex items-start justify-between gap-6">
        <span>
          <span className="block text-sm font-medium text-slate-950">Aceitar devolver o dinheiro na hora</span>
          <span className="mt-0.5 block text-sm text-slate-600">Desligado, a devolução vira crédito, abatimento ou conta a pagar ao cliente.</span>
        </span>
        <Switch aria-label="Aceitar devolver o dinheiro na hora" checked={config.reembolso_na_hora !== false} disabled={salvando === "saving"}
          onCheckedChange={(ligado) => void salvar({ ...config, reembolso_na_hora: ligado }, "reembolso")} />
      </label>
      <div className="mt-3 min-h-5"><Situacao estado={bloco === "reembolso" ? salvando : "idle"} erro={erro} /></div>
    </Bloco>
    <Bloco
      titulo="E-mail de venda e orçamento"
      descricao={<>Modelo usado em <strong>Enviar por e-mail</strong> nas vendas e orçamentos. O orçamento vai com o PDF anexo; a venda, com o resumo dos itens.</>}
      rodape={<>
        <Situacao estado={bloco === "email" ? salvando : "idle"} erro={erro} />
        <Button type="button" disabled={salvando === "saving"} onClick={() => void salvar(config, "email")}>
          {salvando === "saving" ? <Loader2 className="size-4 animate-spin" /> : null} Salvar modelo
        </Button>
      </>}
    >
      {!estado.email_ligado ? (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          O envio de e-mail ainda não foi ligado no servidor. Dá para salvar o modelo; o envio funciona quando o remetente estiver configurado.
        </p>
      ) : null}
      <div className="grid gap-4">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-slate-900">Assunto</span>
          <Input aria-label="Assunto" value={config.email_venda_assunto} onChange={(e) => setConfig({ ...config, email_venda_assunto: e.target.value })} />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-slate-900">Mensagem</span>
          <Textarea aria-label="Mensagem" rows={10} value={config.email_venda_mensagem} onChange={(e) => setConfig({ ...config, email_venda_mensagem: e.target.value })} />
          <span className="text-xs text-slate-500">
            Variáveis: {estado.variaveis.map((nome) => `{${nome}}`).join(", ")}.
          </span>
        </label>
        <label className="grid gap-1.5 text-sm sm:max-w-sm">
          <span className="font-medium text-slate-900">Responder para (opcional)</span>
          <Input aria-label="Responder para" type="email" placeholder="vendas@suaempresa.com.br" value={config.email_venda_responder_para ?? ""}
            onChange={(e) => setConfig({ ...config, email_venda_responder_para: e.target.value })} />
        </label>
      </div>
    </Bloco>
    </>
  );
}

const TITULOS: Record<ErpSettingsSectionId, [string, string]> = {
  notas: ["Notas fiscais", "Dados fiscais, certificado e regras de emissão."],
  vendas: ["Vendas", "Numeração, categoria padrão e o e-mail das vendas e dos orçamentos."],
  estoque: ["Estoque", "Regras do estoque nas vendas e nos produtos novos."],
  financeiro: ["Financeiro", "Aprovações, cobrança e formas de pagamento."],
  contabilidade: ["Contabilidade", "Plano de contas e fechamentos."],
  importar: ["Importar e exportar", "Planilhas e rotinas automáticas."],
};

export function ErpSettingsSection({ section }: { section: ErpSettingsSectionId }) {
  const [titulo, descricao] = TITULOS[section];
  return (
    <>
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-950">{titulo}</h2>
        <p className="mt-1 text-sm text-slate-600">{descricao}</p>
      </div>
      {section === "vendas" || section === "estoque" ? <FormularioErp secao={section} /> : (
        <Bloco titulo={LINKS[section].titulo} descricao={LINKS[section].descricao}>
          <div className="divide-y divide-slate-100">
            {LINKS[section].itens.map(([href, nome, texto]) => <Atalho key={href} href={href} titulo={nome} descricao={texto} />)}
          </div>
        </Bloco>
      )}
    </>
  );
}
