# Agent cache benchmark

Build Eidos Lite with `pnpm build:eidos-lite:dev` from the repository root. Set
`EIDOS_LITE_DEV_USER_DATA` to a configured dev profile. From the repository root run

```sh
node apps/eidos-lite-desktop/scripts/agent-cache-benchmark.mjs --list
node apps/eidos-lite-desktop/scripts/agent-cache-benchmark.mjs opencode-go/deepseek-v4.1-flash
node apps/eidos-lite-desktop/scripts/agent-cache-benchmark.mjs openai-codex/gpt-6.3-astra
```

Each model run uses real provider quota. A temporary Space and session use a
synthetic numbered-record tool. The harness requests low thinking when available.
Only compare runs with `valid: true` (one initial request, 20 serial tool
continuations and one follow-up). First text latency measures visible text,
which this task requests only after tool execution. The final JSON includes
individual samples. Each rate is the sum of cache reads divided by the sum of
uncached input, cache reads and writes, excluding output.

## Cross-session first requests

Append `--first` to either model command above. Run it twice per model for
the sample size below. Each invocation uses 12 separate read-only sessions
in one temporary Space with no plugin tools. Each prompt asks for a different
two-digit number. The harness alternates default and stable-key requests
in three ABBA blocks. Each stable group uses a fresh random key for that run.

The experiment changes only the request body's `prompt_cache_key` field.
The default group leaves the SDK payload intact. Codex supplies a session key
by default and OpenCode Go omits the field for the tested model. Requests
keep their own conversation IDs, transport state and provider headers. The
harness checks that tool declarations, instructions and messages before
the user input stay identical within a run. It compares the SDK payload
before transmission, so this cannot tell whether an upstream gateway honors
the field, changes the prefix or routes requests to a shared cache.

### 2026-12-14 first-request results

Two interleaved runs per model, excluding preliminary sequential probes.
Hits count requests with positive cache reads. Median elapsed time covers the
whole send operation through completion.

| Model               | Group   | Hits | Token hit rate | Uncached input | Median ms |
| ------------------- | ------- | ---: | -------------: | -------------: | --------: |
| DeepSeek V4.1 Flash | Default | 2/12 |         16.57% |         29,656 |     2,529 |
| DeepSeek V4.1 Flash | Stable  | 1/12 |          8.28% |         32,600 |   2,445.5 |
| GPT-6.3 Astra       | Default | 0/12 |             0% |         23,088 |     3,322 |
| GPT-6.3 Astra       | Stable  | 1/12 |          7.76% |         21,296 |   3,182.5 |

Both groups had two hits in 24 requests. Differences of one hit per model are
inconclusive. Keep SDK defaults pending stronger evidence.

## 2026-12-14 tool-loop sample

| Provider / model                  | First | After tools | Follow-up |    All |   Read | Uncached incl. writes |
| --------------------------------- | ----: | ----------: | --------: | -----: | -----: | --------------------: |
| OpenCode Go / DeepSeek V4.1 Flash |    0% |      96.52% |    98.57% | 93.06% | 77,312 |                 5,766 |
| OpenAI Codex / GPT-6.3 Astra      |    0% |      87.15% |    93.93% | 84.34% | 46,720 |                 8,673 |

One run per provider. Qwen4-35B-A3B refused the connection at 127.0.0.1:11434.
Provider tokenization and prompt formatting can differ. A new session does
not force a cold server cache. These measurements cannot establish provider
rankings, price savings or a cache eviction cause.
