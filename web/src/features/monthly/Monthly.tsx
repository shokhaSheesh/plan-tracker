import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { PriorityMark } from '../../components/bits'
import { Field } from '../../components/Field'
import { Close } from '../../components/icons'
import { Select } from '../../components/Select'
import { checkFunding, type FundingRow } from '../../lib/afford'
import { formatDay, plural, today, toISO } from '../../lib/dates'
import { addedOn } from '../../lib/summary'
import { groupDigits, MINOR, parseMoney } from '../../lib/money'
import { fetchRate } from '../../lib/rate'
import { CURRENCY_OPTIONS, type Currency } from '../../lib/types'
import { useStore } from '../../store'
import { useMoney } from '../../useMoney'

const PAYDAYS = [{ value: 0, label: 'Not set' }, ...Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: i < 28 ? `Day ${i + 1}` : `Day ${i + 1}, or the last day` }))]

/** Items of the plan that have their own date */
const hasDates = (r: FundingRow) => r.plan.items.some((i) => i.due)

export function Monthly() {
  const { plans, settings, hidden, saveSettings } = useStore()
  const money = useMoney()
  const { capacity, rate, payday } = settings
  // What is being typed. Null means the field shows the amount that was checked.
  const [draft, setDraft] = useState<{ text: string; currency: Currency } | null>(null)
  const [error, setError] = useState('')
  const field = draft ?? (capacity
    ? { text: groupDigits(String(capacity.amount / MINOR[capacity.currency])), currency: capacity.currency }
    : { text: '', currency: 'UZS' as Currency })

  function clear() {
    setDraft({ text: '', currency: field.currency })
    setError('')
    if (capacity) saveSettings({ capacity: null })
  }
  function edit(next: { text: string; currency: Currency }) {
    if (!next.text.trim()) clear()
    setDraft(next)
    setError('')
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const amount = parseMoney(field.text, field.currency)
    if (amount === null) return setError('Enter an amount above zero.')
    saveSettings({ capacity: { amount, currency: field.currency } })
    setDraft(null)
  }

  const needsRate = plans.some((p) => p.currency !== field.currency && p.status === 'active' && p.deadline)
  return (
    <div className="w page">
      <h1>Can you afford your plans?</h1>
      <p className="lead">Enter what you can save each month, in either currency. All active plans with a deadline are checked together, and the earliest deadlines are paid first.</p>
      {hidden ? <p className="lead">{capacity ? `You can save ${money(capacity.amount, capacity.currency)} a month.` : 'No amount is set.'} Show amounts to change it.</p> : (
        <form className="capacity" onSubmit={submit} noValidate>
          <Field label="I can save each month">
            {(id) => (
              <div className="clearable">
                <input id={id} className="input" value={field.text} onChange={(e) => edit({ ...field, text: groupDigits(e.target.value) })} inputMode="decimal" autoComplete="off" />
                {field.text && <button type="button" className="x" aria-label="Clear the check" onClick={clear}><Close /></button>}
              </div>
            )}
          </Field>
          <Select label="Currency" className="currency" value={field.currency} options={CURRENCY_OPTIONS} onChange={(currency) => edit({ ...field, currency })} />
          <button className="btn primary">Check</button>
          <p className="error" role="alert">{error}</p>
        </form>
      )}
      <div className="capacity">
        <Field label="Income day (optional)">
          {(id) => <Select id={id} value={payday ?? 0} options={PAYDAYS} onChange={(day) => saveSettings({ payday: day || null })} />}
        </Field>
        <p className="mute small income">{payday ? 'Payments are counted from this day of each month.' : 'Set the day your income comes, and payments follow it.'}</p>
      </div>
      {(needsRate || rate?.manual) && <RateLine />}
      {capacity && !draft && (needsRate && !rate
        ? <p className="lead">Some plans are in the other currency. Set the dollar rate above to check them together.</p>
        : <Result />)}
    </div>
  )
}

function RateLine() {
  const { settings, saveSettings } = useStore()
  const { rate } = settings
  const manual = rate?.manual ?? false
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')

  // Keep up with the Central Bank unless the rate was typed in
  useEffect(() => {
    if (manual) return
    let current = true
    void fetchRate().then((next) => { if (current && next) saveSettings({ rate: next }) })
    return () => { current = false }
  }, [manual, saveSettings])

  function submit(e: FormEvent) {
    e.preventDefault()
    const som = parseMoney(text ?? '', 'USD')
    if (som === null) return setError('Enter how many so\'m one dollar costs.')
    saveSettings({ rate: { som: som / MINOR.USD, date: toISO(today()), manual: true } })
    setText(null)
    setError('')
  }

  if (text !== null) {
    return (
      <form className="capacity" onSubmit={submit} noValidate>
        <Field label="One dollar in so'm">
          {(id) => <input id={id} className="input" value={text} onChange={(e) => setText(groupDigits(e.target.value))} inputMode="decimal" autoFocus autoComplete="off" />}
        </Field>
        <button className="btn primary">Use this rate</button>
        <button type="button" className="btn" onClick={() => { setText(null); setError('') }}>Cancel</button>
        <p className="error" role="alert">{error}</p>
      </form>
    )
  }
  return (
    <p className="rate small">
      <span>{rate ? `$1 = ${rate.som.toLocaleString('en-US', { maximumFractionDigits: 2 })} so'm, ${manual ? 'your rate' : `Central Bank, ${formatDay(rate.date)}`}` : 'The dollar rate is not set.'}</span>
      <button type="button" className="link" onClick={() => setText(rate ? groupDigits(String(rate.som)) : '')}>{rate ? 'Change' : 'Set rate'}</button>
      {manual && <button type="button" className="link" onClick={() => saveSettings({ rate: rate && { ...rate, manual: false } })}>Use Central Bank rate</button>}
    </p>
  )
}

function Result() {
  const { plans, settings, saveMany } = useStore()
  const money = useMoney()
  const { capacity, rate, payday } = settings
  const funding = capacity && checkFunding(plans, capacity, rate?.som ?? null, today(), payday)
  if (!capacity || !funding) return null
  if (!funding.rows.length) return <p className="lead">No active plan still needs money by a deadline.</p>

  const payOn = !payday ? null : funding.nextOn === toISO(today()) ? 'today' : `on ${formatDay(funding.nextOn)}`
  const moves = funding.rows.filter((r) => r.moveTo)
  const late = funding.rows.filter((r) => r.moveTo || r.impossible).length
  const move = (rows: FundingRow[]) =>
    saveMany(rows.map((r) => r.moved!), rows.length === 1 ? `Deadline moved to ${formatDay(rows[0].moveTo!, true)}` : `${rows.length} deadlines moved`)

  return (
    <section className="check">
      <div className={funding.fits ? 'verdict fits' : 'verdict'}>
        <div>
          <strong>{funding.fits ? 'Everything fits' : `${plural(late, 'plan')} can't be paid for on time`}</strong>
          <p>{funding.fits
            ? funding.spare > 0 ? `You have ${money(funding.spare, capacity.currency)} to spare ${payOn ?? 'next month'}.` : payOn ? `All of the money you get ${payOn} is needed.` : 'All of next month’s money is needed.'
            : moves.length ? 'Less important plans move first, only as far as they need to.' : 'Save more a month, or lower the budget.'}</p>
        </div>
        {moves.length > 1 && <button className="btn primary" onClick={() => move(moves)}>{moves.length === 2 ? 'Move both deadlines' : `Move all ${moves.length} deadlines`}</button>}
      </div>
      <ul className="list">
        {funding.rows.map((r) => (
          <li key={r.plan.id} className="fund">
            <div>
              <Link to={`/plans/${r.plan.id}`}><strong>{r.plan.title}</strong></Link>
              <div className="mute small">{money(r.left, r.plan.currency)} still to save</div>
            </div>
            <PriorityMark value={r.plan.priority} />
            <div className="small">
              {r.impossible ? <span className="late">No date works with this amount</span>
                : r.moveTo ? <><span className="late">{r.plan.deadline! < toISO(today()) ? `Passed on ${formatDay(r.plan.deadline!, true)}` : hasDates(r) ? "Can't make all its dates" : `Can't make ${formatDay(r.plan.deadline!, true)}`}</span><br /><button className="link" onClick={() => move([r])}>Move {hasDates(r) && 'it and its items '}to {formatDay(r.moveTo, true)}</button></>
                : <>On time for {formatDay(r.plan.deadline!, true)}</>}
            </div>
            <div className="next">
              <span className="mute small">{payOn ? `Save ${payOn}` : 'Next month'}</span>
              {r.next ? <b>{money(r.next, capacity.currency)}</b> : <span className="mute">{r.startsOn ? `Starts ${formatDay(r.startsOn)}` : payOn === 'today' && addedOn(r.plan, today()) > 0 ? 'Already saved' : 'Nothing yet'}</span>}
              {r.next > 0 && r.plan.currency !== capacity.currency && <span className="mute small">about {money(r.nextOwn, r.plan.currency)}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
