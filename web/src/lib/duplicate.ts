import { addMonths, fromISO, today, toISO } from './dates'
import type { Plan } from './types'

/** A fresh start of the same plan: no money, no ticked steps, and the deadline on the same day in a coming year. */
export function duplicatePlan(plan: Plan, now: Date = today()): Plan {
  let { deadline, saveFrom, items } = plan
  if (deadline) {
    const first = fromISO(deadline)
    let years = 1
    while (addMonths(first, years * 12) <= now) years++
    deadline = toISO(addMonths(first, years * 12))
    items = items.map((i) => ({ ...i, due: i.due && toISO(addMonths(fromISO(i.due), years * 12)) }))
    if (saveFrom) saveFrom = toISO(addMonths(fromISO(saveFrom), years * 12))
  }
  // Only a coming day is worth keeping. Otherwise the copy starts today.
  if (saveFrom && saveFrom <= toISO(now)) saveFrom = null
  return {
    ...plan,
    id: crypto.randomUUID(),
    createdOn: toISO(now),
    status: 'active',
    deadline,
    saveFrom,
    transactions: [],
    steps: plan.steps.map((s) => ({ ...s, id: crypto.randomUUID(), done: false })),
    items: items.map((i) => ({ ...i, id: crypto.randomUUID() })),
    links: plan.links.map((l) => ({ ...l, id: crypto.randomUUID() })),
  }
}
