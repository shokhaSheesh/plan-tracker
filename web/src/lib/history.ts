import { formatDay } from './dates'
import { PRIORITIES, STATUSES, TX, type Currency, type Plan } from './types'

/** One change of a plan. before and after hold only what differs. */
export interface Change {
  id: number
  /** Null when a backup replaced everything */
  planId: string | null
  /** Name of the agent's key, or null when you did it */
  agent: string | null
  at: string
  undone: boolean
  /** The change to the other plan when money moved between two. Undoing one undoes both */
  pair: number | null
  before: Plan | null
  after: Plan | null
  fields: (keyof Plan)[]
}
export type ChangedBy = 'all' | 'agent' | 'you'

const gone = <T extends { id: string }>(from: T[], to: T[]) => from.filter((x) => !to.some((y) => y.id === x.id))
const both = <T extends { id: string }>(from: T[], to: T[]) => from.flatMap((x) => to.filter((y) => y.id === x.id).map((y) => [x, y] as const))

/** Says in short lines what a change did. */
export function describe(c: Change, format: (n: number, currency: Currency) => string): string[] {
  const { before: b, after: a } = c
  if (!b && !a) return ['Restored a backup, which replaced all plans']
  if (!b) return [`Created the plan, with a budget of ${format(a!.budget, a!.currency)}`]
  if (!a) return ['Deleted the plan']

  const day = (d: string | null) => (d ? formatDay(d, true) : 'none')
  const lines = c.fields.map((f) => {
    switch (f) {
      case 'title': return `Renamed it from ${b.title}`
      case 'budget': return `Budget: ${format(b.budget, b.currency)} to ${format(a.budget, a.currency)}`
      case 'currency': return `Currency: ${b.currency} to ${a.currency}`
      case 'status': return `Status: ${STATUSES[b.status].toLowerCase()} to ${STATUSES[a.status].toLowerCase()}`
      case 'priority': return `Priority: ${PRIORITIES[b.priority].toLowerCase()} to ${PRIORITIES[a.priority].toLowerCase()}`
      case 'deadline': return `Deadline: ${day(b.deadline)} to ${day(a.deadline)}`
      case 'saveFrom': return `Start saving: ${day(b.saveFrom)} to ${day(a.saveFrom)}`
      case 'category': return `Category: ${b.category || 'none'} to ${a.category || 'none'}`
      case 'photo': return !b.photo ? 'Added a photo' : a.photo ? 'Changed the photo' : 'Removed the photo'
      case 'note': return 'Changed the notes'
      default: return 'Changed the day it was created'
    }
  })
  const money = (n: number) => format(n, a.currency)
  const entry = (t: Plan['transactions'][number]) => `${TX[t.kind].past} ${money(t.amount)}`
  const items = gone(b.items, a.items)
  lines.push(
    ...gone(a.transactions, b.transactions).map((t) => entry(t) + (t.note && `, ${t.note}`)),
    ...gone(b.transactions, a.transactions).map((t) => `Removed an entry: ${entry(t).toLowerCase()}`),
    // Spending that lost its budget item only follows the removed item.
    ...both(b.transactions, a.transactions).filter(([x]) => !items.some((i) => i.id === x.itemId)).map(([x]) => `Changed an entry: ${entry(x).toLowerCase()}`),
    ...gone(a.steps, b.steps).map((s) => `Added the step ${s.title}`),
    ...gone(b.steps, a.steps).map((s) => `Removed the step ${s.title}`),
    ...both(b.steps, a.steps).map(([x, y]) => (x.done === y.done ? `Renamed the step ${x.title} to ${y.title}` : `Marked ${y.title} as ${y.done ? 'done' : 'not done'}`)),
    ...gone(a.items, b.items).map((i) => `Added the budget item ${i.title}, ${money(i.planned)}${i.due ? ` by ${day(i.due)}` : ''}`),
    ...items.map((i) => `Removed the budget item ${i.title}`),
    ...both(b.items, a.items).flatMap(([x, y]) => [
      ...(x.title === y.title ? [] : [`Renamed the budget item ${x.title} to ${y.title}`]),
      ...(x.planned === y.planned ? [] : [`Budget item ${y.title}: ${money(x.planned)} to ${money(y.planned)}`]),
      ...(x.due === y.due ? [] : [`Date of ${y.title}: ${day(x.due)} to ${day(y.due)}`]),
    ]),
    ...gone(a.links, b.links).map((l) => `Added a link to ${hostOf(l.url)}`),
    ...gone(b.links, a.links).map((l) => `Removed a link to ${hostOf(l.url)}`),
  )
  if (!lines.length) lines.push('Changed the order of a list')
  return lines.length > 6 ? [...lines.slice(0, 5), `And ${lines.length - 5} more`] : lines
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}
