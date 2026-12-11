import { agentList } from '../db/index.ts'
import { agentOf, type AgentPersona } from './agent.ts'

/**
 * Route one-off Director requests through the currently configured primary
 * assistant (莎莎).  The persona table is the source of truth after an admin
 * save; the environment list is only used by agentList() before the first save.
 * Keeping this lookup at request time means a model swap takes effect without
 * restarting the server and without exposing the model id to the browser.
 */
export function directorAgentRoute(): AgentPersona {
  const primary = agentList()[0]
  return primary ? agentOf(primary.model, primary.groupName) : agentOf()
}
