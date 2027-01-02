"use client";

import { useMemo, useRef } from "react";

/**
 * Identificação da operação em andamento. Clicar de novo depois de uma falha de rede, com o mesmo conteúdo, repete a
 * mesma chave, e o servidor devolve o que já gravou em vez de gravar outra vez. `reset` começa uma operação nova.
 */
export function useOperationKey() {
  const current = useRef<{ content: string; key: string } | null>(null);
  return useMemo(() => ({
    keyFor(content: string) {
      if (current.current?.content !== content) current.current = { content, key: crypto.randomUUID() };
      return current.current.key;
    },
    reset() { current.current = null; },
  }), []);
}
