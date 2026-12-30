import { DAY, fromISO, latest, payments, today } from './dates'
import { roundUp, savingStart } from './summary'
import { level, targets } from './targets'
import type { Plan } from './types'

export type YearFilter = number | 'all'

// The first real year of plans. Earlier years show only if a plan ends in them.
const FIRST_YEAR = 2027
export const currentYear = (now: Date = today()) => Math.max(now.getFullYear(), FIRST_YEAR)

/**
 * The year a plan belongs to: the year of its deadline.
 * Without a deadline, open plans stay in the current year and closed ones in the year they began.
 */
export function planYear(plan: Plan, now: Date = today()): number {
  if (plan.deadline) return fromISO(plan.deadline).getFullYear()
  const closed = plan.status === 'done' || plan.status === 'cancelled'
  return closed ? fromISO(plan.createdOn).getFullYear() : currentYear(now)
}

/** Every year a plan runs in: from the year saving begins to the year of its deadline. */
export function planYears(plan: Plan, now: Date = today()): number[] {
  const last = planYear(plan, now)
  const first = plan.deadline ? Math.min(last, Math.max(FIRST_YEAR, fromISO(savingStart(plan)).getFullYear())) : last
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

export const inYear = (plans: Plan[], year: YearFilter, now: Date = today()) =>
  year === 'all' ? plans : plans.filter((p) => planYears(p, now).includes(year))

export interface YearPart { year: number; target: number; saved: number; percent: number }

/**
 * One year's part of a plan that runs over several years: what to save in it, and what is saved in it.
 * The target of this year and earlier ones is set by what was still to save when that year began, so it stays put
 * during the year. Later years share what is left once this year's target is met, or beaten.
 * Null for a plan inside one year, and for a year without a payment.
 */
export function yearPart(plan: Plan, year: YearFilter, now: Date = today(), payday: number | null = null): YearPart | null {
  if (year === 'all' || !plan.deadline || plan.status === 'cancelled') return null
  const years = planYears(plan, now)
  if (years.length < 2 || !years.includes(year)) return null
  const deadline = fromISO(plan.deadline)
  const start = fromISO(savingStart(plan))
  const jan = (y: number) => new Date(y, 0, 1)
  // Money from before the first year counts in the first year.
  const net = (test: (y: number) => boolean) => plan.transactions.reduce((n, t) =>
    t.kind === 'spend' || !test(Math.max(years[0], fromISO(t.date).getFullYear())) ? n : n + (t.kind === 'deposit' ? t.amount : -t.amount), 0)

  const goals = targets(plan, now)
  /** Shares what is not saved yet over the payments from one day on, and returns the part of year y */
  const share = (already: number, from: Date, y: number): number | null => {
    const amount = Math.max(0, plan.budget - already)
    const all = payments(from, deadline, payday)
    const points = goals.map((t) => ({ at: Math.max(1, payments(from, fromISO(t.due), payday)), total: t.total - already }))
    const until = (day: Date) => Math.min(all, payments(from, day, payday))
    if (until(jan(y + 1)) === until(jan(y))) return null
    const sum = (n: number) => (n === all ? amount : Math.min(amount, roundUp(level(points, n), plan.currency)))
    return sum(until(jan(y + 1))) - sum(until(jan(y)))
  }
  const fixed = (y: number) => share(net((x) => x < y), latest(start, jan(y)), y)

  const current = currentYear(now)
  const saved = net((y) => y === year)
  let target: number | null
  if (plan.status === 'done') target = saved
  else if (year <= current) target = fixed(year)
  else {
    const met = years.includes(current) ? fixed(current) ?? 0 : 0
    const already = net((y) => y < current) + Math.max(met, net((y) => y === current))
    target = share(already, latest(start, jan(current + 1)), year)
  }
  if (target === null) return null
  return { year, target, saved, percent: target > 0 ? Math.max(0, Math.min(100, Math.floor((saved / target) * 100))) : 100 }
}

/** Years to offer: every year with a plan, this year, the next one, and the selected one. */
export function yearsOf(plans: Plan[], selected: YearFilter, now: Date = today()): number[] {
  const years = new Set([currentYear(now), currentYear(now) + 1, ...plans.flatMap((p) => planYears(p, now))])
  if (selected !== 'all') years.add(selected)
  return [...years].sort((a, b) => a - b)
}

/** Where a plan's bar sits on a January to December scale, in percent. */
export function barInYear(plan: Plan, year: number): { left: number; width: number } {
  const start = new Date(year, 0, 1).getTime()
  const length = new Date(year + 1, 0, 1).getTime() - start
  const at = (t: number) => Math.min(100, Math.max(0, ((t - start) / length) * 100))
  const right = plan.deadline ? at(fromISO(plan.deadline).getTime() + DAY) : 100
  const left = Math.min(at(fromISO(savingStart(plan)).getTime()), right)
  return { left, width: right - left }
}
