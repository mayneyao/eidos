import { useEffect, useState } from "react"
import {
  chatSearchChannel,
  type PiChatMatch,
  type PiEvent,
  type PiHistory,
} from "../../shared/agent/pi"
export { readSessionGroups } from "./sessions/session-groups"
export type ChatMatch = PiChatMatch
export interface Chats {
  spaceId: string
  history: PiHistory | null
  open(id: string, entryId?: string): void
}

export function useChatMatches(
  spaceId: string | undefined,
  query: string,
  generation: number
) {
  const [result, setResult] = useState<Extract<PiEvent, { type: "history" }>>()
  useEffect(() => {
    setResult(undefined)
    if (!spaceId || !query) return
    let active = true
    let off: (() => void) | undefined
    const timer = window.setTimeout(() => {
      const fail = () => {
        if (active)
          setResult({ type: "history", query, history: [], failed: true })
      }
      off = window.eidosLite.onPiEvent((space, event) => {
        if (space !== spaceId || event.channel !== chatSearchChannel || !active)
          return
        if (event.type === "error") fail()
        if (event.type === "history" && event.query === query) setResult(event)
      })
      void window.eidosLite
        .piCommand(spaceId, {
          type: "history",
          query,
          channel: chatSearchChannel,
        })
        .catch(fail)
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
      off?.()
    }
  }, [spaceId, query, generation])
  return spaceId && query && result?.query === query ? result : undefined
}

export function useChatHistory(chats: Chats | undefined, generation: number) {
  const [saved, setSaved] = useState<PiHistory | null>(null)
  const [failed, setFailed] = useState(false)
  const spaceId = chats?.spaceId
  const cold = chats?.history === null
  useEffect(() => {
    if (!spaceId || !cold) return
    let active = true
    setFailed(false)
    const off = window.eidosLite.onPiEvent((id, event) => {
      if (id !== spaceId || event.channel || !active) return
      if (event.type === "history" || event.type === "ready") {
        setSaved(event.history)
        setFailed(event.type === "history" && !!event.failed)
      } else if (event.type === "error") setFailed(true)
    })
    void window.eidosLite.piCommand(spaceId, { type: "history" }).catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
      off()
    }
  }, [spaceId, cold, generation])
  return { history: chats?.history ?? saved, failed: cold && failed }
}
