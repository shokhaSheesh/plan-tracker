import { Link } from 'react-router-dom'
import { Amount, StatusPill } from '../../components/bits'
import { checkFunding } from '../../lib/afford'
import { formatDay, fromISO, plural, today, toISO } from '../../lib/dates'
import { deadlineText, nextPayment, summarize } from '../../lib/summary'
import { CURRENCIES, STATUS_KEYS, TX, type Plan } from '../../lib/types'
import { currentYear, inYear, planYear, planYears, yearPart, yearsOf } from '../../lib/years'
import { YearSwitch } from '../../components/YearSwitch'
import { useStore } from '../../store'
import { Timeline } from './Timeline'
import { useMoney } from '../../useMoney'

export function Overview() {
  const formatMoney = useMoney()
  const { plans: allPlans, year, settings, openMoneyForm, openPlanForm } = useStore()
  const { payday } = settings
  const plans = inYear(allPlans, year)
  const active = plans.filter((p) => p.status === 'active').map((plan) => ({ plan, s: summarize(plan, today(), payday) }))
  const byDeadline = active
    .filter(({ s }) => s.daysLeft !== null)
    .sort((a, b) => a.s.daysLeft! - b.s.daysLeft!)
  // One year shows everything that ends in it. All years together only look ahead.
  const onTimeline = year === 'all'
    ? byDeadline.filter(({ s }) => s.daysLeft! >= 0)
    : plans.filter((p) => p.deadline && p.status !== 'cancelled').sort((a, b) => a.deadline!.localeCompare(b.deadline!)).map((plan) => ({ plan, s: summarize(plan, today(), payday) }))
  // Late plans from earlier years still need you, so this year shows them too.
  const carried = year === currentYear()
    ? allPlans.filter((p) => planYear(p) < year).map((plan) => ({ plan, s: summarize(plan, today(), payday) })).filter(({ s }) => s.pace === 'overdue')
    : []
  // What a coming year asks for in all. Its months differ, so one monthly amount would mislead.
  const coming = year !== 'all' && year > currentYear()
  const attention = [...carried, ...byDeadline.filter(({ s }) => s.pace === 'overdue' || s.pace === 'behind')]

  // Plans whose saving begins later don't ask for money yet.
  const waiting = active.filter(({ s }) => s.pace === 'waiting').sort((a, b) => a.plan.saveFrom!.localeCompare(b.plan.saveFrom!))
  const current = active.filter(({ s }) => s.pace !== 'waiting')
  const monthly = CURRENCIES
    .map((c) => ({ c, sum: current.reduce((n, { plan, s }) => (plan.currency === c ? n + s.monthly : n), 0) }))
    .filter((x) => x.sum > 0)
    .map((x) => formatMoney(x.sum, x.c))
  // The first income day that a plan still waits for
  const incomeOn = current.flatMap(({ plan, s }) => (s.monthly ? nextPayment(plan, payday) ?? [] : [])).map(toISO).sort()[0]
  const inTheYear = coming
    ? CURRENCIES
      .map((c) => ({ c, sum: active.reduce((n, { plan, s }) => (plan.currency === c ? n + (yearPart(plan, year, today(), payday)?.target ?? (planYears(plan).length === 1 ? s.left : 0)) : n), 0) }))
      .filter((x) => x.sum > 0)
      .map((x) => formatMoney(x.sum, x.c))
    : []
  // A longer plan is in several years. Each shows only its own money, and this year also what came before.
  const shows = (plan: Plan, date: string) => {
    const y = fromISO(date).getFullYear()
    return year === 'all' || planYears(plan).length === 1 || y === year || (y < year && !coming)
  }
  const recent = plans
    .flatMap((plan) => plan.transactions.filter((tx) => shows(plan, tx.date)).map((tx) => ({ plan, tx })))
    .sort((a, b) => b.tx.date.localeCompare(a.tx.date))
    .slice(0, 5)
  const totals = CURRENCIES.map((c) => {
    const list = plans.filter((p) => p.currency === c && p.status !== 'idea' && p.status !== 'cancelled')
    return {
      c,
      saved: list.reduce((n, p) => n + (yearPart(p, year, today(), payday)?.saved ?? summarize(p).saved), 0),
      budget: list.reduce((n, p) => n + (yearPart(p, year, today(), payday)?.target ?? p.budget), 0),
    }
  })

  const funding = settings.capacity && checkFunding(allPlans, settings.capacity, settings.rate?.som ?? null, today(), payday)
  const late = funding ? funding.rows.filter((r) => r.moveTo || r.impossible).length : 0
  const fit = !funding ? 'Check if you can afford this'
    : late ? `${plural(late, 'plan')} can't be paid for on time. See what to move` : 'All your plans fit what you can save'
  const done = plans.filter((p) => p.status === 'done').length
  let headline = `${done} of ${plural(plans.length, 'plan')} done${year === 'all' ? '' : ` in ${year}`}`
  if (!allPlans.length) headline = 'What are you saving for first?'
  else if (!plans.length) headline = `Nothing planned for ${year} yet`
  else if (inTheYear.length) headline = `Save ${inTheYear.join(' and ')} in ${year}`
  else if (monthly.length && !coming) headline = `Save ${monthly.join(' and ')} a month ${year === 'all' ? 'to meet your deadlines' : `in ${year}`}`
  else if (waiting.length && !coming) headline = `Saving starts on ${formatDay(waiting[0].plan.saveFrom!)}`

  return (
    <>
      <div className="hero">
        <div className="w">
          <div className="title">
            <YearSwitch years={yearsOf(allPlans, year)} value={year} />
            {year !== 'all' && year <= today().getFullYear() && <Link className="btn plain review" to="/review">{year} review</Link>}
          </div>
          <h1>{headline}</h1>
          {incomeOn && !coming && <p className="hint">{incomeOn === toISO(today()) ? 'Today is your income day.' : `Your next income day is ${formatDay(incomeOn)}.`}</p>}
          {(monthly.length > 0 || waiting.length > 0) && <Link className="fit" to="/monthly">{fit}</Link>}
          {onTimeline.length > 0 && <Timeline items={onTimeline} year={year} />}
          {!plans.length && <button className="btn primary start" onClick={() => openPlanForm()}>{allPlans.length ? `Add a plan for ${year}` : 'Add your first plan'}</button>}
        </div>
      </div>
      {(plans.length > 0 || attention.length > 0) && (
        <div className="w columns">
          <div>
            <section hidden={coming}>
              <h2>Needs attention</h2>
              {attention.length ? (
                <ul className="list">
                  {attention.map(({ plan, s }) => (
                    <li key={plan.id} className="attention">
                      <div>
                        <Link to={`/plans/${plan.id}`}><strong>{plan.title}</strong></Link>
                        {s.pace === 'overdue' ? (
                          <p className="small"><span className="late">{deadlineText(plan, s)}</span><br /><span className="mute">{formatMoney(s.left, plan.currency)} still to save</span></p>
                        ) : (
                          <p className="small"><span className="warn">Behind by {formatMoney(s.gap, plan.currency)}</span><br /><span className="mute">Save {formatMoney(s.monthly, plan.currency)} a month to catch up</span></p>
                        )}
                      </div>
                      <button className="btn" onClick={() => openMoneyForm(plan, 'deposit')}>Add money</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="mute">Nothing is late or behind.</p>}
            </section>
            {waiting.length > 0 && (
              <section>
                <h2>Starting later</h2>
                <ul className="list">
                  {waiting.map(({ plan, s }) => (
                    <li key={plan.id} className="entry">
                      <div>
                        <Link to={`/plans/${plan.id}`}>{plan.title}</Link>
                        <div className="mute small">From {formatDay(plan.saveFrom!)}</div>
                      </div>
                      <b>{formatMoney(s.monthly, plan.currency)} a month</b>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <h2>Recent money</h2>
              {recent.length ? (
                <ul className="list">
                  {recent.map(({ plan, tx }) => (
                    <li key={tx.id} className="entry">
                      <div>
                        <Link to={`/plans/${plan.id}`}>{plan.title}</Link>
                        <div className="mute small">{TX[tx.kind].past} {formatDay(tx.date)}{tx.note && `, ${tx.note}`}</div>
                      </div>
                      <Amount tx={tx} currency={plan.currency} />
                    </li>
                  ))}
                </ul>
              ) : <p className="mute">Money you add to plans shows here.</p>}
            </section>
          </div>
          <div>
            <section hidden={totals.every((t) => !t.budget)}>
              <h2>Saved so far</h2>
              <p className="mute small">Active, paused and done plans</p>
              <ul className="list">
                {totals.filter((t) => t.budget > 0).map(({ c, saved, budget }) => (
                  <li key={c} className="total">
                    <div><strong>{formatMoney(saved, c)}</strong><span className="mute small">of {formatMoney(budget, c)}</span></div>
                    <div className="track"><i style={{ width: `${budget ? Math.min(100, (saved / budget) * 100) : 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h2>Plans by status</h2>
              <ul className="list">
                {STATUS_KEYS.map((s) => ({ s, n: plans.filter((p) => p.status === s).length })).filter((x) => x.n).map(({ s, n }) => (
                  <li key={s} className="entry"><div><StatusPill status={s} /></div><b>{n}</b></li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </>
  )
}
