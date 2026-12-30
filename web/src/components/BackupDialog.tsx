import { useRef, useState } from 'react'
import { makeBackup, readBackup, type Backup } from '../lib/backup'
import { plural, today, toISO } from '../lib/dates'
import { withPhotos } from '../lib/photo'
import { useStore } from '../store'
import { Dialog } from './Dialog'

export function BackupDialog({ onClose }: { onClose: () => void }) {
  const { plans, settings, restore } = useStore()
  const input = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<Backup | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    setError('')
    const full = await withPhotos(plans).catch(() => null)
    setBusy(false)
    if (!full) return setError('A photo could not be loaded, so no backup was made. Try again.')
    const url = URL.createObjectURL(new Blob([makeBackup({ plans: full, settings })], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `plan-tracker-${toISO(today())}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function read(file: File | undefined) {
    if (!file) return
    const backup = readBackup(await file.text().catch(() => ''))
    setFound(backup)
    setError(backup ? '' : 'This file is not a Plan Tracker backup, or it is damaged. Nothing was changed.')
  }

  return (
    <Dialog title="Backup" onClose={onClose}>
      <div className="backup">
        <p>Your plans are saved in your account. A backup is an extra copy that you keep yourself, photos included.</p>
        <button className="btn primary" disabled={busy} onClick={download}>Download backup</button>
        <h3>Restore</h3>
        {found ? (
          <>
            <p>This replaces your {plural(plans.length, 'plan')} with the {plural(found.plans.length, 'plan')} from the file.</p>
            <div className="buttons">
              <button className="btn primary" onClick={() => { restore(found, 'Backup restored'); onClose() }}>Replace my plans</button>
              <button className="btn" onClick={() => setFound(null)}>Keep my plans</button>
            </div>
          </>
        ) : (
          <>
            <p>Choose a backup file. You see what is in it before anything changes.</p>
            <button className="btn" onClick={() => input.current?.click()}>Choose file</button>
          </>
        )}
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = '' }} />
        <p className="error" role="alert">{error}</p>
        <div className="foot"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  )
}
