import { DAY, daysBetween, formatDay, fromISO, latest, payments, plural, today } from './dates'
import type { Currency, Plan } from './types'

export type Pace = 'overdue' | 'waiting' | 'behind' | 'close' | 'ahead' | 'funded' | null

export interface Summary {
  saved: number
  spent: number
  available: number
  left: number
  percent: number
  daysLeft: number | null
  /** What should be saved by today to finish on time */
  expected: number | null
  /** Rounded amount behind the expected savings */
  gap: number
  /** Needed each month from now on, or from the day saving begins; 0 when nothing is needed */
  monthly: number
  pace: Pace
}

const DAYS_PER_MONTH = 30.4
const ROUND_TO: Record<Currency, number> = { UZS: 10_000, USD: 100 }
export const roundUp = (n: number, c: Currency) => Math.ceil(n / ROUND_TO[c]) * ROUND_TO[c]

/** The day saving begins */
export const savingStart = (plan: Plan) => plan.saveFrom ?? plan.createdOn

export function summarize(plan: Plan, now: Date = today()): Summary {
  let saved = 0
  let spent = 0
  for (const t of plan.transactions) {
    if (t.kind === 'deposit') saved += t.amount
    else if (t.kind === 'withdraw') saved -= t.amount
    else spent += t.amount
  }
  const left = Math.max(0, plan.budget - saved)
  let daysLeft: number | null = null
  let expected: number | null = null
  if (plan.deadline) {
    const start = fromISO(savingStart(plan))
    const end = fromISO(plan.deadline)
    daysLeft = daysBetween(now, end)
    const total = end.getTime() - start.getTime()
    const share = total > 0 ? (now.getTime() - start.getTime()) / total : 1
    expected = plan.budget * Math.min(1, Math.max(0, share))
  }

  let pace: Pace = null
  let monthly = 0
  if (plan.status === 'active') {
    if (left === 0) pace = 'funded'
    else if (daysLeft !== null && expected !== null) {
      if (daysLeft < 0) pace = 'overdue'
      else {
        const start = fromISO(savingStart(plan))
        pace = start > now ? 'waiting' : saved < expected * 0.9 ? 'behind' : saved < expected ? 'close' : 'ahead'
        monthly = Math.min(left, roundUp(left / Math.max(1, payments(latest(now, start), fromISO(plan.deadline!))), plan.currency))
      }
    }
  }

  return {
    saved,
    spent,
    available: saved - spent,
    left,
    percent: Math.min(100, Math.floor((saved / plan.budget) * 100)),
    daysLeft,
    expected,
    gap: expected !== null && expected > saved ? roundUp(expected - saved, plan.currency) : 0,
    monthly,
    pace,
  }
}

export function deadlineText(plan: Plan, s: Summary): string {
  if (!plan.deadline || s.daysLeft === null) return 'No deadline'
  if (plan.status === 'done' || plan.status === 'cancelled') return formatDay(plan.deadline)
  if (s.daysLeft < 0) return `${plural(-s.daysLeft, 'day')} late`
  if (s.daysLeft === 0) return 'Due today'
  if (s.daysLeft < 60) return `${plural(s.daysLeft, 'day')} left`
  return `${Math.round(s.daysLeft / DAYS_PER_MONTH)} months left`
}

export interface MonthMark {
  label: string
  /** Position from the left, in percent */
  x: number
}

/** The overview timeline: how many days fit across it, and where the month lines go. */
export function timelineScale(daysLeft: number[], now: Date = today()) {
  const span = Math.max(180, ...daysLeft)
  const count = Math.ceil(span / DAYS_PER_MONTH)
  const every = count > 24 ? 6 : count > 12 ? 3 : count > 7 ? 2 : 1
  const months: MonthMark[] = []
  for (let i = 1; i <= count; i += every) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1)
    const x = ((d.getTime() - now.getTime()) / DAY / span) * 100
    if (x < 94) months.push({ label: d.toLocaleDateString('en-GB', { month: 'short' }), x })
  }
  return { span, months }
}
