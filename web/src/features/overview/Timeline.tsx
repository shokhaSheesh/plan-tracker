import { Link } from 'react-router-dom'
import { DAY, daysBetween, fromISO, MONTHS, today } from '../../lib/dates'
import { savingStart, timelineScale, type Summary } from '../../lib/summary'
import type { Plan } from '../../lib/types'
import { useStore } from '../../store'
import { barInYear, yearPart, type YearFilter } from '../../lib/years'

type Item = { plan: Plan; s: Summary }

/** One year runs January to December. All years together run from today to the last deadline. */
function layout(items: Item[], year: YearFilter) {
  if (year === 'all') {
    const { span, months } = timelineScale(items.map(({ s }) => s.daysLeft ?? 0))
    return { months, now: null, bars: items.map(({ plan, s }) => {
      const wait = Math.max(0, daysBetween(today(), fromISO(savingStart(plan))))
      return { left: (wait / span) * 100, width: (((s.daysLeft ?? 0) - wait) / span) * 100 }
    }) }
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
  const { payday } = useStore().settings
  const parts = items.map(({ plan }) => yearPart(plan, year, today(), payday))
  const percent = items.map(({ s }, i) => parts[i]?.percent ?? s.percent)
  return (
    <>
      <p className="hint">Each bar ends at the deadline. The filled part is what you have saved{parts.some(Boolean) && `, for longer plans out of the ${year} target`}.{now !== null && ' The dark line is today.'}</p>
      <div className={year === 'all' ? 'timeline' : 'timeline whole-year'}>
        <div className="lines" aria-hidden="true">
          {months.map((m) => <i key={m.x} style={{ left: `${m.x}%` }} />)}
          {now !== null && <i className="now" style={{ left: `${now}%` }} />}
        </div>
        <div className="months" aria-hidden="true">{months.map((m) => <span key={m.x} style={{ left: `${m.x}%` }}>{m.label}</span>)}</div>
        {items.map(({ plan }, i) => (
          <Link key={plan.id} to={`/plans/${plan.id}`}>
            <b>{plan.title}</b>
            <div className="lane"><div className="bar" style={{ marginLeft: `${bars[i].left}%`, width: `${bars[i].width}%` }}><i style={{ width: `${percent[i]}%` }} /></div></div>
            <span>{percent[i]}%</span>
          </Link>
        ))}
      </div>
    </>
  )
}
