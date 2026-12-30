import { addMonths, fromISO, today, toISO } from './dates'
import type { Plan } from './types'

/** A fresh start of the same plan: no money, no ticked steps, and the deadline on the same day in a coming year. */
export function duplicatePlan(plan: Plan, now: Date = today()): Plan {
  let deadline = plan.deadline
  if (deadline) {
    const first = fromISO(deadline)
    let years = 1
    while (addMonths(first, years * 12) <= now) years++
    deadline = toISO(addMonths(first, years * 12))
  }
  return {
    ...plan,
    id: crypto.randomUUID(),
    createdOn: toISO(now),
    status: 'active',
    deadline,
    transactions: [],
    steps: plan.steps.map((s) => ({ ...s, id: crypto.randomUUID(), done: false })),
    items: plan.items.map((i) => ({ ...i, id: crypto.randomUUID() })),
    links: plan.links.map((l) => ({ ...l, id: crypto.randomUUID() })),
  }
}
