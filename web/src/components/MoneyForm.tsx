import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { today, toISO } from '../lib/dates'
import { groupDigits, MINOR, parseMoney } from '../lib/money'
import { summarize } from '../lib/summary'
import { TX, type Currency, type Plan, type TxKind } from '../lib/types'
import { useStore } from '../store'
import { DatePicker } from './DatePicker'
import { Dialog } from './Dialog'
import { Field } from './Field'
import { Select } from './Select'
import { useMoney } from '../useMoney'

/** In minor units */
const QUICK: Record<Currency, number[]> = { UZS: [100_000, 500_000, 1_000_000], USD: [1_000, 5_000, 10_000] }

export function MoneyForm({ plan, kind, onClose }: { plan: Plan; kind: TxKind; onClose: () => void }) {
  const formatMoney = useMoney()
  const { save } = useStore()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(toISO(today()))
  const [note, setNote] = useState('')
  const [itemId, setItemId] = useState('')
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [error, setError] = useState('')
  const text = TX[kind]
  const { left, available } = summarize(plan)
  const all = kind === 'deposit' ? left : available
  const setMinor = (n: number) => setAmount(groupDigits(String(n / MINOR[plan.currency])))

  function submit(e: FormEvent) {
    e.preventDefault()
    const value = parseMoney(amount, plan.currency)
    if (value === null) return setError('Enter an amount above zero.')
    if (!date || date > toISO(today())) return setError('Choose today or an earlier date.')
    if (kind !== 'deposit' && value > available) {
      return setError(`Only ${formatMoney(available, plan.currency)} is available in this plan.`)
    }
    const tx = { id: crypto.randomUUID(), kind, date, amount: value, note: note.trim(), ...(itemId && { itemId }) }
    const next = { ...plan, transactions: [...plan.transactions, tx] }
    save(next, `${text.past} ${formatMoney(value, plan.currency)}`)
    onClose()
    if (kind === 'deposit' && plan.status === 'active' && left > 0 && summarize(next).left === 0) {
      const page = `/plans/${plan.id}`
      navigate(page, { state: { finished: true }, replace: pathname === page })
    }
  }

  return (
    <Dialog title={`${text.action} ${text.join} ${plan.title}`} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label={`Amount in ${plan.currency === 'UZS' ? "so'm" : 'dollars'}`}>
          {(id) => <input id={id} className="input" value={amount} onChange={(e) => setAmount(groupDigits(e.target.value))} inputMode="decimal" autoFocus autoComplete="off" />}
        </Field>
        <Field label="Date">
          {(id) => <DatePicker id={id} value={date} max={toISO(today())} onChange={setDate} />}
        </Field>
        <div className="quick full" role="group" aria-label="Quick amounts">
          {QUICK[plan.currency].map((n) => (
            <button key={n} type="button" onClick={() => setMinor((parseMoney(amount, plan.currency) ?? 0) + n)}>+{(n / MINOR[plan.currency]).toLocaleString('en-US')}</button>
          ))}
          {all > 0 && <button type="button" onClick={() => setMinor(all)}>{kind === 'deposit' ? "All that's left" : 'All available'}</button>}
        </div>
        {kind === 'spend' && plan.items.length > 0 && (
          <Field label="What was it for?" full>
            {(id) => <Select id={id} value={itemId} onChange={setItemId} options={[{ value: '', label: 'Something else' }, ...plan.items.map((i) => ({ value: i.id, label: i.title }))]} />}
          </Field>
        )}
        <Field label="Note (optional)" full>
          {(id) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} autoComplete="off" />}
        </Field>
        <p className="error full" role="alert">{error}</p>
        <div className="foot full">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{text.action}</button>
        </div>
      </form>
    </Dialog>
  )
}
