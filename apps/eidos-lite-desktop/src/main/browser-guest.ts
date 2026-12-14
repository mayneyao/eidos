import { app, type WebContents, type WebPreferences } from "electron"

type Ticket = {
  url: string
  partition: string
  attach: (guest: WebContents) => void
}
const pending = new WeakMap<WebContents, Map<string, Ticket>>()
const attaching = new WeakMap<WebContents, Ticket>()

export function authorizeBrowserGuest(
  owner: WebContents,
  key: string,
  ticket: Ticket
) {
  const tickets = pending.get(owner) ?? new Map<string, Ticket>()
  pending.set(owner, tickets)
  tickets.set(key, ticket)
  return () => {
    if (tickets.get(key) === ticket) tickets.delete(key)
  }
}

// Electron creates the guest synchronously after will-attach, but completes
// attachment asynchronously. Bind by WebContents identity, never by FIFO.
export function prepareBrowserGuest(
  owner: WebContents,
  preferences: WebPreferences,
  src: string,
  key: string
) {
  const tickets = pending.get(owner)
  if (!tickets) return false
  const ticket = tickets.get(key)
  if (!ticket || ticket.url !== src) return false
  tickets.delete(key)
  for (const prop of Object.keys(preferences))
    Reflect.deleteProperty(preferences, prop)
  Object.assign(preferences, {
    partition: ticket.partition,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    disableDialogs: true,
    disablePopups: true,
  })
  const created = (_: Electron.Event, guest: WebContents) => {
    if (guest.hostWebContents === owner && guest.getType() === "webview")
      attaching.set(guest, ticket)
  }
  app.once("web-contents-created", created)
  queueMicrotask(() => app.off("web-contents-created", created))
  return true
}

export function attachBrowserGuest(guest: WebContents) {
  const ticket = attaching.get(guest)
  if (!ticket) return false
  attaching.delete(guest)
  ticket.attach(guest)
  return true
}
