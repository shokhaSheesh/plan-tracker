import { describe, expect, it } from 'vitest'
import { checkFunding } from './afford'
import { fromISO, payDate, payments, toISO } from './dates'
import { nextPayment, summarize } from './summary'
import type { Plan } from './types'

const plan = (added: string[] = [], over: Partial<Plan> = {}): Plan => ({
  id: 'p', title: '', category: '', note: '', currency: 'USD', budget: 60_000, priority: 2, status: 'active', createdOn: '2027-01-01', deadline: '2027-07-01',
  saveFrom: null, steps: [], items: [], links: [], photo: null, transactions: added.map((date, i) => ({ id: String(i), kind: 'deposit', date, amount: 10_000, note: '' })), ...over,
})

describe('income day', () => {
  it('is the next such day, or the last day of a shorter month', () => {
    const next = (from: string, day: number | null) => toISO(payDate(fromISO(from), day))
    expect([next('2027-01-05', 5), next('2027-01-06', 5), next('2027-02-01', 31), next('2027-01-31', 30), next('2027-12-20', 5), next('2027-01-06', null)])
      .toEqual(['2027-01-05', '2027-02-05', '2027-02-28', '2027-02-28', '2028-01-05', '2027-01-06'])
  })
  it('counts the income days before a date', () => {
    const count = (from: string, to: string, day: number) => payments(fromISO(from), fromISO(to), day)
    expect([count('2027-01-01', '2027-07-01', 5), count('2027-01-06', '2027-07-05', 5), count('2027-01-06', '2027-07-06', 5), count('2027-01-06', '2027-02-05', 5), count('2027-01-31', '2027-03-31', 31)]).toEqual([6, 5, 6, 0, 2])
  })
  it('sets the monthly amount, which stays the same after the payment is made', () => {
    const at = (p: Plan, day: string) => [summarize(p, fromISO(day), 5).monthly, nextPayment(p, 5, fromISO(day)) && toISO(nextPayment(p, 5, fromISO(day))!)]
    expect(at(plan(), '2027-01-01')).toEqual([10_000, '2027-01-05'])
    expect(at(plan(), '2027-01-05')).toEqual([10_000, '2027-01-05'])
    expect(at(plan(['2027-01-05']), '2027-01-05')).toEqual([10_000, '2027-02-05'])
    expect(at(plan(['2027-01-05']), '2027-01-20')).toEqual([10_000, '2027-02-05'])
    // Moved money isn't that day's payment
    const moved = plan(['2027-01-05'])
    expect(at({ ...moved, transactions: [{ ...moved.transactions[0], note: 'Moved from Old trip' }] }, '2027-01-05')[1]).toBe('2027-01-05')
    // Missed: five income days are left
    expect(at(plan(), '2027-01-06')).toEqual([12_000, '2027-02-05'])
    // No income comes before the deadline
    expect(at(plan(), '2027-06-10')).toEqual([60_000, null])
  })
  it('shares one day between the plans that already got money and those that did not', () => {
    const now = fromISO('2027-01-05')
    const check = (plans: Plan[], amount: number) => checkFunding(plans, { amount, currency: 'USD' }, null, now, 5)!
    const [a, b] = [plan(['2027-01-05'], { id: 'a' }), plan([], { id: 'b' })]
    expect(check([a, b], 20_000)).toMatchObject({ fits: true, nextOn: '2027-01-05', spare: 0 })
    expect(check([a, b], 20_000).rows.map((r) => [r.plan.id, r.next])).toEqual([['a', 0], ['b', 10_000]])
    expect(check([a, b], 19_900).fits).toBe(false)
    expect(check([a, { ...b, transactions: a.transactions }], 20_000)).toMatchObject({ fits: true, nextOn: '2027-02-05', spare: 0 })
  })
})
