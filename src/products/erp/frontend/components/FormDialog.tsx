'use client'

// Janela do ERP, para cadastros pequenos e ações rápidas; documento ou cadastro grande abre em página inteira
// (ErpFullForm). O visual é o mesmo dos dois lados: campos brancos com borda, Cancelar à esquerda e botão verde à direita.
// Os estilos ficam em styles/workspace.css (.erp-dialog e .erp-dialog-actions).
import type { ComponentProps, HTMLAttributes } from 'react'

import { DialogContent as BaseContent } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

export { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function DialogContent({ className, ...props }: ComponentProps<typeof BaseContent>) {
  return <BaseContent className={cn('erp-dialog', className)} {...props} />
}

/** Rodapé da janela: o primeiro botão (Cancelar) fica à esquerda e os outros à direita. */
export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('erp-dialog-actions', className)} {...props} />
}
