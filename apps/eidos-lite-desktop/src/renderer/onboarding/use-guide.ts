import { useEffect, useState } from "react"

const seenKey = "eidos-lite:getting-started:seen"

export const GETTING_STARTED_ENABLED = false

export function useGuide(
  spaceId: string | undefined,
  enabled = GETTING_STARTED_ENABLED
) {
  const [step, setStep] = useState<0 | 1 | null>(null)
  const [firstRun, setFirstRun] = useState<boolean>()
  useEffect(() => {
    if (!enabled || !spaceId || firstRun === undefined) return
    try {
      if (localStorage.getItem(seenKey)) return
      localStorage.setItem(seenKey, "1")
      if (firstRun) setStep(1)
    } catch {
      // The help menu remains available when profile storage is disabled.
    }
  }, [enabled, firstRun, spaceId])
  return {
    step,
    show: () => {
      if (enabled) setStep(0)
    },
    close: () => setStep(null),
    setFirstRun,
  }
}
