'use client'

// Moldura dos formulários do ERP (padrão de mercado): tela cheia, título com o número do documento, seções em
// cartões (as opcionais recolhíveis), campos com asterisco e ajuda, e rodapé fixo com "Cancelar" à esquerda e
// "Salvar ▾" à direita (com "Salvar e criar outro" e outras ações no menu).
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { ChevronDown, CircleHelp, Loader2, X } from 'lucide-react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { AVISO_NUMERO_DIGITADO, lerNumeroDigitado } from '@/products/erp/shared/numeroDigitado'

export type ErpFormSaveAction = { label: string; onSelect: () => void; disabled?: boolean }

export function ErpFullForm({
  open, onOpenChange, title, number, subtitle, headerExtra, children, onSubmit, saving, error,
  saveLabel = 'Salvar', enterSaves = true, saveDisabled, saveMenu, cancelLabel = 'Cancelar', footerExtra, onCancel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Número do documento ao lado do título ("Nova venda 9"). */
  number?: string | number | null
  subtitle?: ReactNode
  headerExtra?: ReactNode
  children: ReactNode
  /** Enviar o formulário (Enter ou botão Salvar). */
  onSubmit: () => void | Promise<void>
  saving?: boolean
  error?: string | null
  /** `null` esconde o botão (consulta, nota já emitida). */
  saveLabel?: string | null
  /** `false`: Enter num campo não salva (emitir nota, devolução e formulários com busca). */
  enterSaves?: boolean
  saveDisabled?: boolean
  /** Ações do menu ▾ ao lado de Salvar ("Salvar e criar outro"...). */
  saveMenu?: ErpFormSaveAction[]
  cancelLabel?: string
  footerExtra?: ReactNode
  onCancel?: () => void
}) {
  const saveButton = useRef<HTMLButtonElement>(null)
  // Número recusado (formato americano): nenhuma ação de salvar sai da tela até a pessoa corrigir.
  const [recusado, setRecusado] = useState(false)
  const liberado = () => { const invalido = focarNumeroRecusado(); setRecusado(invalido); return !invalido }
  const aviso = error || (recusado ? AVISO_NUMERO_DIGITADO : null)
  const save = () => { if (!saving && !saveDisabled && liberado()) void onSubmit() }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Só o botão Salvar (ou Enter, que o navegador atribui a ele) envia: um botão de dentro do formulário sem `type` não salva.
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (enterSaves && saveButton.current && (!submitter || submitter === saveButton.current)) save()
  }
  const menu = (saveMenu || []).filter(Boolean)
  return <DialogPrimitive.Root open={open} onOpenChange={next => { if (!saving) onOpenChange(next) }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
      <DialogPrimitive.Content aria-describedby={undefined} className="erp-fullform fixed inset-0 z-50 flex flex-col bg-[#f1f4f8] outline-none"
        onInteractOutside={event => event.preventDefault()}>
        <form onSubmit={submit} onChange={() => { if (recusado) setRecusado(false) }} className="flex min-h-0 flex-1 flex-col" noValidate>
          <header className="flex items-center gap-4 border-b border-[#dfe3e8] bg-white px-5 py-4 md:px-8">
            <DialogPrimitive.Title className="min-w-0 truncate text-[22px] font-semibold text-[#1f2328]">
              {title}{number != null && number !== '' ? <span className="ml-2">{number}</span> : null}
            </DialogPrimitive.Title>
            {subtitle ? <span className="hidden truncate text-[14px] text-[#5f6670] sm:inline">{subtitle}</span> : null}
            <div className="ml-auto flex items-center gap-3">{headerExtra}
              <DialogPrimitive.Close type="button" aria-label="Fechar" disabled={saving} className="rounded p-1 text-[#5f6670] hover:bg-[#f1f4f8]"><X className="size-5" /></DialogPrimitive.Close>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-8 md:py-5">
            <div className="mx-auto grid max-w-[1400px] grid-cols-[minmax(0,1fr)] gap-4">{children}
              {error ? <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700">{error}</div> : null}
            </div>
          </div>
          <footer className="flex flex-wrap items-center gap-3 border-t border-[#dfe3e8] bg-white px-5 py-3 md:px-8">
            <button type="button" className="erp-fullform-cancel" disabled={saving} onClick={() => (onCancel ? onCancel() : onOpenChange(false))}>{cancelLabel}</button>
            {footerExtra}
            {/* O erro também aparece aqui, ao lado do Salvar: no fim da página ele pode estar fora de vista. */}
            {aviso ? <p role="alert" title={aviso} className="ml-auto min-w-0 flex-1 basis-40 truncate text-right text-[13px] font-medium text-rose-700">{aviso}</p> : null}
            {saveLabel === null ? null : <div className={cn('flex', !aviso && 'ml-auto')}>
              <button ref={saveButton} type={enterSaves ? 'submit' : 'button'} onClick={enterSaves ? undefined : save} className={cn('erp-fullform-save', menu.length && 'rounded-r-none')} disabled={saving || saveDisabled}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}{saveLabel}
              </button>
              {menu.length ? <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" aria-label="Mais opções de salvar" className="erp-fullform-save rounded-l-none border-l border-white/30 px-2.5" disabled={saving || saveDisabled}><ChevronDown className="size-4" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top">{menu.map(item => <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={() => { if (liberado()) item.onSelect() }}>{item.label}</DropdownMenuItem>)}</DropdownMenuContent>
              </DropdownMenu> : null}
            </div>}
          </footer>
        </form>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}

/** Seção em cartão; recolhível quando `collapsible` (abre fechada se `defaultOpen` for falso). */
export function ErpFormSection({ title, children, collapsible, defaultOpen = true, aside, description }: {
  title: string; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean; aside?: ReactNode; description?: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const shown = !collapsible || open
  return <section className="min-w-0 rounded-md bg-white px-4 py-4 shadow-[0_0_0_1px_#e6e9ee] md:px-5">
    <div className={cn('flex items-center gap-3', shown && 'mb-4 border-b border-[#e6e9ee] pb-3')}>
      {collapsible
        ? <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex flex-1 items-center justify-between text-left">
            <h2 className="text-[17px] font-semibold text-[#1f2328]">{title}</h2><ChevronDown className={cn('size-5 text-[#5f6670] transition-transform', open && 'rotate-180')} />
          </button>
        : <h2 className="flex-1 text-[17px] font-semibold text-[#1f2328]">{title}</h2>}
      {aside}
    </div>
    {shown ? <>{description ? <p className="-mt-1 mb-4 text-[13px] text-[#5f6670]">{description}</p> : null}{children}</> : null}
  </section>
}

/** Grade de campos: 1 coluna no celular, `cols` no computador. */
export function ErpFormGrid({ cols = 4, children, className }: { cols?: 2 | 3 | 4 | 6; children: ReactNode; className?: string }) {
  const map = { 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 6: 'md:grid-cols-6' }
  return <div className={cn('grid gap-x-4 gap-y-4', map[cols], className)}>{children}</div>
}

/** Campo com rótulo, asterisco de obrigatório, ajuda (?) e texto de apoio. */
export function ErpFormField({ label, required, help, hint, span, children, htmlFor, className }: {
  label: ReactNode; required?: boolean; help?: string; hint?: ReactNode; span?: 1 | 2 | 3 | 4 | 6 | 'full'; children: ReactNode; htmlFor?: string; className?: string
}) {
  const spans = { 1: '', 2: 'md:col-span-2', 3: 'md:col-span-3', 4: 'md:col-span-4', 6: 'md:col-span-6', full: 'md:col-span-full' }
  // Rótulo ligado ao campo (leitor de tela e clique no rótulo): uma caixa de texto ou de seleção simples recebe id próprio.
  const autoId = useId()
  const simple = !htmlFor && isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type)
  const element = children as ReactElement<{ id?: string }>
  const fieldId = htmlFor ?? (simple ? element.props.id ?? autoId : undefined)
  const content = simple && !element.props.id ? cloneElement(element, { id: fieldId }) : children
  return <div className={cn('grid content-start gap-1.5', span ? spans[span] : '', className)}>
    <label htmlFor={fieldId} className="flex items-center gap-1 text-[13px] text-[#3d434a]">
      {label}{required ? <span className="text-rose-600" aria-hidden>*</span> : null}
      {help ? <TooltipProvider delayDuration={150}><Tooltip><TooltipTrigger asChild><button type="button" className="text-[#5f6670]" aria-label={`Ajuda: ${typeof label === 'string' ? label : ''}`}><CircleHelp className="size-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs text-[12px]">{help}</TooltipContent></Tooltip></TooltipProvider> : null}
    </label>
    {content}
    {hint ? <p className="text-[12px] text-[#6f757c]">{hint}</p> : null}
  </div>
}

/** Interruptor com rótulo ao lado ("Repetir lançamento?", "Habilitar rateio"). */
export function ErpFormToggle({ label, checked, onChange, disabled, help }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean; help?: string }) {
  return <label className="flex items-center gap-2 text-[14px] text-[#3d434a]">
    <span>{label}</span>
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('relative h-6 w-11 rounded-full border transition-colors', checked ? 'border-[#1f6feb] bg-[#1f6feb]' : 'border-[#c9ced4] bg-white')}>
      <span className={cn('absolute top-0.5 size-4.5 rounded-full shadow transition-all', checked ? 'left-[22px] bg-white' : 'left-0.5 bg-[#c9ced4]')} style={{ width: 18, height: 18 }} />
    </button>
    {help ? <span className="text-[12px] text-[#6f757c]">{help}</span> : null}
  </label>
}

/** Seletor de opções lado a lado ("Orçamento | Venda avulsa | Venda recorrente"). */
export function ErpFormSegmented<T extends string>({ value, options, onChange, disabled, ariaLabel }: {
  value: T; options: Array<[T, string]>; onChange: (value: T) => void; disabled?: boolean; ariaLabel?: string
}) {
  return <div role="radiogroup" aria-label={ariaLabel} className="inline-flex w-fit max-w-full shrink-0 flex-wrap overflow-hidden rounded-md border border-[#c9ced4]">
    {options.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={value === id} disabled={disabled} onClick={() => onChange(id)}
      className={cn('border-r border-[#c9ced4] px-3.5 py-2 text-[14px] font-medium last:border-r-0', value === id ? 'bg-[#1f6feb] text-white' : 'bg-[#f6f8fb] text-[#1f4f9a] hover:bg-[#eaf1fb]')}>{label}</button>)}
  </div>
}

/** Quadro de totais no fim de itens ("Total da venda": Itens, Desconto, Total líquido). */
export function ErpFormTotals({ title, items }: { title: string; items: Array<{ label: string; value: string; tone?: 'danger' | 'strong' }> }) {
  return <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#e6e9ee] bg-white px-4 py-3">
    <p className="text-[16px] font-semibold text-[#1f2328]">{title}</p>
    <div className="flex flex-wrap gap-6">{items.map(item => <div key={item.label} className="text-right">
      <p className="text-[12px] text-[#6f757c]">{item.label}</p>
      <p className={cn('text-[15px] tabular-nums', item.tone === 'danger' && 'text-rose-600', item.tone === 'strong' && 'font-semibold')}>{item.value}</p>
    </div>)}</div>
  </div>
}

// Número no formato brasileiro (valores em reais, quantidades, percentuais): mostra com vírgula ("20,00") e aceita
// "1.234,56"; entrega com ponto ("1234.56"), que é o que o servidor e os cálculos usam. Enquanto o campo está em foco,
// mostra exatamente o que a pessoa digitou (para "1," não virar "1" no meio da digitação).
// O formato americano ("1,000.50") é recusado: o campo fica vermelho, mantém o texto e entrega vazio.
export function ErpMoneyInput({ value, onValue, onBlur, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & { value: string | number | null | undefined; onValue: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null), input = useRef<HTMLInputElement>(null)
  // Se a tela preencher o campo por conta própria (preço do produto escolhido), o texto recusado dá lugar ao valor novo.
  const recusado = draft !== null && lerNumeroDigitado(draft) === null && !Number(value)
  useEffect(() => {
    input.current?.setCustomValidity(recusado ? AVISO_NUMERO_DIGITADO : '')
    if (recusado && document.activeElement === input.current) input.current?.reportValidity()
  }, [recusado])
  return <input {...props} ref={input} type="text" inputMode="decimal" aria-invalid={recusado || undefined} data-numero-recusado={recusado || undefined} title={recusado ? AVISO_NUMERO_DIGITADO : props.title}
    className={cn(className, recusado && '!border-rose-500 !text-rose-700 ring-1 ring-rose-500')}
    value={draft !== null && (recusado || lerNumeroDigitado(draft) !== null) ? draft : String(value ?? '').replace('.', ',')}
    onBlur={event => { if (!recusado) setDraft(null); onBlur?.(event) }}
    onChange={event => { const raw = event.target.value.replace(/[^\d,.-]/g, ''); setDraft(raw); onValue(lerNumeroDigitado(raw) ?? '') }} />
}

/** Há um número recusado na janela aberta? Se houver, leva a pessoa até ele. */
export function focarNumeroRecusado() {
  const campo = [...document.querySelectorAll<HTMLInputElement>('input[data-numero-recusado]')].at(-1)
  campo?.reportValidity()
  return Boolean(campo)
}
