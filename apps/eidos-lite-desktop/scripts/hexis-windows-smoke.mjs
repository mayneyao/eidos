import { DatabaseSync } from "node:sqlite"
import assert from "node:assert/strict"
import fs from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawn } from "node:child_process"
import { once } from "node:events"

assert.equal(process.platform, "win32")
const root = fs.mkdtempSync(path.join(tmpdir(), "lite-ntfs-"))
const ns = "space.eidos.meta"
const db = new DatabaseSync(":memory:", { allowExtension: true })
const ads = (file) => file + ":" + ns
const original = '{"rating":3,"keep":true}'
function fixture(name, data = original) {
  const file = path.join(root, name + ".txt")
  fs.writeFileSync(file, "content")
  fs.writeFileSync(ads(file), data)
  return file
}
const read = (file) =>
  JSON.parse(db.prepare("SELECT fs_meta_read(?,?) AS data").get(file, ns).data)
const patch = (file, set) =>
  db
    .prepare("SELECT fs_meta_patch(?,?,?,'[]')")
    .get(file, ns, JSON.stringify(set))
const stream = (file) => fs.readFileSync(ads(file), "utf8")
try {
  db.loadExtension(
    fileURLToPath(new URL("../resources/vtab/fs_meta.dll", import.meta.url))
  )
  db.enableLoadExtension(false)
  const file = fixture("note")
  fs.writeFileSync(file + ":space.eidos.other", "sibling")
  assert.deepEqual(read(file), JSON.parse(original))
  assert.equal(stream(file), original)
  assert.throws(() => patch(file, { large: "a".repeat(70000) }))
  assert.equal(stream(file), original)
  patch(file, { rating: 4 })
  assert.deepEqual(read(file), { rating: 4, keep: true })
  assert.equal(fs.existsSync(ads(file)), false)
  assert.equal(fs.readFileSync(file + ":space.eidos.other", "utf8"), "sibling")
  assert.equal(fs.readFileSync(file, "utf8"), "content")
  console.log(
    "PASS read-only, oversized edit, patch, sibling stream, ADS-only downgrade cannot see EA"
  )
  fs.writeFileSync(ads(file), original)
  assert.throws(() => patch(file, { rating: 1 }))
  assert.equal(stream(file), original)
  assert.equal(read(file).rating, 4)
  for (const [name, raw] of [
    ["bad", "{"],
    ["big", JSON.stringify({ v: "a".repeat(70000) })],
  ]) {
    const other = fixture(name, raw)
    assert.throws(() => patch(other, { rating: 1 }))
    assert.equal(stream(other), raw)
  }
  console.log(
    "PASS conflicting copies, invalid JSON, oversized legacy envelope"
  )
  const edit = fixture("edit"),
    clear = fixture("clear"),
    rollback = fixture("rollback")
  db.exec(
    `CREATE VIRTUAL TABLE files USING fs_meta(root='${root.replaceAll("'", "''")}', namespace='${ns}', fields='rating INTEGER')`
  )
  const update = (name) =>
    db.exec(`UPDATE files SET rating=5 WHERE _id='${name}.txt'`)
  update("edit")
  assert.deepEqual(read(edit), { rating: 5, keep: true })
  assert.equal(fs.existsSync(ads(edit)), false)
  db.exec("DELETE FROM files WHERE _id='clear.txt'")
  assert.deepEqual(read(clear), {})
  assert.equal(fs.existsSync(ads(clear)), false)
  assert.equal(fs.readFileSync(clear, "utf8"), "content")
  db.exec("BEGIN")
  update("rollback")
  assert.equal(read(rollback).rating, 5)
  assert.throws(() => update("note"), /EA and ADS differ/)
  db.exec("ROLLBACK")
  assert.deepEqual(read(rollback), JSON.parse(original))
  assert.equal(stream(file), original)
  assert.equal(read(file).rating, 4)
  console.log(
    "PASS SQL UPDATE, DELETE, multi-file rollback and conflict diagnostics"
  )
  const crowded = fixture(
    "crowded",
    JSON.stringify({ keep: "v".repeat(34000) })
  )
  const crowdedStream = stream(crowded)
  db.prepare("SELECT fs_meta_patch(?,?,?,'[]')").get(
    crowded,
    "space.eidos.other",
    JSON.stringify({ sibling: "s".repeat(34000) })
  )
  assert.throws(() => patch(crowded, { rating: 2 }))
  assert.equal(stream(crowded), crowdedStream)
  assert.equal(read(crowded).keep.length, 34000)
  console.log("PASS shared NTFS EA capacity exhaustion")
  const locked = fixture("locked")
  const child = spawn(
    "pwsh.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      '$ErrorActionPreference="Stop"; $f=[System.IO.File]::Open($env:TEST_STREAM,"Open","Read","None"); [Console]::WriteLine("locked"); [Console]::ReadLine() | Out-Null; $f.Dispose()',
    ],
    {
      env: { ...process.env, TEST_STREAM: ads(locked) },
      stdio: ["pipe", "pipe", "inherit"],
    }
  )
  const done = once(child, "exit")
  try {
    const ready = await Promise.race([once(child.stdout, "data"), done])
    assert.equal(String(ready[0]).trim(), "locked")
    assert.throws(() => patch(locked, { rating: 1 }))
  } finally {
    child.stdin.end("\n")
    await done
  }
  assert.equal(stream(locked), original)
  console.log("PASS locked ADS")
} finally {
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
}
