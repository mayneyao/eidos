import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it, vi } from "vitest"
import { cases } from "./cases"
import { DEFAULT_BENCH_MODEL, evaluateSpaceBenchCase } from "./pite-bench"

const out = process.env.EIDOS_BENCH_OUT!
const selection = process.env.EIDOS_BENCH_CASES?.split(",") ?? []
const dry = process.env.EIDOS_BENCH_DRY === "1"
const model = process.env.EIDOS_BENCH_MODEL ?? DEFAULT_BENCH_MODEL

for (const c of cases.filter((c) => selection.includes(c.id))) {
  it(
    c.id,
    async () => {
      const dir = join(out, c.id)
      const home = await mkdtemp(join(tmpdir(), "pite-bench-"))
      await mkdir(dir, { recursive: true })
      vi.stubEnv("PI_OFFLINE", "1")
      vi.stubEnv("PI_CODING_AGENT_DIR", join(home, "agent"))
      try {
        const result = await evaluateSpaceBenchCase(c, {
          home,
          dir,
          dry,
          model,
        })
        await writeFile(
          join(dir, "result.json"),
          JSON.stringify(result, null, 2)
        )
        if ("pass" in result) {
          console.log(c.id, result.pass, result.ms, result.tools, result.failed)
        }
      } finally {
        vi.unstubAllEnvs()
        await rm(home, { recursive: true, force: true })
      }
    },
    210000
  )
}
