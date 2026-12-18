// O cartão de crédito é uma conta financeira do tipo 'cartao' (como no Conta Azul): a fatura abre pela conta.
export const cardAccountHref = (accountId: string) => `/erp/financeiro/cartoes-corporativos?conta=${encodeURIComponent(accountId)}`
