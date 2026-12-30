import { describe, expect, it } from 'vitest'
import { fromISO, payments } from './dates'
import { formatMoney, groupDigits, parseMoney } from './money'
import { deadlineText, summarize } from './summary'
import type { Plan, TxKind } from './types'

const now = new Date(2026, 5, 15)
const plan = (over: Partial<Plan>, tx: [TxKind, number][] = []): Plan => ({
  id: 'p', title: 'Test', category: '', note: '', currency: 'UZS', budget: 10_000_000, priority: 2,
  status: 'active', createdOn: '2026-05-16', deadline: '2026-07-15', saveFrom: null, steps: [], items: [], links: [], photo: null,
  transactions: tx.map(([kind, amount], i) => ({ id: String(i), kind, amount, date: '2026-06-01', note: '' })),
  ...over,
})

describe('summarize', () => {
  it('spending lowers what is available but not what was saved', () => {
    const s = summarize(plan({}, [['deposit', 6_000_000], ['withdraw', 1_000_000], ['spend', 2_000_000]]), now)
    expect(s).toMatchObject({ saved: 5_000_000, spent: 2_000_000, available: 3_000_000, percent: 50 })
  })
  it('compares savings with the pace for the deadline', () => {
    // Halfway through, so 5,000,000 is expected
    expect(summarize(plan({}, [['deposit', 5_000_000]]), now).pace).toBe('ahead')
    expect(summarize(plan({}, [['deposit', 4_700_000]]), now).pace).toBe('close')
    expect(summarize(plan({}, [['deposit', 2_000_000]]), now)).toMatchObject({ pace: 'behind', gap: 3_000_000 })
    expect(summarize(plan({}, [['deposit', 10_000_000]]), now)).toMatchObject({ pace: 'funded', monthly: 0 })
  })
  it('is late only after the deadline day', () => {
    expect(summarize(plan({ deadline: '2026-06-15' }), now).pace).toBe('behind')
    const late = plan({ deadline: '2026-06-14' })
    expect(summarize(late, now).pace).toBe('overdue')
    expect(deadlineText(late, summarize(late, now))).toBe('1 day late')
  })
  it('waits until saving begins, then spreads over the time that is left', () => {
    const s = summarize(plan({ createdOn: '2026-06-15', saveFrom: '2026-08-15', deadline: '2026-10-15' }), now)
    expect(s).toMatchObject({ pace: 'waiting', gap: 0, expected: 0, monthly: 5_000_000 })
    // From that day on, the pace counts from there and not from when the plan was made
    const later = plan({ createdOn: '2026-01-01', saveFrom: '2026-06-15', deadline: '2026-10-15' })
    expect(summarize(later, now)).toMatchObject({ pace: 'ahead', expected: 0 })
    expect(summarize(plan({ saveFrom: '2026-07-01' }, [['deposit', 10_000_000]]), now).pace).toBe('funded')
  })
  it('counts the months you can pay in, not the days', () => {
    // February and March
    expect(summarize(plan({ currency: 'USD', budget: 250_000, saveFrom: '2027-02-01', deadline: '2027-03-31' }), new Date(2026, 11, 31)).monthly).toBe(125_000)
    const count = (a: string, b: string) => payments(fromISO(a), fromISO(b))
    expect([count('2027-02-01', '2027-03-31'), count('2027-01-01', '2027-04-01'), count('2026-12-31', '2027-03-31'), count('2027-01-15', '2027-02-16'), count('2027-01-01', '2027-01-02')]).toEqual([2, 3, 3, 2, 1])
    expect(count('2027-01-02', '2027-01-02')).toBe(0)
  })
  it('never asks for more a month than is left', () => {
    expect(summarize(plan({ deadline: '2026-06-20' }, [['deposit', 9_995_000]]), now).monthly).toBe(5_000)
  })
  it('works without a deadline and ignores pace unless active', () => {
    expect(summarize(plan({ deadline: null }), now)).toMatchObject({ pace: null, monthly: 0, expected: null })
    expect(summarize(plan({ status: 'paused', deadline: '2026-01-01' }), now).pace).toBeNull()
  })
})

describe('money', () => {
  it('formats both currencies', () => {
    expect(formatMoney(4_350_000, 'UZS')).toBe("4,350,000 so'm")
    expect(formatMoney(1250, 'USD')).toBe('$12.50')
  })
  it('parses input and refuses bad amounts', () => {
    expect(parseMoney('5,000,000', 'UZS')).toBe(5_000_000)
    expect(parseMoney('12.5', 'USD')).toBe(1250)
    for (const bad of ['', '0', '-5', 'abc', '1.234']) expect(parseMoney(bad, 'USD')).toBeNull()
    expect(parseMoney('10.5', 'UZS')).toBeNull()
  })
  it('groups digits while typing', () => {
    expect(groupDigits('1234567')).toBe('1,234,567')
    expect(groupDigits('1234.')).toBe('1,234.')
  })
})
