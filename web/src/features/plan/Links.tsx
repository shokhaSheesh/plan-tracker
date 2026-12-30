import { useState, type FormEvent } from 'react'
import { Close } from '../../components/icons'
import { safeUrl, shortUrl } from '../../lib/links'
import type { Plan } from '../../lib/types'
import { useStore } from '../../store'

export function Links({ plan }: { plan: Plan }) {
  const { save } = useStore()
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  function add(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    const url = safeUrl(text)
    if (!url) return setError('Enter a web address, for example uzum.uz.')
    if (plan.links.some((l) => l.url === url)) return setError('This link is already here.')
    save({ ...plan, links: [...plan.links, { id: crypto.randomUUID(), url }] })
    setText('')
    setError('')
  }

  return (
    <section>
      <h2>Links</h2>
      <ul className="list">
        {plan.links.map((l) => (
          <li key={l.id} className="step">
            <a className="web" href={l.url} target="_blank" rel="noreferrer">{shortUrl(l.url)}</a>
            <button className="x" aria-label={`Remove link ${shortUrl(l.url)}`} onClick={() => save({ ...plan, links: plan.links.filter((x) => x !== l) }, 'Link removed')}><Close /></button>
          </li>
        ))}
      </ul>
      <form className="add-step" onSubmit={add} noValidate>
        <input className="input" aria-label="New link" placeholder="Paste a link" value={text} onChange={(e) => { setText(e.target.value); setError('') }} inputMode="url" autoComplete="off" />
        <button className="btn">Add</button>
      </form>
      <p className="error key" role="alert">{error}</p>
    </section>
  )
}
