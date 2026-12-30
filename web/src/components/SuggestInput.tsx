import { useCallback, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Popup } from './Popup'

interface Props { id: string; value: string; suggestions: string[]; onChange: (value: string) => void; maxLength?: number }

/** Text input that offers earlier values but accepts anything. */
export function SuggestInput({ id, value, suggestions, onChange, maxLength }: Props) {
  const own = useId()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const close = useCallback(() => { setOpen(false); setActive(-1) }, [])

  const query = value.trim().toLowerCase()
  const exact = suggestions.some((s) => s.toLowerCase() === query)
  const matches = exact ? suggestions : suggestions.filter((s) => s.toLowerCase().includes(query))
  const shown = open && matches.length > 0
  const choose = (s: string) => { onChange(s); close() }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!shown) return setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((active + step + matches.length) % matches.length)
    } else if (e.key === 'Enter' && shown && active >= 0) { e.preventDefault(); choose(matches[active]) }
    else if (e.key === 'Escape' && shown) { e.preventDefault(); close() }
  }

  return (
    <div className="control">
      <input
        ref={input} id={id} className="input" role="combobox" aria-autocomplete="list" aria-expanded={shown}
        aria-controls={shown ? `${own}-list` : undefined} aria-activedescendant={shown && active >= 0 ? `${own}-${active}` : undefined}
        value={value} maxLength={maxLength} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setActive(-1); setOpen(true) }}
        onClick={() => setOpen(true)} onBlur={close} onKeyDown={onKeyDown}
      />
      {shown && (
        <Popup anchor={input} onClose={close}>
          <ul role="listbox" id={`${own}-list`} aria-label="Suggestions" className="options" onMouseDown={(e) => e.preventDefault()}>
            {matches.map((s, i) => (
              <li key={s} id={`${own}-${i}`} role="option" aria-selected={s.toLowerCase() === query} data-active={i === active || undefined}
                onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(s)}><span>{s}</span></li>
            ))}
          </ul>
        </Popup>
      )}
    </div>
  )
}
