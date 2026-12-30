export const DAY = 86_400_000

export function today(): Date {
  const n = new Date()
  return new Date(n.getFullYear(), n.getMonth(), n.getDate())
}

export function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local midnight. new Date('YYYY-MM-DD') would be UTC and can land on the wrong day. */
export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DAY)
}

/** Same day n months away, or the last day of a shorter month. */
export function addMonths(d: Date, months: number): Date {
  const last = new Date(d.getFullYear(), d.getMonth() + months + 1, 0)
  return new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate()))
}

/** How many monthly payments fit from one day to another: one on the first day, then on the same day of each month. */
export function payments(from: Date, to: Date): number {
  if (to <= from) return 0
  const n = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth()
  return addMonths(from, n) >= to ? n : n + 1
}
export const latest = (a: Date, b: Date) => (a > b ? a : b)

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

/** Six weeks, Monday first, covering the month of d. */
export function monthGrid(d: Date): Date[] {
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const monday = addDays(first, -((first.getDay() + 6) % 7))
  return Array.from({ length: 42 }, (_, i) => addDays(monday, i))
}

export function formatDay(iso: string, withYear = false): string {
  const d = fromISO(iso)
  const sameYear = !withYear && d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' })
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
