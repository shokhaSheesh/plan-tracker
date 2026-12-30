import { Link } from 'react-router-dom'
import { DAY, MONTHS, today } from '../../lib/dates'
import { timelineScale, type Summary } from '../../lib/summary'
import type { Plan } from '../../lib/types'
import { barInYear, type YearFilter } from '../../lib/years'

type Item = { plan: Plan; s: Summary }

/** One year runs January to December. All years together run from today to the last deadline. */
function layout(items: Item[], year: YearFilter) {
  if (year === 'all') {
    const { span, months } = timelineScale(items.map(({ s }) => s.daysLeft ?? 0))
    return { months, now: null, bars: items.map(({ s }) => ({ left: 0, width: ((s.daysLeft ?? 0) / span) * 100 })) }
  }
  const start = new Date(year, 0, 1).getTime()
  const length = new Date(year + 1, 0, 1).getTime() - start
  const at = (t: number) => ((t - start) / length) * 100
  const now = at(today().getTime() + DAY / 2)
  return {
    months: MONTHS.map((m, i) => ({ label: m.slice(0, 3), x: at(new Date(year, i, 1).getTime()) })),
    now: now >= 0 && now <= 100 ? now : null,
    bars: items.map(({ plan }) => barInYear(plan, year)),
  }
}

export function Timeline({ items, year }: { items: Item[]; year: YearFilter }) {
  const { months, now, bars } = layout(items, year)
  return (
    <>
      <p className="hint">Each bar {year === 'all' ? 'runs from today' : 'ends'} {year === 'all' ? 'to' : 'at'} the deadline. The filled part is what you have saved.{now !== null && ' The dark line is today.'}</p>
      <div className={year === 'all' ? 'timeline' : 'timeline whole-year'}>
        <div className="lines" aria-hidden="true">
          {months.map((m) => <i key={m.x} style={{ left: `${m.x}%` }} />)}
          {now !== null && <i className="now" style={{ left: `${now}%` }} />}
        </div>
        <div className="months" aria-hidden="true">{months.map((m) => <span key={m.x} style={{ left: `${m.x}%` }}>{m.label}</span>)}</div>
        {items.map(({ plan, s }, i) => (
          <Link key={plan.id} to={`/plans/${plan.id}`}>
            <b>{plan.title}</b>
            <div className="lane"><div className="bar" style={{ marginLeft: `${bars[i].left}%`, width: `${bars[i].width}%` }}><i style={{ width: `${s.percent}%` }} /></div></div>
            <span>{s.percent}%</span>
          </Link>
        ))}
      </div>
    </>
  )
}
