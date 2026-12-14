// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { AgentPluginDetails } from "./agent-plugin-details"
import { AgentExtensionsPage } from "./agent-extensions"
import { AgentSkillsPage } from "./agent-skills"
import type { SkillChange, SkillInfo } from "../../../shared/agent/agent-skills"
import type { ExtensionAction } from "../../../shared/agent/pi-extensions"

it("installs npm packages and confirms removal from the expanded row", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const name = "npm-id/index.ts"
  const piExtensions = vi.fn(async (action?: ExtensionAction) => ({
    directory: "/agent/extensions",
    developerMode: false,
    items:
      action && action.type !== "uninstall"
        ? [
            {
              name,
              npm: { name: "pi-web-access", version: "0.48.0" },
              enabled: true,
              capabilities: {
                tools: ["web_search", "fetch_content"],
                commands: ["websearch"],
              },
              unavailable: false,
            },
          ]
        : [],
  }))
  vi.stubGlobal("eidosLite", { piExtensions })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const click = (label: string) =>
    act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === label)!
        .click()
    )
  try {
    await act(async () => root.render(<AgentExtensionsPage />))
    await click("Install from npm")
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="npm package"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "npm:pi-web-access")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click("Install package")
    expect(piExtensions).toHaveBeenLastCalledWith({
      type: "install",
      spec: "npm:pi-web-access",
    })
    expect(host.textContent).toContain("npm · 0.48.0")
    expect(host.textContent).toContain("Full access only")
    const expand = () =>
      act(async () =>
        host.querySelector<HTMLButtonElement>(".skill-summary")!.click()
      )
    await expand()
    expect(host.textContent).toContain("Tools 2 · Commands 1")
    expect(host.textContent).toContain("/pi:websearch")
    expect(host.textContent).toContain("fetch_content")
    expect(host.querySelector("details")).toBeNull()
    await click("Update")
    expect(piExtensions).toHaveBeenLastCalledWith({ type: "update", name })
    await expand()
    await click("Uninstall")
    expect(host.textContent).toContain("Uninstall pi-web-access?")
    await click("Uninstall")
    expect(piExtensions).toHaveBeenLastCalledWith({ type: "uninstall", name })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("previews plugin skills and invokes them without allowing edits to the package", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const name = "plugin:example.image-info:inspect"
  vi.stubGlobal("eidosLite", {
    piSkills: async () => [
      {
        name,
        plugin: "example.image-info",
        spaceId: "s",
        description: "Inspect PNG",
        enabled: true,
        source: "Use dimensions",
      },
    ],
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  const useSkill = vi.fn()
  try {
    await act(async () =>
      root.render(<AgentSkillsPage spaceId="s" onNewSkill={useSkill} />)
    )
    const group = host.querySelector(".skill-row")!
    expect(
      group.closest("section")?.querySelector("h4")?.textContent
    ).toContain("Plugins")
    expect(group.querySelector('[role="switch"]')).toBeNull()
    expect(group.textContent).not.toContain("Edit")
    await act(async () =>
      group.querySelector<HTMLButtonElement>(".skill-summary")!.click()
    )
    expect(group.textContent).toContain("Use dimensions")
    await act(async () =>
      group.querySelector<HTMLButtonElement>(".skill-edit")!.click()
    )
    expect(useSkill).toHaveBeenCalledWith(name)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
it("manages extensions separately from skills and shows only confirmed changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let trusted = false
  const piExtensions = vi.fn(async (action?: ExtensionAction) => ({
    directory: "/test/agent/extensions",
    developerMode: action?.type === "developer" && action.enabled,
    items: [
      {
        name: "hello.ts",
        enabled: trusted,
        unavailable: false,
      },
      { name: "missing.js", enabled: true, unavailable: true },
    ],
  }))
  vi.stubGlobal("eidosLite", { piExtensions })
  const host = document.createElement("div")
  const root = createRoot(host)
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  try {
    await act(async () =>
      root.render(
        <AgentPluginDetails
          plugins={{ agent: true, terminal: false }}
          agentFirst={false}
        />
      )
    )
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Manage extensions")!
        .click()
    )
    expect(host.textContent).toContain("File missing")
    expect(host.textContent).toContain("Revoke trust")
    await click('[aria-label="Developer mode"]')
    expect(
      host
        .querySelector('[aria-label="Developer mode"]')
        ?.getAttribute("aria-checked")
    ).toBe("true")
    expect(piExtensions).toHaveBeenLastCalledWith({
      type: "developer",
      enabled: true,
    })
    await click('[aria-label="Reload extensions"]')
    expect(piExtensions).toHaveBeenLastCalledWith({ type: "reload" })
    expect(host.querySelector("pre")).toBeNull()
    await click(".skill-summary")
    expect(host.querySelector("pre")).toBeNull()
    const toggle = '[aria-label="hello.ts"]'
    await click(toggle)
    expect(piExtensions).toHaveBeenLastCalledWith({
      type: "toggle",
      name: "hello.ts",
      enabled: true,
    })
    expect(host.querySelector(toggle)?.getAttribute("aria-checked")).toBe(
      "false"
    )
    trusted = true
    await click(toggle)
    expect(host.querySelector(toggle)?.getAttribute("aria-checked")).toBe(
      "true"
    )
    await click(".skill-filters button:last-child")
    expect(host.textContent).toContain("No matches")
    await click('[aria-label="Open folder"]')
    expect(piExtensions).toHaveBeenLastCalledWith({ type: "open-folder" })
    await click('[aria-label="Back"]')
    expect(host.textContent).toContain("Manage skills")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("reviews new skills in the current Space and scopes changes to that Space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const source = "---\nname: brief\ndescription: Summarize\n---\nBe concise."
  const piSkills = vi.fn(async () => [
    {
      name: "space:brief",
      description: "Space notes",
      enabled: true,
      spaceId: "s",
      folder: "brief",
      source,
    },
  ])
  vi.stubGlobal("eidosLite", { piSkills })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<AgentSkillsPage initialSource={source} spaceId="s" />)
    )
    expect(host.querySelector("select")?.value).toBe("space")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".skill-primary")!.click()
    )
    expect(piSkills).toHaveBeenLastCalledWith({
      type: "save",
      spaceId: "s",
      source,
    })
    expect(host.textContent).toContain("Space skills")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".skill-summary")!.click()
    )
    expect(host.textContent).toContain("./.agents/skills/brief/SKILL.md")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="/space:brief"]')!
        .click()
    )
    expect(piSkills).toHaveBeenLastCalledWith({
      type: "toggle",
      spaceId: "s",
      name: "space:brief",
      enabled: false,
    })
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("manages skills from Agent settings and confirms removal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const source = "---\nname: brief\ndescription: Summarize\n---\nBe concise."
  const onNewSkill = vi.fn()
  let skills: SkillInfo[] = [
    { name: "lite:skill-creator", description: "", enabled: true },
  ]
  const piSkills = vi.fn(async (change?: SkillChange) => {
    if (change?.type === "save")
      skills = [
        ...skills,
        {
          name: "brief",
          description: "Summarize",
          source: change.source,
          enabled: true,
        },
      ]
    if (change?.type === "remove")
      skills = skills.filter((s) => s.name !== change.name)
    return skills
  })
  vi.stubGlobal("eidosLite", { piSkills })
  const host = document.createElement("div")
  const root = createRoot(host)
  const click = (text: string) =>
    act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === text)!
        .click()
    )
  try {
    await act(async () =>
      root.render(
        <AgentPluginDetails
          plugins={{ agent: true, terminal: false }}
          agentFirst={false}
          onNewSkill={onNewSkill}
        />
      )
    )
    await click("Manage skills")
    expect(host.querySelector('input[type="file"]')).toBeNull()
    expect(host.textContent).not.toContain("Import")
    await click("New skill")
    expect(onNewSkill).toHaveBeenCalledOnce()
    await click("Use skill")
    expect(onNewSkill).toHaveBeenLastCalledWith("lite:skill-creator")
    expect(host.querySelector("textarea")).toBeNull()
    await act(async () =>
      root.render(<AgentSkillsPage initialSource={source} />)
    )
    const editor = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, source)
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click("Save")
    expect(piSkills).toHaveBeenLastCalledWith({ type: "save", source })
    expect(host.textContent).toContain("/brief")
    const filters = host.querySelectorAll<HTMLButtonElement>(
      ".skill-filters button"
    )
    await act(async () => filters[2].click())
    expect(host.textContent).not.toContain("/brief")
    await click("Clear")
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(search, "SUMM brief")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelectorAll(".skill-row")).toHaveLength(1)
    expect(host.querySelector(".skill-row")?.textContent).toContain("/brief")
    await act(async () =>
      host.querySelector<HTMLButtonElement>("button.skill-summary")!.click()
    )
    expect(
      host.querySelector("button.skill-summary")?.getAttribute("aria-expanded")
    ).toBe("true")
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="/brief"]')!.click()
    )
    expect(piSkills).toHaveBeenLastCalledWith({
      type: "toggle",
      name: "brief",
      enabled: false,
    })
    await click("Edit")
    expect(host.querySelector("textarea")?.value).toBe(source)
    await click("Remove")
    expect(skills).toHaveLength(2)
    await click("Remove")
    expect(host.textContent).not.toContain("/brief")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("toggles Agent independently of Terminal without a sidebar shortcut", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const updatePreferences = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", { updatePreferences })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    for (const agent of [true, false]) {
      await act(async () =>
        root.render(
          <AgentPluginDetails
            agentFirst={false}
            plugins={{ agent, terminal: true }}
          />
        )
      )
      const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
      expect(toggle.getAttribute("aria-checked")).toBe(String(agent))
      const first = host.querySelector<HTMLButtonElement>(
        '[aria-label="Agent first"]'
      )
      expect(!!first).toBe(agent)
      const background = host.querySelector<HTMLSelectElement>(
        '[aria-label="Run in background"]'
      )
      expect(!!background).toBe(agent)
      if (background) {
        expect(background.value).toBe("tasks")
        await act(async () => {
          background.value = "always"
          background.dispatchEvent(new Event("change", { bubbles: true }))
        })
        expect(updatePreferences).toHaveBeenLastCalledWith({
          agentBackground: "always",
        })
      }
      if (first) {
        expect(first.getAttribute("aria-checked")).toBe("false")
        await act(async () => first.click())
        expect(updatePreferences).toHaveBeenLastCalledWith({ agentFirst: true })
      }
      expect(host.querySelector("kbd")).toBeNull()
      await act(async () => toggle.click())
      expect(updatePreferences).toHaveBeenLastCalledWith({
        builtInPlugins: { agent: !agent, terminal: true },
      })
    }
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
