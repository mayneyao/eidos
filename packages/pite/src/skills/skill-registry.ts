import { randomUUID } from "node:crypto"
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import { parseDocument } from "yaml"
import type { SkillChange, SkillInfo, TurnSkills } from "../protocol/schema"
import {
  builtinCommand,
  builtinCommands,
  builtins,
  canonicalSkill,
  SKILL_LIMIT_BYTES,
  skillCommand,
} from "./skill-references"

const validName = /^[a-z0-9]+(-[a-z0-9]+)*$/

export interface SkillScope {
  space?: { id: string; root?: string; readOnly: boolean; skills?: SkillInfo[] }
}

export function parseSkill(source: string): {
  name: string
  description: string
  body: string
} {
  if (
    typeof source !== "string" ||
    Buffer.byteLength(source) > SKILL_LIMIT_BYTES
  ) {
    throw new Error("SKILL.md must be at most 64 KB")
  }
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]+)$/.exec(
    source.replace(/\r\n?/g, "\n").trim()
  )
  if (!match) {
    throw new Error("Expected YAML frontmatter and Markdown instructions")
  }
  const doc = parseDocument(match[1]!)
  if (doc.errors.length) throw new Error(doc.errors[0]!.message)
  const name: unknown = doc.get("name")
  const description: unknown = doc.get("description")
  if (typeof name !== "string" || name.length > 64 || !validName.test(name)) {
    throw new Error(
      "Choose an unused name with lowercase letters, numbers and hyphens"
    )
  }
  if (
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 1024
  ) {
    throw new Error("Expected a description of 1–1024 characters")
  }
  const body = match[2]!.trim()
  if (!body || /<\/skill[\s>]/i.test(body)) {
    throw new Error("Expected Markdown instructions without skill tags")
  }
  return { name, description: description.trim(), body }
}

async function atomicWrite(file: string, content: string, mode = 0o600) {
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, content, { mode, flag: "wx" })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

async function scopedSkillsRoot(baseRoot: string, create = false) {
  let root = baseRoot
  for (const part of [".agents", "skills"]) {
    root = join(root, part)
    if (create) {
      await mkdir(root).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e
      })
    }
    const info = await lstat(root).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e
      return undefined
    })
    if (!info && !create) return undefined
    if (!info?.isDirectory()) {
      throw new Error("Expected a real skills directory")
    }
  }
  return root
}

export class SkillRegistry {
  private pending: Promise<void> = Promise.resolve()

  constructor(
    private readonly prefsFile: string,
    private readonly root: string,
    private readonly removeFile: (file: string) => Promise<void> = (f) =>
      rm(f, { force: true }),
    private readonly sharedRoot?: string
  ) {}

  private async preferences(): Promise<SkillInfo[]> {
    try {
      const data: SkillInfo[] = JSON.parse(
        await readFile(this.prefsFile, "utf8")
      )
      if (!Array.isArray(data)) throw new Error("Invalid skill library")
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

  private async directory(
    root: string,
    prefs: SkillInfo[],
    prefix?: { spaceId?: string },
    needed?: Set<string>
  ): Promise<SkillInfo[]> {
    const isGlobal = !prefix?.spaceId
    const items: SkillInfo[] = isGlobal
      ? builtinCommands.map((name) => ({
          name,
          description: "",
          enabled:
            prefs.find((p) => !p.folder && p.name === name)?.enabled ?? true,
        }))
      : []
    if (
      needed &&
      isGlobal &&
      ![...needed].some((name) => validName.test(name))
    ) {
      return items
    }
    const entries = await readdir(root, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (
          needed ||
          ["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(error.code ?? "")
        ) {
          return []
        }
        throw error
      }
    )
    const ns = prefix?.spaceId ? "space:" : ""
    const folders = entries
      .filter(
        (e) =>
          (e.isDirectory() || e.isSymbolicLink()) &&
          (!needed || needed.has(ns + e.name)) &&
          validName.test(e.name) &&
          e.name.length <= 64
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of folders) {
      const folder = entry.name
      const filePath = join(root, folder, "SKILL.md")
      const name = ns + folder
      try {
        if (!isGlobal && entry.isSymbolicLink()) {
          throw new Error("Linked scoped skills are not supported")
        }
        const info = await (isGlobal ? stat(filePath) : lstat(filePath))
        if (!isGlobal && (info.isSymbolicLink() || info.nlink > 1)) {
          throw new Error("Linked scoped skills are not supported")
        }
        if (!info.isFile()) continue
        if (info.size > SKILL_LIMIT_BYTES) {
          throw new Error("SKILL.md exceeds 64 KB")
        }
        const source = await readFile(filePath, "utf8")
        const parsed = parseSkill(source)
        if (parsed.name !== folder) {
          throw new Error("Skill name must match its folder")
        }
        const linked =
          entry.isSymbolicLink() || (await lstat(filePath)).isSymbolicLink()
        items.push({
          spaceId: prefix?.spaceId,
          name,
          folder,
          linked,
          source,
          description: parsed.description,
          enabled: prefs.find((p) => p.folder === folder)?.enabled ?? true,
        })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === "ENOENT" || code === "ENOTDIR") continue
        items.push({
          spaceId: prefix?.spaceId,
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

  private async discover(
    prefs: SkillInfo[],
    scope?: SkillScope,
    needed?: Set<string>
  ): Promise<SkillInfo[]> {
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
      for (const item of shared) {
        if (item.folder && !taken.has(item.name)) {
          items.push({ ...item, shared: true, linked: true })
        }
      }
    }
    if (
      scope?.space &&
      (!needed || [...needed].some((name) => name.startsWith("space:")))
    ) {
      if (scope.space.skills) {
        items.push(...scope.space.skills)
      } else if (scope.space.root) {
        const spaceDir = await scopedSkillsRoot(scope.space.root).catch(
          () => undefined
        )
        if (
          spaceDir &&
          spaceDir !== this.root &&
          spaceDir !== this.sharedRoot
        ) {
          items.push(
            ...(await this.directory(
              spaceDir,
              prefs.filter((p) => p.spaceId === scope.space!.id),
              { spaceId: scope.space.id },
              needed
            ))
          )
        }
      }
    }
    return items
  }

  list(change?: SkillChange, scope?: SkillScope): Promise<SkillInfo[]> {
    const task = this.pending.then(async () => {
      let prefs = await this.preferences()
      const items = await this.discover(prefs, scope)
      if (!change) return items
      const local = change.spaceId !== undefined
      if (local && (!scope?.space || change.spaceId !== scope.space.id)) {
        throw new Error("Space changed")
      }
      if (local && scope?.space?.readOnly && change.type !== "toggle") {
        throw new Error("Space is read-only")
      }
      const key =
        change.type === "save" ? change.original : canonicalSkill(change.name)
      const item = items.find((s) => s.name === key)
      if (item && item.spaceId !== change.spaceId) {
        throw new Error("Skill scope changed")
      }
      if (item?.invalid) throw new Error("Invalid skill")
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
        if ((key !== undefined && !item?.source) || item?.linked) {
          throw new Error("Skill is read-only")
        }
        const parsed =
          change.type === "save" ? parseSkill(change.source) : undefined
        const root =
          local && scope?.space?.root
            ? await scopedSkillsRoot(scope.space.root, change.type === "save")
            : this.root
        if (!root) throw new Error("Skills directory unavailable")
        if (change.type === "save") {
          const { name } = parsed!
          if (item?.folder) {
            if (name !== item.folder) {
              throw new Error("Skill name must match its folder")
            }
            const file = join(root, name, "SKILL.md")
            await atomicWrite(
              file,
              change.source,
              (await stat(file)).mode & 0o777
            )
            return this.discover(prefs, scope)
          }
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
          if (!item) return this.discover(prefs, scope)
          forget()
        } else {
          if (!item?.source) throw new Error("Unknown skill")
          if (item.folder) {
            const dir = join(root, item.folder)
            await this.removeFile(join(dir, "SKILL.md"))
            await rmdir(dir).catch(() => {})
          }
          forget()
        }
      } else {
        throw new Error("Invalid skill change")
      }
      await mkdir(dirname(this.prefsFile), { recursive: true, mode: 0o700 })
      await atomicWrite(this.prefsFile, JSON.stringify(prefs))
      return this.discover(prefs, scope)
    })
    this.pending = task.then(
      () => {},
      () => {}
    )
    return task
  }

  async forTurn(
    text: string,
    scope?: SkillScope,
    active?: string
  ): Promise<TurnSkills> {
    const name = canonicalSkill(skillCommand.exec(text)?.[1] ?? "")
    const needed = new Set<string>()
    if (active) needed.add(canonicalSkill(active))
    if (name) needed.add(name)
    await this.pending
    const prefs = await this.preferences().catch(() => null)
    if (!prefs) return { enabled: [] }
    const items = (await this.discover(prefs, scope, needed)).filter(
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
