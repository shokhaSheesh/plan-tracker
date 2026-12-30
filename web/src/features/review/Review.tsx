import { Link } from 'react-router-dom'
import { YearSwitch } from '../../components/YearSwitch'
import { formatDay, MONTHS, plural, today } from '../../lib/dates'
import { convert } from '../../lib/rate'
import { moneyInYear, moveToYear, nextYear, reviewPlans, reviewYears, type MoneyYear } from '../../lib/review'
import { summarize } from '../../lib/summary'
import { CURRENCIES, STATUSES, type Plan } from '../../lib/types'
import { yearPart } from '../../lib/years'
import { useStore } from '../../store'
import { useMoney } from '../../useMoney'

export function Review() {
  const { plans, year: selected, settings, saveMany } = useStore()
  const money = useMoney()
  const years = reviewYears(plans)
  const year = selected !== 'all' && years.includes(selected) ? selected : today().getFullYear()
  const { all, done, unfinished, going } = reviewPlans(plans, year)
  const flows = CURRENCIES.map((c) => moneyInYear(plans, year, c)).filter((m) => m.spent > 0 || m.months.some((n) => n !== 0))
  const target = nextYear(year)
  const movable = unfinished.filter((p) => p.deadline)
  const som = settings.rate?.som
  const together = flows.length === 2 && som ? flows.reduce((n, f) => n + convert(f.saved, f.currency, 'UZS', som), 0) : null
  const move = (list: Plan[]) => saveMany(list.map((p) => moveToYear(p, target)), `${list.length === 1 ? list[0].title : plural(list.length, 'plan')} moved to ${target}`)

  return (
    <>
      <div className="hero">
        <div className="w">
          <YearSwitch years={years} value={year} all={false} />
          <h1>{all.length ? `You finished ${done.length} of ${plural(all.length, 'plan')} in ${year}` : going.length ? `No plan had its deadline in ${year}` : `No plans in ${year}`}</h1>
          {flows.length ? <div className="flows">{flows.map((f) => <Flow key={f.currency} flow={f} />)}</div> : <p className="hint">No money was saved or spent this year.</p>}
          {together !== null && together > 0 && <p className="hint">Together you saved about {money(together, 'UZS')}, at today's rate.</p>}
        </div>
      </div>
      <div className="w columns">
        <section>
          <div className="title">
            <h2>Not finished</h2>
            {movable.length > 1 && <button className="btn primary" onClick={() => move(movable)}>Move {movable.length === 2 ? 'both' : `all ${movable.length}`} to {target}</button>}
          </div>
          {unfinished.length ? (
            <>
              <ul className="list">
                {unfinished.map((p) => (
                  <li key={p.id} className="attention">
                    <div>
                      <Link to={`/plans/${p.id}`}><strong>{p.title}</strong></Link>
                      <p className="mute small">{STATUSES[p.status]}, {summarize(p).percent}% saved{p.deadline ? `, deadline ${formatDay(p.deadline, true)}` : '. No deadline, so it stays open'}</p>
                    </div>
                    {p.deadline && <button className="btn" aria-label={`Move ${p.title} to ${target}`} onClick={() => move([p])}>Move to {target}</button>}
                  </li>
                ))}
              </ul>
              {movable.length > 0 && <p className="mute small key">Moving keeps the day and month. You can change the date on the plan.</p>}
            </>
          ) : <p className="mute">Nothing was left open in {year}.</p>}
          {going.length > 0 && (
            <div className="going">
              <h2>Still going</h2>
              <ul className="list">
                {going.map((p) => {
                  const part = yearPart(p, year, today(), settings.payday)
                  return (
                    <li key={p.id} className="entry">
                      <div><Link to={`/plans/${p.id}`}><strong>{p.title}</strong></Link>
                        <div className="mute small">{part ? `${money(part.saved, p.currency)} of ${money(part.target, p.currency)} saved in ${year}. ` : ''}Deadline {formatDay(p.deadline!, true)}</div></div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>
        <section>
          <h2>Finished</h2>
          {done.length ? (
            <ul className="list">
              {done.map((p) => {
                const { spent } = summarize(p)
                return (
                  <li key={p.id} className="entry">
                    <div><Link to={`/plans/${p.id}`}><strong>{p.title}</strong></Link>
                      <div className="mute small">{spent ? `Cost ${money(spent, p.currency)} of ${money(p.budget, p.currency)}` : `Budget ${money(p.budget, p.currency)}`}</div></div>
                  </li>
                )
              })}
            </ul>
          ) : <p className="mute">Plans you mark as done show here.</p>}
        </section>
      </div>
    </>
  )
}

function Flow({ flow }: { flow: MoneyYear }) {
  const money = useMoney()
  const top = Math.max(...flow.months, 1)
  return (
    <div className="flow">
      <p className="flow-sum"><strong>{money(flow.saved, flow.currency)}</strong> saved{flow.spent > 0 && <>, {money(flow.spent, flow.currency)} spent</>}</p>
      <div className="flow-bars" aria-hidden="true">
        {flow.months.map((n, i) => (
          <div key={MONTHS[i]}><div><i className={i === flow.best ? 'best' : ''} style={{ height: `${Math.max(0, n / top) * 100}%` }} /></div><span>{MONTHS[i].slice(0, 3)}</span></div>
        ))}
      </div>
      {flow.months[flow.best] > 0 && <p className="hint">Best month: {MONTHS[flow.best]}, {money(flow.months[flow.best], flow.currency)}</p>}
    </div>
  )
}
