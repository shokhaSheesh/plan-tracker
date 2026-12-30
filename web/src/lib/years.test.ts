import { describe, expect, it } from 'vitest'
import { addMonths, monthGrid, toISO } from './dates'
import type { Plan } from './types'
import { barInYear, inYear, planYear, planYears, yearPart, yearsOf } from './years'

const now = new Date(2026, 11, 30)
const plan = (over: Partial<Plan>): Plan => ({
  id: 'p', title: '', category: '', note: '', currency: 'USD', budget: 100, priority: 1, status: 'active',
  createdOn: '2025-03-01', deadline: null, saveFrom: null, transactions: [], steps: [], items: [], links: [], photo: null, ...over,
})

describe('years', () => {
  it('uses the deadline, then the current year for open plans', () => {
    expect(planYear(plan({ deadline: '2027-01-01' }), now)).toBe(2027)
    expect(planYear(plan({ status: 'idea' }), now)).toBe(2027)
    expect(planYear(plan({ status: 'done' }), now)).toBe(2025)
  })
  it('lists used years plus this, next and the selected one', () => {
    expect(yearsOf([plan({ deadline: '2029-05-05' })], 2031, now)).toEqual([2027, 2028, 2029, 2031])
    expect(yearsOf([plan({ deadline: '2030-05-05' })], 'all', now)).toEqual([2027, 2028, 2029, 2030])
    expect(yearsOf([plan({ deadline: '2026-12-31' })], 2027, now)).toEqual([2026, 2027, 2028])
    expect(yearsOf([], 2028, new Date(2028, 0, 1))).toEqual([2028, 2029])
  })
  it('clips bars to the year', () => {
    const b = barInYear(plan({ createdOn: '2026-08-01', deadline: '2027-12-31' }), 2027)
    expect(b).toEqual({ left: 0, width: 100 })
    expect(barInYear(plan({ createdOn: '2027-01-01', deadline: '2027-01-01' }), 2027).width).toBeGreaterThan(0)
  })
})

describe('long plans', () => {
  const house = (over: Partial<Plan> = {}) => plan({ budget: 6_000_000, createdOn: '2026-12-31', deadline: '2031-12-31', ...over })
  const tx = (date: string, amount: number, kind: 'deposit' | 'withdraw' | 'spend' = 'deposit') => ({ id: date + kind, date, amount, kind, note: '' })
  const targets = (p: Plan, at = now) => planYears(p, at).map((y) => yearPart(p, y, at)?.target)
  const inside = new Date(2027, 5, 10)

  it('show in every year they run in', () => {
    expect(planYears(house(), now)).toEqual([2027, 2028, 2029, 2030, 2031])
    expect(planYears(house({ saveFrom: '2029-03-01' }), now)).toEqual([2029, 2030, 2031])
    expect(planYears(plan({ deadline: '2026-12-31' }), now)).toEqual([2026])
    expect(inYear([house()], 2029, now)).toHaveLength(1)
    expect(inYear([house()], 2032, now)).toHaveLength(0)
  })
  it('get an equal target for each full year', () => expect(targets(house())).toEqual(Array(5).fill(1_200_000)))
  it('count only the months in a part year, and add up to the budget', () => {
    const p = house({ saveFrom: '2027-11-01', deadline: '2028-02-28', budget: 1_000_000 })
    expect(targets(p)).toEqual([500_000, 500_000])
    const odd = targets(house({ budget: 1_000_003, saveFrom: '2027-08-20' })) as number[]
    expect(odd.reduce((a, b) => a + b, 0)).toBe(1_000_003)
  })
  it('keep the target during the year, and share what is saved beyond it', () => {
    const some = house({ transactions: [tx('2027-02-01', 300_000), tx('2027-03-01', 100_000, 'withdraw'), tx('2027-03-02', 50_000, 'spend')] })
    expect(yearPart(some, 2027, inside)).toEqual({ year: 2027, target: 1_200_000, saved: 200_000, percent: 16 })
    expect(targets(some, inside)).toEqual(Array(5).fill(1_200_000))
    expect(targets(house({ transactions: [tx('2027-02-01', 2_000_000)] }), inside)).toEqual([1_200_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000])
    // A weak year raises the next ones once it is over
    expect(yearPart(some, 2028, new Date(2028, 0, 5))!.target).toBe(1_450_000)
  })
  it('count money from before the first year in the first year', () => {
    const early = house({ transactions: [tx('2026-12-31', 1_000_000)] })
    expect(yearPart(early, 2027, now)).toMatchObject({ target: 1_200_000, saved: 1_000_000 })
    expect(targets(early)).toEqual(Array(5).fill(1_200_000))
  })
  it('have no parts inside one year, without a deadline, or when cancelled', () => {
    expect(yearPart(plan({ createdOn: '2027-01-01', deadline: '2027-09-01' }), 2027, now)).toBeNull()
    expect(yearPart(house(), 'all', now)).toBeNull()
    expect(yearPart(house({ status: 'cancelled' }), 2028, now)).toBeNull()
    expect(yearPart(house({ deadline: '2028-01-01' }), 2028, now)).toBeNull()
  })
})

describe('calendar', () => {
  it('starts weeks on Monday and always shows six', () => {
    const grid = monthGrid(new Date(2027, 1, 10))
    expect(grid).toHaveLength(42)
    expect(toISO(grid[0])).toBe('2027-02-01')
    expect(toISO(monthGrid(new Date(2026, 10, 5))[0])).toBe('2026-10-26')
  })
  it('keeps to the last day of a shorter month', () => {
    expect(toISO(addMonths(new Date(2027, 0, 31), 1))).toBe('2027-02-28')
    expect(toISO(addMonths(new Date(2028, 1, 29), 12))).toBe('2029-02-28')
  })
})
