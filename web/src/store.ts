import { createContext, useContext } from 'react'
import type { Backup } from './lib/backup'
import type { Plan, Settings, TxKind } from './lib/types'
import type { YearFilter } from './lib/years'

export interface Store {
  plans: Plan[]
  /** The year being looked at, shared by every screen */
  year: YearFilter
  setYear(year: YearFilter): void
  /** Creates or replaces a plan. A message shows a toast with Undo. */
  save(plan: Plan, message?: string): void
  /** Replaces several plans as one change with one Undo */
  saveMany(plans: Plan[], message: string): void
  remove(plans: Plan[], message: string): void
  settings: Settings
  saveSettings(patch: Partial<Settings>): void
  /** Replaces everything with a backup */
  restore(data: Backup, message: string): void
  /** Amounts are masked on screen */
  hidden: boolean
  toggleHidden(): void
  /** Shows a plan as the server has it now, or without it when it is gone */
  placePlan(id: string, plan: Plan | null): void
  notify(message: string): void
  /** Edits a plan, or adds a new one, optionally filled in from a template */
  openPlanForm(plan?: Plan, template?: Plan): void
  openMoneyForm(plan: Plan, kind: TxKind): void
  /** Moves saved money to another plan, and shows a toast with Undo. Rejects when it isn't possible. */
  move(from: Plan, to: Plan, amount: number, note: string, message: string): Promise<void>
  openMoveForm(plan: Plan): void
  openBackup(): void
}

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore needs StoreProvider above it')
  return store
}
