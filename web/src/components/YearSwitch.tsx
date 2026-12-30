import type { YearFilter } from '../lib/years'
import { useStore } from '../store'

export function YearSwitch({ years, value, all = true }: { years: number[]; value: YearFilter; all?: boolean }) {
  const { setYear } = useStore()
  return (
    <div className="years" role="group" aria-label="Year">
      {years.map((y) => <button key={y} type="button" aria-pressed={y === value} onClick={() => setYear(y)}>{y}</button>)}
      {all && <button type="button" aria-pressed={value === 'all'} onClick={() => setYear('all')}>All years</button>}
    </div>
  )
}
