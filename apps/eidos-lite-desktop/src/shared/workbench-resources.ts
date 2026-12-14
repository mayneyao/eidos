import type { BrowserPage } from "./sidebar-browser"
export type SpaceReference = {
  path: string
  folder?: boolean
  table?: string
  tableId?: string
  rowIds?: string[]
  quote?: string
}
export type ResourceQuote = { chatQuote: string; web?: BrowserPage }
export type WorkspaceResource = SpaceReference | ResourceQuote
