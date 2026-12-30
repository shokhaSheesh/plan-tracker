import { addDays, addMonths, daysBetween, fromISO, latest, payments, today, toISO } from './dates'
import { postpone, roundUp, savingStart, summarize } from './summary'
import { targets } from './targets'
import { MINOR } from './money'
import { convert } from './rate'
import type { Plan, Settings } from './types'

/** What a plan still needs, in the currency of the monthly amount */
interface Need {
  /** With the dates it has now */
  plan: Plan
  /** With the dates that are suggested */
  moved: Plan
  left: number
  due: Date
  from: Date
  /** What is left, split by the dates it is needed on. Earliest first */
  parts: { due: Date; left: number }[]
}

export interface FundingRow {
  plan: Plan
  /** In the plan's currency */
  left: number
  /** Suggested deadline when the current one can't be met; null when it can */
  moveTo: string | null
  /** The plan with that deadline, and its item dates moved along */
  moved: Plan | null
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

const partsOf = (needs: Need[]) =>
  needs.flatMap((need) => need.parts.map((p) => ({ ...p, need, from: need.from }))).sort((a, b) => a.due.getTime() - b.due.getTime())

/**
 * Paying the earliest deadline first meets every deadline whenever that is possible at all. It is possible
 * when, from each day that saving begins, the plans that begin and end after it fit in the time between.
 */
function reachable(needs: Need[], perMonth: number, now: Date): boolean {
  const ordered = partsOf(needs)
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
  const needOf = (plan: Plan, moved: Plan): Need => {
    const from = fromISO(savingStart(moved))
    const { saved } = summarize(moved, now)
    // An item that is late, or due before saving begins, is paid for with the first payment.
    const first = addDays(latest(now, from), 1)
    let before = 0
    const parts: Need['parts'] = []
    for (const t of targets(moved, now)) {
      const total = convert(Math.max(0, t.total - saved), plan.currency, currency, som ?? 1)
      const due = fromISO(t.due)
      if (total > before) parts.push({ due: t.due === moved.deadline ? due : latest(due, first), left: total - before })
      before = Math.max(before, total)
    }
    return { plan, moved, left: before, due: fromISO(moved.deadline!), from, parts }
  }
  const needs = open.map((plan) => needOf(plan, plan)).sort(byDue)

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
    const late = Math.max(0, daysBetween(need.due, now))
    let placed: Need | null = null
    for (let k = 0; k <= 600 && !placed; k++) {
      const moved = k || late ? needOf(need.plan, postpone(need.plan, (d) => addMonths(addDays(d, late), k), now)) : need
      if (reachable([...kept, moved], perMonth, now)) placed = moved
    }
    if (placed) kept.push(placed)
    else impossible.push(need)
  }
  kept.sort(byDue)

  // Spread evenly when that fits in a month, otherwise pay the earliest deadlines first.
  const even = kept.map((n) => {
    let total = 0
    return Math.max(...n.parts.map((p) => (total += p.left) / Math.max(1, payments(latest(now, n.from), p.due))))
  })
  const spread = even.reduce((a, b) => a + b, 0) <= perMonth
  const waits = (n: Need) => n.from >= addMonths(now, 1)
  let money = perMonth
  const first = new Map<Need, number>()
  if (!spread) for (const { need, left } of partsOf(kept.filter((n) => !waits(n)))) {
    const pay = Math.min(money, left)
    first.set(need, (first.get(need) ?? 0) + pay)
    money -= pay
  }
  const ownLeft = (p: Plan) => summarize(p, now).left
  const rows = kept.map((n, i): FundingRow => {
    const startsOn = waits(n) ? toISO(n.from) : null
    const next = startsOn ? 0 : spread ? Math.min(money, n.left, roundUp(even[i], currency)) : first.get(n) ?? 0
    if (spread) money -= next
    const moveTo = n.moved.deadline === n.plan.deadline ? null : n.moved.deadline
    const left = ownLeft(n.plan)
    const unit = MINOR[n.plan.currency]
    const nextOwn = next === n.left ? left : Math.min(left, Math.round(convert(next, currency, n.plan.currency, som ?? 1) / unit) * unit)
    return { plan: n.plan, left, moveTo, moved: moveTo ? n.moved : null, impossible: false, next, nextOwn, startsOn }
  })
  rows.push(...impossible.map((n) => ({ plan: n.plan, left: ownLeft(n.plan), moveTo: null, moved: null, impossible: true, next: 0, nextOwn: 0, startsOn: null })))
  return { rows, fits: rows.every((r) => !r.moveTo && !r.impossible), spare: money }
}
