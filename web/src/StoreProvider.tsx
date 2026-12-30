import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackupDialog } from './components/BackupDialog'
import { MoneyForm } from './components/MoneyForm'
import { MoveForm } from './components/MoveForm'
import { PlanForm } from './components/PlanForm'
import { MovePlans } from './features/login/MovePlans'
import { api, ApiError, isLoggedOut } from './lib/api'
import { readBrowserPlans } from './lib/browserPlans'
import { NO_SETTINGS } from './lib/settings'
import type { Backup } from './lib/backup'
import type { Plan, Settings, TxKind } from './lib/types'
import { currentYear, type YearFilter } from './lib/years'
import { useSession } from './session'
import { StoreContext, type Store } from './store'

type Toast = { message: string; undo?: () => void }
type Form = { type: 'plan'; plan?: Plan; template?: Plan } | { type: 'money'; plan: Plan; kind: TxKind } | { type: 'move'; plan: Plan } | { type: 'backup' }

const HIDDEN_KEY = 'plan-tracker:hidden'
// Kept for the tab only, so a new visit opens on the current year.
const YEAR_KEY = 'plan-tracker:year'
function firstYear(): YearFilter {
  const saved = sessionStorage.getItem(YEAR_KEY)
  return saved === 'all' ? 'all' : Math.max(Number(saved), currentYear())
}

// Only what the server says about the data is worth showing; its other errors are not the user's to fix.
const refusal = (error: unknown) => (error instanceof ApiError && error.status < 500 ? `Not saved. ${error.message}.` : null)

const upsert = (plans: Plan[], plan: Plan) =>
  plans.some((p) => p.id === plan.id) ? plans.map((p) => (p.id === plan.id ? plan : p)) : [...plans, plan]

export function StoreProvider({ children }: { children: ReactNode }) {
  const { expired } = useSession()
  const [browserPlans, setBrowserPlans] = useState(readBrowserPlans)
  const [plans, setPlans] = useState<Plan[] | null>(null)
  const [settings, setSettings] = useState(NO_SETTINGS)
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN_KEY) === '1')
  const [year, setYearState] = useState(firstYear)
  const [failed, setFailed] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [form, setForm] = useState<Form | null>(null)

  const show = useCallback((data: Backup) => {
    setPlans(data.plans)
    setSettings(data.settings)
  }, [])
  useEffect(() => {
    api.load().then(show, (error: unknown) => (isLoggedOut(error) ? expired() : setFailed(true)))
  }, [show, expired])

  // Coming back to this tab shows what was changed on another device. Not while a form or an Undo is
  // open: those belong to the plans as they are on screen.
  const settled = useRef(true)
  useEffect(() => { settled.current = !toast && !form }, [toast, form])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !settled.current || !api.isOld()) return
      api.load().then((data) => { if (settled.current) show(data) }, (error: unknown) => { if (isLoggedOut(error)) expired() })
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [show, expired])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(timer)
  }, [toast])

  // Show the change at once; if storing it fails, go back to what is really stored.
  const persist = useCallback((work: Promise<unknown>) => {
    work.catch(async (error: unknown) => {
      if (isLoggedOut(error)) return expired()
      setToast({ message: refusal(error) ?? 'That change could not be saved. Check your connection and try again.' })
      try {
        show(await api.load())
      } catch {
        // Still offline: what is on screen may not be saved, so don't let anyone build on it.
        setFailed(true)
      }
    })
  }, [show, expired])

  const saveSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((now) => ({ ...now, ...patch }))
    persist(api.saveSettings(patch))
  }, [persist])

  const store = useMemo<Store | null>(() => {
    if (!plans) return null
    const put = (plan: Plan) => {
      setPlans((now) => upsert(now ?? [], plan))
      persist(api.save(plan))
    }
    const drop = (ids: string[]) => {
      setPlans((now) => (now ?? []).filter((p) => !ids.includes(p.id)))
      persist(Promise.all(ids.map((id) => api.remove(id))))
    }
    const placePlan = (id: string, plan: Plan | null) =>
      setPlans((now) => (plan ? upsert(now ?? [], plan) : (now ?? []).filter((p) => p.id !== id)))
    const replace = (data: Backup) => {
      show(data)
      persist(api.replaceAll(data))
    }
    return {
      plans,
      settings,
      saveSettings,
      restore(data, message) {
        const before = { plans, settings }
        // Photos go first. Until they are up, nothing changes.
        api.uploadPhotos(data).then((ready) => {
          replace(ready)
          setToast({ message, undo: () => replace(before) })
        }, (error: unknown) => {
          if (isLoggedOut(error)) expired()
          else setToast({ message: refusal(error) ?? 'The backup could not be restored. Nothing was changed.' })
        })
      },
      hidden,
      toggleHidden() {
        localStorage.setItem(HIDDEN_KEY, hidden ? '0' : '1')
        setHidden(!hidden)
      },
      year,
      setYear(next) {
        sessionStorage.setItem(YEAR_KEY, String(next))
        setYearState(next)
      },
      save(plan, message) {
        const before = plans.find((p) => p.id === plan.id)
        put(plan)
        if (message) setToast({ message, undo: () => (before ? put(before) : drop([plan.id])) })
      },
      saveMany(changed, message) {
        const before = plans.filter((p) => changed.some((c) => c.id === p.id))
        changed.forEach(put)
        setToast({ message, undo: () => before.forEach(put) })
      },
      remove(gone, message) {
        drop(gone.map((p) => p.id))
        setToast({ message, undo: () => gone.forEach(put) })
      },
      placePlan,
      async move(from, to, amount, note, message) {
        const done = await api.move(from.id, to.id, amount, note)
        placePlan(from.id, done.from)
        placePlan(to.id, done.to)
        const undo = () => persist(api.toggleChange({ id: done.changeId, planId: from.id }, true).then((now) => now.forEach((plan, id) => placePlan(id, plan))))
        setToast({ message, undo })
      },
      notify: (message) => setToast({ message }),
      openPlanForm: (plan, template) => setForm({ type: 'plan', plan, template }),
      openMoneyForm: (plan, kind) => setForm({ type: 'money', plan, kind }),
      openMoveForm: (plan) => setForm({ type: 'move', plan }),
      openBackup: () => setForm({ type: 'backup' }),
    }
  }, [plans, settings, saveSettings, hidden, year, persist, show, expired])

  if (failed) return <p className="w page">Your plans could not be loaded. Reload the page to try again.</p>
  if (!store) return <p className="w page mute" role="status">Loading…</p>
  if (plans?.length === 0 && browserPlans) {
    return <MovePlans found={browserPlans} onMoved={(data) => { show(data); setBrowserPlans(null) }} onSkip={() => setBrowserPlans(null)} />
  }

  const close = () => setForm(null)
  // Forms get the plan as it is now, not as it was when they opened.
  const current = (plan: Plan) => store.plans.find((p) => p.id === plan.id) ?? plan
  return (
    <StoreContext value={store}>
      {children}
      {form?.type === 'plan' && <PlanForm plan={form.plan && current(form.plan)} template={form.template} onClose={close} />}
      {form?.type === 'money' && <MoneyForm plan={current(form.plan)} kind={form.kind} onClose={close} />}
      {form?.type === 'move' && <MoveForm plan={current(form.plan)} onClose={close} />}
      {form?.type === 'backup' && <BackupDialog onClose={close} />}
      <div role="status">
        {toast && (
          <div className="toast">
            <span>{toast.message}</span>
            {toast.undo && (
              <button type="button" onClick={() => { toast.undo?.(); setToast(null) }}>Undo</button>
            )}
          </div>
        )}
      </div>
    </StoreContext>
  )
}
