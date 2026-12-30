import { useState, type FormEvent } from 'react'
import { ApiError, isLoggedOut } from '../lib/api'
import { groupDigits, MINOR, parseMoney } from '../lib/money'
import { summarize } from '../lib/summary'
import type { Plan } from '../lib/types'
import { useSession } from '../session'
import { useStore } from '../store'
import { useMoney } from '../useMoney'
import { Dialog } from './Dialog'
import { Field } from './Field'
import { Select } from './Select'

/** Moves saved money to another plan in the same currency */
export function MoveForm({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const formatMoney = useMoney()
  const { expired } = useSession()
  const { plans, move } = useStore()
  const others = plans.filter((p) => p.id !== plan.id && p.currency === plan.currency && p.status !== 'done' && p.status !== 'cancelled')
  const [toId, setToId] = useState(others[0]?.id ?? '')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { available } = summarize(plan)
  const to = others.find((p) => p.id === toId)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const value = parseMoney(amount, plan.currency)
    if (!to) return setError('Choose a plan to move the money to.')
    if (value === null) return setError('Enter an amount above zero.')
    if (value > available) return setError(`Only ${formatMoney(available, plan.currency)} is available in this plan.`)
    setBusy(true)
    try {
      await move(plan, to, value, note.trim(), `Moved ${formatMoney(value, plan.currency)} to ${to.title}`)
      onClose()
    } catch (problem) {
      if (isLoggedOut(problem)) return expired()
      setError(problem instanceof ApiError && problem.status < 500 ? `Nothing was moved: ${problem.message}.` : 'Nothing seems to have moved. Check your connection and the money history, then try again.')
      setBusy(false)
    }
  }

  const reason = available <= 0 ? 'This plan has no money available to move.'
    : !others.length ? `There is no other open plan in ${plan.currency === 'UZS' ? "so'm" : 'dollars'}. Money can only move between plans in the same currency.` : ''
  return (
    <Dialog title={`Move money from ${plan.title}`} onClose={onClose}>
      {reason ? (
        <>
          <p className="note">{reason}</p>
          <div className="foot start"><button className="btn" onClick={onClose}>Close</button></div>
        </>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <Field label="Move to">
            {(id) => <Select id={id} value={toId} onChange={setToId} options={others.map((p) => ({ value: p.id, label: p.title }))} />}
          </Field>
          <Field label={`Amount in ${plan.currency === 'UZS' ? "so'm" : 'dollars'}`}>
            {(id) => <input id={id} className="input" value={amount} onChange={(e) => setAmount(groupDigits(e.target.value))} inputMode="decimal" autoFocus autoComplete="off" />}
          </Field>
          <div className="quick full" role="group" aria-label="Quick amounts">
            <button type="button" onClick={() => setAmount(groupDigits(String(available / MINOR[plan.currency])))}>All available, {formatMoney(available, plan.currency)}</button>
          </div>
          <Field label="Note (optional)" full>
            {(id) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} autoComplete="off" />}
          </Field>
          <p className="error full" role="alert">{error}</p>
          <div className="foot full">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={busy}>Move money</button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
