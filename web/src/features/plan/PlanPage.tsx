import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Amount, PriorityMark, Progress } from '../../components/bits'
import { Close } from '../../components/icons'
import { Photo } from '../../components/Photo'
import { Select } from '../../components/Select'
import { formatDay, plural, today, toISO } from '../../lib/dates'
import { duplicatePlan } from '../../lib/duplicate'
import { nextPayment, summarize, type Summary } from '../../lib/summary'
import { STATUS_OPTIONS, STATUSES, TX, type Plan, type Tx } from '../../lib/types'
import { planYears, yearPart } from '../../lib/years'
import { useStore } from '../../store'
import { BudgetBreakdown } from './Breakdown'
import { Finished } from './Finished'
import { Links } from './Links'
import { PhotoButton } from './PhotoButton'
import { SavingsChart } from './SavingsChart'
import { useMoney } from '../../useMoney'

const MARK = 'The mark shows where you should be today.'

function PaceNote({ plan, s }: { plan: Plan; s: Summary }) {
  const formatMoney = useMoney()
  switch (s.pace) {
    case 'overdue': return <p className="pace late">The deadline passed {plural(-s.daysLeft!, 'day')} ago</p>
    case 'waiting': return <p className="pace good">Saving starts on {formatDay(plan.saveFrom!)}</p>
    case 'behind': return <p className="pace warn">Behind by {formatMoney(s.gap, plan.currency)}. {MARK}</p>
    case 'close': return <p className="pace good">Close to on pace. {MARK}</p>
    case 'ahead': return <p className="pace good">On pace. {MARK}</p>
    default: return null
  }
}

export function PlanPage() {
  const { id } = useParams()
  const { plans } = useStore()
  const plan = plans.find((p) => p.id === id)
  if (!plan) {
    return <div className="w page"><h1>This plan doesn't exist</h1><p className="mute">It may have been deleted.</p><Link className="back" to="/plans">See all plans</Link></div>
  }
  return <Details key={plan.id} plan={plan} />
}

function Details({ plan }: { plan: Plan }) {
  const formatMoney = useMoney()
  const { save, remove, notify, openPlanForm, openMoneyForm, openMoveForm, settings: { payday } } = useStore()
  const navigate = useNavigate()
  const [step, setStep] = useState('')
  const s = summarize(plan, today(), payday)
  const payOn = s.monthly ? nextPayment(plan, payday) : null
  const parts = planYears(plan).map((y) => yearPart(plan, y, today(), payday)).filter((p) => p !== null)
  const money = (n: number) => formatMoney(n, plan.currency)
  const history = plan.transactions.toReversed().sort((a, b) => b.date.localeCompare(a.date))

  const itemName = (tx: Tx) => plan.items.find((i) => i.id === tx.itemId)?.title

  function removeTx(tx: Tx) {
    const next = { ...plan, transactions: plan.transactions.filter((t) => t !== tx) }
    if (summarize(next).available < 0) notify('This money is already used. Remove the spending or withdrawal first.')
    else save(next, 'Entry removed')
  }
  function addStep(e: FormEvent) {
    e.preventDefault()
    if (!step.trim()) return
    save({ ...plan, steps: [...plan.steps, { id: crypto.randomUUID(), title: step.trim(), done: false }] })
    setStep('')
  }

  return (
    <div className="w page">
      <Link className="back" to="/plans">Back to plans</Link>
      {plan.photo && (
        <div className="photo">
          <Photo address={plan.photo} alt={plan.title} />
          <button className="btn" onClick={() => save({ ...plan, photo: null }, 'Photo removed')}>Remove photo</button>
        </div>
      )}
      <div className="head">
        <div>
          <h1>{plan.title}</h1>
          <div className="meta">
            <Select label="Status" value={plan.status} options={STATUS_OPTIONS}
              onChange={(status) => save({ ...plan, status }, `Status changed to ${STATUSES[status].toLowerCase()}`)} />
            <PriorityMark value={plan.priority} />
            <span className="mute small">{plan.category}</span>
          </div>
        </div>
        <div className="buttons">
          <button className="btn" onClick={() => openPlanForm(plan)}>Edit</button>
          <button className="btn" onClick={() => openPlanForm(undefined, duplicatePlan(plan))}>Duplicate</button>
          <PhotoButton plan={plan} />
          <button className="btn late" onClick={() => { remove([plan], 'Plan deleted'); navigate('/plans') }}>Delete</button>
        </div>
      </div>

      <div className="big"><strong>{money(s.saved)}</strong><span className="mute">saved of {money(plan.budget)} ({s.percent}%)</span></div>
      <Progress plan={plan} summary={s} large />
      {s.pace === 'funded' ? <Finished plan={plan} /> : <PaceNote plan={plan} s={s} />}
      <div className="buttons money">
        <button className="btn primary" onClick={() => openMoneyForm(plan, 'deposit')}>Add money</button>
        <button className="btn" onClick={() => openMoneyForm(plan, 'withdraw')}>Withdraw</button>
        <button className="btn" onClick={() => openMoneyForm(plan, 'spend')}>Record spending</button>
        <button className="btn" onClick={() => openMoveForm(plan)}>Move to another plan</button>
      </div>

      <dl className="facts">
        <div><dt>Save each month{s.pace === 'waiting' && ` from ${formatDay(plan.saveFrom!)}`}{payOn && s.pace !== 'waiting' && `, next ${toISO(payOn) === toISO(today()) ? 'today' : formatDay(toISO(payOn))}`}</dt><dd>{s.monthly ? money(s.monthly) : 'Not needed'}</dd></div>
        <div><dt>Deadline</dt><dd className={s.pace === 'overdue' ? 'late' : ''}>{plan.deadline ? formatDay(plan.deadline) : 'None'}</dd></div>
        <div><dt>Spent</dt><dd>{money(s.spent)}</dd></div>
        <div><dt>Available now</dt><dd>{money(s.available)}</dd></div>
      </dl>

      <div className="columns">
        <div>
          <section>
            <h2>Savings over time</h2>
            {plan.deadline && <p className="mute small">The dashed line is the pace needed to finish on time</p>}
            <SavingsChart plan={plan} />
          </section>
          {parts.length > 1 && (
            <section>
              <h2>Year by year</h2>
              <p className="mute small">Later years share what is left after this year's target</p>
              <ul className="list">
                {parts.map((p) => (
                  <li key={p.year} className="year-part">
                    <strong>{p.year}</strong>
                    <div className="track"><i style={{ width: `${p.percent}%` }} /></div>
                    <span>{money(p.saved)} <span className="mute">of {money(p.target)}</span></span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <BudgetBreakdown plan={plan} />
          <section>
            <h2>Money history</h2>
            {history.length ? (
              <ul className="list">
                {history.map((tx) => (
                  <li key={tx.id} className="entry">
                    <div>{TX[tx.kind].past}{itemName(tx) && ` on ${itemName(tx)}`}<div className="mute small">{formatDay(tx.date)}{tx.note && `, ${tx.note}`}</div></div>
                    <Amount tx={tx} currency={plan.currency} />
                    <button className="x" aria-label={`Remove ${TX[tx.kind].past.toLowerCase()} ${money(tx.amount)}`} onClick={() => removeTx(tx)}><Close /></button>
                  </li>
                ))}
              </ul>
            ) : <p className="mute">No money added yet. Start with any amount.</p>}
          </section>
        </div>
        <div>
          <section>
            <h2>Steps</h2>
            <ul className="list">
              {plan.steps.map((item) => (
                <li key={item.id} className="step">
                  <label>
                    <input type="checkbox" checked={item.done} onChange={() => save({ ...plan, steps: plan.steps.map((x) => (x === item ? { ...x, done: !x.done } : x)) })} />
                    <span>{item.title}</span>
                  </label>
                  <button className="x" aria-label={`Remove step ${item.title}`} onClick={() => save({ ...plan, steps: plan.steps.filter((x) => x !== item) }, 'Step removed')}><Close /></button>
                </li>
              ))}
            </ul>
            <form className="add-step" onSubmit={addStep}>
              <input className="input" aria-label="New step" placeholder="Add a step" value={step} onChange={(e) => setStep(e.target.value)} maxLength={80} autoComplete="off" />
              <button className="btn">Add</button>
            </form>
          </section>
          <Links plan={plan} />
          {plan.note && <section><h2>Notes</h2><p className="note">{plan.note}</p></section>}
        </div>
      </div>
    </div>
  )
}
