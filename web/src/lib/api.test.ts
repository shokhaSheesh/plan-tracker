import { expect, test, vi } from 'vitest'
import { api, changes } from './api'
import { samplePlans } from './sample'

const plan = samplePlans()[1]

test('a new plan is sent with all its money', () => {
  const { transactions, ...rest } = plan
  expect(changes(undefined, plan)).toEqual({ plan: rest, money: { put: transactions, remove: [] } })
})
test('nothing changed sends nothing', () => {
  expect(changes(plan, { ...plan })).toEqual({ plan: null, money: null })
})
test('a deposit sends only the deposit', () => {
  const tx = { id: 'new', kind: 'deposit' as const, date: '2026-12-31', amount: 5, note: '' }
  expect(changes(plan, { ...plan, transactions: [...plan.transactions, tx] })).toEqual({ plan: null, money: { put: [tx], remove: [] } })
})
test('a rename leaves money alone', () => {
  const change = changes(plan, { ...plan, title: 'New name' })
  expect(change.plan?.title).toBe('New name')
  expect(change.plan).not.toHaveProperty('transactions')
  expect(change.money).toBeNull()
})
test('edited and removed entries', () => {
  const [first, second, ...others] = plan.transactions
  const edited = { ...second, amount: 1 }
  expect(changes(plan, { ...plan, transactions: [edited, ...others] }).money).toEqual({ put: [edited], remove: [first.id] })
})

test('loading twice at once sends one set of requests, and stops', async () => {
  const sent: string[] = []
  let refuse = false
  vi.stubGlobal('localStorage', { getItem: () => '1', setItem() {}, removeItem() {} })
  vi.stubGlobal('fetch', async (path: string, init: { headers: Record<string, string> }) => {
    sent.push(path)
    if (path === '/api/auth/refresh') return Response.json({ accessToken: `t${sent.length}`, expiresIn: 900, user: { id: '1', email: 'a' } })
    expect(init.headers.Authorization).toMatch(/^Bearer t/)
    if (refuse) {
      refuse = false
      return Response.json({ error: 'Log in first' }, { status: 401 })
    }
    return new Response(path === '/api/plans' ? '[]' : '{}')
  })
  await Promise.all([api.load(), api.load(), api.resume(), api.resume()])
  expect(sent.toSorted()).toEqual(['/api/auth/refresh', '/api/plans', '/api/settings'])

  // The token lasts, and a refused one is replaced once.
  sent.length = 0
  await api.load()
  expect(sent).toHaveLength(2)
  refuse = true
  sent.length = 0
  await api.load()
  expect(sent.filter((p) => p === '/api/auth/refresh')).toHaveLength(1)

  // A change during a load makes it load once more, not forever.
  sent.length = 0
  await Promise.all([api.load(), api.saveSettings({ capacity: { amount: 5, currency: 'USD' } })])
  expect(sent.filter((p) => p === '/api/plans')).toHaveLength(2)
  vi.unstubAllGlobals()
})
