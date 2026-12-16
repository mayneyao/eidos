import {
  DecoratorNode,
  type NodeKey,
  type SerializedLexicalNode,
} from "lexical"
import type { TextMatchTransformer } from "@lexical/markdown"
import {
  session,
  validReference,
  type Reference,
} from "../../../shared/agent/agent-references"

function label(item: Reference) {
  if (typeof item === "string") return session.exec(item)?.[1] ?? item
  if ("chatQuote" in item) return item.chatQuote.slice(0, 40)
  return [item.path.split("/").at(-1), item.table, item.quote?.slice(0, 24)]
    .filter(Boolean)
    .join(" · ")
}

export function referenceMark(ref: Reference, index: number) {
  // Keep the prompt readable and keep Markdown syntax out of the label.
  return (
    "【" +
    (index + 1) +
    "·" +
    label(ref)
      .replace(/[【】*~\x60@\\\r\n]/g, " ")
      .slice(0, 80) +
    "】"
  )
}

export function referenceParts(body: string, refs: Reference[]) {
  const used = new Set<number>()
  const parts: (string | { item: Reference })[] = []
  let start = 0
  for (const hit of body.matchAll(/【(\d+)·[^【】\n]*】/g)) {
    const i = Number(hit[1]) - 1
    const item = refs[i]
    if (!item || used.has(i) || hit[0] !== referenceMark(item, i)) continue
    used.add(i)
    parts.push(body.slice(start, hit.index), { item })
    start = hit.index + hit[0].length
  }
  parts.push(body.slice(start))
  return {
    parts,
    legacy: refs.filter((_, i) => !used.has(i)),
    legacyIndices: refs.flatMap((_, i) => (used.has(i) ? [] : [i])),
  }
}

export class ReferenceNode extends DecoratorNode<Reference> {
  __item: Reference
  static getType() {
    return "space-reference"
  }
  static clone(node: ReferenceNode) {
    return new ReferenceNode(node.__item, node.__key)
  }
  constructor(item: Reference = "", key?: NodeKey) {
    super(key)
    this.__item = item
  }
  static importJSON(data: SerializedLexicalNode & { item: Reference }) {
    if (!validReference(data.item)) throw Error("Invalid reference")
    return new ReferenceNode(data.item)
  }
  exportJSON() {
    return { ...super.exportJSON(), item: this.__item }
  }
  getTextContent() {
    return label(this.__item)
  }
  createDOM() {
    const el = document.createElement("span")
    el.className = "pi-ref-host"
    el.contentEditable = "false"
    return el
  }
  updateDOM() {
    return false
  }
  decorate() {
    return this.__item
  }
  isKeyboardSelectable() {
    return false
  }
}

export function referenceExport(refs: Reference[]): TextMatchTransformer {
  const marks = new Map<NodeKey, string>()
  return {
    type: "text-match",
    dependencies: [ReferenceNode],
    regExp: /$^/,
    export(node) {
      if (!(node instanceof ReferenceNode)) return null
      const key = node.getKey()
      let mark = marks.get(key)
      if (!mark) {
        mark = referenceMark(node.__item, refs.length)
        marks.set(key, mark)
        refs.push(node.__item)
      }
      return mark
    },
  }
}
