import { useEffect, useRef, useState } from 'react'
import { api, ApiError, isLoggedOut } from '../../lib/api'
import { readPhoto } from '../../lib/photo'
import type { Plan } from '../../lib/types'
import { useSession } from '../../session'
import { useStore } from '../../store'

export function PhotoButton({ plan }: { plan: Plan }) {
  const { save, notify } = useStore()
  const { expired } = useSession()
  // The plan can change while the picture uploads.
  const latest = useRef(plan)
  useEffect(() => { latest.current = plan }, [plan])
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const picture = await readPhoto(file).catch(() => null)
      if (picture) {
        const photo = await api.uploadPhoto(picture)
        save({ ...latest.current, photo }, latest.current.photo ? 'Photo changed' : 'Photo added')
      } else notify('This file could not be opened as a picture. Try a JPG or PNG.')
    } catch (error) {
      if (isLoggedOut(error)) expired()
      else notify(error instanceof ApiError ? error.message : 'The photo could not be uploaded. Check your connection and try again.')
    }
    setBusy(false)
  }

  return (
    <>
      <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Adding…' : plan.photo ? 'Change photo' : 'Add photo'}</button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
    </>
  )
}
