import type { Summary } from '../lib/summary'
import { PRIORITIES, STATUSES, type Currency, type Plan, type Priority, type Status, type Tx } from '../lib/types'
import { useMoney } from '../useMoney'

export const StatusPill = ({ status }: { status: Status }) => <span className={`pill ${status}`}>{STATUSES[status]}</span>

export function PriorityMark({ value }: { value: Priority }) {
  return (
    <span className="priority">
      <svg width="16" height="14" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <rect key={i} x={(i - 1) * 6} y={14 - i * 4.6} width="4" height={i * 4.6} rx="1" fill="currentColor" opacity={i <= value ? 1 : 0.22} />
        ))}
      </svg>
      {PRIORITIES[value]}
    </span>
  )
}

/** Savings bar. The upright mark is where savings should be today. */
export function Progress({ plan, summary, large }: { plan: Plan; summary: Summary; large?: boolean }) {
  const mark = plan.status === 'active' && summary.left > 0 && summary.pace !== 'waiting' ? summary.expected : null
  return (
    <div className={large ? 'track large' : 'track'}>
      <i style={{ width: `${summary.percent}%` }} />
      {mark !== null && <u style={{ left: `${Math.min(99.5, (mark / plan.budget) * 100)}%` }} />}
    </div>
  )
}

export function Amount({ tx, currency }: { tx: Tx; currency: Currency }) {
  const formatMoney = useMoney()
  const isIn = tx.kind === 'deposit'
  return <b className={isIn ? 'amount good' : 'amount'}>{isIn ? '+' : '−'}{formatMoney(tx.amount, currency)}</b>
}
