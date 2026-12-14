import { randomUUID } from "node:crypto"
import type {
  Assignment,
  PiCommand,
  PiEvent,
  SessionRequest,
} from "../../shared/agent/pi"

type Job = {
  notify?: boolean
  owner: object
  space: string
  sender: number
  assignment: Assignment
  model: string
  child?: object
  finish: (result: string) => void
}
export class SessionRouter {
  private jobs = new Map<string, Job>()
  request(
    owner: object,
    space: string,
    sender: number,
    session: string,
    model: string,
    request: SessionRequest,
    emit: (event: PiEvent) => void,
    reply: (result: string) => void
  ) {
    if (
      (request.notify && !request.target) ||
      !request.message.trim() ||
      request.message.length > 4000 ||
      request.target === session
    )
      return reply("Invalid session request")
    const jobs = [...this.jobs.values()]
    if (
      jobs.some(
        (job) =>
          job.child === owner ||
          (job.space === space && job.assignment.target === session)
      ) ||
      jobs.filter((j) => j.owner === owner).length >= 4
    )
      return reply("Delegation unavailable")
    if (
      request.target &&
      jobs.some(
        (j) =>
          j.space === space &&
          (j.assignment.target === request.target ||
            j.assignment.from === request.target)
      )
    )
      return reply("Session busy")
    const token = randomUUID()
    const assignment = {
      token,
      from: session,
      target: request.target,
      message: request.message,
    }
    const timer = setTimeout(() => finish("Session response timed out"), 600000)
    const finish = (result: string) => {
      if (!this.jobs.delete(token)) return
      clearTimeout(timer)
      emit({ type: "assignment-end", token })
      if (!request.notify) reply(result)
    }
    this.jobs.set(token, {
      owner,
      sender,
      space,
      model,
      assignment,
      finish,
      notify: request.notify,
    })
    emit({ type: "assignment", assignment })
    if (request.notify)
      reply(JSON.stringify({ status: "queued", sessionId: request.target }))
  }
  decline(token: string, sender: number, space: string) {
    const job = this.jobs.get(token)
    if (job && !job.child && job.sender === sender && job.space === space)
      job.finish("Session unavailable")
  }
  accept(
    token: string,
    child: object,
    sender: number,
    space: string,
    id: string | null | undefined,
    empty: boolean
  ): Extract<PiCommand, { type: "send" }> {
    const job = this.jobs.get(token)
    if (
      !job ||
      job.child ||
      job.owner === child ||
      job.sender !== sender ||
      job.space !== space ||
      !id ||
      job.assignment.from === id ||
      (job.assignment.target ? job.assignment.target !== id : !empty)
    )
      throw Error("Invalid session delivery")
    job.child = child
    return {
      type: "send",
      sessionId: id,
      model: job.model,
      access: "read",
      text:
        "@[Session](session:" +
        job.assignment.from +
        ")\n" +
        job.assignment.message,
    }
  }
  end(agent: object, event?: PiEvent) {
    for (const job of this.jobs.values()) {
      if (job.owner === agent && !job.notify) job.finish("Task cancelled")
      if (job.child !== agent) continue
      if (event?.type !== "ready") {
        job.finish("Session task failed or stopped")
        continue
      }
      const last = event.messages.at(-1)
      if (last?.role !== "assistant" || !last.text)
        job.finish("No session reply")
      else
        job.finish(
          JSON.stringify({
            sessionId: event.id,
            entryId: last.entryId,
            status: "completed",
            text: last.text.slice(0, 12000),
          })
        )
    }
  }
}
