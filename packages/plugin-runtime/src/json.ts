import { invalid } from "./errors"

/** JSON.parse alone silently accepts duplicate keys, which this protocol forbids. */
export function parseJson(text: string): unknown {
  const value: unknown = JSON.parse(text)
  // Syntax is already valid. Only strings followed by a colon can be keys.
  // Skip string contents (including bundled JS) without building a syntax tree.
  const objects: Set<string>[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") objects.push(new Set())
    else if (text[i] === "}") objects.pop()
    else if (text[i] === '"') {
      const start = i
      while (text[++i] !== '"') {
        if (text[i] === "\\") i++
      }
      let next = i + 1
      while (/\s/.test(text[next] ?? "")) next++
      if (text[next] !== ":") continue
      const key = JSON.parse(text.slice(start, i + 1)) as string
      const keys = objects[objects.length - 1]!
      if (keys.has(key)) invalid("Duplicate JSON key")
      keys.add(key)
    }
  }
  return value
}
