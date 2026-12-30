import { useState } from 'react'
import { api, ApiError } from '../../lib/api'
import { markMoved } from '../../lib/browserPlans'
import type { Backup } from '../../lib/backup'
import { plural } from '../../lib/dates'
import { useSession } from '../../session'

/** Offered once, to an empty account, in a browser that has plans from before accounts. */
export function MovePlans({ found, onMoved, onSkip }: { found: Backup; onMoved: (data: Backup) => void; onSkip: () => void }) {
  const { user } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const count = plural(found.plans.length, 'plan')

  async function move() {
    setBusy(true)
    setError('')
    try {
      await api.replaceAll(await api.uploadPhotos(found))
      const data = await api.load()
      markMoved()
      onMoved(data)
    } catch (problem) {
      setError(`Nothing was moved. ${problem instanceof ApiError ? problem.message : "Can't reach the server"}.`)
      setBusy(false)
    }
  }

  return (
    <main className="w page move">
      <h1>Move your {count} to your account?</h1>
      <p className="hint">They are only in this browser now. After moving, you see them on any device where you log in as {user.email}.</p>
      <div className="buttons start">
        <button className="btn primary" disabled={busy} onClick={move}>{busy ? 'Moving…' : `Move ${count}`}</button>
        <button className="btn" disabled={busy} onClick={onSkip}>Start empty</button>
      </div>
      <p className="error" role="alert">{error}</p>
    </main>
  )
}
