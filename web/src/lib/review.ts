import { addMonths, fromISO, today } from './dates'
import { postpone } from './summary'
import type { Currency, Plan } from './types'
import { planYear, planYears } from './years'

export interface MoneyYear { currency: Currency; saved: number; spent: number; months: number[]; best: number }

/** Money that moved during the year, whichever year the plan itself belongs to. */
export function moneyInYear(plans: Plan[], year: number, currency: Currency): MoneyYear {
  const months = Array<number>(12).fill(0)
  let spent = 0
  for (const plan of plans) {
    if (plan.currency !== currency) continue
    for (const t of plan.transactions) {
      const d = fromISO(t.date)
      if (d.getFullYear() !== year) continue
      if (t.kind === 'spend') spent += t.amount
      else months[d.getMonth()] += t.kind === 'deposit' ? t.amount : -t.amount
    }
  }
  return { currency, spent, months, saved: months.reduce((a, b) => a + b, 0), best: months.indexOf(Math.max(...months)) }
}

export function reviewPlans(plans: Plan[], year: number) {
  const list = plans.filter((p) => planYear(p) === year)
  return {
    all: list,
    done: list.filter((p) => p.status === 'done'),
    unfinished: list.filter((p) => p.status !== 'done' && p.status !== 'cancelled'),
    /** Longer plans, with a deadline in a later year */
    going: plans.filter((p) => planYear(p) > year && planYears(p).includes(year) && p.status !== 'done' && p.status !== 'cancelled'),
  }
}

/** Past years with a plan or money in them, and this year. */
export function reviewYears(plans: Plan[], now: Date = today()): number[] {
  const current = now.getFullYear()
  const used = plans.flatMap((p) => [...planYears(p, now), ...p.transactions.map((t) => fromISO(t.date).getFullYear())])
  return [...new Set([current, ...used])].filter((y) => y <= current).sort((a, b) => a - b)
}

/** Unfinished plans go to the next year, or straight to this year when the review is of an older one. */
export const nextYear = (year: number, now: Date = today()) => Math.max(year + 1, now.getFullYear())

export function moveToYear(plan: Plan, year: number): Plan {
  if (!plan.deadline) return plan
  const years = year - fromISO(plan.deadline).getFullYear()
  return postpone(plan, (d) => addMonths(d, years * 12))
}
