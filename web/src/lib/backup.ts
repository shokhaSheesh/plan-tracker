import { fromISO, toISO } from './dates'
import { STATUSES, TX, type Plan, type Settings } from './types'
import { safeUrl } from './links'
import { readSettings } from './settings'

export interface Backup { plans: Plan[]; settings: Settings }

export const makeBackup = (data: Backup) => JSON.stringify({ app: 'plan-tracker', version: 1, ...data }, null, 2)

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown) => typeof v === 'string'
const isId = (v: unknown) => typeof v === 'string' && v !== ''
const isAmount = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && toISO(fromISO(v)) === v
const listOf = (v: unknown, test: (o: Obj) => boolean) => Array.isArray(v) && v.every((x) => isObj(x) && test(x))
const unique = (list: { id: string }[]) => new Set(list.map((x) => x.id)).size === list.length

const isPlan = (p: Obj) =>
  isId(p.id) && isText(p.title) && isText(p.category) && isText(p.note)
  && (p.currency === 'UZS' || p.currency === 'USD') && isAmount(p.budget)
  && [1, 2, 3].includes(p.priority as number) && typeof p.status === 'string' && Object.hasOwn(STATUSES, p.status)
  && isDate(p.createdOn) && (p.deadline === null || isDate(p.deadline))
  && (p.saveFrom === undefined || p.saveFrom === null || (isDate(p.saveFrom) && (p.deadline === null || (p.saveFrom as string) < (p.deadline as string))))
  && (p.photo === null || (typeof p.photo === 'string' && p.photo.startsWith('data:image/')))
  && listOf(p.transactions, (t) => isId(t.id) && typeof t.kind === 'string' && Object.hasOwn(TX, t.kind) && isDate(t.date) && isAmount(t.amount) && isText(t.note) && (t.itemId === undefined || isId(t.itemId)))
  && listOf(p.steps, (s) => isId(s.id) && isText(s.title) && typeof s.done === 'boolean')
  && listOf(p.items, (i) => isId(i.id) && isText(i.title) && isAmount(i.planned)
    && (i.due === undefined || i.due === null || (isDate(i.due) && typeof p.deadline === 'string' && (i.due as string) <= p.deadline)))
  && listOf(p.links, (l) => isId(l.id) && typeof l.url === 'string' && safeUrl(l.url) === l.url)

/** Reads a backup file. Null when it isn't one, or when any part of it is damaged. */
export function readBackup(text: string): Backup | null {
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  if (!isObj(data) || data.app !== 'plan-tracker' || data.version !== 1 || !listOf(data.plans, isPlan)) return null
  // Backups from before these fields existed don't have them.
  const plans = (data.plans as Plan[]).map((p) => ({ ...p, saveFrom: p.saveFrom ?? null, items: p.items.map((i) => ({ ...i, due: i.due ?? null })) }))
  if (!unique(plans)) return null
  return { plans, settings: readSettings(data.settings) }
}
