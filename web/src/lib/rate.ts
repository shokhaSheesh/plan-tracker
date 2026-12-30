import { MINOR } from './money'
import type { Currency, Rate } from './types'

/** Converts minor units. som is how many so'm one dollar costs. */
export function convert(amount: number, from: Currency, to: Currency, som: number): number {
  if (from === to) return amount
  const inTo = from === 'USD' ? (amount / MINOR.USD) * som : amount / som
  return Math.ceil(inTo * MINOR[to] - 1e-6) || 0 // never -0
}

/** Reads the Central Bank's answer: [{ Ccy: "USD", Rate: "12301.66", Date: "30.12.2026" }] */
export function readRate(data: unknown): Rate | null {
  const row = Array.isArray(data) ? (data as Record<string, unknown>[]).find((x) => x?.Ccy === 'USD') : null
  const som = Number(row?.Rate) / Number(row?.Nominal ?? 1)
  const day = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(row?.Date))
  return day && Number.isFinite(som) && som > 0 ? { som, date: `${day[3]}-${day[2]}-${day[1]}`, manual: false } : null
}

let latest: { at: number; answer: Promise<Rate | null> } | null = null

/** The Central Bank changes its rate once a day, so asking once an hour is plenty. A failed try is not kept. */
export function fetchRate(): Promise<Rate | null> {
  if (!latest || Date.now() - latest.at > 3_600_000) {
    const answer = askBank()
    latest = { at: Date.now(), answer }
    void answer.then((rate) => { if (!rate) latest = null })
  }
  return latest.answer
}

async function askBank(): Promise<Rate | null> {
  try {
    const answer = await fetch('https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/', { signal: AbortSignal.timeout(10_000), credentials: 'omit', referrerPolicy: 'no-referrer' })
    return answer.ok ? readRate(await answer.json()) : null
  } catch {
    return null
  }
}
