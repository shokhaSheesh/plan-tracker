import { formatMoney } from './lib/money'
import type { Currency } from './lib/types'
import { useStore } from './store'

const mask = (_: number, currency: Currency) => (currency === 'USD' ? '$••••' : "•••• so'm")

/** Formats money for the screen, or masks it while amounts are hidden. Screens use this, never formatMoney. */
export function useMoney(): (amount: number, currency: Currency) => string {
  return useStore().hidden ? mask : formatMoney
}
