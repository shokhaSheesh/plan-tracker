import { expect, test } from 'vitest'
import { agentCommand } from './connect'

test('the online app and the one on this computer get different names', () => {
  expect(agentCommand('https://plans.example', 'pt_A')).toBe('claude mcp add --scope user --transport http plan-tracker https://plans.example/api/mcp --header "Authorization: Bearer pt_A"')
  expect(agentCommand('http://localhost:5173', 'pt_A')).toContain(' plan-tracker-local http://localhost:5173/api/mcp ')
})
