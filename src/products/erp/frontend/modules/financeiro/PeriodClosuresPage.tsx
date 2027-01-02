"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LockKeyhole, Loader2, UnlockKeyhole } from "lucide-react";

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
import { Textarea } from "@/components/ui/textarea";
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess";
import {
  formatErpValue,
  parseErpResponse,
} from "@/products/erp/frontend/services/erpProfessionalClient";
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'
import { ErpKpiCards, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'

type Closure = {
  id: string;
  modulo: string;
  periodo_inicio: string;
  periodo_fim: string;
  motivo?: string;
  fechado_em: string;
  reaberto_em?: string;
  motivo_reabertura?: string;
};
const today = () => erpClientToday();
const MODULES: Array<[string, string]> = [["financeiro", "Financeiro"], ["vendas", "Vendas"], ["compras", "Compras"], ["estoque", "Estoque"], ["todos", "Todos os módulos"]];
const moduleLabel = (id: string) => MODULES.find(([key]) => key === id)?.[1] ?? id;
const CARDS = [
  { id: "fechados", label: "Fechados", tone: "success" },
  { id: "reabertos", label: "Reabertos", tone: "warning" },
  { id: "todos", label: "Todos", tone: "info" },
] as const;
// O formulário abre no mês passado: só dá para fechar período terminado (CO-24).
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const yesterday = () => shiftDay(today(), -1);
const lastMonthEnd = () => shiftDay(`${today().slice(0, 7)}-01`, -1);
const lastMonthStart = () => `${lastMonthEnd().slice(0, 7)}-01`;

export function PeriodClosuresPage() {
  const canManage = useErpAccess().can("erp.configuracoes.gerenciar");
  const [records, setRecords] = useState<Closure[]>([]);
  const [open, setOpen] = useState(false);
  const [module, setModule] = useState("financeiro");
  const [from, setFrom] = useState(lastMonthStart());
  const [to, setTo] = useState(lastMonthEnd());
  const [reason, setReason] = useState("");
  const [reopening, setReopening] = useState<Closure | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Aviso do fechamento (ex.: transações do extrato não conciliadas no período).
  const [notice, setNotice] = useState<string | null>(null);
  const [moduleFilter, setModuleFilter] = useState("");
  const [kpi, setKpi] = useState<"fechados" | "reabertos" | "todos">("todos");
  // A lista de fechamentos vem inteira (poucos por empresa); módulo filtra cartões e tabela, o cartão só a tabela.
  const byModule = useMemo(() => records.filter((record) => !moduleFilter || record.modulo === moduleFilter), [moduleFilter, records]);
  const visible = byModule.filter((record) => kpi === "todos" || (kpi === "reabertos") === Boolean(record.reaberto_em));
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRecords(
        (
          await parseErpResponse<{ records: Closure[] }>(
            await fetch("/api/erp/fechamentos", { cache: "no-store" }),
          )
        ).records,
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Não foi possível carregar os fechamentos.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function closePeriod() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const closed = await parseErpResponse<{ record?: { aviso?: string } }>(
        await fetch("/api/erp/fechamentos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            modulo: module,
            periodo_inicio: from,
            periodo_fim: to,
            motivo: reason || null,
          }),
        }),
      );
      setNotice(closed?.record?.aviso || null);
      setOpen(false);
      await load();
    } catch (closeError) {
      setError(
        closeError instanceof Error
          ? closeError.message
          : "Não foi possível fechar o período.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function reopen(id: string) {
    setSaving(true);
    setError(null);
    try {
      await parseErpResponse(
        await fetch("/api/erp/fechamentos", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, motivo: reopenReason.trim() }),
        }),
      );
      setReopening(null);
      await load();
    } catch (reopenError) {
      setError(
        reopenError instanceof Error
          ? reopenError.message
          : "Não foi possível reabrir o período.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex min-h-full min-w-0 flex-col bg-white">
      <ErpWorkspaceHeader section="Financeiro" title="Fechamentos de período" menuItems={[{ label: "Atualizar dados", onSelect: () => void load() }]} />
      <ErpActionBar actions={canManage ? [{ label: "Fechar período", primary: true, icon: <LockKeyhole className="size-4" />, onClick: () => { setError(null); setFrom(lastMonthStart()); setTo(lastMonthEnd()); setOpen(true); } }] : []}>
        <p className="text-[13px] text-[#6f6f6f]">Bloqueie alterações retroativas em vendas, compras, financeiro e estoque.</p>
      </ErpActionBar>
      <ErpFilterBar>
        <ErpSelectField label="Módulo" value={moduleFilter} options={MODULES} onChange={setModuleFilter} allLabel="Todos" />
      </ErpFilterBar>
      <ErpKpiCards countOnly loading={loading} activeId={kpi} noun={["fechamento", "fechamentos"]} onSelect={(id) => setKpi(id as typeof kpi)}
        cards={CARDS.map((card) => { const count = card.id === "todos" ? byModule.length : byModule.filter((record) => (card.id === "reabertos") === Boolean(record.reaberto_em)).length; return { ...card, count, amount: 0, value: count.toLocaleString("pt-BR") }; })} />
      {error && !open && !reopening ? <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 md:mx-8 lg:mx-10">{error}</div> : null}
      {notice ? <div role="status" className="mx-5 mt-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 md:mx-8 lg:mx-10">Período fechado. {notice} Concilie em Financeiro → Conciliação bancária.</div> : null}
      <div className="min-h-[300px] min-w-0 flex-1 overflow-x-auto">
        <Table className="erp-workspace-table min-w-[860px] border-b border-[#e7e7e4]">
          <TableHeader>
            <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
              <TableHead>Módulo</TableHead>
              <TableHead>Início</TableHead>
              <TableHead>Fim</TableHead>
              <TableHead>Motivo</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead>Fechado em</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={7} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
            ) : visible.length ? (
              visible.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="font-medium">{moduleLabel(record.modulo)}</TableCell>
                  <TableCell>{formatErpValue(record.periodo_inicio)}</TableCell>
                  <TableCell>{formatErpValue(record.periodo_fim)}</TableCell>
                  <TableCell>
                    {record.motivo || "-"}
                    {record.motivo_reabertura ? <p className="text-xs text-gray-500">Reabertura: {record.motivo_reabertura}</p> : null}
                  </TableCell>
                  <TableCell>{record.reaberto_em ? "Reaberto" : "Fechado"}</TableCell>
                  <TableCell>{formatErpValue(record.fechado_em)}</TableCell>
                  <TableCell className="text-right">
                    <ErpRowActions items={[
                      !record.reaberto_em && canManage && { label: "Reabrir período", disabled: saving, onClick: () => { setReopening(record); setReopenReason(""); setError(null); } },
                    ]} />
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow><TableCell colSpan={7}>{records.length ? <ErpEmptyState /> : <ErpEmptyState title="Nenhum período fechado" description="Feche um período para impedir alterações com data dentro dele." />}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fechar período</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 sm:col-span-2">
              <Label>Modulo</Label>
              <select
                className="h-10 rounded-md bg-gray-50 px-3 text-sm"
                value={module}
                onChange={(event) => setModule(event.target.value)}
              >
                <option value="financeiro">Financeiro</option>
                <option value="vendas">Vendas</option>
                <option value="compras">Compras</option>
                <option value="estoque">Estoque</option>
                <option value="todos">Todos</option>
              </select>
            </label>
            <label className="grid gap-2">
              <Label>Inicio</Label>
              <Input
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className="grid gap-2">
              <Label>Fim</Label>
              <Input
                type="date"
                max={yesterday()}
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
            <label className="grid gap-2 sm:col-span-2">
              <Label>Motivo</Label>
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          </div>
          <p className="text-sm text-gray-600">Só é possível fechar um período que já terminou. A data final vai até ontem.</p>
          {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
          <div className="erp-dialog-actions">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={saving} onClick={() => void closePeriod()}>
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LockKeyhole className="size-4" />
              )}
              Confirmar fechamento
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(reopening)} onOpenChange={(value) => { if (!value && !saving) setReopening(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reabrir período</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-600">Informe o motivo para liberar alterações neste período. A reabertura será registrada no histórico.</p>
          <label className="grid gap-2">
            <Label>Motivo da reabertura</Label>
            <Textarea value={reopenReason} maxLength={1000} onChange={(event) => setReopenReason(event.target.value)} />
          </label>
          {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
          <div className="erp-dialog-actions">
            <Button variant="outline" disabled={saving} onClick={() => setReopening(null)}>Cancelar</Button>
            <Button disabled={saving || reopenReason.trim().length < 3} onClick={() => { if (reopening) void reopen(reopening.id); }}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <UnlockKeyhole className="size-4" />}
              Confirmar reabertura
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
