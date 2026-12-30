import { today, toISO } from './dates'
import type { Item, Plan } from './types'

/** An amount that must be saved by a day */
export interface Target { due: string; total: number }

/** An item whose day has passed and that has spending is paid for, even if it cost less than planned. */
export const isPaid = (plan: Plan, item: Item, now: Date = today()) =>
  !!item.due && item.due < toISO(now) && plan.transactions.some((t) => t.kind === 'spend' && t.itemId === item.id)

/**
 * What must be saved by each date of the plan, earliest first: for items with their own date, then the whole
 * budget by the deadline. Money already spent on other things can't pay for an item, so it counts on top.
 */
export function targets(plan: Plan, now: Date = today()): Target[] {
  if (!plan.deadline) return []
  const spent = new Map<string | undefined, number>()
  let total = 0
  for (const t of plan.transactions) {
    if (t.kind !== 'spend') continue
    total += t.amount
    spent.set(t.itemId, (spent.get(t.itemId) ?? 0) + t.amount)
  }
  const list: Target[] = []
  const add = (due: string, amount: number) => {
    if (list.at(-1)?.due === due) list.pop()
    list.push({ due, total: amount })
  }
  const dated = plan.items.filter((i) => i.due && i.due < plan.deadline! && !isPaid(plan, i, now))
  for (const item of dated.sort((a, b) => a.due!.localeCompare(b.due!))) {
    total += Math.max(0, item.planned - (spent.get(item.id) ?? 0))
    add(item.due!, Math.min(plan.budget, total))
  }
  add(plan.deadline, plan.budget)
  return list
}

/**
 * How much must be saved at x to reach every point in time with payments that never have to grow.
 * It starts from nothing at 0, takes the steepest way first, and is flat after the last point.
 */
export function level(points: { at: number; total: number }[], x: number): number {
  if (x < 0) return 0
  let at = 0
  let total = 0
  for (;;) {
    const ahead = points.filter((p) => p.total > total)
    if (!ahead.length) return total
    const steep = (p: { at: number; total: number }) => (p.at <= at ? Infinity : (p.total - total) / (p.at - at))
    const next = ahead.reduce((a, b) => (steep(b) >= steep(a) ? b : a))
    if (x < next.at) return total + ((next.total - total) * (x - at)) / (next.at - at)
    total = next.total
    at = Math.max(at, next.at)
  }
}
