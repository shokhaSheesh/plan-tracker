import { createContext, useContext } from 'react'
import type { User } from './lib/api'

export interface Session {
  user: User
  logOut(): Promise<void>
  /** The server no longer accepts this login */
  expired(): void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession needs SessionProvider above it')
  return session
}
