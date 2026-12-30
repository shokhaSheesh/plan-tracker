import { useEffect, useRef, useState } from 'react'
import { DAY, formatDay, fromISO, today, toISO } from '../../lib/dates'
import { expectedOn, savingStart } from '../../lib/summary'
import { targets } from '../../lib/targets'
import type { Plan } from '../../lib/types'
import { useMoney } from '../../useMoney'

const H = 240
const BASE = 212
const TOP = 24
const time = (iso: string) => fromISO(iso).getTime()

export function SavingsChart({ plan }: { plan: Plan }) {
  const formatMoney = useMoney()
  const ref = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(600)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setW(entry.contentRect.width))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])

  const now = today().getTime()
  const moves = plan.transactions.filter((t) => t.kind !== 'spend').sort((a, b) => a.date.localeCompare(b.date))
  const start = Math.min(time(plan.createdOn), ...moves.map((t) => time(t.date)))
  const end = Math.max(now, start + DAY, plan.deadline ? time(plan.deadline) : 0)

  const points: { at: number; balance: number }[] = []
  for (const t of moves) {
    const before = points.at(-1)?.balance ?? 0
    points.push({ at: time(t.date), balance: before + (t.kind === 'deposit' ? t.amount : -t.amount) })
  }
  const balance = points.at(-1)?.balance ?? 0
  const max = Math.max(plan.budget, ...points.map((p) => p.balance))
  const x = (t: number) => ((t - start) / (end - start)) * (W - 8) + 4
  const y = (amount: number) => BASE - (amount / max) * (BASE - TOP)
  const line = `M${x(start)} ${BASE}${points.map((p) => `H${x(p.at)}V${y(p.balance)}`).join('')}H${x(now)}`

  // Bends at the items that have their own date
  const from = savingStart(plan)
  const needed = [from, ...targets(plan).map((t) => t.due).filter((due) => due > from)]
    .map((day) => `${x(time(day))},${y(expectedOn(plan, fromISO(day)) ?? 0)}`).join(' ')
  const nowX = x(now)
  const budgetY = y(plan.budget)
  return (
    <svg ref={ref} className="chart" height={H} role="img" aria-label={`${formatMoney(balance, plan.currency)} saved so far of ${formatMoney(plan.budget, plan.currency)}`}>
      <line x1="0" x2={W} y1={budgetY} y2={budgetY} className="rule" />
      <line x1="0" x2={W} y1={BASE} y2={BASE} className="rule" />
      <text x="0" y={budgetY - 7}>Budget {formatMoney(plan.budget, plan.currency)}</text>
      <path d={`${line}V${BASE}Z`} className="area" />
      {plan.deadline && <polyline points={needed} className="needed" />}
      <path d={line} className="saved" />
      <circle cx={nowX} cy={y(balance)} r="5" className="dot" />
      {nowX > 120 && <text x="0" y={H - 8}>{formatDay(toISO(new Date(start)))}</text>}
      {end > now && nowX < W - 120 && <text x={nowX} y={H - 8} textAnchor={nowX < 30 ? 'start' : 'middle'}>Today</text>}
      <text x={W} y={H - 8} textAnchor="end">{end === now ? 'Today' : formatDay(toISO(new Date(end)))}</text>
    </svg>
  )
}
