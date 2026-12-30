import { DAY, fromISO, today } from './dates'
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

export const inYear = (plans: Plan[], year: YearFilter, now: Date = today()) =>
  year === 'all' ? plans : plans.filter((p) => planYear(p, now) === year)

/** Years to offer: every year with a plan, this year, the next one, and the selected one. */
export function yearsOf(plans: Plan[], selected: YearFilter, now: Date = today()): number[] {
  const years = new Set([currentYear(now), currentYear(now) + 1, ...plans.map((p) => planYear(p, now))])
  if (selected !== 'all') years.add(selected)
  return [...years].sort((a, b) => a - b)
}

/** Where a plan's bar sits on a January to December scale, in percent. */
export function barInYear(plan: Plan, year: number): { left: number; width: number } {
  const start = new Date(year, 0, 1).getTime()
  const length = new Date(year + 1, 0, 1).getTime() - start
  const at = (t: number) => Math.min(100, Math.max(0, ((t - start) / length) * 100))
  const right = plan.deadline ? at(fromISO(plan.deadline).getTime() + DAY) : 100
  const left = Math.min(at(fromISO(plan.createdOn).getTime()), right)
  return { left, width: right - left }
}
