const STATE_KEY = "__eidosLiteTranslationHoverPageScriptV1__"

function embed(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

/**
 * Builds the isolated-world script used for option-hovered bilingual
 * translations. The page's original text and nodes are never replaced.
 */
export function pageScript(command: {
  action: "next" | "stop" | "apply" | "discard"
  token: string
  id?: number
  text?: string
  target?: string
  loadingLabel?: string
}): string {
  return `(() => {
  const COMMAND = ${embed(command)}
  const STATE_KEY = ${embed(STATE_KEY)}

  const CANDIDATE_SELECTOR =
    "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,dt,dd,td,th,caption,address,legend,div"
  const HARD_EXCLUDE_SELECTOR = [
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "svg",
    "math",
    "canvas",
    "video",
    "audio",
    "code",
    "pre",
    "kbd",
    "samp",
    "var",
    "input",
    "textarea",
    "select",
    "option",
    "[contenteditable]:not([contenteditable='false'])",
    "[role='textbox']",
    "[role='combobox']",
    "[role='searchbox']",
    "[role='spinbutton']",
    "[role='slider']",
    "[role='switch']",
    "[role='checkbox']",
    "[role='radio']",
    "[hidden]",
    "[inert]",
    "[aria-hidden='true']",
    "[translate='no']",
    ".notranslate",
    "[data-no-translate]",
    "[data-translation-ignore]",
    "[data-sensitive]",
    "[data-private]",
    "[data-pii]",
    "[data-confidential]",
    "[data-secret]",
    "[autocomplete^='cc-']",
  ].join(",")
  const INTERACTIVE_SELECTOR =
    "button,a[href],[role='button'],[role='link'],[role='menuitem'],[role='tab']"

  const doc = document
  const view = window
  const globalState = globalThis
  let state = globalState[STATE_KEY]
  if (!state || state.version !== 1) {
    state = { version: 1, session: null }
    globalState[STATE_KEY] = state
  }

  const ensureBlock = (record) => {
    let block = record.block
    if (!block || !block.isConnected) {
      block = doc.createElement("span")
      block.setAttribute("data-eidos-translation-block", token)
      block.setAttribute("data-eidos-translation-id", String(record.id))
      block.setAttribute("translate", "no")
      block.setAttribute("dir", "auto")
      block.style.display = "block"
      block.style.marginTop = "0.3em"
      block.style.color = "inherit"
      block.style.font = "inherit"
      block.style.lineHeight = "inherit"
      block.style.whiteSpace = "pre-wrap"
      block.style.overflowWrap = "anywhere"
      record.element.appendChild(block)
      record.block = block
    }
    return block
  }

  const removeRecord = (session, record) => {
    view.clearTimeout(record.timer)
    if (record.block && record.block.isConnected) record.block.remove()
    session.records.delete(record.id)
  }

  const teardown = (session) => {
    if (!session) return
    for (const record of Array.from(session.records.values())) {
      removeRecord(session, record)
    }
    if (state.session === session) state.session = null
  }

  const isInvisible = (element) => {
    if (doc.designMode === "on") return true
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (
        node.hasAttribute("hidden") ||
        node.hasAttribute("inert") ||
        node.getAttribute("aria-hidden") === "true" ||
        node.getAttribute("translate") === "no"
      ) {
        return true
      }
      if (node.tagName === "DIALOG" && !node.hasAttribute("open")) return true
      const style = view.getComputedStyle(node)
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        style.contentVisibility === "hidden" ||
        Number.parseFloat(style.opacity || "1") === 0
      ) {
        return true
      }
      if (node.tagName === "DETAILS" && !node.hasAttribute("open")) {
        const summary = Array.from(node.children).find(
          (child) => child.tagName === "SUMMARY"
        )
        if (!summary || !summary.contains(element)) return true
      }
    }
    return false
  }

  const isEligible = (element) => {
    if (!element.isConnected) return false
    if (element.closest(HARD_EXCLUDE_SELECTOR)) return false
    if (element.closest(INTERACTIVE_SELECTOR)) return false
    return !isInvisible(element)
  }

  const readCandidateText = (root) => {
    let value = ""
    const visit = (node, isRoot) => {
      if (node.nodeType === 3) {
        value += node.data
        return
      }
      if (node.nodeType !== 1) return
      if (!isRoot) {
        if (node.hasAttribute("data-eidos-translation-block")) return
        if (node.matches(HARD_EXCLUDE_SELECTOR)) return
        if (node.matches(CANDIDATE_SELECTOR) || isInvisible(node)) return
        if (node.tagName === "BR") {
          value += " "
          return
        }
      }
      for (const child of node.childNodes) visit(child, false)
    }
    visit(root, true)
    return value
      .replace(/\\u00a0/g, " ")
      .replace(/\\s+/g, " ")
      .trim()
  }

  const findHoveredCandidate = () => {
    // Bare :hover only matches links in Chromium quirks mode.
    const hovered = doc.querySelectorAll(":is(*):hover")
    let deepest = null
    let deepestDepth = -1
    for (const element of hovered) {
      if (element.nodeType !== 1 || !element.isConnected) continue
      let depth = 0
      for (let node = element; node; node = node.parentElement) depth += 1
      if (depth >= deepestDepth) {
        deepest = element
        deepestDepth = depth
      }
    }
    if (!deepest) return null
    const translated = deepest.closest("[data-eidos-translation-block]")
    if (translated?.parentElement) deepest = translated.parentElement
    if (deepest.closest(INTERACTIVE_SELECTOR)) return null
    if (deepest.closest(HARD_EXCLUDE_SELECTOR)) return null

    let candidate = deepest.closest(CANDIDATE_SELECTOR)
    while (candidate) {
      if (!isEligible(candidate)) return null
      const text = readCandidateText(candidate)
      if (text) return { element: candidate, text }
      candidate = candidate.parentElement
        ? candidate.parentElement.closest(CANDIDATE_SELECTOR)
        : null
    }
    return null
  }

  const findRecordForElement = (session, element) => {
    for (const record of session.records.values()) {
      if (record.element === element) return record
    }
    return null
  }

  const token = typeof COMMAND.token === "string" ? COMMAND.token : ""
  if (!token) {
    if (COMMAND.action === "next") return null
    return false
  }

  if (COMMAND.action === "stop") {
    if (!state.session || state.session.token !== token) return false
    teardown(state.session)
    return true
  }

  const target =
    typeof COMMAND.target === "string" ? COMMAND.target.trim() : ""

  if (COMMAND.action === "next") {
    const previous = state.session
    if (
      previous &&
      (previous.document !== doc ||
        previous.token !== token ||
        (target && previous.target && previous.target !== target))
    ) {
      teardown(previous)
    }
    let active = state.session
    if (!active) {
      active = {
        token,
        target,
        document: doc,
        nextId: 1,
        records: new Map(),
      }
      state.session = active
    } else if (target && !active.target) {
      active.target = target
    }

    const found = findHoveredCandidate()
    if (!found) return null

    const previousRecord = findRecordForElement(active, found.element)
    if (previousRecord) {
      const unchanged =
        previousRecord.element.isConnected &&
        isEligible(previousRecord.element) &&
        readCandidateText(previousRecord.element) === previousRecord.text
      const toggleOff = unchanged && (!previousRecord.block || previousRecord.block.isConnected)
      removeRecord(active, previousRecord)
      if (toggleOff) return null
    }

    const id = active.nextId
    active.nextId += 1
    const record = {
      id,
      element: found.element,
      text: found.text,
      block: null,
    }
    active.records.set(id, record)
    if (COMMAND.loadingLabel) {
      record.timer = view.setTimeout(() => {
        if (!isEligible(record.element) || readCandidateText(record.element) !== record.text) {
          removeRecord(active, record)
          return
        }
        const block = ensureBlock(record)
        block.setAttribute("role", "status")
        block.setAttribute("aria-busy", "true")
        const label = doc.createElement("span")
        label.textContent = COMMAND.loadingLabel
        label.style.fontSize = "0.85em"
        label.style.opacity = "0.65"
        block.appendChild(label)
        if (!view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
          label.animate?.([{ opacity: 0.5 }, { opacity: 0.85 }], {
            duration: 700, direction: "alternate", iterations: Infinity,
          })
        }
      }, 150)
    }
    return { id, text: found.text }
  }

  if (COMMAND.action === "discard") {
    const active = state.session
    if (!active || active.token !== token) return false
    const record = active.records.get(COMMAND.id)
    if (!record) return false
    removeRecord(active, record)
    return true
  }

  if (COMMAND.action === "apply") {
    const active = state.session
    if (
      !active ||
      active.token !== token ||
      active.document !== doc ||
      !Number.isSafeInteger(COMMAND.id) ||
      typeof COMMAND.text !== "string" ||
      !COMMAND.text.trim()
    ) {
      return false
    }
    if (target && active.target && active.target !== target) {
      return false
    }
    const record = active.records.get(COMMAND.id)
    if (!record) return false
    const currentText = isEligible(record.element)
      ? readCandidateText(record.element)
      : ""
    if (currentText !== record.text) {
      removeRecord(active, record)
      return false
    }
    if (target && !active.target) active.target = target
    const language = target || active.target
    view.clearTimeout(record.timer)
    const block = ensureBlock(record)
    block.removeAttribute("role")
    block.removeAttribute("aria-busy")
    if (language) block.setAttribute("lang", language)
    block.textContent = COMMAND.text
    return true
  }

  return false
})()`
}
