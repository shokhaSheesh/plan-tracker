export const agentAddress = (origin: string) => `${origin}/api/mcp`

/** The command that connects Claude Code. The app on this computer gets its own name, so it can't be confused with the real plans. */
export function agentCommand(origin: string, key: string): string {
  const name = new URL(origin).hostname === 'localhost' ? 'plan-tracker-local' : 'plan-tracker'
  return `claude mcp add --scope user --transport http ${name} ${agentAddress(origin)} --header "Authorization: Bearer ${key}"`
}
