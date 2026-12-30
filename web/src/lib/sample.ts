import { addDays, today, toISO } from './dates'
import { MINOR } from './money'
import type { Currency, Plan, Priority, Status, TxKind } from './types'

const PREFIX = 'sample-'
export const isSample = (plan: Plan) => plan.id.startsWith(PREFIX)

type Entry = [kind: TxKind, day: number, amount: number, note?: string]
type StepRow = [title: string, done?: boolean]

/** Example plans, used by tests. Dates are days from today, so the sample always looks current. */
export function samplePlans(): Plan[] {
  const on = (days: number) => toISO(addDays(today(), days))
  let n = 0
  const make = (
    title: string, category: string, currency: Currency, budget: number, priority: Priority, status: Status,
    from: number, to: number | null, entries: Entry[], steps: StepRow[], note = '', items: [string, number][] = [],
  ): Plan => ({
    id: `${PREFIX}${++n}`, title, category, note, currency, priority, status,
    budget: budget * MINOR[currency],
    createdOn: on(from),
    deadline: to === null ? null : on(to),
    saveFrom: null,
    transactions: entries.map(([kind, day, amount, text = ''], i) => {
      const item = kind === 'spend' ? items.findIndex(([name]) => name === text) : -1
      return { id: `${n}-t${i}`, kind, date: on(day), amount: amount * MINOR[currency], note: text, ...(item >= 0 && { itemId: `${n}-i${item}` }) }
    }),
    items: items.map(([name, planned], i) => ({ id: `${n}-i${i}`, title: name, planned: planned * MINOR[currency], due: null })),
    links: [],
    photo: null,
    steps: steps.map(([t, done = false], i) => ({ id: `${n}-s${i}`, title: t, done })),
  })

  return [
    make('MacBook Pro', 'Tech', 'UZS', 28_000_000, 3, 'active', -150, 75,
      [-140, -110, -80, -48, -18].map((d): Entry => ['deposit', d, 3_500_000, 'Salary']),
      [['Compare 14 and 16 inch', true], ['Check prices in three shops', true], ['Sell the old laptop'], ['Buy it']],
      'Wait for a discount if one comes before the deadline.'),
    make('Trip to Istanbul', 'Travel', 'USD', 1800, 2, 'active', -90, 110,
      [['deposit', -85, 300], ['deposit', -55, 350], ['deposit', -22, 250, 'Freelance'], ['spend', -20, 320, 'Flights']],
      [['Book flights', true], ['Book hotel'], ['Plan four days']], '',
      [['Flights', 350], ['Hotel', 600], ['Food', 400], ['Museums', 150]]),
    make('Emergency fund', 'Safety net', 'UZS', 40_000_000, 3, 'active', -240, 330,
      [['deposit', -230, 4_000_000], ['deposit', -170, 4_000_000], ['deposit', -95, 5_000_000], ['withdraw', -60, 2_000_000, 'Car repair']],
      [['Reach one month of costs', true], ['Reach three months of costs']]),
    make('Car down payment', 'Car', 'USD', 6000, 2, 'active', -120, 400,
      [['deposit', -115, 500], ['deposit', -75, 600], ['deposit', -30, 600]],
      [['Choose the model'], ['Compare loan offers']]),
    make('IELTS exam', 'Learning', 'UZS', 3_200_000, 3, 'active', -60, 19,
      [['deposit', -52, 1_500_000], ['deposit', -12, 1_400_000]],
      [['Finish mock tests', true], ['Register for the exam']]),
    make('Winter tyres', 'Car', 'UZS', 4_800_000, 2, 'active', -50, -4,
      [['deposit', -45, 2_000_000], ['deposit', -15, 1_600_000]],
      [['Pick the size', true], ['Buy and fit them']]),
    make('Kitchen repair', 'Home', 'UZS', 18_000_000, 1, 'paused', -100, 200, [['deposit', -90, 3_000_000]], [['Get two quotes']]),
    make('Camera', 'Tech', 'USD', 1100, 1, 'idea', -14, null, [], [['Decide on a lens']]),
    make('Desk setup', 'Home', 'UZS', 9_000_000, 2, 'done', -210, -30,
      [['deposit', -200, 4_000_000], ['deposit', -120, 5_000_000], ['spend', -35, 8_700_000, 'Desk, chair, lamp']],
      [['Order the desk', true], ['Hide the cables', true]]),
  ]
}
