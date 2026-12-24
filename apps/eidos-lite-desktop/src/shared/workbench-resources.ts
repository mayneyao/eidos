import type { BrowserPage } from "./sidebar-browser"
export type SpaceReference = {
  path: string
  folder?: boolean
  table?: string
  tableId?: string
  rowIds?: string[]
  quote?: string
  comment?: string
}
export type ResourceQuote = {
  chatQuote: string
  skillContext?: true
  web?: BrowserPage
  comment?: string
  source?: { sessionId: string; entryId: string }
}
export type WorkspaceResource = SpaceReference | ResourceQuote
