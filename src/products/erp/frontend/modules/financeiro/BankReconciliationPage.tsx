"use client";

import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Settings2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/products/erp/frontend/components/FormDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ErpOperationsWorkspacePage } from "@/products/erp/frontend/components/ErpOperationsWorkspacePage";
import {
  formatErpCurrency,
  formatErpValue,
  parseErpResponse,
} from "@/products/erp/frontend/services/erpProfessionalClient";
import { ERP_OPERATION_CONFIGS } from "@/products/erp/shared/operations";
import { BankStatementTools } from "./BankStatementTools";
import { loadBankAccounts } from "./BankImportDialog";
import { ReconcileManyDialog, type StatementLine } from "./ReconcileManyDialog";
import { ErpPagination } from "@/products/erp/frontend/components/ErpPagination";
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess";
import { DialogActions, DialogError, Field, NativeSelect, inputClass, type Option } from "@/products/erp/frontend/modules/vendas/commercialUi";

type Suggestion = {
  transacao_id: string;
  pagamento_id: string | null;
  // Repasse previsto do cartão (maquininha → banco).
  transferencia_id?: string | null;
  adiantamento_id?: string | null;
  data: string;
  descricao: string;
  valor: number;
  diferenca_valor: number;
  diferenca_dias: number;
  tipo: string;
  segura: boolean;
  sentido: "credito" | "debito";
  participante: string | null;
  titulo: string | null;
  data_pagamento: string;
  valor_liquido: number;
  valor_disponivel: number;
  valor_pendente: number;
  alerta: string | null;
  // Uma linha do extrato que é a soma de vários lançamentos.
  movimentos?: Array<{ referencia: string; data: string; valor: number; participante: string | null; titulo: string | null }>;
};
type Rule = { conta_financeira_id: string | null; nome: string; correspondencia_aproximada: boolean; tolerancia_dias: number; tolerancia_valor: number | string };
const KIND: Record<string, string> = { repasse: "Repasse do cartão", repasse_divergente: "Repasse do cartão (valor diferente)", repasses: "Repasses do cartão somados", combinada: "Soma de lançamentos", exata: "Exata", aproximada: "Aproximada" };
type Completed = {
  transacao_bancaria_id: string;
  pagamento_id: string | null;
  origem_conciliacao: string;
  valor_conciliado: number;
  conciliado_em: string;
  data: string;
  descricao: string;
};

export function BankReconciliationPage() {
  const confirmAction = useErpConfirmation()

  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [completed, setCompleted] = useState<Completed[]>([]);
  const [completedTotal, setCompletedTotal] = useState(0);
  const [completedPage, setCompletedPage] = useState(1);
  const [completedQuery, setCompletedQuery] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [accounts, setAccounts] = useState<Option[]>([]);
  const [ruleAccount, setRuleAccount] = useState("");
  const [approximate, setApproximate] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<Suggestion | null>(null);
  const [many, setMany] = useState<StatementLine | null>(null);
  const access = useErpAccess();
  const canManage = access.can("erp.financeiro.gerenciar");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [days, setDays] = useState("5");
  const [amount, setAmount] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [suggestionBody, ruleBody, completedBody] = await Promise.all([
        fetch("/api/erp/conciliacao/sugestoes", { cache: "no-store" }).then(
          (response) => parseErpResponse<{ records: Suggestion[] }>(response),
        ),
        fetch("/api/erp/conciliacao/regras", { cache: "no-store" }).then(
          (response) =>
            parseErpResponse<{ records: Rule[] }>(response),
        ),
        fetch(`/api/erp/conciliacao/concluidas?${new URLSearchParams({ page: String(completedPage), query: completedQuery })}`, { cache: "no-store" }).then(
          (response) => parseErpResponse<{ records: Completed[]; total: number }>(response),
        ),
      ]);
      setSuggestions(suggestionBody.records);
      setCompleted(completedBody.records);
      setCompletedTotal(completedBody.total);
      setRules(ruleBody.records);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Não foi possível carregar as sugestões.",
      );
    } finally {
      setLoading(false);
    }
  }, [completedPage, completedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshAll = useCallback(async () => {
    setRefreshRevision(value => value + 1);
    await load();
  }, [load]);

  function openRules() {
    setRuleAccount("");
    showRule("");
    setSettingsOpen(true);
    if (!accounts.length) void loadBankAccounts().then(setAccounts).catch(() => undefined);
  }
  // Sem regra própria, a conta usa a geral: o formulário parte dela.
  function showRule(accountId: string) {
    const general = rules.find((rule) => !rule.conta_financeira_id);
    const rule = (accountId ? rules.find((item) => String(item.conta_financeira_id) === accountId) : null) ?? general;
    setDays(String(rule?.tolerancia_dias ?? 5));
    setAmount(String(Number(rule?.tolerancia_valor ?? 0)));
    setApproximate(rule?.correspondencia_aproximada ?? true);
  }

  async function reconcile(suggestion: Suggestion, difference = "") {
    if (suggestion.tipo === "repasse_divergente" && !(await confirmAction(`O banco creditou ${formatErpCurrency(suggestion.valor)}, diferente do repasse previsto (diferença de ${formatErpCurrency(suggestion.diferenca_valor)}). Conciliar assim mesmo? A diferença fica no saldo da maquininha para conferência.`))) return;
    setBusy(suggestion.transacao_id);
    setError(null);
    setNotice(null);
    try {
      const { record } = await parseErpResponse<{ record?: { aviso?: string } }>(
        await fetch("/api/erp/operacoes/conciliar-transacao", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            values: {
              transacao_bancaria_id: suggestion.transacao_id,
              ...(suggestion.movimentos ? { movimentos: suggestion.movimentos.map((item) => item.referencia) } : suggestion.transferencia_id ? { transferencia_financeira_id: suggestion.transferencia_id } : suggestion.adiantamento_id ? { adiantamento_id: suggestion.adiantamento_id } : { pagamento_id: suggestion.pagamento_id }),
              ...(difference ? { diferenca_em: difference } : {}),
              origem_conciliacao: "sugerida",
            },
          }),
        }),
      );
      setReviewing(null);
      setNotice(record?.aviso || null);
      await refreshAll();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível conciliar.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function undo(transactionId: string) {
    if (!(await confirmAction({ title: "Desfazer conciliação", description: "Todos os lançamentos ligados a esta linha do extrato voltam a ficar pendentes, e a diferença lançada na conciliação é retirada.", confirmLabel: "Desfazer" }))) return;
    setBusy(transactionId);
    setError(null);
    try {
      await parseErpResponse(
        await fetch(
          `/api/erp/conciliacao/transacoes/${transactionId}/desfazer`,
          { method: "POST" },
        ),
      );
      await refreshAll();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível desfazer a conciliação.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function setIgnored(transactionId: string, ignored: boolean) {
    if (ignored && !(await confirmAction({ title: "Ignorar linha do extrato", description: "A linha deixa de aparecer nas sugestões e na conferência. Use só para o que não precisa de lançamento no ERP. Dá para voltar a pendente na lista do extrato.", confirmLabel: "Ignorar" }))) return;
    setBusy(transactionId);
    setError(null);
    try {
      await parseErpResponse(
        await fetch(
          `/api/erp/conciliacao/transacoes/${transactionId}/ignorar`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ignored }),
          },
        ),
      );
      await refreshAll();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível mudar a situação da transação.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveRule() {
    setBusy("rule");
    setError(null);
    try {
      await parseErpResponse(
        await fetch("/api/erp/conciliacao/regras", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nome: ruleAccount ? `Regra da conta ${accounts.find((account) => account.id === ruleAccount)?.nome ?? ruleAccount}`.slice(0, 120) : "Regra geral",
            conta_financeira_id: ruleAccount || null,
            correspondencia_exata: true,
            correspondencia_aproximada: approximate,
            tolerancia_dias: days,
            tolerancia_valor: amount,
          }),
        }),
      );
      setSettingsOpen(false);
      await refreshAll();
    } catch (ruleError) {
      setError(
        ruleError instanceof Error
          ? ruleError.message
          : "Não foi possível salvar a regra.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex min-w-0 flex-col">
      <ErpOperationsWorkspacePage
        config={ERP_OPERATION_CONFIGS["conciliacao-bancaria"]} refreshRevision={refreshRevision} onChanged={refreshAll}
        rowActions={(record) => [
          canManage && { label: "Conciliar com vários", disabled: record.status !== "pendente", onClick: () => setMany({ id: record.id, data: String(record.data), descricao: String(record.descricao), valor: Number(record.valor), tipo: String(record.tipo) }) },
          canManage && (record.status === "ignorada"
            ? { label: "Voltar a pendente", onClick: () => void setIgnored(record.id, false) }
            : { label: "Ignorar", disabled: record.status !== "pendente", onClick: () => void setIgnored(record.id, true) }),
        ]}
      />
      <div className="grid gap-7 px-5 pb-10 pt-6 md:px-8 lg:px-10">
      <BankStatementTools refreshRevision={refreshRevision} onChanged={refreshAll} />
      <section className="border-t pt-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">
              Sugestões de correspondência
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Correspondências exatas podem ser confirmadas; casos aproximados
              ficam para revisão.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={openRules}
          >
            <Settings2 className="size-4" />
            Regras
          </Button>
        </div>
        {error ? (
          <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div role="status" className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {notice}
          </div>
        ) : null}
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="bg-gray-50">
                <TableHead>Data</TableHead>
                <TableHead>Extrato</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Lançamento no ERP</TableHead>
                <TableHead>Correspondência</TableHead>
                <TableHead>Diferença</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 text-center">
                    <Loader2 className="mx-auto size-5 animate-spin" />
                  </TableCell>
                </TableRow>
              ) : suggestions.length ? (
                suggestions.map((suggestion) => (
                  <TableRow key={suggestion.transacao_id}>
                    <TableCell>{formatErpValue(suggestion.data)}</TableCell>
                    <TableCell>{suggestion.descricao}</TableCell>
                    <TableCell className="text-right">
                      {formatErpCurrency(suggestion.valor)}
                    </TableCell>
                    <TableCell><SuggestedMovement suggestion={suggestion} /></TableCell>
                    <TableCell>{suggestion.adiantamento_id ? "Adiantamento · " : suggestion.transferencia_id && !suggestion.tipo.startsWith("repasse") ? "Transferência · " : ""}{KIND[suggestion.tipo] ?? suggestion.tipo}</TableCell>
                    <TableCell>
                      {formatErpCurrency(suggestion.diferenca_valor)} /{" "}
                      {suggestion.diferenca_dias} dia(s)
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {(suggestion.segura &&
                        Number(suggestion.diferenca_valor) <= 0.01) || ["repasse", "repasse_divergente"].includes(suggestion.tipo) ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Conciliar"
                            disabled={busy === suggestion.transacao_id}
                            onClick={() => void reconcile(suggestion)}
                          >
                            <Check className="size-4" />
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" disabled={busy === suggestion.transacao_id} onClick={() => { setError(null); setReviewing(suggestion); }}>
                            Revisar
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Ignorar"
                          disabled={busy === suggestion.transacao_id}
                          onClick={() => void setIgnored(suggestion.transacao_id, true)}
                        >
                          <X className="size-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="h-28 text-center text-gray-500"
                  >
                    Nenhuma sugestão pendente.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </section>
      <section className="border-t pt-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold">Conciliações recentes</h2>
          <p className="mt-1 text-sm text-gray-600">
            Histórico ativo com possibilidade de desfazer sem apagar o registro
            original.
          </p>
          <Input aria-label="Buscar conciliação" className="mt-3 max-w-sm" placeholder="Buscar por descrição ou valor do extrato" value={completedQuery} onChange={(event) => { setCompletedPage(1); setCompletedQuery(event.target.value); }} />
        </div>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="bg-gray-50">
                <TableHead>Data</TableHead>
                <TableHead className="erp-table-identity-heading">Descrição</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Conciliada em</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {completed.length ? (
                completed.map((item, index) => (
                  <TableRow key={`${item.transacao_bancaria_id}-${index}`}>
                    <TableCell>{formatErpValue(item.data)}</TableCell>
                    <TableCell>{item.descricao}</TableCell>
                    <TableCell>{item.origem_conciliacao === "sugerida" ? "Sugestão" : "Manual"}</TableCell>
                    <TableCell className="text-right">
                      {formatErpCurrency(item.valor_conciliado)}
                    </TableCell>
                    <TableCell>{formatErpValue(item.conciliado_em)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === item.transacao_bancaria_id}
                        onClick={() => void undo(item.transacao_bancaria_id)}
                      >
                        Desfazer
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="h-24 text-center text-gray-500"
                  >
                    {completedQuery ? "Nenhuma conciliação encontrada." : "Nenhuma conciliação ativa."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        {completedTotal > 50 ? <div className="pt-3"><ErpPagination page={completedPage} pageSize={50} total={completedTotal} onPageChange={setCompletedPage} /></div> : null}
      </section>
      </div>
      {many ? <ReconcileManyDialog line={many} onClose={() => setMany(null)} onDone={(message) => { setMany(null); setNotice(message); void refreshAll(); }} /> : null}
      {reviewing ? <ReviewDialog suggestion={reviewing} saving={busy === reviewing.transacao_id} error={error} onClose={() => { setReviewing(null); setError(null); }} onConfirm={(difference) => void reconcile(reviewing, difference)} /> : null}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Regras de conciliação</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 sm:col-span-2">
              <Label>Vale para</Label>
              <NativeSelect label="Vale para" value={ruleAccount} onChange={(value) => { setRuleAccount(value); showRule(value); }} options={[{ id: "", nome: "Todas as contas (regra geral)" }, ...accounts.map((account) => ({ ...account, nome: rules.some((rule) => String(rule.conta_financeira_id) === account.id) ? `${account.nome} (regra própria)` : account.nome }))]} />
            </label>
            <label className="grid gap-2">
              <Label>Tolerância em dias</Label>
              <Input
                type="number"
                min="0"
                max="30"
                value={days}
                onChange={(event) => setDays(event.target.value)}
              />
            </label>
            <label className="grid gap-2">
              <Label>Tolerância de valor (R$)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={approximate} onChange={(event) => setApproximate(event.target.checked)} />
              Sugerir também correspondências aproximadas. Desmarcado, só aparece o mesmo valor no mesmo dia.
            </label>
            {error ? <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p> : null}
          </div>
          <div className="erp-dialog-actions">
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={busy === "rule"} onClick={() => void saveRule()}>
              {busy === "rule" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : null}
              Salvar regra
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** O que o ERP propõe ligar à linha: de quem é, qual título, quando e quanto. */
function SuggestedMovement({ suggestion }: { suggestion: Suggestion }) {
  return <div className="grid gap-0.5 whitespace-normal">
    <span className="font-medium">{suggestion.participante || suggestion.titulo || "—"}</span>
    {suggestion.participante && suggestion.titulo ? <span className="text-xs text-gray-600">{suggestion.titulo}</span> : null}
    {suggestion.movimentos
      ? suggestion.movimentos.map((item) => <span key={item.referencia} className="text-xs text-gray-600">{formatErpValue(item.data)} · {formatErpCurrency(item.valor)}{item.titulo ? ` · ${item.titulo}` : ""}</span>)
      : <span className="text-xs text-gray-600">{formatErpValue(suggestion.data_pagamento)} · {formatErpCurrency(suggestion.valor_disponivel)}</span>}
    {suggestion.alerta ? <span className="text-xs text-amber-800">{suggestion.alerta}</span> : null}
  </div>;
}

/** Correspondência aproximada: confere os dois lados e diz o que fazer com a diferença de valor. */
function ReviewDialog({ suggestion, saving, error, onClose, onConfirm }: { suggestion: Suggestion; saving: boolean; error: string | null; onClose: () => void; onConfirm: (difference: string) => void }) {
  const [difference, setDifference] = useState("");
  const settles = Boolean(suggestion.pagamento_id) && Number(suggestion.diferenca_valor) > 0.005;
  const receiving = suggestion.sentido === "credito", more = Number(suggestion.valor) > Number(suggestion.valor_disponivel);
  // Recebimento maior é juros ou multa; menor é taxa ou desconto. Pagamento maior pode ser taxa; menor, só desconto.
  const fields = [...(more ? [["juros", "juros"], ["multa", "multa"]] : [["desconto", "desconto"]]), ...(receiving !== more ? [["taxa", "taxa do banco"]] : [])];
  return <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}><DialogContent>
    <DialogHeader><DialogTitle>Revisar conciliação</DialogTitle></DialogHeader>
    <div className="grid gap-4 text-sm">
      <div><p className="font-medium">No extrato</p><p>{formatErpValue(suggestion.data)} · {suggestion.descricao} · {formatErpCurrency(suggestion.valor)}</p></div>
      <div><p className="font-medium">No ERP</p><SuggestedMovement suggestion={suggestion} /></div>
      {settles ? <Field label={`Diferença de ${formatErpCurrency(suggestion.diferenca_valor)}`}>
        <select aria-label="O que fazer com a diferença" className={inputClass} value={difference} onChange={(event) => setDifference(event.target.value)}>
          <option value="">Deixar em aberto</option>
          {fields.map(([value, label]) => <option key={value} value={value}>Lançar como {label}</option>)}
        </select></Field> : null}
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => onConfirm(difference)} saving={saving} label="Conciliar" />
  </DialogContent></Dialog>;
}
