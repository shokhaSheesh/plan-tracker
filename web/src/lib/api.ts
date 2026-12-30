import { NO_SETTINGS, readSettings } from './settings'
import { forgetPictures } from './pictures'
import type { Backup } from './backup'
import type { Change, ChangedBy } from './history'
import type { Plan, Settings, Tx } from './types'

export interface User { id: string; email: string }

/** The server answered, but refused. The message is written for the user. */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const isLoggedOut = (error: unknown) => error instanceof ApiError && error.status === 401

/** Lets an agent use the account. The key itself is sent only once, when it is made. */
export interface AgentKey { id: string; name: string; canWrite: boolean; createdAt: string; lastUsedAt: string | null }

interface Login { accessToken: string; expiresIn: number; user: User }

// The access token is kept only in memory. The refresh token is in a cookie that scripts can't read.
let access: { token: string; until: number } | null = null
// Remembers that this browser logged in, so the login page doesn't ask the server for nothing.
const LOGGED_IN = 'plan-tracker:logged-in'

function accept(login: Login): User {
  // Renewed a little early, so it can't run out on the way to the server.
  access = { token: login.accessToken, until: Date.now() + (login.expiresIn - 30) * 1000 }
  localStorage.setItem(LOGGED_IN, '1')
  return login.user
}
function forget() {
  access = null
  localStorage.removeItem(LOGGED_IN)
  forgetPictures()
}

async function send(method: string, path: string, body?: unknown, token?: string): Promise<Response> {
  const isFile = body instanceof Blob
  const content = body === undefined || isFile ? body : JSON.stringify(body)
  const headers: Record<string, string> = {}
  if (typeof content === 'string') headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const answer = await fetch(path, {
    method,
    body: content as BodyInit | undefined,
    headers,
    // Lets a small change finish when the tab is closed right after it.
    keepalive: typeof content === 'string' && content.length < 20_000,
  })
  if (answer.ok) return answer
  const data = (await answer.json().catch(() => null)) as { error?: unknown } | null
  throw new ApiError(answer.status, typeof data?.error === 'string' ? data.error : "Can't reach the server")
}

/** Callers that ask while a request is running get the same answer instead of sending another. */
export function shared<T>(work: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null
  return () => (running ??= work().finally(() => { running = null }))
}

const refresh = shared(async (): Promise<User> => {
  try {
    return accept((await (await send('POST', '/api/auth/refresh')).json()) as Login)
  } catch (error) {
    if (isLoggedOut(error)) forget()
    throw error
  }
})

/** Sends a request with the access token, getting a new one first when it is about to run out. */
async function request(method: string, path: string, body?: unknown): Promise<Response> {
  if (!access || Date.now() > access.until) await refresh()
  try {
    return await send(method, path, body, access?.token)
  } catch (error) {
    if (!isLoggedOut(error)) throw error
    // The server no longer accepts this token, for example after a restart. Try once with a new one.
    await refresh()
    return send(method, path, body, access?.token)
  }
}

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  const answer = await request(method, `/api${path}`, body)
  return answer.status === 204 ? undefined : answer.json()
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Splits a change into the plan itself and the money entries that differ from what the server has. */
export function changes(before: Plan | undefined, after: Plan) {
  const { transactions: had = [], ...old } = before ?? {}
  const { transactions, ...plan } = after
  const known = new Map(had.map((t) => [t.id, t]))
  const kept = new Set(transactions.map((t) => t.id))
  const money: { put: Tx[]; remove: string[] } = {
    put: transactions.filter((t) => !equal(known.get(t.id), t)),
    remove: had.filter((t) => !kept.has(t.id)).map((t) => t.id),
  }
  return { plan: equal(old, plan) ? null : plan, money: money.put.length + money.remove.length > 0 ? money : null }
}

// What the server has, as far as this tab knows
let known = new Map<string, Plan>()
let knownSettings = NO_SETTINGS
let loadedAt = 0
function remember({ plans, settings }: Backup) {
  known = new Map(plans.map((p) => [p.id, p]))
  knownSettings = settings
}

// Requests run one after another, so a plan exists before money is added to it.
let last: Promise<unknown> = Promise.resolve()
function queue<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work)
  last = next.catch(() => undefined)
  return next
}

// Counts changes, so a load can tell whether its answer is already old. Loads themselves don't count.
let edits = 0
function change<T>(work: () => Promise<T>): Promise<T> {
  edits++
  return queue(work)
}

async function fetchAll(): Promise<Backup> {
  const [plans, settings] = await Promise.all([call('GET', '/plans'), call('GET', '/settings')])
  return { plans: plans as Plan[], settings: readSettings(settings) ?? NO_SETTINGS }
}

/** Pages of the history that are on their way */
const pages = new Map<string, Promise<{ changes: Change[]; more: boolean }>>()

export const api = {
  /** Who is logged in, or null */
  resume: async (): Promise<User | null> => (localStorage.getItem(LOGGED_IN) ? refresh() : null),
  login: async (email: string, password: string): Promise<User> =>
    accept((await (await send('POST', '/api/auth/login', { email, password })).json()) as Login),
  /** Waits for changes that are still being saved */
  logout: () => queue(async () => {
    await send('POST', '/api/auth/logout')
    forget()
  }),
  /** The picture at a plan's photo address. An <img> can't send the access token by itself. */
  picture: async (address: string): Promise<Blob> => (await request('GET', address)).blob(),

  load: shared(async (): Promise<Backup> => {
    for (;;) {
      const before = edits
      const data = await queue(fetchAll)
      if (before !== edits) continue
      remember(data)
      loadedAt = Date.now()
      return data
    }
  }),
  /** Worth loading again when coming back to the tab. Switching tabs back and forth is not. */
  isOld: () => Date.now() - loadedAt > 30_000,
  /** Creates the plan, or saves what changed in it */
  async save(after: Plan): Promise<void> {
    const { plan, money } = changes(known.get(after.id), after)
    known.set(after.id, after)
    const path = `/plans/${encodeURIComponent(after.id)}`
    if (plan) await change(() => call('PUT', path, money ? { ...plan, money } : plan))
    else if (money) await change(() => call('POST', `${path}/money`, money))
  },
  async remove(id: string): Promise<void> {
    known.delete(id)
    await change(() => call('DELETE', `/plans/${encodeURIComponent(id)}`))
  },
  /** Changes only the given settings */
  async saveSettings(patch: Partial<Settings>): Promise<void> {
    const next = { ...knownSettings, ...patch }
    if (equal(next, knownSettings)) return
    knownSettings = next
    await change(() => call('PATCH', '/settings', patch))
  },
  /** Stores a picture and returns its address for a plan */
  async uploadPhoto(picture: Blob): Promise<string> {
    return ((await call('POST', '/photos', picture)) as { photo: string }).photo
  },
  /** Uploads the pictures inside a backup, so replaceAll can point at them */
  async uploadPhotos(data: Backup): Promise<Backup> {
    const plans: Plan[] = []
    for (const plan of data.plans) {
      const inside = plan.photo?.startsWith('data:')
      plans.push(inside ? { ...plan, photo: await api.uploadPhoto(await (await fetch(plan.photo!)).blob()) } : plan)
    }
    return { ...data, plans }
  },
  /** The newest changes, or those older than the given one. Waits for changes that are still being saved. */
  changes(by: ChangedBy, before?: number): Promise<{ changes: Change[]; more: boolean }> {
    const query = new URLSearchParams({ ...(by !== 'all' && { by }), ...(before && { before: String(before) }) }).toString()
    const path = `/changes${query && `?${query}`}`
    let page = pages.get(path)
    if (!page) {
      page = queue(() => call('GET', path) as Promise<{ changes: Change[]; more: boolean }>).finally(() => pages.delete(path))
      pages.set(path, page)
    }
    return page
  },
  /** Undoes a change or does it again. Returns the plans it touched as they are now, null when one is gone. */
  async toggleChange(c: Pick<Change, 'id' | 'planId'>, undo: boolean): Promise<Map<string, Plan | null>> {
    const { plan, other } = (await change(() => call('POST', `/changes/${c.id}/${undo ? 'undo' : 'redo'}`))) as { plan: Plan | null; other: Plan | null }
    const now = new Map([[c.planId!, plan]])
    if (other) now.set(other.id, other)
    for (const [id, p] of now) {
      if (p) known.set(id, p)
      else known.delete(id)
    }
    return now
  },
  /** Moves saved money to another plan. Both plans change or neither does. */
  async move(from: string, to: string, amount: number, note: string) {
    const done = (await change(() => call('POST', '/move', { from, to, amount, note }))) as { from: Plan; to: Plan; changeId: number }
    known.set(from, done.from)
    known.set(to, done.to)
    return done
  },
  keys: shared(async () => (await call('GET', '/keys')) as AgentKey[]),
  addKey: async (name: string, canWrite: boolean) => (await call('POST', '/keys', { name, canWrite })) as AgentKey & { key: string },
  removeKey: (id: string) => call('DELETE', `/keys/${encodeURIComponent(id)}`),
  /** Replaces everything, or nothing if any of it is refused */
  async replaceAll(data: Backup): Promise<void> {
    remember(data)
    await change(() => call('PUT', '/backup', data))
  },
}
