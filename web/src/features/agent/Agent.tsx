import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Dialog } from '../../components/Dialog'
import { Field } from '../../components/Field'
import { Select } from '../../components/Select'
import { api, ApiError, isLoggedOut, type AgentKey } from '../../lib/api'
import { formatDay, toISO } from '../../lib/dates'
import { useSession } from '../../session'
import { useStore } from '../../store'
import { agentAddress, agentCommand } from './connect'

const ACCESS = [
  { value: 'write', label: 'Read and change' },
  { value: 'read', label: 'Read only' },
] as const

const dayOf = (time: string) => formatDay(toISO(new Date(time)))

export function Agent() {
  const { expired } = useSession()
  const { notify } = useStore()
  const [keys, setKeys] = useState<AgentKey[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [name, setName] = useState('Claude Code')
  const [access, setAccess] = useState<'read' | 'write'>('write')
  const [made, setMade] = useState<(AgentKey & { key: string }) | null>(null)
  const [turningOff, setTurningOff] = useState<AgentKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let gone = false
    api.keys().then((list) => { if (!gone) setKeys(list) }, (problem: unknown) => {
      if (gone) return
      if (isLoggedOut(problem)) expired()
      else setFailed(true)
    })
    return () => { gone = true }
  }, [expired])

  const explain = useCallback((problem: unknown, otherwise: string) => {
    if (isLoggedOut(problem)) expired()
    return problem instanceof ApiError && problem.status < 500 ? `${problem.message}.` : otherwise
  }, [expired])

  async function create(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Give the key a name, so you know which agent uses it.')
    setBusy(true)
    setError('')
    try {
      const { key, ...rest } = await api.addKey(name.trim(), access === 'write')
      setMade({ ...rest, key })
      setKeys((now) => [...(now ?? []), rest])
    } catch (problem) {
      setError(explain(problem, "The key could not be created. Check your connection and try again."))
    }
    setBusy(false)
  }

  async function turnOff(key: AgentKey) {
    setTurningOff(null)
    try {
      await api.removeKey(key.id)
      setKeys((now) => (now ?? []).filter((k) => k.id !== key.id))
      setMade((now) => (now?.id === key.id ? null : now))
      notify(`${key.name} is turned off`)
    } catch (problem) {
      notify(explain(problem, `${key.name} could not be turned off. Check your connection and try again.`))
    }
  }

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text)
      notify(done)
    } catch {
      notify("Couldn't copy. Select the text and copy it yourself.")
    }
  }

  const command = made && agentCommand(location.origin, made.key)
  return (
    <div className="w page agent">
      <h1>Agent</h1>
      <p className="lead">Let an AI agent, such as Claude Code, work with your plans and check what you can afford. It uses its own key, never your password. It can't delete your plans or see your login, it can undo only its own changes, and you can undo everything it did to your plans in the <Link className="link" to="/history">history</Link>.</p>

      {made && command ? (
        <section className="made" aria-label="New key">
          <h2>Connect {made.name}</h2>
          <p>Copy this now. The key is not shown again. Anyone who has it can {made.canWrite ? 'see and change' : 'see'} your plans and monthly amount.</p>
          <h3>Claude Code</h3>
          <p className="mute small">Run this in a terminal, then start Claude Code again.</p>
          <code>{command}</code>
          <button className="btn primary" onClick={() => copy(command, 'Command copied')}>Copy command</button>
          <h3>Another agent</h3>
          <p className="mute small">It must support MCP over HTTP with a bearer key.</p>
          <dl>
            <div><dt>Address</dt><dd><code>{agentAddress(location.origin)}</code></dd></div>
            <div><dt>Key</dt><dd><code>{made.key}</code></dd></div>
          </dl>
          <div className="buttons">
            <button className="btn plain" onClick={() => copy(made.key, 'Key copied')}>Copy key</button>
            <button className="btn plain" onClick={() => setMade(null)}>I've saved it</button>
          </div>
        </section>
      ) : (
        <section>
          <h2>New key</h2>
          <form className="capacity" onSubmit={create} noValidate>
            <Field label="Agent name">
              {(id) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />}
            </Field>
            <Field label="Access">
              {(id) => <Select id={id} value={access} options={[...ACCESS]} onChange={setAccess} />}
            </Field>
            <button className="btn primary" disabled={busy}>Create key</button>
            <p className="error" role="alert">{error}</p>
          </form>
        </section>
      )}

      <section>
        <h2>Your keys</h2>
        {failed ? <p className="mute">Your keys could not be loaded. Reload the page to try again.</p>
          : !keys ? <p className="mute" role="status">Loading…</p>
            : !keys.length ? <p className="mute">No keys yet, so no agent can reach your plans.</p>
              : (
                <ul className="list">
                  {keys.map((k) => (
                    <li key={k.id} className="attention">
                      <div>
                        <strong>{k.name}</strong>
                        <p className="mute small">{k.canWrite ? 'Read and change' : 'Read only'}, created {dayOf(k.createdAt)}, {k.lastUsedAt ? `last used ${dayOf(k.lastUsedAt)}` : 'not used yet'}</p>
                      </div>
                      <button className="btn" aria-label={`Turn off ${k.name}`} onClick={() => setTurningOff(k)}>Turn off</button>
                    </li>
                  ))}
                </ul>
              )}
      </section>

      {turningOff && (
        <Dialog title={`Turn off ${turningOff.name}?`} onClose={() => setTurningOff(null)}>
          <p className="note">The agent loses access at once, and this key can't be turned on again. You can create a new one any time.</p>
          <div className="foot start">
            <button className="btn" onClick={() => setTurningOff(null)}>Cancel</button>
            <button className="btn primary" onClick={() => turnOff(turningOff)}>Turn off</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
