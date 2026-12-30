import { useState, type FormEvent } from 'react'
import { DatePicker } from '../../components/DatePicker'
import { Dialog } from '../../components/Dialog'
import { Field } from '../../components/Field'
import { Pencil } from '../../components/icons'
import { breakdown, removeItem } from '../../lib/items'
import { formatDay, today, toISO } from '../../lib/dates'
import { groupDigits, MINOR, parseMoney } from '../../lib/money'
import { summarize } from '../../lib/summary'
import { isPaid, targets } from '../../lib/targets'
import type { Item, Plan } from '../../lib/types'
import { useStore } from '../../store'
import { useMoney } from '../../useMoney'

export function BudgetBreakdown({ plan }: { plan: Plan }) {
  const { save } = useStore()
  const format = useMoney()
  const money = (n: number) => format(n, plan.currency)
  const [form, setForm] = useState<{ item?: Item } | null>(null)
  const b = breakdown(plan)

  return (
    <section>
      <div className="title"><h2>Budget breakdown</h2><button className="btn" onClick={() => setForm({})}>Add item</button></div>
      {b.rows.length ? (
        <>
          <ul className="list">
            {b.rows.map(({ item, spent, over }) => (
              <li key={item.id} className="entry">
                <div>
                  <div className="item"><strong>{item.title}</strong><span className="small">{money(spent)} <span className="mute">of {money(item.planned)}</span></span></div>
                  <div className={over ? 'track over' : 'track'}><i style={{ width: `${Math.min(100, (spent / item.planned) * 100)}%` }} /></div>
                  {item.due && <p className="small mute"><DueNote plan={plan} item={item} spent={spent} /></p>}
                  {over > 0 && <p className="small late">{money(over)} more than planned</p>}
                </div>
                <button className="x" aria-label={`Edit ${item.title}`} onClick={() => setForm({ item })}><Pencil /></button>
              </li>
            ))}
            {b.other > 0 && <li className="entry"><div className="item"><span>Other spending</span><span className="small">{money(b.other)}</span></div></li>}
          </ul>
          <p className="small key">
            {b.unplanned > 0 && <span className="mute">{money(b.unplanned)} of the budget has no item yet.</span>}
            {b.unplanned === 0 && <span className="mute">The whole budget is planned.</span>}
            {b.unplanned < 0 && <><span className="warn">Items cost {money(-b.unplanned)} more than the budget.</span>{' '}
              <button className="link" onClick={() => save({ ...plan, budget: b.planned }, 'Budget raised')}>Raise budget to {money(b.planned)}</button></>}
          </p>
        </>
      ) : <p className="mute">Split the budget into parts, like flights, hotel and food. Give a part its own date if it must be paid before the deadline.</p>}
      {form && <ItemForm plan={plan} item={form.item} onClose={() => setForm(null)} />}
    </section>
  )
}

/** When an item must be paid, and what is missing for it */
function DueNote({ plan, item, spent }: { plan: Plan; item: Item; spent: number }) {
  const format = useMoney()
  const past = item.due! < toISO(today())
  const day = `${past ? 'Was due' : 'Due'} ${formatDay(item.due!)}`
  if (plan.status !== 'active' || spent >= item.planned || isPaid(plan, item)) return day
  const target = targets(plan).find((t) => t.due === item.due)
  const missing = target ? target.total - summarize(plan).saved : 0
  if (missing <= 0) return `${day}, the money is ready`
  if (past) return <span className="late">{day}, {format(missing, plan.currency)} is missing</span>
  return `${day}, ${format(missing, plan.currency)} more to save by then`
}

function ItemForm({ plan, item, onClose }: { plan: Plan; item?: Item; onClose: () => void }) {
  const { save } = useStore()
  const [title, setTitle] = useState(item?.title ?? '')
  const [cost, setCost] = useState(item ? groupDigits(String(item.planned / MINOR[plan.currency])) : '')
  const [due, setDue] = useState(item?.due ?? '')
  const [error, setError] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    const planned = parseMoney(cost, plan.currency)
    if (!title.trim()) return setError('Give the item a name.')
    if (planned === null) return setError('Enter a cost above zero.')
    const next: Item = { id: item?.id ?? crypto.randomUUID(), title: title.trim(), planned, due: due || null }
    save({ ...plan, items: item ? plan.items.map((i) => (i.id === item.id ? next : i)) : [...plan.items, next] }, item ? 'Item saved' : 'Item added')
    onClose()
  }

  return (
    <Dialog title={item ? 'Edit item' : 'Add item'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name">{(id) => <input id={id} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoFocus autoComplete="off" />}</Field>
        <Field label={`Planned cost in ${plan.currency === 'UZS' ? "so'm" : 'dollars'}`}>
          {(id) => <input id={id} className="input" value={cost} onChange={(e) => setCost(groupDigits(e.target.value))} inputMode="decimal" autoComplete="off" />}
        </Field>
        {plan.deadline ? (
          <Field label="Pay by (optional)" full>
            {(id) => <DatePicker id={id} value={due} onChange={setDue} max={plan.deadline!} clearable placeholder="By the plan's deadline" />}
          </Field>
        ) : <p className="mute small full">Give the plan a deadline to set a date for each item.</p>}
        <p className="error full" role="alert">{error}</p>
        <div className="foot full">
          {item && <button type="button" className="btn late first" onClick={() => { save(removeItem(plan, item.id), 'Item removed'); onClose() }}>Remove</button>}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{item ? 'Save item' : 'Add item'}</button>
        </div>
      </form>
    </Dialog>
  )
}
