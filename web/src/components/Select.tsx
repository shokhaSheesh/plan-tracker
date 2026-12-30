import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, Down } from './icons'
import { Popup } from './Popup'

export interface Option<T> { value: T; label: string }

interface Props<T> {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  /** Set by Field; otherwise give a label */
  id?: string
  label?: string
  disabled?: boolean
  className?: string
}

export function Select<T extends string | number>({ value, options, onChange, id, label, disabled, className = '' }: Props<T>) {
  const own = useId()
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const close = useCallback(() => setOpen(false), [])
  const current = Math.max(0, options.findIndex((o) => o.value === value))

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const show = () => { setActive(current); setOpen(true) }
  const choose = (i: number) => {
    close()
    if (options[i].value !== value) onChange(options[i].value)
  }

  function onKeyDown(e: KeyboardEvent) {
    const last = options.length - 1
    if (e.key === 'Tab') return close()
    if (e.key === 'Escape') {
      if (open) { e.preventDefault(); close() }
      return
    }
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); return show() }
    const moves: Record<string, number> = { ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last }
    if (e.key in moves) { e.preventDefault(); return setActive(moves[e.key]) }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return choose(active) }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const t = typed.current
      t.text = e.timeStamp - t.at < 700 ? t.text + e.key.toLowerCase() : e.key.toLowerCase()
      t.at = e.timeStamp
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(t.text))
      if (i >= 0) { if (!open) setOpen(true); setActive(i) }
    }
  }

  return (
    <div className={`control ${className}`}>
      <button
        ref={button} type="button" id={id} className="input picker" role="combobox" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${own}-list` : undefined}
        aria-activedescendant={open ? `${own}-${active}` : undefined}
        aria-label={label && `${label}: ${options[current]?.label}`} aria-labelledby={id && `${id}-label ${id}`}
        onClick={() => (open ? close() : show())} onKeyDown={onKeyDown} onBlur={close}
      >
        <span>{options[current]?.label}</span><Down />
      </button>
      {open && (
        <Popup anchor={button} onClose={close}>
          <ul ref={list} role="listbox" id={`${own}-list`} aria-label={label ?? 'Options'} className="options" onMouseDown={(e) => e.preventDefault()}>
            {options.map((o, i) => (
              <li key={o.value} id={`${own}-${i}`} role="option" aria-selected={i === current} data-active={i === active || undefined}
                onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(i)}>
                <span>{o.label}</span>{i === current && <Check />}
              </li>
            ))}
          </ul>
        </Popup>
      )}
    </div>
  )
}
