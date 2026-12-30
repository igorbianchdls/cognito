// Types and helpers shared by the sales workspace files.



import type { SaleContract, SaleNote } from '@/products/erp/shared/saleNotes'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone';


export type Option = {
  id: string;
  nome: string;
  codigo?: string;
  unidade?: string;
  valor_padrao?: number;
  padrao?: boolean;
};
export type Customer = Option & {
  documento?: string;
  email?: string;
  celular?: string;
  telefone?: string;
  contato_cobranca_emails?: string[];
  contato_cobranca_whatsapp?: string;
};
export type Catalogs = {
  customers: Customer[];
  responsibles: Option[];
  products: Option[];
  services: Option[];
  categories: Option[];
  costCenters: Option[];
  financialAccounts: Option[];
  paymentMethods: Option[];
};
export type SaleRecord = {
  /** A venda tem devolução registrada (Ações › Ver devoluções). */
  tem_devolucao?: boolean;
  descricao: string;
  categoria: string;
  id: string;
  numero: string;
  cliente: string;
  data: string;
  total: number;
  status: string;
  atendimento_status: string;
  fiscal_status: string;
  situacao: string;
  tipo_documento: string;
  tipo_venda?: string;
  origem?: string;
  validade?: string;
  versao: number;
  cliente_email?: string;
  tem_produto?: boolean;
  tem_servico?: boolean;
  /** Notas da venda, da mais nova para a mais antiga. */
  notas?: SaleNote[];
  contrato?: SaleContract | null;
};
export type SaleItem = {
  rowId: string;
  tipo: "produto" | "servico";
  itemId: string;
  descricao: string;
  unidade: string;
  quantidade: string;
  valorUnitario: string;
  desconto: string;
  /** Detalhes do item (texto livre, vai junto da descrição na venda e na nota). */
  detalhes?: string;
  /** Nome do produto ou serviço no cadastro. */
  nome?: string;
  /** Preço do cadastro, base da tabela de preços automática. */
  precoCadastro?: number;
  /** Valor unitário veio da tabela de preços aplicada. */
  precoTabela?: boolean;
};
export type Installment = {
  numero: number;
  vencimento: string;
  valor: string;
  contaFinanceiraId: string;
  metodoPagamentoId: string;
};
export type FulfillItem = {
  id: string;
  descricao: string;
  pendente: number;
  quantidade: string;
};

export const emptyCatalogs: Catalogs = {
  customers: [],
  responsibles: [],
  products: [],
  services: [],
  categories: [],
  costCenters: [],
  financialAccounts: [],
  paymentMethods: [],
};
export const today = () => erpClientToday();
export const money = (value: string | number) =>
  Number(String(value || 0).replace(",", ".")) || 0;
export const currency = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    value,
  );

export function addMonthsClamped(value: string, months: number) {
  const [year, month, day] = value.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1, 12));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export function newItem(): SaleItem {
  return {
    rowId: crypto.randomUUID(),
    tipo: "produto",
    itemId: "",
    descricao: "",
    unidade: "UN",
    quantidade: "1",
    valorUnitario: "0",
    desconto: "0",
  };
}

export async function parseResponse<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: string | { message?: string };
  };
  if (!response.ok)
    throw new Error(
      typeof body.error === "string"
        ? body.error
        : body.error?.message || "Não foi possível concluir a operação.",
    );
  return body as T;
}

/** Campos da venda que ficam fora das seções principais (situação, tabela de preços, pagamento, transporte). */
export type SaleExtras = {
  situacao: 'aprovado' | 'em_andamento';
  /** Os produtos ficam reservados, e a baixa do estoque acontece ao registrar a entrega. */
  entregarDepois: boolean;
  tabelaPrecoId: string;
  tabelaPrecoNome: string;
  observacoesPagamento: string;
  transportadoraId: string;
  modalidadeFrete: string;
  volumes: string;
  pesoBruto: string;
  pesoLiquido: string;
};
export const emptySaleExtras = (): SaleExtras => ({ situacao: 'aprovado', entregarDepois: false, tabelaPrecoId: '', tabelaPrecoNome: '', observacoesPagamento: '', transportadoraId: '', modalidadeFrete: '', volumes: '', pesoBruto: '', pesoLiquido: '' });

/** Descrição gravada no item: nome do cadastro e, se houver, os detalhes. */
export function itemDescription(item: SaleItem) {
  const nome = (item.nome || item.descricao || '').trim();
  const detalhes = (item.detalhes || '').trim();
  return detalhes ? `${nome} - ${detalhes}`.slice(0, 500) : nome;
}
