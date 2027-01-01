import * as electron from "electron"

export interface SystemProxyFetchDeps {
  app?: { isReady?: () => boolean }
  net?: {
    fetch?: (input: string | Request, init?: RequestInit) => Promise<Response>
  }
  fallback?: typeof fetch
}

function readElectronApp(): { isReady?: () => boolean } | undefined {
  try {
    return (electron as { app?: { isReady?: () => boolean } }).app
  } catch {
    return undefined
  }
}

function readElectronNet():
  | {
      fetch?: (input: string | Request, init?: RequestInit) => Promise<Response>
    }
  | undefined {
  try {
    return (
      electron as unknown as {
        net?: {
          fetch?: (
            input: string | Request,
            init?: RequestInit
          ) => Promise<Response>
        }
      }
    ).net
  } catch {
    return undefined
  }
}

/**
 * Builds a `fetch`-compatible function that prefers Electron's Chromium-backed
 * `net.fetch` when running inside a ready Electron main process (honoring OS
 * system proxies, PAC scripts, and proxy env vars) and falls back to
 * `globalThis.fetch` in plain Node / test environments.
 */
export function createSystemProxyFetch(
  deps: SystemProxyFetchDeps = {}
): typeof fetch {
  return ((
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    const electronApp = deps.app ?? readElectronApp()
    const electronNet = deps.net ?? readElectronNet()
    const fallback = deps.fallback ?? globalThis.fetch

    const canUseElectronNet =
      Boolean(electronNet) &&
      typeof electronNet?.fetch === "function" &&
      (!electronApp ||
        typeof electronApp.isReady !== "function" ||
        electronApp.isReady())

    if (canUseElectronNet && electronNet?.fetch) {
      const target = input instanceof URL ? input.href : input
      return electronNet.fetch(target, init)
    }
    return fallback(input, init)
  }) as typeof fetch
}

export const systemProxyFetch: typeof fetch = createSystemProxyFetch()
