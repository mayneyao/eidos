# Headless Pite benchmark

Run from the repository root after `pnpm install`. Build with
`pnpm build:eidos-lite:dev` before the first run and after Runtime changes.
The runner loads Agent source and the compiled Runtime worker. Electron runs
in Node mode. The desktop window, Vite and an existing Space are unnecessary.

## Offline checks

```sh
pnpm bench:agent --list
pnpm bench:agent --dry --suite full
```

Dry runs create and validate a temporary Space per task, including record
references and expected row widths. They skip the model and tool loop.
The live suite has a separate Vitest configuration and is excluded from
ordinary tests.

## Live runs

Configure `opencode-go/deepseek-v4.1-flash` using the Pi credentials available
under `~/.pi/agent`. The runner requests low thinking when supported.
Live runs send synthetic prompts and tool results to the provider and use
your quota. No substitute model is selected.

```sh
pnpm bench:agent
pnpm bench:agent --suite full
pnpm bench:agent --case table-update,table-insert --repeat 3
pnpm bench:agent --category bulk
```

The default suite has 12 tasks. Each run is serial,
with one to five repetitions. A task gets 90 seconds (180 for plugins).
The runner requests cancellation after 12 tool starts. A cancellation may
take time to settle. Use a small case selection to limit live usage.

Each case uses an independent Space, profile and conversation. Multiple
prompts in a case share that conversation. The runner uses PiAgent, the Lite
file and table handlers, the SQLite Runtime and plugin compilation. A child
process bridges the Electron utility transport. Lossy approvals are denied.
One recovery case injects a temporary read error. Tests cover read and write
access, excluding Full access, desktop rendering, plugin installation and
live image generation.

## Diagnose and repeat

Set BASE to the directory printed by a live run. The default location is
`~/.cache/eidos-lite/agent-bench/<timestamp>`. Use `--out` with a new directory
to choose another location.

```sh
pnpm bench:agent --report "$BASE"
pnpm bench:agent --dry --issues "$BASE"
pnpm bench:agent --failed "$BASE" --compare "$BASE"
pnpm bench:agent --issues "$BASE" --compare "$BASE" --repeat 3
```

Report generation is offline. It reapplies current deterministic checks to
the recorded answers, traces and expected states, flags changed verdicts,
and retains the original plugin verdict. Raw results remain untouched.
Regenerate the baseline report after editing the grader.

Both retry selectors run fresh cases, including
missing cases. The issues selector also includes recovered tool failures
except the injected read error. Repetitions of the same case are deduplicated
when selecting cases. Comparison matches IDs and displays prior pass counts,
median latency and median calls. Keep inputs and test conditions comparable.
Live runs exit unsuccessfully for a failed case or incomplete run. Vitest
alone reports whether the harness ran.

Open the standalone `index.html` and select a run in the outcome strip to
inspect tool calls and state differences. Switch the ranking between latency,
calls, tokens and longest silence. It uses per-task medians across repeats.
Vertical ticks mark the baseline. Tool bars distinguish injected failures
from unexpected errors. Use `summary.json` for automation. Inspect `plan.json`
and `sources.txt` for case selection, revision and source hashes. The raw
session JSONL and traces may contain sensitive model output. Keep them local.

State checks compare visible files, the first table's fields, types, views,
record IDs and values. Saved updates outside the target rows fail even if
corrected later. Answer checks use case-specific rules on the final reply.
Plugin checks inspect compiled artifacts without rendering them. Review
unexpected failures for grading mistakes before changing Agent behavior.
A repeated call can be verification after a write. Silent time measures gaps
between worker events. Cost is an estimate when supplied by the model catalog.

## Review a repair cycle

Save a `review.json` in the final report directory. Use a new directory for
a retrospective when the original report should remain untouched. Run
`pnpm bench:agent --review "$FINAL"` to render `review.html` offline.
The renderer reads each run's summary and failed tool calls. It links back
to the task details and flags unexpected failures without an analysis.
Keep the local run directories in place for the links to work.

Run paths resolve from the manifest directory. List runs in order. Use
recorded case IDs in each finding. The narrative is supplied by the
investigator. Review it against the underlying evidence.

```json
{
  "title": "Batch update review",
  "summary": "Model, scope, overall result and whether code changed",
  "runs": [
    { "dir": "../before", "label": "Before" },
    { "dir": ".", "label": "After" }
  ],
  "findings": [
    {
      "ids": ["table-update"],
      "title": "Row updates used the schema parameter",
      "problem": "Observed behavior and expected behavior",
      "cause": "Evidence and confidence in the diagnosis",
      "change": "What changed and why, or why no edit was made",
      "files": ["src/shared/agent/pi-eidos.ts"],
      "verdict": "Observed effect, scope and remaining uncertainty"
    }
  ],
  "remaining": "Open issues, missing coverage and baseline decision"
}
```

For a clean run with no findings use an empty array, explain the decision
in the summary and note any coverage gaps in `remaining`.
