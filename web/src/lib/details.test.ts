import { describe, expect, it } from 'vitest'
import { duplicatePlan } from './duplicate'
import { breakdown, removeItem } from './items'
import { shortUrl } from './links'
import type { Plan } from './types'

const tx = (id: string, amount: number, itemId?: string) => ({ id, kind: 'spend' as const, date: '2026-05-01', amount, note: '', ...(itemId && { itemId }) })
const plan: Plan = {
  id: 'p', title: 'Trip', category: '', note: '', currency: 'USD', budget: 1000, priority: 1, status: 'done', createdOn: '2024-01-01', deadline: '2024-02-29',
  saveFrom: '2024-01-15', steps: [{ id: 's', title: 'Book', done: true }], links: [{ id: 'l', url: 'https://a.com/' }], photo: 'data:image/jpeg;base64,x',
  items: [{ id: 'a', title: 'Flight', planned: 300, due: null }, { id: 'b', title: 'Hotel', planned: 500, due: null }],
  transactions: [{ ...tx('0', 900), kind: 'deposit' }, tx('1', 200, 'a'), tx('2', 150, 'a'), tx('3', 40), tx('4', 5, 'gone')],
}

describe('breakdown', () => {
  it('adds up real costs per item and keeps the rest apart', () => {
    const b = breakdown(plan)
    expect(b.rows.map((r) => [r.spent, r.over])).toEqual([[350, 50], [0, 0]])
    expect(b).toMatchObject({ planned: 800, other: 45, unplanned: 200 })
  })
  it('keeps the spending when an item is removed', () => {
    const next = removeItem(plan, 'a')
    expect(breakdown(next)).toMatchObject({ planned: 500, other: 395 })
    expect(next.transactions[1]).not.toHaveProperty('itemId')
  })
})

describe('duplicatePlan', () => {
  it('starts clean in a coming year with its own ids', () => {
    const copy = duplicatePlan(plan, new Date(2026, 11, 31))
    expect(copy).toMatchObject({ status: 'active', createdOn: '2026-12-31', deadline: '2027-02-28', saveFrom: '2027-01-15', transactions: [], photo: plan.photo })
    expect(duplicatePlan({ ...plan, saveFrom: '2023-01-15' }, new Date(2026, 11, 31)).saveFrom).toBeNull()
    expect(copy.steps[0].done).toBe(false)
    const ids = (p: Plan) => [p, ...p.steps, ...p.items, ...p.links].map((x) => x.id)
    expect(ids(copy).some((id) => ids(plan).includes(id))).toBe(false)
  })
})

it('shows links with broken encoding instead of failing', () => {
  expect(shortUrl('https://a.com/%E0%A4%A')).toBe('a.com/%E0%A4%A')
})
