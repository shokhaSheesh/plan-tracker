import type { Item, Plan } from './types'

export interface ItemRow { item: Item; spent: number; over: number }
export interface Breakdown {
  rows: ItemRow[]
  planned: number
  /** Spending not recorded against any item */
  other: number
  /** Budget not given to an item yet; negative when items cost more than the budget */
  unplanned: number
}

export function breakdown(plan: Plan): Breakdown {
  const spent = new Map(plan.items.map((i) => [i.id, 0]))
  let other = 0
  for (const t of plan.transactions) {
    if (t.kind !== 'spend') continue
    const before = t.itemId === undefined ? undefined : spent.get(t.itemId)
    if (before === undefined) other += t.amount
    else spent.set(t.itemId!, before + t.amount)
  }
  const planned = plan.items.reduce((n, i) => n + i.planned, 0)
  const rows = plan.items.map((item) => {
    const cost = spent.get(item.id) ?? 0
    return { item, spent: cost, over: Math.max(0, cost - item.planned) }
  })
  return { rows, planned, other, unplanned: plan.budget - planned }
}

/** Removes an item. What was spent on it stays, as other spending. */
export function removeItem(plan: Plan, id: string): Plan {
  return {
    ...plan,
    items: plan.items.filter((i) => i.id !== id),
    transactions: plan.transactions.map((t) => {
      if (t.itemId !== id) return t
      const { itemId: _, ...rest } = t
      return rest
    }),
  }
}
