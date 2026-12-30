import { describe, expect, it } from 'vitest'
import { checkFunding } from './afford'
import { makeBackup, readBackup } from './backup'
import { fromISO } from './dates'
import { duplicatePlan } from './duplicate'
import { moveToYear } from './review'
import { postpone, summarize } from './summary'
import { level, targets } from './targets'
import type { Plan, Tx } from './types'
import { yearPart } from './years'

const now = fromISO('2027-01-01')
const tx = (kind: Tx['kind'], amount: number, itemId?: string, date = '2027-01-01'): Tx => ({ id: `${kind}${amount}${itemId}`, kind, amount, date, note: '', ...(itemId && { itemId }) })
/** Hotel $500 by March, flight $600 by May, and $700 for the rest by July */
const trip = (...transactions: Tx[]): Plan => ({
  id: 'trip', title: 'Bodrum', category: '', note: '', currency: 'USD', budget: 180_000, priority: 2, status: 'active', createdOn: '2027-01-01',
  deadline: '2027-07-01', saveFrom: null, steps: [], links: [], photo: null, transactions,
  items: [{ id: 'flight', title: 'Flight', planned: 60_000, due: '2027-05-01' }, { id: 'hotel', title: 'Hotel', planned: 50_000, due: '2027-03-01' }, { id: 'food', title: 'Food', planned: 70_000, due: null }],
})
const totals = (p: Plan, at = now) => targets(p, at).map((t) => t.total)

describe('items with their own date', () => {
  it('must be saved for by that date, and the whole budget by the deadline', () => {
    expect(targets(trip(), now)).toEqual([{ due: '2027-03-01', total: 50_000 }, { due: '2027-05-01', total: 110_000 }, { due: '2027-07-01', total: 180_000 }])
    expect(targets({ ...trip(), deadline: null }, now)).toEqual([])
    expect(totals({ ...trip(), budget: 90_000 })).toEqual([50_000, 90_000, 90_000])
  })
  it('need more when the money went to something else', () => {
    expect(totals(trip(tx('spend', 20_000, 'hotel')))).toEqual([50_000, 110_000, 180_000])
    expect(totals(trip(tx('spend', 20_000)))).toEqual([70_000, 130_000, 180_000])
    expect(totals(trip(tx('spend', 60_000, 'flight')))).toEqual([110_000, 110_000, 180_000])
  })
  it('are done when their day has passed and they have spending', () => {
    const paid = trip(tx('deposit', 40_000), tx('spend', 40_000, 'hotel'))
    expect(totals(paid)).toEqual([50_000, 110_000, 180_000])
    expect(totals(paid, fromISO('2027-03-02'))).toEqual([100_000, 180_000])
  })
  it('set the monthly amount and the pace', () => {
    const at = (p: Plan, day: string) => summarize(p, fromISO(day))
    // Six payments of $300; the hotel needs $250 a month and the flight $275
    expect(at(trip(), '2027-01-01')).toMatchObject({ monthly: 30_000, pace: 'ahead' })
    const early = { ...trip(), items: trip().items.map((i) => (i.id === 'hotel' ? { ...i, planned: 90_000 } : i)) }
    expect(at(early, '2027-01-01').monthly).toBe(45_000)
    expect(at({ ...early, transactions: [tx('deposit', 90_000)] }, '2027-03-01')).toMatchObject({ monthly: 30_000, pace: 'ahead' })
    // The deadline alone would ask for $600 by now, but the hotel needed $900
    expect(at({ ...early, transactions: [tx('deposit', 60_000)] }, '2027-03-01')).toMatchObject({ monthly: 45_000, pace: 'behind', gap: 30_000 })
    // What is late is needed at once
    expect(at({ ...early, transactions: [tx('deposit', 20_000)] }, '2027-03-10').monthly).toBe(70_000)
  })
  it('put more in the years they fall in', () => {
    const p: Plan = { ...trip(), deadline: '2028-07-01', items: [{ id: 'h', title: '', planned: 120_000, due: '2027-07-01' }] }
    expect([2027, 2028].map((y) => yearPart(p, y, now)!.target)).toEqual([150_000, 30_000])
    expect([2027, 2028].map((y) => yearPart({ ...p, items: [] }, y, now)!.target)).toEqual([120_000, 60_000])
  })
  it('move together with the deadline, unless the money is already saved', () => {
    const p = { ...trip(tx('deposit', 50_000)) }
    const dates = (x: Plan) => [x.deadline, ...x.items.map((i) => i.due)]
    expect(dates(moveToYear(p, 2028))).toEqual(['2028-07-01', '2028-05-01', '2027-03-01', null])
    expect(dates(postpone(p, (d) => d, now))).toEqual(dates(p))
    expect(dates(duplicatePlan(p, now))).toEqual(['2028-07-01', '2028-05-01', '2028-03-01', null])
  })
  it('are read from a backup, also one from before items had dates', () => {
    const data = { plans: [trip()], settings: { capacity: null, rate: null, payday: null } }
    expect(readBackup(makeBackup(data))).toEqual(data)
    const old = { ...data, plans: [{ ...trip(), items: [{ id: 'a', title: 'A', planned: 1 }] }] } as unknown as typeof data
    expect(readBackup(makeBackup(old))!.plans[0].items[0].due).toBeNull()
    for (const due of ['soon', '2027-07-02']) expect(readBackup(makeBackup({ ...data, plans: [{ ...trip(), items: [{ ...trip().items[0], due }] }] }))).toBeNull()
  })
})

describe('checkFunding with item dates', () => {
  const check = (plans: Plan[], amount: number, at = now) => checkFunding(plans, { amount, currency: 'USD' }, null, at)!
  const early = { ...trip(), items: trip().items.map((i) => (i.id === 'hotel' ? { ...i, planned: 90_000 } : i)) }

  it('agrees with the monthly amount on the plan', () => {
    for (const day of ['2027-01-01', '2027-01-20', '2027-03-10', '2027-05-31']) for (const p of [trip(), early, { ...early, saveFrom: '2027-04-01' }]) {
      const at = fromISO(day)
      const { monthly } = summarize(p, at)
      expect(check([p], monthly, at)).toMatchObject({ fits: true, rows: [{ moved: null }] })
      expect(check([p], monthly - 100, at).fits).toBe(false)
    }
  })
  it('moves the item dates with the deadline, and then everything fits', () => {
    const [row] = check([early], 35_000).rows
    expect(row.moveTo).toBe('2027-08-01')
    expect(row.moved!.items.map((i) => i.due)).toEqual(['2027-06-01', '2027-04-01', null])
    expect(check([row.moved!], 35_000).fits).toBe(true)
    const late = fromISO('2027-09-10')
    const again = check([early], 35_000, late).rows[0].moved!
    expect(check([again], 35_000, late).fits).toBe(true)
  })
  it('pays for the earliest date first, whichever plan it is in', () => {
    const other: Plan = { ...trip(), id: 'other', deadline: '2027-04-01', budget: 60_000, items: [] }
    // $900 by March and $1,500 by April leave no room to spread evenly at $500
    const p = { ...early, items: early.items.filter((i) => i.id !== 'flight') }
    const f = check([p, other], 50_000)
    expect(f.fits).toBe(true)
    expect(f.rows.find((r) => r.plan.id === 'trip')!.next).toBe(50_000)
    expect(f.rows.find((r) => r.plan.id === 'other')!.next).toBe(0)
  })
})

it('level takes the steepest way first', () => {
  const points = [{ at: 2, total: 90 }, { at: 4, total: 100 }, { at: 6, total: 180 }]
  expect([-1, 0, 1, 2, 4, 6, 9].map((x) => level(points, x))).toEqual([0, 0, 45, 90, 135, 180, 180])
  expect(level([{ at: 0, total: 5 }, { at: 0, total: 7 }], 0)).toBe(7)
})
