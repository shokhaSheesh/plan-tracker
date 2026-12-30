import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PriorityMark, StatusPill } from '../../components/bits'
import { Cards, Close, Search, Table } from '../../components/icons'
import { Select } from '../../components/Select'
import { Photo } from '../../components/Photo'
import { YearSwitch } from '../../components/YearSwitch'
import { today } from '../../lib/dates'
import { deadlineText, summarize } from '../../lib/summary'
import { PRIORITY_OPTIONS, STATUS_KEYS, STATUSES, type Priority, type Status } from '../../lib/types'
import { inYear, planYear, yearPart, yearsOf } from '../../lib/years'
import { useStore } from '../../store'
import { Board } from './Board'
import { Savings, type Row } from './Savings'

type View = 'table' | 'cards'
const VIEW = 'plan-tracker:view'
const ORDER: Status[] = ['active', 'paused', 'idea', 'done', 'cancelled']
const SORTS = {
  deadline: { label: 'Sort by deadline', by: (a: Row, b: Row) =>
    ORDER.indexOf(a.plan.status) - ORDER.indexOf(b.plan.status) || (a.plan.deadline ?? '9999').localeCompare(b.plan.deadline ?? '9999') },
  priority: { label: 'Sort by priority', by: (a: Row, b: Row) => b.plan.priority - a.plan.priority },
  progress: { label: 'Sort by progress', by: (a: Row, b: Row) => b.s.percent - a.s.percent },
  name: { label: 'Sort by name', by: (a: Row, b: Row) => a.plan.title.localeCompare(b.plan.title) },
}
type SortKey = keyof typeof SORTS
const SORT_OPTIONS = (Object.keys(SORTS) as SortKey[]).map((value) => ({ value, label: SORTS[value].label }))
const PRIORITY_FILTER: { value: Priority | 0; label: string }[] = [{ value: 0, label: 'Any priority' }, ...PRIORITY_OPTIONS]
const NO_FILTER = { query: '', status: 'all' as Status | 'all', priority: 0 as Priority | 0 }

export function Plans() {
  const { plans: allPlans, year, setYear, openPlanForm, settings: { payday } } = useStore()
  const [filter, setFilter] = useState(NO_FILTER)
  const [sort, setSort] = useState<SortKey>('deadline')
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW) === 'cards' ? 'cards' : 'table'))
  const show = (next: View) => { setView(next); localStorage.setItem(VIEW, next) }

  const plans = inYear(allPlans, year)
  const query = filter.query.trim().toLowerCase()
  const rows = plans
    // The cards already have a column for each status.
    .filter((p) => (view === 'cards' || filter.status === 'all' || p.status === filter.status)
      && (!filter.priority || p.priority === filter.priority)
      && `${p.title} ${p.category} ${p.note}`.toLowerCase().includes(query))
    .map((plan) => ({ plan, s: summarize(plan, today(), payday), part: plan.status === 'done' ? null : yearPart(plan, year, today(), payday) }))
    .sort(SORTS[sort].by)
  const groups: { year: number | null; rows: Row[] }[] = year === 'all'
    ? [...new Set(rows.map((r) => planYear(r.plan)))].sort((a, b) => a - b).map((y) => ({ year: y, rows: rows.filter((r) => planYear(r.plan) === y) }))
    : [{ year: null, rows }]

  return (
    <div className="w page">
      <div className="title"><h1>Plans</h1><YearSwitch years={yearsOf(allPlans, year)} value={year} /></div>
      <div className="tools">
        <div className="search">
          <Search />
          <input className="input" placeholder="Search plans" aria-label="Search plans" value={filter.query} onChange={(e) => setFilter({ ...filter, query: e.target.value })} />
          {filter.query && <button type="button" className="x" aria-label="Clear search" onClick={() => setFilter({ ...filter, query: '' })}><Close /></button>}
        </div>
        <Select label="Priority" value={filter.priority} options={PRIORITY_FILTER} onChange={(priority) => setFilter({ ...filter, priority })} />
        <Select label="Sort" value={sort} options={SORT_OPTIONS} onChange={setSort} />
        <div className="views" role="group" aria-label="View">
          <button type="button" aria-pressed={view === 'table'} onClick={() => show('table')}><Table />Table</button>
          <button type="button" aria-pressed={view === 'cards'} onClick={() => show('cards')}><Cards />Cards</button>
        </div>
      </div>
      <div className="tabs" hidden={view === 'cards'} role="group" aria-label="Status">
        {(['all', ...STATUS_KEYS] as const).map((s) => (
          <button key={s} type="button" aria-pressed={filter.status === s} onClick={() => setFilter({ ...filter, status: s })}>
            {s === 'all' ? 'All' : STATUSES[s]} {s === 'all' ? plans.length : plans.filter((p) => p.status === s).length}
          </button>
        ))}
      </div>
      {rows.length ? (
        <>
          {view === 'cards' ? <Board rows={rows} /> : groups.map(({ year: y, rows: list }) => (
            <section key={y ?? 'one'} className="group">
              {y !== null && <h2>{y}</h2>}
              <ul className="list">{list.map((row) => <PlanRow key={row.plan.id} {...row} />)}</ul>
            </section>
          ))}
          <p className="mute small key">The upright mark shows where your savings should be today.</p>
        </>
      ) : plans.length ? (
        <div className="empty"><h2>No plans match</h2><p>Try another word, clear the filters{year === 'all' ? '' : ', or look in every year'}.</p>
          <div className="buttons">
            <button className="btn primary" onClick={() => setFilter(NO_FILTER)}>Clear filters</button>
            {year !== 'all' && <button className="btn plain" onClick={() => setYear('all')}>Look in all years</button>}
          </div>
        </div>
      ) : (
        <div className="empty"><h2>{year === 'all' ? 'No plans yet' : `Nothing planned for ${year} yet`}</h2><p>A plan shows in every year from its start to its deadline.</p><div className="buttons"><button className="btn primary" onClick={() => openPlanForm()}>New plan</button></div></div>
      )}
    </div>
  )
}

function PlanRow(row: Row) {
  const { plan, s } = row
  return (
    <li>
      <Link className="row" to={`/plans/${plan.id}`}>
        <div className="name">{plan.photo && <Photo address={plan.photo} alt="" />}<div><strong>{plan.title}</strong><span className="mute small">{plan.category}</span></div></div>
        <div><StatusPill status={plan.status} /></div>
        <div><PriorityMark value={plan.priority} /></div>
        <div className={s.pace === 'overdue' ? 'small late' : 'small'}>{deadlineText(plan, s)}</div>
        <Savings {...row} />
      </Link>
    </li>
  )
}
