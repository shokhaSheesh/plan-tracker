import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { Plan } from '../../lib/types'
import { useStore } from '../../store'

const PIECES = Array.from({ length: 28 }, (_, i) => ({
  left: `${(i * 37) % 100}%`,
  background: ['var(--save)', 'var(--act)', '#ffb48f', '#ffd76a'][i % 4],
  animationDelay: `${(i % 7) * 70}ms`,
  rotate: `${(i * 53) % 180}deg`,
}))

/** Shown while a plan is fully saved but not closed. The confetti plays once, right after the last deposit. */
export function Finished({ plan }: { plan: Plan }) {
  const { save } = useStore()
  const { state } = useLocation()
  const navigate = useNavigate()
  const celebrate = (state as { finished?: boolean } | null)?.finished === true

  useEffect(() => {
    if (!celebrate) return
    // Forget it afterwards, so a reload or going back doesn't play it again
    const timer = setTimeout(() => navigate('.', { replace: true, state: null }), 2600)
    return () => clearTimeout(timer)
  }, [celebrate, navigate])

  return (
    <div className="finished">
      {celebrate && <div className="confetti" aria-hidden="true">{PIECES.map((style, i) => <i key={i} style={style} />)}</div>}
      <div><strong>You did it, all the money is saved</strong><p>Mark it as done once you have bought it or finished it.</p></div>
      <button className="btn primary" onClick={() => save({ ...plan, status: 'done' }, 'Plan marked as done')}>Mark as done</button>
    </div>
  )
}
