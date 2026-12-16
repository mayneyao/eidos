import { dirname, join } from "node:path"
import {
  lstat,
  stat,
  mkdir,
  readdir,
  rmdir,
  readFile,
  writeFile,
  rename,
  rm,
} from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { parseDocument } from "yaml"
import {
  builtins,
  builtinCommand,
  builtinCommands,
  canonicalSkill,
  skillLimit,
  type SkillChange,
  type SkillInfo,
  type TurnSkills,
} from "../../shared/agent/agent-skills"
import { skillCommand } from "../../shared/agent/pi"

const validName = /^[a-z0-9]+(-[a-z0-9]+)*$/
export type SkillSpace = { id: string; root: string; readOnly: boolean }

// Never follow a repository-controlled link to the user's global library.
async function spaceSkillsRoot(space: SkillSpace, create = false) {
  let root = space.root
  for (const part of [".agents", "skills"]) {
    root = join(root, part)
    if (create)
      await mkdir(root).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e
      })
    const info = await lstat(root).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e
    })
    if (!info && !create) return undefined
    if (!info?.isDirectory())
      throw Error("Expected a real Space skills directory")
  }
  return root
}
function parseSkill(source: string) {
  if (typeof source !== "string" || Buffer.byteLength(source) > skillLimit)
    throw Error("SKILL.md must be at most 64 KB")
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]+)$/.exec(
    source.replace(/\r\n?/g, "\n").trim()
  )
  if (!match) throw Error("Expected YAML frontmatter and Markdown instructions")
  const doc = parseDocument(match[1])
  if (doc.errors.length) throw Error(doc.errors[0].message)
  const name: unknown = doc.get("name")
  const description: unknown = doc.get("description")
  if (typeof name !== "string" || name.length > 64 || !validName.test(name))
    throw Error(
      "Choose an unused name with lowercase letters, numbers and hyphens"
    )
  if (
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 1024
  )
    throw Error("Expected a description of 1–1024 characters")
  const body = match[2].trim()
  if (!body || /<\/skill[\s>]/i.test(body))
    throw Error("Expected Markdown instructions without skill tags")
  return { name, description: description.trim(), body }
}

async function atomicWrite(file: string, content: string, mode = 0o600) {
  const temp = file + "." + randomUUID()
  try {
    await writeFile(temp, content, { mode, flag: "wx" })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
}

export class AgentSkills {
  private pending: Promise<void> = Promise.resolve()
  constructor(
    private file: string,
    private root: string,
    private trash: (file: string) => Promise<void>,
    private sharedRoot?: string
  ) {}

  // The private file stores Lite preferences and pre-existing local skills only.
  private async preferences(): Promise<SkillInfo[]> {
    try {
      const data: SkillInfo[] = JSON.parse(await readFile(this.file, "utf8"))
      if (!Array.isArray(data)) throw Error("Invalid skill library")
      // Old built-in preferences had no folder or source. Global entries
      // always use their actual folder, even if an earlier UI aliased them.
      return data.map((item) => ({
        ...item,
        name: item.spaceId
          ? "space:" + item.folder
          : (item.folder ??
            (!item.source && builtins.includes(item.name)
              ? builtinCommand(item.name)
              : item.source
                ? item.name
                : canonicalSkill(item.name))),
      }))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      return []
    }
  }

  private async discover(
    prefs: SkillInfo[],
    space?: SkillSpace,
    needed?: Set<string>
  ) {
    const items = await this.directory(
      this.root,
      prefs.filter((p) => !p.spaceId),
      undefined,
      needed
    )
    if (this.sharedRoot && this.sharedRoot !== this.root) {
      const taken = new Set(items.map((item) => item.name))
      const shared = await this.directory(
        this.sharedRoot,
        prefs.filter((p) => !p.spaceId),
        undefined,
        needed
      )
      for (const item of shared)
        if (item.folder && !taken.has(item.name))
          items.push({ ...item, shared: true, linked: true })
    }
    if (
      space &&
      (!needed || [...needed].some((name) => name.startsWith("space:")))
    ) {
      const root = await spaceSkillsRoot(space).catch(() => undefined)
      if (root && root !== this.root && root !== this.sharedRoot)
        items.push(
          ...(await this.directory(
            root,
            prefs.filter((p) => p.spaceId === space.id),
            space.id,
            needed
          ))
        )
    }
    return items
  }

  private async directory(
    root: string,
    prefs: SkillInfo[],
    spaceId?: string,
    needed?: Set<string>
  ) {
    const items: SkillInfo[] = spaceId
      ? []
      : builtinCommands.map((name) => ({
          name,
          description: "",
          enabled:
            prefs.find((p) => !p.folder && p.name === name)?.enabled ?? true,
        }))
    if (needed && !spaceId && ![...needed].some((name) => validName.test(name)))
      return items
    const entries = await readdir(root, { withFileTypes: true }).catch(
      (error) => {
        if (
          needed ||
          ["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(error.code)
        )
          return []
        throw error
      }
    )
    const folders = entries
      .filter(
        (e) =>
          (e.isDirectory() || e.isSymbolicLink()) &&
          (!needed || needed.has(spaceId ? "space:" + e.name : e.name)) &&
          validName.test(e.name) &&
          e.name.length <= 64
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    const names = new Set(folders.map((e) => e.name))
    for (const p of prefs)
      if (!p.folder && p.source && !names.has(p.name) && validName.test(p.name))
        items.push(p)
    for (const entry of folders) {
      const folder = entry.name
      const path = join(root, folder, "SKILL.md")
      const name = spaceId ? "space:" + folder : folder
      try {
        if (spaceId && entry.isSymbolicLink())
          throw Error("Linked Space skills are not supported")
        const info = await (spaceId ? lstat(path) : stat(path))
        if (spaceId && (info.isSymbolicLink() || info.nlink > 1))
          throw Error("Linked Space skills are not supported")
        if (!info.isFile()) continue
        if (info.size > skillLimit) throw Error("SKILL.md exceeds 64 KB")
        const source = await readFile(path, "utf8")
        const skill = parseSkill(source)
        if (skill.name !== folder)
          throw Error("Skill name must match its folder")
        const linked =
          entry.isSymbolicLink() || (await lstat(path)).isSymbolicLink()
        items.push({
          spaceId,
          name,
          folder,
          linked,
          source,
          description: skill.description,
          enabled: prefs.find((p) => p.folder === folder)?.enabled ?? true,
        })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === "ENOENT" || code === "ENOTDIR") continue
        items.push({
          spaceId,
          name,
          folder,
          invalid: true,
          enabled: false,
          description: code || String(error).slice(0, 160),
        })
      }
    }
    return items
  }

  list(change?: SkillChange, space?: SkillSpace): Promise<SkillInfo[]> {
    const task = this.pending.then(async () => {
      let prefs = await this.preferences()
      const items = await this.discover(prefs, space)
      if (!change) return items
      const local = change.spaceId !== undefined
      if (local && (!space || change.spaceId !== space.id))
        throw Error("Space changed")
      if (local && space?.readOnly && change.type !== "toggle")
        throw Error("Space is read-only")
      const key =
        change.type === "save" ? change.original : canonicalSkill(change.name)
      const item = items.find((s) => s.name === key)
      if (item && item.spaceId !== change.spaceId)
        throw Error("Skill scope changed")
      if (item?.invalid) throw Error("Invalid skill")
      const forget = () => {
        prefs = prefs.filter(
          (p) =>
            p.spaceId !== change.spaceId ||
            (item?.folder
              ? p.folder !== item.folder
              : p.folder || p.name !== key)
        )
      }
      if (
        change.type === "toggle" &&
        item &&
        typeof change.enabled === "boolean"
      ) {
        forget()
        prefs.push(
          item.folder
            ? {
                folder: item.folder,
                spaceId: item.spaceId,
                name: item.name,
                enabled: change.enabled,
                description: "",
              }
            : { ...item, enabled: change.enabled }
        )
      } else if (change.type === "save" || change.type === "remove") {
        if ((key !== undefined && !item?.source) || item?.linked)
          throw Error("Skill is read-only")
        if (item?.folder && change.previous !== item.source)
          throw Error("Skill changed. Reopen it before saving.")
        const parsed =
          change.type === "save" ? parseSkill(change.source) : undefined
        const root =
          local && space
            ? await spaceSkillsRoot(space, change.type === "save")
            : this.root
        if (
          !root ||
          (local && (root === this.root || root === this.sharedRoot))
        )
          throw Error("Space skills directory unavailable")
        if (change.type === "save") {
          const { name } = parsed!
          if (item?.folder) {
            if (name !== item.folder)
              throw Error("Skill name must match its folder")
            const file = join(root, name, "SKILL.md")
            await atomicWrite(
              file,
              change.source,
              (await stat(file)).mode & 0o777
            )
            return this.discover(prefs, space)
          }
          if (
            items.some(
              (s) =>
                s.spaceId === change.spaceId &&
                s !== item &&
                (s.name === name || s.folder === name)
            )
          )
            throw Error("Skill already exists: /" + name)
          if (!local) await mkdir(root, { recursive: true })
          const dir = join(root, name)
          await mkdir(dir)
          try {
            await writeFile(join(dir, "SKILL.md"), change.source, {
              flag: "wx",
              mode: 0o600,
            })
          } catch (error) {
            await rmdir(dir).catch(() => {})
            throw error
          }
          if (!item) return this.discover(prefs, space)
          forget()
          if (!item.enabled)
            prefs.push({ name, folder: name, description: "", enabled: false })
        } else {
          if (!item?.source) throw Error("Unknown skill")
          if (item.folder) {
            const dir = join(root, item.folder)
            await this.trash(join(dir, "SKILL.md"))
            // Never delete sibling scripts, examples or other user data.
            await rmdir(dir).catch(() => {})
          }
          forget()
        }
      } else throw Error("Invalid skill change")
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
      await atomicWrite(this.file, JSON.stringify(prefs))
      return this.discover(prefs, space)
    })
    this.pending = task.then(
      () => {},
      () => {}
    )
    return task
  }
  async forTurn(
    text: string,
    space?: SkillSpace,
    active?: string
  ): Promise<TurnSkills> {
    // A running skill can be disabled between turns. Resolve just that skill
    // and the explicit command, keeping ordinary prompts off the library scan.
    const name = canonicalSkill(skillCommand.exec(text)?.[1] ?? "")
    const needed = new Set<string>()
    if (active) needed.add(canonicalSkill(active))
    if (name) needed.add(name)
    await this.pending
    // Do not silently re-enable disabled skills when preferences are corrupt.
    // Management still surfaces the error instead of overwriting the file.
    const prefs = await this.preferences().catch(() => null)
    if (!prefs) return { enabled: [] }
    const items = (await this.discover(prefs, space, needed)).filter(
      (s) => s.enabled
    )
    const skill = items.find((s) => s.name === name)
    return {
      enabled: items.map((s) => s.name),
      folder: skill?.folder,
      shared: skill?.shared,
      body: skill?.source ? parseSkill(skill.source).body : undefined,
    }
  }
}
