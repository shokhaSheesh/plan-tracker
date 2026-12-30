import { useState, type DragEvent } from 'react'
import { Link } from 'react-router-dom'
import { PriorityMark, StatusPill } from '../../components/bits'
import { Photo } from '../../components/Photo'
import { Select } from '../../components/Select'
import { deadlineText } from '../../lib/summary'
import { STATUS_KEYS, STATUS_OPTIONS, STATUSES, type Plan, type Status } from '../../lib/types'
import { useStore } from '../../store'
import { Savings, type Row } from './Savings'

/** Cards in a column per status. Dragging a card changes its status; the menu on it does the same without a mouse. */
export function Board({ rows }: { rows: Row[] }) {
  const { save } = useStore()
  const [dragged, setDragged] = useState<Plan | null>(null)
  const [over, setOver] = useState<Status | null>(null)

  const move = (plan: Plan, status: Status) => {
    if (plan.status !== status) save({ ...plan, status }, `${plan.title} moved to ${STATUSES[status].toLowerCase()}`)
  }
  const stop = () => { setDragged(null); setOver(null) }
  function hover(e: DragEvent, status: Status) {
    if (!dragged) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (over !== status) setOver(status)
  }
  function drop(e: DragEvent, status: Status) {
    e.preventDefault()
    // A refresh may have replaced the plan during the drag.
    const plan = rows.find((r) => r.plan.id === dragged?.id)?.plan
    if (plan) move(plan, status)
    stop()
  }

  return (
    <div className="board" role="group" aria-label="Plans by status">
      {STATUS_KEYS.map((status) => {
        const cards = rows.filter((r) => r.plan.status === status)
        return (
          <section key={status} aria-label={STATUSES[status]} data-empty={!cards.length || undefined} data-over={over === status || undefined}
            onDragOver={(e) => hover(e, status)} onDrop={(e) => drop(e, status)}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}>
            <h2><StatusPill status={status} /><span className="mute">{cards.length}</span></h2>
            <ul>
              {cards.map((row) => (
                <li key={row.plan.id} className="card" draggable data-dragged={dragged?.id === row.plan.id || undefined} onDragEnd={stop}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', row.plan.title)
                    setDragged(row.plan)
                  }}>
                  {row.plan.photo && <Photo address={row.plan.photo} alt="" />}
                  <Link to={`/plans/${row.plan.id}`} draggable={false}><strong>{row.plan.title}</strong></Link>
                  <span className="mute small">{row.plan.category}</span>
                  <Savings {...row} />
                  <div className="card-facts small">
                    <PriorityMark value={row.plan.priority} />
                    <span className={row.s.pace === 'overdue' ? 'late' : ''}>{deadlineText(row.plan, row.s)}</span>
                  </div>
                  <Select label={`Status of ${row.plan.title}`} value={status} options={STATUS_OPTIONS} onChange={(next) => move(row.plan, next)} />
                </li>
              ))}
            </ul>
            {!cards.length && <p className="mute small">No plans</p>}
          </section>
        )
      })}
    </div>
  )
}
