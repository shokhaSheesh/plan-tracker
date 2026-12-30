import { useId, type ReactNode } from 'react'

/** Label plus control. The control gets the id, and "<id>-label" names the label. */
export function Field({ label, full, children }: { label: string; full?: boolean; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className={full ? 'field full' : 'field'}>
      <label id={`${id}-label`} htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  )
}
