import { addDays, DAY, daysBetween, formatDay, fromISO, latest, payDate, payments, plural, today, toISO } from './dates'
import { isPaid, level, targets } from './targets'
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

/** What should be saved by a day to reach every date of the plan. Null without a deadline. */
export function expectedOn(plan: Plan, day: Date, now: Date = today()): number | null {
  if (!plan.deadline) return null
  const start = fromISO(savingStart(plan))
  const points = targets(plan, now).map((t) => ({ at: Math.max(0, daysBetween(start, fromISO(t.due))), total: t.total }))
  return level(points, daysBetween(start, day))
}

/** Moves the deadline, and the dates of items that the money isn't saved for yet. */
export function postpone(plan: Plan, move: (d: Date) => Date, now: Date = today()): Plan {
  if (!plan.deadline) return plan
  const { saved } = summarize(plan, now)
  const open = new Set(targets(plan, now).filter((t) => t.total > saved).map((t) => t.due))
  const later = (iso: string) => toISO(move(fromISO(iso)))
  return {
    ...plan,
    deadline: later(plan.deadline),
    items: plan.items.map((i) => (i.due && open.has(i.due) && !isPaid(plan, i, now) ? { ...i, due: later(i.due) } : i)),
  }
}

/** Notes of money moved between plans, which the API writes */
const isMove = (note: string) => note.startsWith('Moved to ') || note.startsWith('Moved from ')

/** Added to the plan on a day, less what was taken out. Moved money isn't income, so it doesn't count. */
export function addedOn(plan: Plan, day: Date): number {
  const iso = toISO(day)
  return plan.transactions.reduce((n, t) => (t.date !== iso || t.kind === 'spend' || isMove(t.note) ? n : t.kind === 'deposit' ? n + t.amount : n - t.amount), 0)
}

/** The day that coming payments are counted from. On an income day, a plan that already got money waits for the next one. */
export function paysFrom(plan: Plan, now: Date, payday: number | null): Date {
  const paid = payday !== null && toISO(payDate(now, payday)) === toISO(now) && addedOn(plan, now) > 0
  return latest(paid ? addDays(now, 1) : now, fromISO(savingStart(plan)))
}

/** When the next payment is due. Null without an income day, and when no income comes before the deadline. */
export function nextPayment(plan: Plan, payday: number | null, now: Date = today()): Date | null {
  if (payday === null || !plan.deadline) return null
  const day = payDate(paysFrom(plan, now, payday), payday)
  return day < fromISO(plan.deadline) ? day : null
}

/** With an income day, the monthly amount counts the payments on those days. */
export function summarize(plan: Plan, now: Date = today(), payday: number | null = null): Summary {
  let saved = 0
  let spent = 0
  for (const t of plan.transactions) {
    if (t.kind === 'deposit') saved += t.amount
    else if (t.kind === 'withdraw') saved -= t.amount
    else spent += t.amount
  }
  const left = Math.max(0, plan.budget - saved)
  let daysLeft: number | null = null
  if (plan.deadline) daysLeft = daysBetween(now, fromISO(plan.deadline))
  const expected = expectedOn(plan, now, now)

  let pace: Pace = null
  let monthly = 0
  if (plan.status === 'active') {
    if (left === 0) pace = 'funded'
    else if (daysLeft !== null && expected !== null) {
      if (daysLeft < 0) pace = 'overdue'
      else {
        const start = fromISO(savingStart(plan))
        pace = start > now ? 'waiting' : saved < expected * 0.9 ? 'behind' : saved < expected ? 'close' : 'ahead'
        // Enough for the date that needs the most a month
        for (const t of targets(plan, now)) {
          const need = t.total - saved
          const each = roundUp(need / Math.max(1, payments(paysFrom(plan, now, payday), fromISO(t.due), payday)), plan.currency)
          monthly = Math.max(monthly, Math.min(need, each))
        }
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
