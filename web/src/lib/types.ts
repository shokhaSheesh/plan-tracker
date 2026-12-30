export type Currency = 'UZS' | 'USD'
export type Status = 'idea' | 'active' | 'paused' | 'done' | 'cancelled'
export type Priority = 1 | 2 | 3
export type TxKind = 'deposit' | 'withdraw' | 'spend'

export interface Tx {
  id: string
  kind: TxKind
  /** Local date, YYYY-MM-DD */
  date: string
  /** Whole minor units: so'm for UZS, cents for USD */
  amount: number
  note: string
  /** For spending: the budget item it paid for */
  itemId?: string
}

/** One line of a plan's budget. Its real cost is the spending recorded against it. */
export interface Item {
  id: string
  title: string
  planned: number
  /** YYYY-MM-DD when it must be paid, if that is before the plan's deadline */
  due: string | null
}

export interface PlanLink {
  id: string
  url: string
}

export interface Rate {
  /** So'm for one dollar */
  som: number
  date: string
  /** Typed in, so the Central Bank's rate doesn't replace it */
  manual: boolean
}

export interface Settings {
  /** What you can save each month, for all plans together */
  capacity: { amount: number; currency: Currency } | null
  rate: Rate | null
  /** Day of the month your income comes on, 1 to 31, or null. In a shorter month, 31 is its last day */
  payday: number | null
}

export interface Step {
  id: string
  title: string
  done: boolean
}

export interface Plan {
  id: string
  title: string
  category: string
  note: string
  currency: Currency
  /** Whole minor units, like Tx.amount */
  budget: number
  priority: Priority
  status: Status
  /** YYYY-MM-DD */
  createdOn: string
  /** YYYY-MM-DD, or null when there is no deadline */
  deadline: string | null
  /** YYYY-MM-DD when saving begins, or null to begin on createdOn */
  saveFrom: string | null
  transactions: Tx[]
  steps: Step[]
  items: Item[]
  links: PlanLink[]
  /** Address of the picture. In a backup file, the picture itself as a data URL */
  photo: string | null
}

export type PlanFields = Omit<Plan, 'id' | 'createdOn' | 'transactions' | 'steps' | 'items' | 'links' | 'photo'>

export const CURRENCIES: Currency[] = ['UZS', 'USD']
export const STATUSES: Record<Status, string> = {
  idea: 'Idea',
  active: 'Active',
  paused: 'Paused',
  done: 'Done',
  cancelled: 'Cancelled',
}
export const STATUS_KEYS = Object.keys(STATUSES) as Status[]
export const PRIORITIES: Record<Priority, string> = { 3: 'High', 2: 'Medium', 1: 'Low' }
export const TX: Record<TxKind, { action: string; past: string; join: string }> = {
  deposit: { action: 'Add money', past: 'Added', join: 'to' },
  withdraw: { action: 'Withdraw', past: 'Withdrawn', join: 'from' },
  spend: { action: 'Record spending', past: 'Spent', join: 'for' },
}

export const CURRENCY_OPTIONS: { value: Currency; label: string }[] = [
  { value: 'UZS', label: "UZS (so'm)" },
  { value: 'USD', label: 'USD ($)' },
]
export const STATUS_OPTIONS = STATUS_KEYS.map((value) => ({ value, label: STATUSES[value] }))
export const PRIORITY_OPTIONS = ([3, 2, 1] as const).map((value): { value: Priority; label: string } => ({ value, label: PRIORITIES[value] }))
