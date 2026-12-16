"use client";

// Configurações › IA e chat: quanto o Claude, o ChatGPT e as chaves de API pedem confirmação antes de gravar no ERP.
import { useEffect, useState } from "react";
import { Check, ChevronDown, Loader2, Lock } from "lucide-react";

import {
  AREAS_CONFIRMACAO,
  NIVEIS_CONFIRMACAO,
  NOMES_AREAS,
  NOMES_NIVEIS,
  type AreaConfirmacao,
  type NivelConfirmacao,
  type PisoEmpresa,
  type PreferenciaPessoa,
} from "@/products/mcpcore/shared/confirmacoes";

type Acao = { tipo: string; registro_id: string | null; quando: string; integracao: string };
type Estado = { pessoa: PreferenciaPessoa; piso: PisoEmpresa; podeDefinirMinimo: boolean; acoes: Acao[] };
type Salvando = "idle" | "saving" | "saved" | "error";

const ORIGEM: Record<string, string> = { claude: "Claude", chatgpt: "ChatGPT", chave: "Chave de API" };
const nomeDaAcao = (tipo: string) => {
  const texto = tipo.replace(/_/g, " ");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};
const quando = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

async function enviar(body: unknown): Promise<Estado> {
  const res = await fetch("/api/settings/ia", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Não foi possível salvar.");
  return json as Estado;
}

export function ConfirmacoesIa() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<Salvando>("idle");

  useEffect(() => {
    let ativo = true;
    fetch("/api/settings/ia")
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Não foi possível carregar.");
        if (ativo) setEstado(json as Estado);
      })
      .catch((e: Error) => ativo && setErro(e.message));
    return () => {
      ativo = false;
    };
  }, []);

  async function salvar(body: unknown, otimista: (atual: Estado) => Estado) {
    if (!estado) return;
    const anterior = estado;
    setEstado(otimista(estado));
    setSalvando("saving");
    setErro(null);
    try {
      setEstado(await enviar(body));
      setSalvando("saved");
    } catch (e) {
      setEstado(anterior);
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      setSalvando("error");
    }
  }

  const escolherNivel = (nivel: NivelConfirmacao) =>
    salvar({ ...estado!.pessoa, nivel }, (s) => ({ ...s, pessoa: { ...s.pessoa, nivel } }));
  const escolherArea = (area: AreaConfirmacao, valor: NivelConfirmacao | "") => {
    const areas = { ...estado!.pessoa.areas };
    if (valor) areas[area] = valor;
    else delete areas[area];
    return salvar({ ...estado!.pessoa, areas }, (s) => ({ ...s, pessoa: { ...s.pessoa, areas } }));
  };
  const marcarPiso = (area: AreaConfirmacao, ligado: boolean) => {
    const piso = { ...estado!.piso };
    if (ligado) piso[area] = true;
    else delete piso[area];
    return salvar({ piso }, (s) => ({ ...s, piso }));
  };

  return (
    <>
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-950">IA e chat</h2>
        <p className="mt-1 text-sm text-slate-600">
          Quando o Claude, o ChatGPT ou uma chave de API grava no ERP, você decide quando ele mostra uma prévia e espera
          seu “confirmar”. Vale para você, nesta empresa.
        </p>
      </div>

      {!estado ? (
        <section className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {erro ? <span role="alert" className="text-red-600">{erro}</span> : <><Loader2 className="size-4 animate-spin" /> Carregando…</>}
        </section>
      ) : (
        <>
          <section className="rounded-xl border border-slate-200 bg-white">
            <header className="flex flex-wrap items-center justify-between gap-2 px-6 pt-5">
              <h3 className="text-base font-semibold text-slate-950">Quanto a IA pergunta antes de gravar</h3>
              <span className="text-sm" aria-live="polite">
                {salvando === "saving" ? <span className="text-slate-500">Salvando…</span> : null}
                {salvando === "saved" ? <span className="text-emerald-700">Salvo.</span> : null}
                {salvando === "error" && erro ? <span role="alert" className="text-red-600">{erro}</span> : null}
              </span>
            </header>
            <div role="radiogroup" aria-label="Nível de confirmação" className="grid gap-3 px-6 py-5 md:grid-cols-3">
              {NIVEIS_CONFIRMACAO.map((nivel) => {
                const ativo = estado.pessoa.nivel === nivel;
                return (
                  <button
                    key={nivel}
                    type="button"
                    role="radio"
                    aria-checked={ativo}
                    onClick={() => void escolherNivel(nivel)}
                    className={`flex flex-col gap-1.5 rounded-lg border p-4 text-left transition ${
                      ativo ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900" : "border-slate-200 hover:border-slate-400"
                    }`}
                  >
                    <span className="flex items-center justify-between text-sm font-semibold text-slate-950">
                      {NOMES_NIVEIS[nivel].titulo}
                      {nivel === "equilibrado" ? <span className="text-xs font-normal text-slate-500">padrão</span> : null}
                      {ativo ? <Check className="size-4" aria-hidden /> : null}
                    </span>
                    <span className="text-sm text-slate-600">{NOMES_NIVEIS[nivel].resumo}</span>
                  </button>
                );
              })}
            </div>
            <p className="border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
              O que vai direto continua registrado no histórico e repetir o pedido não grava duas vezes. No chat você pode
              sempre pedir para ver antes; deixar a IA mais solta, só por aqui.
            </p>
          </section>

          <details className="group rounded-xl border border-slate-200 bg-white">
            <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-4">
              <span>
                <span className="block text-base font-semibold text-slate-950">Por área</span>
                <span className="text-sm text-slate-600">Opcional: um nível diferente em cada parte do ERP.</span>
              </span>
              <ChevronDown className="size-4 text-slate-500 transition group-open:rotate-180" aria-hidden />
            </summary>
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {AREAS_CONFIRMACAO.map((area) => {
                const travada = estado.piso[area] === true;
                return (
                  <li key={area} className="flex flex-col gap-2 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-900">{NOMES_AREAS[area].titulo}</span>
                      <span className="text-xs text-slate-500">{NOMES_AREAS[area].exemplos}</span>
                    </span>
                    {travada ? (
                      <span className="flex items-center gap-1.5 text-sm text-slate-600">
                        <Lock className="size-3.5" aria-hidden /> Sempre com prévia (regra da empresa)
                      </span>
                    ) : (
                      <select
                        aria-label={`Nível em ${NOMES_AREAS[area].titulo}`}
                        className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm sm:w-52"
                        value={estado.pessoa.areas[area] ?? ""}
                        onChange={(e) => void escolherArea(area, e.target.value as NivelConfirmacao | "")}
                      >
                        <option value="">Igual ao geral ({NOMES_NIVEIS[estado.pessoa.nivel].titulo})</option>
                        {NIVEIS_CONFIRMACAO.map((nivel) => (
                          <option key={nivel} value={nivel}>{NOMES_NIVEIS[nivel].titulo}</option>
                        ))}
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>

          {estado.podeDefinirMinimo ? (
            <section className="rounded-xl border border-slate-200 bg-white">
              <header className="px-6 pt-5">
                <h3 className="text-base font-semibold text-slate-950">Mínimo da empresa</h3>
                <p className="mt-1 text-sm text-slate-600">
                  Áreas marcadas sempre mostram prévia, para todas as pessoas da empresa, qualquer que seja a escolha delas.
                </p>
              </header>
              <div className="grid gap-2 px-6 py-5 sm:grid-cols-2">
                {AREAS_CONFIRMACAO.map((area) => (
                  <label key={area} className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={estado.piso[area] === true}
                      onChange={(e) => void marcarPiso(area, e.target.checked)}
                    />
                    {NOMES_AREAS[area].titulo}
                  </label>
                ))}
              </div>
            </section>
          ) : null}

          <section className="rounded-xl border border-slate-200 bg-white">
            <header className="px-6 pt-5">
              <h3 className="text-base font-semibold text-slate-950">Últimas ações feitas pela IA</h3>
              <p className="mt-1 text-sm text-slate-600">O que o chat gravou no ERP em seu nome nesta empresa.</p>
            </header>
            {estado.acoes.length ? (
              <ul className="divide-y divide-slate-100 px-6 py-3">
                {estado.acoes.map((a, i) => (
                  <li key={`${a.quando}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                    <span className="text-slate-900">
                      {nomeDaAcao(a.tipo)}
                      {a.registro_id ? <span className="text-slate-500"> · nº {a.registro_id}</span> : null}
                    </span>
                    <span className="text-xs text-slate-500">
                      {ORIGEM[a.integracao] ?? a.integracao} · {quando(a.quando)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-6 py-5 text-sm text-slate-500">Nenhuma ação ainda.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
