import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { addDays, addMonths, formatDay, fromISO, monthGrid, MONTHS, today, toISO, WEEKDAYS } from '../lib/dates'
import { Calendar, Left, Right } from './icons'
import { Popup } from './Popup'

interface Props {
  id: string
  /** YYYY-MM-DD, or '' for none */
  value: string
  onChange: (value: string) => void
  /** Latest date that can be picked */
  max?: string
  /** Offer a button that removes the date */
  clearable?: boolean
  /** Year to open on when there is no date yet */
  openYear?: number
  /** Shown when there is no date */
  placeholder?: string
}

export function DatePicker({ id, value, onChange, max, clearable, openYear, placeholder = 'Choose a date' }: Props) {
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // Set when the focused day should follow the cursor (keyboard moves, opening)
  const follow = useRef(false)
  const [open, setOpen] = useState(false)
  const [pickMonth, setPickMonth] = useState(false)
  const [cursor, setCursor] = useState(today)
  const close = useCallback(() => setOpen(false), [])
  const now = today()

  useEffect(() => {
    if (!open || !follow.current) return
    follow.current = false
    panel.current?.querySelector<HTMLElement>('[data-cursor]')?.focus()
  }, [open, cursor, pickMonth])

  const go = (d: Date, focus = false) => {
    follow.current = focus
    setCursor(max && toISO(d) > max ? fromISO(max) : d)
  }
  function show() {
    const start = value ? fromISO(value) : openYear && openYear !== now.getFullYear() ? new Date(openYear, 0, 1) : now
    setPickMonth(false)
    go(start, true)
    setOpen(true)
  }
  function choose(iso: string) {
    onChange(iso)
    close()
    button.current?.focus()
  }
  function onPanelKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); close(); button.current?.focus() }
  }
  function onDayKey(e: KeyboardEvent) {
    const weekday = (cursor.getDay() + 6) % 7
    const to: Record<string, () => Date> = {
      ArrowLeft: () => addDays(cursor, -1), ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7), ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday), End: () => addDays(cursor, 6 - weekday),
      PageUp: () => addMonths(cursor, e.shiftKey ? -12 : -1), PageDown: () => addMonths(cursor, e.shiftKey ? 12 : 1),
    }
    if (to[e.key]) { e.preventDefault(); go(to[e.key](), true) }
  }

  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const step = pickMonth ? 12 : 1
  const unit = pickMonth ? 'year' : 'month'
  const noNext = !!max && toISO(pickMonth ? new Date(year + 1, 0, 1) : new Date(year, month + 1, 1)) > max

  return (
    <div className="control" onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close() }}>
      <button ref={button} type="button" id={id} className="input picker" aria-haspopup="dialog" aria-expanded={open} aria-labelledby={`${id}-label ${id}`}
        onClick={() => (open ? close() : show())}>
        <span className={value ? '' : 'mute'}>{value ? formatDay(value, true) : placeholder}</span><Calendar />
      </button>
      {open && (
        <Popup anchor={button} onClose={close} className="calendar">
          <div ref={panel} role="dialog" aria-label="Choose a date" onKeyDown={onPanelKey}>
            <div className="cal-head">
              <button type="button" className="x" aria-label={`Previous ${unit}`} onClick={() => go(addMonths(cursor, -step))}><Left /></button>
              <button type="button" className="cal-title" aria-expanded={pickMonth} onClick={() => setPickMonth(!pickMonth)}>{pickMonth ? year : `${MONTHS[month]} ${year}`}</button>
              <button type="button" className="x" aria-label={`Next ${unit}`} disabled={noNext} onClick={() => go(addMonths(cursor, step))}><Right /></button>
            </div>
            {pickMonth ? (
              <div className="cal-months">
                {MONTHS.map((m, i) => (
                  <button key={m} type="button" aria-pressed={i === month} disabled={!!max && toISO(new Date(year, i, 1)) > max}
                    onClick={() => { go(addMonths(cursor, i - month), true); setPickMonth(false) }}>{m.slice(0, 3)}</button>
                ))}
              </div>
            ) : (
              <div className="cal-days" onKeyDown={onDayKey}>
                {WEEKDAYS.map((d) => <span key={d} aria-hidden="true">{d}</span>)}
                {monthGrid(cursor).map((d) => {
                  const iso = toISO(d)
                  const isCursor = iso === toISO(cursor)
                  return (
                    <button key={iso} type="button" tabIndex={isCursor ? 0 : -1} data-cursor={isCursor || undefined} data-out={d.getMonth() !== month || undefined}
                      aria-label={formatDay(iso, true)} aria-pressed={iso === value} aria-current={iso === toISO(now) ? 'date' : undefined}
                      disabled={!!max && iso > max} onClick={() => choose(iso)}>{d.getDate()}</button>
                  )
                })}
              </div>
            )}
            <div className="cal-foot">
              <button type="button" onClick={() => choose(toISO(now))}>Today</button>
              {clearable && value && <button type="button" onClick={() => choose('')}>Remove date</button>}
            </div>
          </div>
        </Popup>
      )}
    </div>
  )
}
