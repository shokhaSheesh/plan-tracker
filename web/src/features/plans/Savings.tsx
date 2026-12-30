import { Progress } from '../../components/bits'
import type { Summary } from '../../lib/summary'
import type { Plan } from '../../lib/types'
import type { YearPart } from '../../lib/years'
import { useMoney } from '../../useMoney'

export type Row = { plan: Plan; s: Summary; part: YearPart | null }

/** What is saved. For a plan that runs over several years, first this year's part of it. */
export function Savings({ plan, s, part }: Row) {
  const money = useMoney()
  const of = (saved: number, all: number) => <>{money(saved, plan.currency)} <span className="mute">of {money(all, plan.currency)}</span></>
  if (!part) return <div><div className="small">{of(s.saved, plan.budget)}</div><Progress plan={plan} summary={s} /></div>
  return (
    <div>
      <div className="small">{of(part.saved, part.target)} <span className="mute">in {part.year}</span></div>
      <div className="track"><i style={{ width: `${part.percent}%` }} /></div>
      <div className="mute small total-line">{money(s.saved, plan.currency)} of {money(plan.budget, plan.currency)} in total</div>
    </div>
  )
}
