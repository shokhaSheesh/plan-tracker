import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDay, today, toISO } from '../lib/dates'
import { groupDigits, MINOR, parseMoney } from '../lib/money'
import { CURRENCY_OPTIONS, PRIORITY_OPTIONS, STATUS_OPTIONS, type Currency, type Plan, type PlanFields, type Priority, type Status } from '../lib/types'
import { planYears } from '../lib/years'
import { useStore } from '../store'
import { DatePicker } from './DatePicker'
import { Dialog } from './Dialog'
import { Field } from './Field'
import { Select } from './Select'
import { SuggestInput } from './SuggestInput'

export function PlanForm({ plan, template, onClose }: { plan?: Plan; template?: Plan; onClose: () => void }) {
  const { plans, year, setYear, save } = useStore()
  const navigate = useNavigate()
  const source = plan ?? template
  const [title, setTitle] = useState(source?.title ?? '')
  const [budget, setBudget] = useState(source ? groupDigits(String(source.budget / MINOR[source.currency])) : '')
  const [currency, setCurrency] = useState<Currency>(source?.currency ?? 'UZS')
  const [deadline, setDeadline] = useState(source?.deadline ?? '')
  const [saveFrom, setSaveFrom] = useState(source?.saveFrom ?? '')
  const [category, setCategory] = useState(source?.category ?? '')
  const [priority, setPriority] = useState<Priority>(source?.priority ?? 2)
  const [status, setStatus] = useState<Status>(source?.status ?? 'active')
  const [note, setNote] = useState(source?.note ?? '')
  const [error, setError] = useState('')
  const categories = [...new Set(plans.map((p) => p.category))].sort()
  const titleRef = useRef<HTMLInputElement>(null)
  const budgetRef = useRef<HTMLInputElement>(null)
  // Amounts already recorded or planned are in this currency, so it can't change under them.
  const currencyLocked = !!(source?.transactions.length || source?.items.length)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) {
      setError('Give the plan a name.')
      return titleRef.current?.focus()
    }
    const amount = parseMoney(budget, currency)
    if (amount === null) {
      setError(`Enter a budget above zero, for example ${currency === 'UZS' ? '5,000,000' : '1,200'}.`)
      return budgetRef.current?.focus()
    }
    if (saveFrom && deadline && saveFrom >= deadline) return setError('Start saving before the deadline.')
    const dated = source?.items.find((i) => i.due && (!deadline || i.due > deadline))
    if (dated) return setError(`${dated.title} in the budget is due on ${formatDay(dated.due!, true)}. ${deadline ? 'Choose a deadline on or after that day' : 'Keep a deadline'}, or change the item first.`)
    const fields: PlanFields = {
      title: title.trim(), budget: amount, currency, deadline: deadline || null, saveFrom: saveFrom || null,
      category: category.trim() || 'Other', priority, status, note: note.trim(),
    }
    if (plan) save({ ...plan, ...fields }, 'Changes saved')
    else {
      const id = template?.id ?? crypto.randomUUID()
      const created: Plan = { id, createdOn: toISO(today()), transactions: [], steps: [], items: [], links: [], photo: null, ...template, ...fields }
      save(created, 'Plan added')
      // Go to a year the plan runs in, so it is there when you go back to the list
      if (year !== 'all' && !planYears(created).includes(year)) setYear(planYears(created)[0])
      navigate(`/plans/${id}`)
    }
    onClose()
  }

  return (
    <Dialog title={plan ? 'Edit plan' : template ? 'Duplicate plan' : 'New plan'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="What are you planning?" full>
          {(id) => <input id={id} className="input" ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus autoComplete="off" />}
        </Field>
        <Field label="Budget">
          {(id) => <input id={id} className="input" ref={budgetRef} value={budget} onChange={(e) => setBudget(groupDigits(e.target.value))} inputMode="decimal" autoComplete="off" />}
        </Field>
        <Field label="Currency">
          {(id) => <Select id={id} value={currency} options={CURRENCY_OPTIONS} onChange={setCurrency} disabled={currencyLocked} />}
        </Field>
        <Field label="Start saving">
          {(id) => <DatePicker id={id} value={saveFrom} onChange={setSaveFrom} clearable placeholder={plan ? 'When it was added' : 'Right away'} />}
        </Field>
        <Field label="Deadline (optional)">
          {(id) => <DatePicker id={id} value={deadline} onChange={setDeadline} clearable openYear={year === 'all' ? undefined : year} />}
        </Field>
        <Field label="Category" full>
          {(id) => <SuggestInput id={id} value={category} onChange={setCategory} suggestions={categories} maxLength={30} />}
        </Field>
        <Field label="Priority">
          {(id) => <Select id={id} value={priority} options={PRIORITY_OPTIONS} onChange={setPriority} />}
        </Field>
        <Field label="Status">
          {(id) => <Select id={id} value={status} options={STATUS_OPTIONS} onChange={setStatus} />}
        </Field>
        <Field label="Notes (optional)" full>
          {(id) => <textarea id={id} className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <p className="error full" role="alert">{error}</p>
        <div className="foot full">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{plan ? 'Save changes' : 'Add plan'}</button>
        </div>
      </form>
    </Dialog>
  )
}
