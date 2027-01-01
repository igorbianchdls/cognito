"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/products/erp/frontend/components/FormDialog";
import { PurchaseRecord, parseResponse } from "./purchaseWorkspaceModel";

export type PurchaseReturning = { record: PurchaseRecord; items: Array<{ id: number; descricao: string; recebida: number }> };

/** Devolução ao fornecedor (CP-40): começa com tudo o que chegou, e a pessoa diminui o que quiser. */
export function PurchaseReturnDialog({ returning, onClose, onSaved }: { returning: PurchaseReturning | null; onClose: () => void; onSaved: () => void }) {
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A mesma janela repete a mesma operação: clicar de novo depois de uma falha de rede não devolve duas vezes.
  const key = useRef<{ conteudo: string; chave: string } | null>(null);
  useEffect(() => {
    if (!returning) return;
    setQuantities(Object.fromEntries(returning.items.map(item => [item.id, String(item.recebida)])));
    setMotivo(""); setError(null); key.current = null;
  }, [returning]);

  const items = returning?.items ?? [];
  const quantity = (id: number) => Number(String(quantities[id] ?? "").replace(",", ".")) || 0;
  const all = items.every(item => quantity(item.id) === item.recebida);
  const valid = motivo.trim().length >= 3 && (!items.length || items.some(item => quantity(item.id) > 0)) && items.every(item => quantity(item.id) >= 0 && quantity(item.id) <= item.recebida);

  async function save() {
    if (!returning || !valid) return;
    setSaving(true); setError(null);
    try {
      const body = JSON.stringify({ expectedVersion: returning.record.versao, motivo: motivo.trim(),
        ...(all ? {} : { itens: items.filter(item => quantity(item.id) > 0).map(item => ({ item_id: item.id, quantidade: quantity(item.id) })) }) });
      if (key.current?.conteudo !== body) key.current = { conteudo: body, chave: crypto.randomUUID() };
      await parseResponse(await fetch(`/api/erp/compras/${returning.record.id}/devolver`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key.current.chave }, body }));
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível devolver a compra."); }
    finally { setSaving(false); }
  }

  return (
    <Dialog open={Boolean(returning)} onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-[min(720px,96vw)]">
        <DialogHeader>
          <DialogTitle>Devolver {returning?.record.numero} ao fornecedor</DialogTitle>
          <DialogDescription>Os produtos saem do estoque e o valor a pagar diminui. O que ainda não chegou continua pendente. A nota fiscal de devolução é emitida depois, pelas ações da compra.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
          {items.map(item => (
            <div key={item.id} className="grid items-center gap-2 rounded-md bg-gray-50 p-3 md:grid-cols-[1fr_150px]">
              <div>
                <p className="text-sm font-medium">{item.descricao}</p>
                <p className="text-xs text-gray-500">Recebido: {item.recebida.toLocaleString("pt-BR")}</p>
              </div>
              <Input aria-label={`Quantidade a devolver de ${item.descricao}`} type="number" min="0" max={item.recebida} step="0.0001" value={quantities[item.id] ?? ""}
                onChange={event => setQuantities(current => ({ ...current, [item.id]: event.target.value }))} />
            </div>
          ))}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="motivo-devolucao">Motivo</Label>
          <Input id="motivo-devolucao" maxLength={1000} value={motivo} onChange={event => setMotivo(event.target.value)} />
        </div>
        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
        <div className="erp-dialog-actions">
          <Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>
          <Button disabled={saving || !valid} onClick={() => void save()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {all ? "Devolver tudo o que chegou" : "Registrar devolução"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
