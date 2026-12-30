import { expect, test } from 'vitest'
import { describe as say, type Change } from './history'
import { formatMoney } from './money'
import type { Plan } from './types'

const base: Plan = { id: 'p', title: 'Trip', category: '', note: '', currency: 'USD', budget: 250_000, priority: 2, status: 'active', createdOn: '2026-12-31', deadline: null, saveFrom: null, transactions: [], steps: [], items: [], links: [], photo: null }
const change = (before: Partial<Plan> | null, after: Partial<Plan> | null, fields: Change['fields'] = []): Change =>
  ({ id: 1, planId: 'p', agent: null, at: '', undone: false, pair: null, before: before && { ...base, ...before }, after: after && { ...base, ...after }, fields })
const tx = { id: 't', kind: 'deposit' as const, date: '2026-12-31', amount: 20_000, note: 'salary' }

test('says what changed', () => {
  expect(say(change(null, {}), formatMoney)).toEqual(['Created the plan, with a budget of $2,500'])
  expect(say(change({}, null), formatMoney)).toEqual(['Deleted the plan'])
  expect(say({ ...change(null, null), planId: null }, formatMoney)).toEqual(['Restored a backup, which replaced all plans'])
  expect(say(change({ title: 'Old', status: 'idea' }, { deadline: '2027-03-31' }, ['title', 'status', 'deadline']), formatMoney))
    .toEqual(['Renamed it from Old', 'Status: idea to active', 'Deadline: none to 31 Mar 2027'])
  expect(say(change({}, { transactions: [tx] }), formatMoney)).toEqual(['Added $200, salary'])
  expect(say(change({ transactions: [tx] }, {}), formatMoney)).toEqual(['Removed an entry: added $200'])
  expect(say(change({ steps: [{ id: 's', title: 'Visa', done: false }] }, { steps: [{ id: 's', title: 'Visa', done: true }] }), formatMoney)).toEqual(['Marked Visa as done'])
})
test('a removed budget item does not also list its spending', () => {
  const spend = { ...tx, kind: 'spend' as const, itemId: 'i' }
  expect(say(change({ items: [{ id: 'i', title: 'Hotel', planned: 5, due: null }], transactions: [spend] }, { transactions: [{ ...spend, itemId: undefined }] }), formatMoney)).toEqual(['Removed the budget item Hotel'])
})
test('says when a budget item got another date', () => {
  const item = { id: 'i', title: 'Hotel', planned: 50_000, due: null }
  expect(say(change({ items: [item] }, { items: [{ ...item, planned: 60_000, due: '2027-03-01' }] }), formatMoney))
    .toEqual(['Budget item Hotel: $500 to $600', 'Date of Hotel: none to 1 Mar 2027'])
  expect(say(change({}, { items: [{ ...item, due: '2027-03-01' }] }), formatMoney)).toEqual(['Added the budget item Hotel, $500 by 1 Mar 2027'])
})
test('long lists are cut', () => {
  const steps = Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: `S${i}`, done: false }))
  const lines = say(change({}, { steps }), formatMoney)
  expect(lines).toHaveLength(6)
  expect(lines[5]).toBe('And 4 more')
})
