// Types and helpers shared by the purchase workspace files.



import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone';
import { discountAmount, lineTotal } from '@/products/erp/shared/erpMoney';


export type CatalogItem = {
  id: string;
  nome: string;
  codigo?: string;
  documento?: string;
  unidade?: string;
  /** Outras unidades em que o produto é comprado (Estoque › Conversões de unidades). */
  unidades_compra?: string[];
  valor_padrao?: string | number;
  gera_financeiro_padrao?: boolean;
};

export type PurchaseCatalogs = {
  suppliers: CatalogItem[];
  products: CatalogItem[];
  services: CatalogItem[];
  categories: CatalogItem[];
  costCenters: CatalogItem[];
  financialAccounts: CatalogItem[];
  paymentMethods: CatalogItem[];
  operationNatures: CatalogItem[];
  locations: CatalogItem[];
};

export type PurchaseRecord = {
  descricao: string;
  categoria: string;
  id: string;
  numero: string;
  fornecedor: string;
  data: string;
  entrega: string;
  nota_fiscal?: string;
  total: number;
  tipo_compra: string;
  tipo_movimento: string;
  financeiro: string;
  status: string;
  versao: number;
  devolvida: boolean;
  /** Quantas devoluções de parte da compra já foram feitas. */
  devolucoes_parciais: number;
};

export type PurchaseItem = {
  rowId: string;
  kind: "produto" | "servico";
  itemId: string;
  descricao: string;
  detalhes: string;
  unidade: string;
  quantidade: string;
  valorUnitario: string;
  percentualDesconto: string;
  /** Desconto em reais gravado, com o percentual que o representa: vale enquanto a linha não mudar (o percentual arredondado mudaria centavos). */
  descontoGravado?: { valor: string; quantidade: string; valorUnitario: string; percentualDesconto: string };
};

export type PlannedInstallment = {
  numero: number;
  vencimento: string;
  valor: string;
  observacoes: string;
};

export type ReceiveItem = {
  id: string;
  descricao: string;
  pendente: number;
  quantidade: string;
  localEstoqueId: string;
  controlaLote: boolean;
  controlaSerie: boolean;
  lote: string;
  validade: string;
  /** Números de série como digitados: um por linha ou separados por vírgula. */
  series: string;
};

export const emptyCatalogs: PurchaseCatalogs = {
  suppliers: [],
  products: [],
  services: [],
  categories: [],
  costCenters: [],
  financialAccounts: [],
  paymentMethods: [],
  operationNatures: [],
  locations: [],
};

export function today() {
  return erpClientToday();
}

export function money(value: string | number) {
  const parsed = Number(String(value || 0).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Desconto em reais já gravado do item, se quantidade, preço e percentual continuam os mesmos. */
export function savedDiscount(item: PurchaseItem) {
  const saved = item.descontoGravado;
  return saved && saved.quantidade === item.quantidade && saved.valorUnitario === item.valorUnitario && saved.percentualDesconto === item.percentualDesconto
    ? money(saved.valor)
    : null;
}

/** Arredonda para centavos. */
export const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Total da linha, com o desconto gravado ou o percentual digitado. É a mesma conta do servidor, em centavos exatos; linha incompleta vale 0. */
export function lineAmount(item: PurchaseItem) {
  try {
    const gross = lineTotal(item.quantidade || 0, item.valorUnitario || 0);
    return cents(gross - (savedDiscount(item) ?? discountAmount(gross, item.percentualDesconto || 0, "percentual")));
  } catch {
    return 0;
  }
}

/** Números de série digitados, um por linha ou separados por vírgula. */
export const serialList = (value: string) => value.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);

/** Divide o total em parcelas iguais; a sobra de centavos vai na última. */
export function splitInstallments(total: number, count: number) {
  const base = Math.floor(Math.round(total * 100) / count) / 100;
  return Array.from({ length: count }, (_, index) =>
    (index === count - 1 ? total - base * (count - 1) : base).toFixed(2));
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

export function newItem(): PurchaseItem {
  return {
    rowId: crypto.randomUUID(),
    kind: "produto",
    itemId: "",
    descricao: "",
    detalhes: "",
    unidade: "UN",
    quantidade: "1",
    valorUnitario: "0",
    percentualDesconto: "0",
  };
}

export function datePlusMonths(dateText: string, months: number) {
  const [year, month, day] = dateText.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1, 12));
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

export function movementLabel(value: string) {
  return (
    {
      cotacao: "Cotação",
      pedido_recorrente: "Pedido recorrente",
      pedido_compra: "Pedido de compra",
      compra: "Compra",
      cancelada: "Cancelada",
    }[value] || value
  );
}

export async function parseResponse<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: string | { message?: string };
  };
  if (!response.ok)
    throw new Error(
      typeof body.error === "string"
        ? body.error
        : body.error?.message || "Não foi possível completar a operação.",
    );
  return body as T;
}
