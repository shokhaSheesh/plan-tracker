import { useEffect } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { Eye, EyeOff } from './components/icons'
import { Logo } from './components/Logo'
import { Agent } from './features/agent/Agent'
import { History } from './features/history/History'
import { Monthly } from './features/monthly/Monthly'
import { Overview } from './features/overview/Overview'
import { PlanPage } from './features/plan/PlanPage'
import { Review } from './features/review/Review'
import { Plans } from './features/plans/Plans'
import { isSample } from './lib/sample'
import { useSession } from './session'
import { useStore } from './store'

export function App() {
  const { plans, hidden, toggleHidden, remove, notify, openPlanForm, openBackup } = useStore()
  const { user, logOut } = useSession()
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  const samples = plans.filter(isSample)

  return (
    <>
      <header>
        <div className="w">
          <Link className="logo" to="/">
            <Logo />
          </Link>
          <nav aria-label="Main"><NavLink to="/" end>Overview</NavLink><NavLink to="/plans">Plans</NavLink><NavLink to="/monthly">Monthly</NavLink></nav>
          <button type="button" className="x eye" aria-label={hidden ? 'Show amounts' : 'Hide amounts'} title={hidden ? 'Show amounts' : 'Hide amounts'} onClick={toggleHidden}>{hidden ? <EyeOff /> : <Eye />}</button>
          <button className="btn primary" onClick={() => openPlanForm()}>New plan</button>
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/plans/:id" element={<PlanPage />} />
          <Route path="/monthly" element={<Monthly />} />
          <Route path="/review" element={<Review />} />
          <Route path="/history" element={<History />} />
          <Route path="/agent" element={<Agent />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <footer>
        <div className="w">
          <div className="buttons">
            <button className="btn" onClick={openBackup}>Backup</button>
            <Link className="btn" to="/history">History</Link>
            <Link className="btn" to="/agent">Agent</Link>
          </div>
          {samples.length > 0 && <button className="btn" onClick={() => remove(samples, 'Sample plans removed')}>Remove sample plans</button>}
          <div className="account">
            <span className="mute small">{user.email}</span>
            <button className="btn" onClick={() => logOut().catch(() => notify("Couldn't log out. Check your connection and try again."))}>Log out</button>
          </div>
        </div>
      </footer>
    </>
  )
}
