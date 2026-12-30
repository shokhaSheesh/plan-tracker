import type { Currency } from './types'

export const MINOR: Record<Currency, number> = { UZS: 1, USD: 100 }

export function formatMoney(amount: number, currency: Currency): string {
  const n = Math.abs(amount) / MINOR[currency]
  const text = n.toLocaleString('en-US', {
    minimumFractionDigits: n % 1 ? 2 : 0,
    maximumFractionDigits: 2,
  })
  return (amount < 0 ? '−' : '') + (currency === 'USD' ? `$${text}` : `${text} so'm`)
}

/** Reads "5,000,000" or "12.50" into minor units. Null when it is not an amount above zero. */
export function parseMoney(input: string, currency: Currency): number | null {
  const text = input.replace(/[\s,]/g, '')
  const pattern = currency === 'USD' ? /^\d+(\.\d{1,2})?$/ : /^\d+$/
  if (!pattern.test(text)) return null
  const amount = Math.round(Number(text) * MINOR[currency])
  return amount > 0 && Number.isSafeInteger(amount) ? amount : null
}

/** Adds thousands separators while typing. */
export function groupDigits(input: string): string {
  const text = input.replace(/[\s,]/g, '')
  if (!/^\d+(\.\d*)?$/.test(text)) return input
  const [whole, fraction] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}
