import type { TurnSkills } from "../../shared/agent/agent-skills"
import type { PiCommand } from "../../shared/agent/pi"

type Send = Extract<PiCommand, { type: "send" }>
export type TurnOwner = {
  sessionId?: string | null
  pending?: { dirtyPaths?: string[] }
}

// Called synchronously by the IPC handler, before preferences or skill I/O.
// Stop clears the reservation. A second send can then start immediately.
export async function prepareAgentSend(
  owner: TurnOwner,
  command: Send,
  current: () => boolean,
  resolveSkills: () => Promise<TurnSkills>,
  enabled: () => Promise<boolean>
) {
  if (owner.pending) throw Error("Agent busy")
  if (!command.sessionId || command.sessionId !== owner.sessionId)
    throw Error("Session changed. Reopen the conversation.")
  const reservation = { dirtyPaths: command.dirtyPaths }
  owner.pending = reservation
  const valid = () => owner.pending === reservation && current()
  try {
    const skills = await resolveSkills()
    if (!valid()) return
    const allowed = await enabled()
    if (!valid()) return
    if (!allowed) throw Error("Agent plugin is disabled")
    if (owner.sessionId !== command.sessionId) throw Error("Session changed")
    return {
      skills,
      command: { ...command, dirtyPaths: reservation.dirtyPaths },
    }
  } catch (error) {
    if (valid()) throw error
  } finally {
    if (owner.pending === reservation) owner.pending = undefined
  }
}
