import { useRef, useState, type FormEvent } from 'react'
import { Field } from '../../components/Field'
import { Eye, EyeOff } from '../../components/icons'
import { Logo } from '../../components/Logo'
import { api, ApiError, type User } from '../../lib/api'

export function Login({ note, onLogin }: { note?: string; onLogin: (user: User) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!email.trim()) {
      setError('Enter your email.')
      return emailRef.current?.focus()
    }
    if (!password) {
      setError('Enter your password.')
      return passwordRef.current?.focus()
    }
    setBusy(true)
    setError('')
    try {
      onLogin(await api.login(email, password))
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : "Can't reach the server. Check your connection and try again.")
      setBusy(false)
      passwordRef.current?.select()
    }
  }

  return (
    <main className="login">
      <div>
        <p className="logo"><Logo /></p>
        <form onSubmit={submit} noValidate>
          <h1>Log in</h1>
          {note && <p className="mute">{note}</p>}
          <Field label="Email">
            {(id) => <input id={id} ref={emailRef} className="input" type="email" name="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <Field label="Password">
            {(id) => (
              <div className="secret">
                <input id={id} ref={passwordRef} className="input" type={shown ? 'text' : 'password'} name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="x" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</button>
              </div>
            )}
          </Field>
          <p className="error" role="alert">{error}</p>
          <button className="btn primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        </form>
      </div>
    </main>
  )
}
