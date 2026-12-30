import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, isLoggedOut } from '../../lib/api'
import { formatDay, today, toISO } from '../../lib/dates'
import { describe, type Change, type ChangedBy } from '../../lib/history'
import { useSession } from '../../session'
import { useStore } from '../../store'
import { useMoney } from '../../useMoney'

const FILTERS: [ChangedBy, string][] = [['all', 'Everything'], ['agent', 'By agents'], ['you', 'By you']]

export function History() {
  const formatMoney = useMoney()
  const { expired } = useSession()
  const { plans, notify, placePlan } = useStore()
  const [by, setBy] = useState<ChangedBy>('all')
  const [page, setPage] = useState<{ changes: Change[]; more: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let gone = false
    api.changes(by).then((first) => { if (!gone) setPage(first) }, (problem: unknown) => {
      if (gone) return
      if (isLoggedOut(problem)) expired()
      else setFailed(true)
    })
    return () => { gone = true }
  }, [by, expired])

  function filter(next: ChangedBy) {
    if (next === by) return
    setPage(null)
    setFailed(false)
    setBy(next)
  }

  async function run(work: () => Promise<void>, problemText: string) {
    setBusy(true)
    try {
      await work()
    } catch (problem) {
      if (isLoggedOut(problem)) expired()
      else notify(problem instanceof ApiError && problem.status < 500 ? `Nothing was changed: ${problem.message}.` : problemText)
    }
    setBusy(false)
  }
  const older = () => run(async () => {
    const next = await api.changes(by, page!.changes.at(-1)!.id)
    setPage((now) => now && { changes: [...now.changes, ...next.changes], more: next.more })
  }, 'Older changes could not be loaded. Check your connection and try again.')
  const toggle = (c: Change) => run(async () => {
    for (const [id, plan] of await api.toggleChange(c, !c.undone)) placePlan(id, plan)
    setPage((now) => now && { ...now, changes: now.changes.map((x) => (x.id === c.id || x.id === c.pair ? { ...x, undone: !c.undone } : x)) })
  }, 'That could not be saved. Check your connection and try again.')

  // Changes under the day they were made on
  const days = new Map<string, Change[]>()
  for (const c of page?.changes ?? []) {
    const day = toISO(new Date(c.at))
    days.set(day, [...(days.get(day) ?? []), c])
  }

  return (
    <div className="w page">
      <h1>History</h1>
      <p className="lead">What you and your agents changed in your plans. Undoing one change keeps everything that was changed later.</p>
      <div className="tabs" role="group" aria-label="Changed by">
        {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={by === value} onClick={() => filter(value)}>{label}</button>)}
      </div>
      {failed ? <p className="mute note">The history could not be loaded. Reload the page to try again.</p>
        : !page ? <p className="mute note" role="status">Loading…</p>
          : !page.changes.length ? <p className="mute note">{by === 'agent' ? 'No agent has changed anything yet.' : 'Nothing has been changed yet.'}</p>
            : [...days].map(([day, changes]) => (
              <section key={day} className="group">
                <h2>{day === toISO(today()) ? 'Today' : formatDay(day)}</h2>
                <ul className="list">
                  {changes.map((c) => {
                    const title = (c.after ?? c.before)?.title
                    const what = c.planId ? title! : 'All plans'
                    return (
                      <li key={c.id} className="attention change" data-undone={c.undone || undefined}>
                        <div>
                          <strong>{plans.some((p) => p.id === c.planId) ? <Link to={`/plans/${encodeURIComponent(c.planId!)}`}>{what}</Link> : what}</strong>
                          <ul>{describe(c, formatMoney).map((line, i) => <li key={i}>{line}</li>)}</ul>
                          <p className="mute small">
                            {c.agent ? <span className="pill active">{c.agent}</span> : 'You'} at {new Date(c.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}{c.undone && ', undone'}
                          </p>
                        </div>
                        {c.planId && <button className="btn" disabled={busy} aria-label={`${c.undone ? 'Redo' : 'Undo'} the change to ${what}`} onClick={() => toggle(c)}>{c.undone ? 'Redo' : 'Undo'}</button>}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
      {page?.more && <button className="btn start" disabled={busy} onClick={older}>Show older</button>}
    </div>
  )
}
