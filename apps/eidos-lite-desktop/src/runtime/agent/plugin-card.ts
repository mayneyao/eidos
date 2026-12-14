import type { PluginTool } from "../../shared/agent/agent-skills"
import type { PiActivity } from "../../shared/agent/pi"

export function resultCard(
  tool: PluginTool,
  result: string
): PiActivity["card"] {
  const ui = tool.ui
  if (!ui) return
  let value: unknown
  try {
    value = JSON.parse(result)
  } catch {
    return
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const fields = ui.fields.flatMap(({ label, key }) => {
    if (!Object.hasOwn(value, key)) return []
    const v = (value as Record<string, unknown>)[key]
    if (
      typeof v !== "string" &&
      typeof v !== "number" &&
      typeof v !== "boolean"
    )
      return []
    return [{ label, value: String(v).slice(0, 256) }]
  })
  if (fields.length)
    return {
      plugin: tool.plugin,
      title: ui.title,
      fields,
      ...(ui.view
        ? {
            result: {
              hash: tool.hash,
              tool: tool.id,
              view: ui.view,
              json: result,
            },
          }
        : {}),
    }
}

// Stored tool results are untrusted input, including when reopening a session.
export function readCard(name: string, details: unknown): PiActivity["card"] {
  if (
    !/^plugin_[a-f0-9]{16}_/.test(name) ||
    !details ||
    typeof details !== "object" ||
    !("card" in details)
  )
    return
  const card = details.card
  if (
    !card ||
    typeof card !== "object" ||
    !("title" in card) ||
    typeof card.title !== "string" ||
    !("plugin" in card) ||
    typeof card.plugin !== "string" ||
    !("fields" in card) ||
    !Array.isArray(card.fields) ||
    !card.fields.length ||
    card.fields.length > 8
  )
    return
  const fields: { label: string; value: string }[] = []
  for (const row of card.fields) {
    if (typeof row?.label !== "string" || typeof row.value !== "string") return
    fields.push({
      label: row.label.slice(0, 48),
      value: row.value.slice(0, 256),
    })
  }
  const link = "result" in card ? card.result : undefined
  const result =
    link &&
    typeof link === "object" &&
    "hash" in link &&
    typeof link.hash === "string" &&
    /^[a-f0-9]{64}$/.test(link.hash) &&
    "view" in link &&
    typeof link.view === "string" &&
    /^[a-z][a-z0-9-]{0,127}$/.test(link.view) &&
    "tool" in link &&
    typeof link.tool === "string" &&
    /^[a-z][a-z0-9-]{0,31}$/.test(link.tool) &&
    "json" in link &&
    typeof link.json === "string" &&
    Buffer.byteLength(link.json) <= 65536
      ? { tool: link.tool, hash: link.hash, view: link.view, json: link.json }
      : undefined
  return {
    ...(result ? { result } : {}),
    plugin: card.plugin.slice(0, 128),
    title: card.title.slice(0, 64),
    fields,
  }
}
