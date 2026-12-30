import { addMonths, fromISO, latest, payments, today, toISO } from './dates'
import { roundUp, savingStart, summarize } from './summary'
import { MINOR } from './money'
import { convert } from './rate'
import type { Plan, Settings } from './types'

/** left is in the currency of the monthly amount */
interface Need { plan: Plan; left: number; due: Date; from: Date }

export interface FundingRow {
  plan: Plan
  /** In the plan's currency */
  left: number
  /** Suggested deadline when the current one can't be met; null when it can */
  moveTo: string | null
  /** No deadline within 50 years works */
  impossible: boolean
  /** How much of the next month's money goes here, in the currency of that money */
  next: number
  /** The same in the plan's currency */
  nextOwn: number
  /** When saving begins, if that is more than a month away */
  startsOn: string | null
}
export interface Funding { rows: FundingRow[]; fits: boolean; spare: number }

const byDue = (a: Need, b: Need) => a.due.getTime() - b.due.getTime()

/**
 * Paying the earliest deadline first meets every deadline whenever that is possible at all. It is possible
 * when, from each day that saving begins, the plans that begin and end after it fit in the time between.
 */
function reachable(needs: Need[], perMonth: number, now: Date): boolean {
  const ordered = needs.toSorted(byDue)
  const starts = new Set(needs.map((n) => latest(now, n.from).getTime()))
  return [...starts].every((start) => {
    const day = new Date(start)
    let total = 0
    return ordered.every((n) => latest(now, n.from) < day || (total += n.left) <= perMonth * payments(day, n.due) + 0.5)
  })
}

/**
 * Can this much a month pay for every active plan on time? If not, which plans should move, and to when?
 * Plans in both currencies are checked together. Null when that needs a dollar rate and there is none.
 */
export function checkFunding(plans: Plan[], capacity: NonNullable<Settings['capacity']>, som: number | null, now: Date = today()): Funding | null {
  const { currency, amount: perMonth } = capacity
  const open = plans.filter((p) => p.status === 'active' && p.deadline && summarize(p, now).left > 0)
  if (som === null && open.some((p) => p.currency !== currency)) return null
  const needs = open
    .map((plan): Need => ({ plan, left: convert(summarize(plan, now).left, plan.currency, currency, som ?? 1), due: fromISO(plan.deadline!), from: fromISO(savingStart(plan)) }))
    .sort(byDue)

  // Take plans in deadline order. When they stop fitting, set aside the least important one.
  let kept: Need[] = []
  const aside: Need[] = []
  for (const need of needs) {
    kept.push(need)
    while (kept.length && !reachable(kept, perMonth, now)) {
      const out = kept.reduce((a, b) => (b.plan.priority - a.plan.priority || a.left - b.left) < 0 ? b : a)
      kept = kept.filter((n) => n !== out)
      aside.push(out)
    }
  }

  // Put each one back at the first later month where everything still fits.
  const impossible: Need[] = []
  aside.sort((a, b) => b.plan.priority - a.plan.priority || byDue(a, b))
  for (const need of aside) {
    const from = need.due < now ? now : need.due
    let placed: Need | null = null
    for (let k = 0; k <= 600 && !placed; k++) {
      const moved = { ...need, due: k || need.due < now ? addMonths(from, k) : need.due }
      if (reachable([...kept, moved], perMonth, now)) placed = moved
    }
    if (placed) kept.push(placed)
    else impossible.push(need)
  }
  kept.sort(byDue)

  // Spread evenly when that fits in a month, otherwise pay the earliest deadlines first.
  const even = kept.map((n) => Math.min(n.left, n.left / Math.max(1, payments(latest(now, n.from), n.due))))
  const spread = even.reduce((a, b) => a + b, 0) <= perMonth
  let money = perMonth
  const ownLeft = (p: Plan) => summarize(p, now).left
  const rows = kept.map((n, i): FundingRow => {
    const startsOn = n.from >= addMonths(now, 1) ? toISO(n.from) : null
    const next = startsOn ? 0 : Math.min(money, n.left, spread ? roundUp(even[i], currency) : n.left)
    money -= next
    const due = toISO(n.due)
    const left = ownLeft(n.plan)
    const unit = MINOR[n.plan.currency]
    const nextOwn = next === n.left ? left : Math.min(left, Math.round(convert(next, currency, n.plan.currency, som ?? 1) / unit) * unit)
    return { plan: n.plan, left, moveTo: due === n.plan.deadline ? null : due, impossible: false, next, nextOwn, startsOn }
  })
  rows.push(...impossible.map((n) => ({ plan: n.plan, left: ownLeft(n.plan), moveTo: null, impossible: true, next: 0, nextOwn: 0, startsOn: null })))
  return { rows, fits: rows.every((r) => !r.moveTo && !r.impossible), spare: money }
}
