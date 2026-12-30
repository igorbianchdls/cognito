// Campo de texto e de escolha com rótulo, usados no formulário de compra.
import { ErpFormField, ErpMoneyInput } from './ErpFullForm'

export function FieldInput({ label, value, onChange, type = 'text', placeholder }: {
  label: string; value: string; onChange: (value: string) => void; type?: 'text' | 'date' | 'money'; placeholder?: string
}) {
  return <ErpFormField label={label}>
    {type === 'money'
      ? <div className="erp-field-money"><span>R$</span><ErpMoneyInput aria-label={label} className="erp-field text-right" value={value} onValue={onChange} /></div>
      : <input className="erp-field" type={type} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />}
  </ErpFormField>
}

export function FieldSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[][] }) {
  return <ErpFormField label={label}><select className="erp-field" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Selecione</option>
    {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
  </select></ErpFormField>
}
