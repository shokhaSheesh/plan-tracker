import { describe, expect, it } from 'vitest'
import { addMonths, monthGrid, toISO } from './dates'
import type { Plan } from './types'
import { barInYear, inYear, planYear, yearsOf } from './years'

const now = new Date(2026, 11, 30)
const plan = (over: Partial<Plan>): Plan => ({
  id: 'p', title: '', category: '', note: '', currency: 'USD', budget: 100, priority: 1, status: 'active',
  createdOn: '2025-03-01', deadline: null, transactions: [], steps: [], items: [], links: [], photo: null, ...over,
})

describe('years', () => {
  it('uses the deadline, then the current year for open plans', () => {
    expect(planYear(plan({ deadline: '2027-01-01' }), now)).toBe(2027)
    expect(planYear(plan({ status: 'idea' }), now)).toBe(2027)
    expect(planYear(plan({ status: 'done' }), now)).toBe(2025)
  })
  it('lists used years plus this, next and the selected one', () => {
    expect(yearsOf([plan({ deadline: '2029-05-05' })], 2031, now)).toEqual([2027, 2028, 2029, 2031])
    expect(yearsOf([plan({ deadline: '2026-12-31' })], 2027, now)).toEqual([2026, 2027, 2028])
    expect(yearsOf([], 2028, new Date(2028, 0, 1))).toEqual([2028, 2029])
    expect(inYear([plan({ deadline: '2029-05-05' })], 2027, now)).toHaveLength(0)
  })
  it('clips bars to the year', () => {
    const b = barInYear(plan({ createdOn: '2026-08-01', deadline: '2027-12-31' }), 2027)
    expect(b).toEqual({ left: 0, width: 100 })
    expect(barInYear(plan({ createdOn: '2027-01-01', deadline: '2027-01-01' }), 2027).width).toBeGreaterThan(0)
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
