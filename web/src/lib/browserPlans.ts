import type { Backup } from './backup'
import { readSettings } from './settings'
import type { Plan } from './types'

// Before there were accounts, plans were kept in the browser under these names.
const PLANS = 'plan-tracker:v1'
const SETTINGS = 'plan-tracker:settings'
const MOVED = 'plan-tracker:moved'

/** Plans from before accounts that were not moved yet */
export function readBrowserPlans(): Backup | null {
  if (localStorage.getItem(MOVED)) return null
  try {
    const plans = (JSON.parse(localStorage.getItem(PLANS) ?? '[]') as Plan[])
      // The oldest ones were saved without these fields.
      .map((p) => ({ ...p, items: (p.items ?? []).map((i) => ({ ...i, due: i.due ?? null })), links: p.links ?? [], photo: p.photo ?? null, saveFrom: p.saveFrom ?? null }))
    return plans.length > 0 ? { plans, settings: readSettings(JSON.parse(localStorage.getItem(SETTINGS) ?? 'null')) } : null
  } catch {
    return null
  }
}

/** The old copy stays in the browser, but is not offered again. */
export const markMoved = () => localStorage.setItem(MOVED, '1')
