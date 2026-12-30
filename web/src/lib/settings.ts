import type { Currency, Settings } from './types'

export const NO_SETTINGS: Settings = { capacity: null, rate: null, payday: null }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null
const isAmount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0
const isCurrency = (v: unknown): v is Currency => v === 'UZS' || v === 'USD'

/** Reads stored settings. Anything missing or damaged becomes "not set". */
export function readSettings(value: unknown): Settings {
  if (!isObj(value)) return NO_SETTINGS
  const { capacity: c, rate: r, payday: d, monthly } = value
  let capacity = isObj(c) && isAmount(c.amount) && isCurrency(c.currency) ? { amount: c.amount, currency: c.currency } : null
  // Before, there was one amount per currency. Keep it when only one was used.
  if (!capacity && isObj(monthly)) {
    const used = (['UZS', 'USD'] as const).filter((k) => isAmount(monthly[k]))
    if (used.length === 1) capacity = { amount: monthly[used[0]] as number, currency: used[0] }
  }
  const rate = isObj(r) && typeof r.som === 'number' && Number.isFinite(r.som) && r.som > 0 && typeof r.date === 'string' && typeof r.manual === 'boolean'
    ? { som: r.som, date: r.date, manual: r.manual } : null
  const payday = Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 31 ? (d as number) : null
  return { capacity, rate, payday }
}
