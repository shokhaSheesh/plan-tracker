import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Login } from './features/login/Login'
import { api, isLoggedOut, type User } from './lib/api'
import { SessionContext, type Session } from './session'

type State = { at: 'checking' } | { at: 'unreachable' } | { at: 'login'; note?: string } | { at: 'in'; user: User }

/** Shows the app only to someone who is logged in. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ at: 'checking' })

  const check = useCallback(() => {
    api.resume().then(
      (user) => setState(user ? { at: 'in', user } : { at: 'login' }),
      (error: unknown) => setState({ at: isLoggedOut(error) ? 'login' : 'unreachable' }),
    )
  }, [])
  useEffect(check, [check])

  const user = state.at === 'in' ? state.user : null
  const session = useMemo<Session | null>(() => user && {
    user,
    async logOut() {
      await api.logout()
      setState({ at: 'login' })
    },
    expired: () => setState({ at: 'login', note: 'Your login has ended. If you just changed something, check it after logging in.' }),
  }, [user])

  if (session) return <SessionContext value={session}>{children}</SessionContext>
  if (state.at === 'login') return <Login note={state.note} onLogin={(next) => setState({ at: 'in', user: next })} />
  if (state.at === 'unreachable') {
    return (
      <div className="w page">
        <h1>Can't reach the server</h1>
        <p className="mute hint">Your plans are safe. Check your connection and try again.</p>
        <button className="btn primary start" onClick={() => { setState({ at: 'checking' }); check() }}>Try again</button>
      </div>
    )
  }
  return <p className="w page mute" role="status">Loading…</p>
}
