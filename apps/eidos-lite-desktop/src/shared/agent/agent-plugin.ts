export interface PluginDraft {
  id: string
  revision: number
  name: string
  source: string
  // Drafts saved before File View support have no kind.
  kind?: "page" | "file" | "theme"
  extensions?: string[]
  document?: boolean
  ai?: ("generateImage" | "classify")[]
  eidosFiles?: {
    read?: true
    write?: true
    attachments?: true
  }
}

export function isPluginDraft(value: unknown): value is PluginDraft {
  const d = value as Partial<PluginDraft> | null
  return (
    !!d &&
    typeof d.id === "string" &&
    /^local\.studio[a-f0-9]{16}$/.test(d.id) &&
    Number.isSafeInteger(d.revision) &&
    Number(d.revision) > 0 &&
    Number(d.revision) < 100000 &&
    typeof d.name === "string" &&
    !!d.name.trim() &&
    d.name.length <= 64 &&
    !/[\x00-\x1f]/.test(d.name) &&
    typeof d.source === "string" &&
    !!d.source.trim() &&
    d.source.length <= 96000 &&
    (d.eidosFiles === undefined ||
      (!!d.eidosFiles &&
        typeof d.eidosFiles === "object" &&
        !Array.isArray(d.eidosFiles) &&
        Object.keys(d.eidosFiles).every((key) =>
          ["read", "write", "attachments"].includes(key)
        ) &&
        ["read", "write", "attachments"].every((key) => {
          const value = (d.eidosFiles as Record<string, unknown>)[key]
          return value === undefined || value === true
        }) &&
        (d.eidosFiles.read === true ||
          d.eidosFiles.write === true ||
          d.eidosFiles.attachments === true) &&
        (!d.eidosFiles.write || d.eidosFiles.read === true) &&
        (!d.eidosFiles.attachments || d.eidosFiles.read === true))) &&
    (d.ai === undefined ||
      (d.kind === "page" &&
        Array.isArray(d.ai) &&
        d.ai.length > 0 &&
        d.ai.length <= 2 &&
        new Set(d.ai).size === d.ai.length &&
        d.ai.every((op) => op === "generateImage" || op === "classify"))) &&
    (d.kind === "file"
      ? (d.document === undefined || typeof d.document === "boolean") &&
        Array.isArray(d.extensions) &&
        d.extensions.length > 0 &&
        new Set(d.extensions).size === d.extensions.length &&
        d.extensions.every(
          (ext) =>
            typeof ext === "string" &&
            /^\.[a-z0-9]{1,16}$/.test(ext) &&
            ext !== ".eidos"
        )
      : (d.kind === undefined || d.kind === "page" || d.kind === "theme") &&
        d.extensions === undefined &&
        d.document === undefined)
  )
}

// Keep identity, placements and access host-owned, including on import from history.
export function draftManifest({
  id,
  revision,
  name,
  kind,
  extensions,
  document,
  ai,
  eidosFiles,
}: PluginDraft) {
  const identity = {
    apiVersion: 1,
    id,
    name,
    version: "0.1." + revision,
  }
  if (kind === "theme")
    return {
      ...identity,
      kind,
      requires: { pluginApi: "1.6.0" },
      theme: { stylesheet: "./theme.css" },
    }
  const view = { id: "main", title: name, entry: "./main.ts" }
  return {
    ...identity,
    requires: { pluginApi: ai || eidosFiles ? "3.22.0" : "3.0.0" },
    ...(kind === "page" && ai ? { ai } : {}),
    ...(eidosFiles ? { eidosFiles } : {}),
    views: [
      kind === "file"
        ? {
            ...view,
            kind,
            access: "read",
            ...(document ? { capabilities: ["document"] } : {}),
          }
        : { ...view, kind: "page" },
    ],
    placements: [
      kind === "file"
        ? { location: "file/open", view: view.id, extensions }
        : { location: "navigation", view: view.id },
    ],
  }
}
