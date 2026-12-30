import { describe, expect, it } from 'vitest'
import { checkFunding } from './afford'
import { makeBackup, readBackup } from './backup'
import { safeUrl, shortUrl } from './links'
import { moneyInYear, moveToYear, nextYear } from './review'
import { convert, readRate } from './rate'
import { readSettings } from './settings'
import { samplePlans } from './sample'
import { summarize } from './summary'
import type { Plan, Priority } from './types'

const now = new Date(2027, 0, 1)
const plan = (id: string, budget: number, deadline: string | null, priority: Priority = 2, over: Partial<Plan> = {}): Plan => ({
  id, title: id, category: '', note: '', currency: 'USD', budget, priority, status: 'active', createdOn: '2026-12-01',
  deadline, saveFrom: null, transactions: [], steps: [], items: [], links: [], photo: null, ...over,
})

const check = (plans: Plan[], amount: number) => checkFunding(plans, { amount, currency: 'USD' }, 12_000, now)!

describe('checkFunding', () => {
  it('fits when the earliest deadlines can be paid first', () => {
    // 100 by March and 300 by July need 200 a month early on only if spread badly
    const f = check([plan('b', 30000, '2027-07-01'), plan('a', 10000, '2027-03-01')], 7000)
    expect(f.fits).toBe(true)
    expect(f.rows.map((r) => r.plan.id)).toEqual(['a', 'b'])
    expect(f.rows.reduce((n, r) => n + r.next, 0) + f.spare).toBe(7000)
  })
  it('moves the least important plan, no further than needed', () => {
    const plans = [plan('low', 30000, '2027-04-01', 1), plan('high', 30000, '2027-04-01', 3)]
    const f = check(plans, 11000)
    expect(f.rows.find((r) => r.plan.id === 'high')!.moveTo).toBeNull()
    expect(f.rows.find((r) => r.plan.id === 'low')!.moveTo).toBe('2027-07-01')
    const fixed = plans.map((p) => ({ ...p, deadline: f.rows.find((r) => r.plan === p)!.moveTo ?? p.deadline }))
    expect(check(fixed, 11000).fits).toBe(true)
  })
  it('puts no money in a plan before its saving begins', () => {
    // $300 is easy in six months at $70, but not when saving begins three months in
    const late = { saveFrom: '2027-04-01' }
    expect(check([plan('a', 30000, '2027-07-01')], 7000).fits).toBe(true)
    expect(check([plan('a', 30000, '2027-07-01', 2, late)], 7000).fits).toBe(false)
    const f = check([plan('a', 30000, '2027-07-01', 2, late), plan('b', 20000, '2027-07-01')], 10100)
    expect(f.fits).toBe(true)
    // b must be paid before a begins, so it takes everything now
    expect(f.rows.find((r) => r.plan.id === 'a')).toMatchObject({ next: 0, startsOn: '2027-04-01' })
    expect(f.rows.find((r) => r.plan.id === 'b')).toMatchObject({ next: 10100, startsOn: null })
  })
  it('agrees with the monthly amount on the plan', () => {
    const p = plan('a', 250_000, '2027-03-31', 2, { saveFrom: '2027-02-01' })
    expect(check([p], summarize(p, now).monthly).fits).toBe(true)
    expect(check([p], summarize(p, now).monthly - 100).fits).toBe(false)
  })
  it('gives late plans a new date and ignores paused and undated plans', () => {
    const f = check([plan('late', 5000, '2026-12-01'), plan('x', 1, null), plan('y', 1, '2027-02-01', 1, { status: 'paused' })], 10000)
    expect(f.rows).toHaveLength(1)
    expect(f.rows[0].moveTo).toBe('2027-02-01')
  })
  it('checks both currencies together', () => {
    const plans = [plan('usd', 10_000, '2027-04-01'), plan('uzs', 1_200_000, '2027-04-01', 2, { currency: 'UZS' })]
    // $100 and 1,200,000 so'm at 12,000 is $200 over about three months
    expect(check(plans, 5_000).fits).toBe(false)
    const f = checkFunding(plans, { amount: 840_000, currency: 'UZS' }, 12_000, now)!
    expect(f.fits).toBe(true)
    expect(f.rows.find((r) => r.plan.id === 'usd')).toMatchObject({ left: 10_000, next: 400_000, nextOwn: 3_300 })
    expect(checkFunding(plans, { amount: 840_000, currency: 'UZS' }, null, now)).toBeNull()
    expect(checkFunding([plans[0]], { amount: 5_000, currency: 'USD' }, null, now)?.fits).toBe(true)
  })
  it('says so when no date works', () => {
    expect(check([plan('a', 10_000_000, '2027-02-01')], 1).rows[0]).toMatchObject({ impossible: true, moveTo: null })
  })
  it('accepting every suggestion on the sample always fits', () => {
    for (const c of ['UZS', 'USD'] as const) for (const money of [1_000_000, 3_000_000, 90_000, 20_000]) {
      const plans = samplePlans()
      const f = checkFunding(plans, { amount: money, currency: c }, 12_300)!
      const fixed = plans.map((p) => ({ ...p, deadline: f.rows.find((r) => r.plan === p)?.moveTo ?? p.deadline }))
      if (!f.rows.some((r) => r.impossible)) expect(checkFunding(fixed, { amount: money, currency: c }, 12_300)!.fits).toBe(true)
    }
  })
})

describe('year review', () => {
  it('counts money by its own date', () => {
    const tx = (kind: 'deposit' | 'withdraw' | 'spend', date: string, amount: number) => ({ id: date + kind, kind, date, amount, note: '' })
    const m = moneyInYear([plan('a', 1, '2027-05-05', 1, { transactions: [tx('deposit', '2026-03-10', 500), tx('withdraw', '2026-04-01', 100), tx('spend', '2026-05-01', 50), tx('deposit', '2027-01-01', 999)] })], 2026, 'USD')
    expect(m).toMatchObject({ saved: 400, spent: 50, best: 2 })
  })
  it('moves deadlines by whole years', () => {
    expect(moveToYear(plan('a', 1, '2028-02-29'), 2029).deadline).toBe('2029-02-28')
    expect(nextYear(2026, now)).toBe(2027)
    expect(nextYear(2023, now)).toBe(2027)
  })
})

describe('backup', () => {
  const data = { plans: samplePlans(), settings: { capacity: { amount: 5_000_000, currency: 'UZS' as const }, rate: { som: 12301.66, date: '2026-12-30', manual: false }, payday: 5 } }
  it('reads files from before saving could begin later', () => {
    const old = { ...data, plans: data.plans.map((p) => ({ ...p, saveFrom: undefined }) as unknown as Plan) }
    expect(readBackup(makeBackup(old))).toEqual(data)
  })
  it('reads back what it wrote', () => expect(readBackup(makeBackup(data))).toEqual(data))
  it('refuses files that are not backups, or are damaged', () => {
    for (const bad of ['', 'hi', '[]', '{}', '{"app":"plan-tracker","version":1}']) expect(readBackup(bad)).toBeNull()
    const damage = (over: object) => readBackup(makeBackup({ ...data, plans: [{ ...data.plans[0], ...over }] }))
    expect(damage({})).not.toBeNull()
    expect(damage({ budget: -1 })).toBeNull()
    expect(damage({ deadline: '2027-02-31' })).toBeNull()
    expect(damage({ status: 'toString' })).toBeNull()
    expect(damage({ links: [{ id: 'l', url: 'javascript:alert(1)' }] })).toBeNull()
    expect(readBackup(makeBackup({ ...data, plans: [data.plans[0], data.plans[0]] }))).toBeNull()
  })
})

describe('settings and rate', () => {
  it('keeps the amount from before when only one currency was used', () => {
    expect(readSettings({ monthly: { UZS: 0, USD: 50_000 } })).toEqual({ capacity: { amount: 50_000, currency: 'USD' }, rate: null, payday: null })
    expect(readSettings({ monthly: { UZS: 5, USD: 5 } }).capacity).toBeNull()
    expect(readSettings({ capacity: { amount: -1, currency: 'USD' }, rate: { som: 0 } })).toEqual({ capacity: null, rate: null, payday: null })
  })
  it('keeps an income day only when it is a day of the month', () => {
    expect([1, 31, 0, 32, 1.5, '5', null].map((payday) => readSettings({ payday }).payday)).toEqual([1, 31, null, null, null, null, null])
  })
  it('reads the Central Bank answer and refuses anything else', () => {
    expect(readRate([{ Ccy: 'USD', Nominal: '1', Rate: '12301.66', Date: '30.12.2026' }])).toEqual({ som: 12301.66, date: '2026-12-30', manual: false })
    for (const bad of [null, {}, [], [{ Ccy: 'USD', Rate: 'x', Date: '30.12.2026' }], [{ Ccy: 'EUR', Rate: '1', Date: '30.12.2026' }]]) expect(readRate(bad)).toBeNull()
  })
  it('converts minor units', () => {
    expect(convert(100, 'USD', 'UZS', 12_000)).toBe(12_000)
    expect(convert(1_200_000, 'UZS', 'USD', 12_000)).toBe(10_000)
  })
})

describe('links', () => {
  it('accepts web addresses only', () => {
    expect(safeUrl('uzum.uz/a')).toBe('https://uzum.uz/a')
    for (const bad of ['', 'hello', 'javascript:alert(1)', 'data:text/html,x', 'ftp://a.com']) expect(safeUrl(bad)).toBeNull()
    expect(shortUrl('https://www.booking.com/')).toBe('booking.com')
  })
})
