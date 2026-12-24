# Eidos Lite release

Use this runbook for `apps/eidos-lite-desktop` and `lite-v*` tags. Apply the
shared [release-notes policy](release-notes-policy.md). Route the release
first (see SKILL.md): **patch** (fixes only), **standard** (Lite features),
or **coordinated** (shared dependencies or contracts). The route sets breadth, never whether
safety, compatibility, or proof gates apply.

If this release changes plugin API behavior, also complete
[plugin-api-release.md](plugin-api-release.md): adapt and verify registry
plugins and templates **before the release PR**, and include their publication
in the coordinated plan within the authorized release scope.

## Establish the contract

- `apps/eidos-lite-desktop/package.json` owns the committed base version.
  Tags: `lite-v<base>` (stable) or `lite-v<base>-<alpha|beta|rc>.<number>`.
- The tag triggers `.github/workflows/build-and-release-eidos-lite.yml`.
- `RELEASE_NOTES.md` (English, the GitHub Release body) and
  `RELEASE_NOTES.zh-CN.md` are single-version manifests bundled offline for
  What's New; prepare and commit both together. The app's Chinese/English
  switch is document-local and must not change language preferences.
- GitHub-generated monorepo notes and post-publication body repair are
  forbidden; the workflow audits the manifest and uses it at Release creation.
- The workflow builds macOS arm64/x64, Windows x64, and Linux arm64/x64
  AppImage plus Debian packages. `apps/download` routes stable/beta updater
  metadata independently per platform/architecture.
- Lite packaging builds the current `apps/cli` workspace per platform and
  bundles `eidos` as its Publish engine (no standalone CLI Release download).
  CLI Publish/Collect/Runtime changes may therefore require a Lite release;
  unrelated CLI commands and docs do not.
- A bundled Graft update changes the Lite dependency and lockfile only; it
  does not modify or publish a sibling Graft repository.

## Targeted reading by gate

Read root and applicable nested `AGENTS.md` first, then only the exact
sections below in `apps/eidos-lite-desktop/docs/`. Unlisted sections are read on
demand when a gate routes there.

| Gate | Read (exact sections) |
| --- | --- |
| Every release | `RELEASE-RUNBOOK.md` → `## Version and channel contract`; `OPERATIONS.md` → `## Verification ladder` (environment/preset rows only) |
| Version/tag/publication | RUNBOOK `## Release automation prerequisites` (signing, feed, PR/tag contract) |
| Install/upgrade/rollback evidence | RUNBOOK `## Invariants`, `## Pre-install and pre-upgrade gate`, `## Install and upgrade`, `## Rollback` |
| Staging vs production build | OPERATIONS `## Environment selection` |
| Graft/SDK change | OPERATIONS `## Stable Graft supply chain`, `### Merge SDK compatibility verification` (last subsection); RUNBOOK supply-chain paragraphs in prerequisites |
| QuickJS/Serve UI manifest change | Root `AGENTS.md` QuickJS/Serve paragraph + the build commands below |
| Failure during publication | OPERATIONS `## Failure and recovery runbook` (matching subsection only), RUNBOOK `## Diagnostics and support handoff` |
| Public-release blockers | RUNBOOK `## Public-release blockers` |

## Prepare before the PR (parallel, exact SHA)

Use a release PR for every Lite version. Set `previous_tag` to the verified
published Lite baseline. From the repository root run this on the candidate,
then repeat on the final committed PR head after version and lockfile edits:

```bash
scripts=.codex/skills/eidos-release/scripts
node "$scripts/release-preflight.mjs" --from "$previous_tag" --to HEAD
```

Inspect the exit code, `summary`, `findings`, `riskTriggers` and
`suggestedChecksNotRun`. Save large JSON outside the checkout. The script
reads Git objects only. It cannot see pending edits, confirm a public
baseline, or approve a release. Resolve blockers before the PR. Verify
conditional scope against the diff, especially lockfiles and unclassified
paths. Suggested commands identify coverage to obtain, never a blanket
local test list or authorization to publish another product.

Run independent work concurrently. Serialize shared outputs and builds.

| Trigger | Before opening the PR |
| --- | --- |
| File / SDK | Check cohort versions and dependencies. Run affected tests from the File publisher, including the QuickJS bridge below. Inspect package contents early. Keep the real [File plan and tarball review](eidos-file-packages-release.md) on the pushed revision. |
| QuickJS / Serve UI inputs | Compare both committed manifests. If stale, regenerate the affected outputs with the root AGENTS commands and commit the results. File sources and lockfile edits can affect both. |
| Plugin contract | Follow [plugin compatibility](plugin-api-release.md) for every registry entry, template and candidate host. Record unaffected entries. Leave registry-dependent tests pending until their prerequisites exist. Never replace the real plan or publish job with a local check. |
| User-visible work | In the existing SwarmX thread, collect completed task IDs, feedback, observable changes, limitations and evidence. Exclude dropped, deferred, hidden and reverted work. If no board exists use the scoped diff and available feedback. No separate ledger. |
| Every change | Run focused tests for the affected behavior. Verify notes and media in parallel with unrelated tests. |

For QuickJS run `pnpm --filter @eidos.space/eidos-file test src/quickjs/bridge.test.ts`
early. Verify the conformance test actually executed on a supported Node
runtime. A skip or an unrecognized static check list needs follow-up.
After changing the assertion or runtime, recheck both manifests.

Record SHA, OS/architecture, preset and dependency state with evidence.
On SHA changes, identify stale inputs and repeat affected checks. Reuse
unchanged local evidence with its original provenance. Always check CI on
the new head and run the official publisher on the exact intended commit.

## Prepare and validate

Require a clean worktree for version preparation (unrelated user changes
stay untouched). Update the exact base version in
`apps/eidos-lite-desktop/package.json`, refresh `pnpm-lock.yaml`, rewrite
both note languages, pin published dependencies, and commit the preparation coherently in the PR.

Run focused tests locally and rely on Desktop Gates (PR CI) for the full
functional matrix. Do not manually repeat the same full suite or build signed
candidates per CI-only iteration; signed candidates investigate a concrete
package issue only. CI-only or documentation edits do not invalidate
unchanged runtime acceptance; the tagged publisher still verifies the final
distributed package.

Record one local performance observation on the PR. There is no separate
performance workflow to wait for. Functional, signing, security, installation
and upgrade checks remain mandatory.

| Evidence | Source |
| --- | --- |
| Clean install, typecheck, full Lite tests, packaged smoke and platform coverage | Matching PR checks where covered. Investigate missing coverage explicitly. |
| Focused regressions, bilingual app preview, `git diff --check` | Candidate checkout. Reuse an unchanged result with matching inputs. |
| Production builds, signing, real upgrade and rollback, router tests and deployed assets | Exact tag workflow and public proof below. Check compatibility earlier if upgrades changed. |

When Graft changes, update the root and all five native package pins,
`GRAFT_SDK_VERSION` and `GRAFT_LOCAL_MERGE_SDK_VERSION` in
`src/main/graft/graft-client.ts`, the packaged smoke's expected SDK version,
and the operational docs; search for the previous version to catch leftovers.
Inspect the resolved lockfile dependency and run the real Graft integration
suite against the published package — a local native build is early evidence
only, and final proof uses the published dependency without native-path
overrides. Mocked transport tests do not substitute.

When the bundled CLI Publish engine changed, also run the CLI formatter,
Clippy, workspace tests, and Publish/Collect integration coverage. Lite notes
cover only outcomes observable through Lite; the standalone CLI keeps its own
history.

## Prepare release notes

Derive notes from the previous Lite tag (not the repository's latest GitHub
Release — namespaces are independent) and apply the shared policy, replacing
the previous manifest completely.

```bash
node "$scripts/prepare-release-notes.mjs" --surface lite --from "$previous_tag" --to HEAD
```

`prepare-release-notes.mjs` output is a lead only: judge keep/merge/omit
internally per candidate (no ledger imposed on the user), absorb iterative
fixes for new features into the feature, and verify entry point, trigger,
default state, and tests/runtime evidence before keeping any claim.

Use `changelog-writer`: Muse gathers facts and checks drafts; Astra writes
and finalizes both languages; this skill owns the gates. Draft
`RELEASE_NOTES.zh-CN.md` first in natural Chinese, then idiomatic English
from the same fact list (no sentence-by-sentence translation), preserving
item order, conditions, limitations, actions, and exact identifiers/commands/
URLs. Headline features get `### <Title>` treatment; minor changes stay one
line; fixes name the original symptom and the resolving condition. Categories:
`## What's new` (`## 新功能`), `## Improvements` (`## 改进`), `## Bug fixes`
(`## 问题修复`). No empty sections, no "bug fixes and improvements" filler, no
signing-policy/internal-version filler; mention a migration or access
requirement only when it affects this release's users.

Consolidate before the single PR push: both languages, side-by-side
translation review, read-only What's New UI preview with the language switch
exercised (switch must not change app preference), the audit below, and the
prior-three review. Group late edits into one follow-up push.

```bash
test -s apps/eidos-lite-desktop/RELEASE_NOTES.md
test -s apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md
git diff --check -- apps/eidos-lite-desktop/RELEASE_NOTES.md apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md
node "$scripts/audit-release-notes.mjs" \
  --surface lite --tag "$tag"
```

The audit checks English structure/history, not translation accuracy; a
missing or stale Chinese translation blocks even when it passes. Read the
complete file and the previous three Lite Release bodies; compare every claim
against the scoped diff and test evidence. Missing, generic, stale-version,
duplicated, or semantically restated notes block. Use `--unpublished-tag` only
when auditing history that still contains an earlier unpublished tag.

## Release media before the PR

If the release includes screenshots or videos, follow
[release-media.md](release-media.md): draft notes, pick the clearest format
per change, review captures, then upload and verify once. Compose both
app-note languages, the English GitHub body, and the changelog candidate from
the same receipts before merging and tagging; the tag workflow checks the
receipts and bilingual Markdown before building. Publish the website entry
after the product Release exists, with its real timestamp and verified assets.

## Tag and monitor

Wait once per phase from the repository root. Use the PR head SHA for the
first command. Before merging, check required checks, approvals and expected
job coverage separately. Confirm the PR head has not changed.

```bash
node "$scripts/wait-release-ci.mjs" --repo "$repo" --pr "$pr" --sha "$pr_head" --timeout 3600
```

After the authorized merge, use a clean checkout of the exact verified
remote merge SHA. Check tag absence locally and remotely. With release
authorization, push only the lightweight tag on that commit. Identify the
matching tag, workflow and run ID, then wait on the merge SHA.

```bash
git tag "$tag" "$merge_sha"
git push origin "refs/tags/$tag"
node "$scripts/wait-release-ci.mjs" --repo "$repo" --run "$run_id" --sha "$merge_sha" --timeout 3600
```

The helper is read-only. Keep the process alive across tool yields. On
failure inspect failed jobs/steps and their URLs. A timeout, changed head,
missing evidence or skipped checks needs review. Never assume a rerun or
publication. Artifacts are run-wide, possibly from multiple attempts.
A clean result covers observed checks only, not branch protection or delivery.

Do not manually create a duplicate GitHub Release or use `gh release edit` as
the normal path. The workflow verifies merged-PR association and the
tag/base-version contract, builds signed/notarized macOS plus explicitly
unsigned Windows/Linux, deploys the update router, writes `SHA256SUMS`,
audits notes against recent Lite tags, and publishes the Release with the
committed curated body in the same operation.

### Retry a failed Lite release

Follow [references/retry.md](retry.md) (same-version retry) if the version
never reached users. A successful download Worker deployment can precede the
failed build/Release job; the update router selects published GitHub
Releases, so a router deploy, CI installer, or draft alone allows a retry —
confirm no public Release for the target version and absence from download/
update routes. If a check fails after the Release is published, keep the tag,
inspect body/assets/updater response, and repair a separate component (e.g.
the download router) against the same published installer. Different
installers require a new version.

## Prove publication

Verify: remote tag and exact workflow SHA; successful release and
update-router jobs; macOS arm64/x64 DMG+ZIP with standalone blockmaps;
Windows x64 EXE with standalone blockmap; Linux arm64/x64 AppImage and Debian
assets present in per-architecture metadata (AppImages carry embedded
blockmaps whose `blockMapSize` appears in metadata); channel metadata for all
five targets and `SHA256SUMS`; stable/prerelease classification; non-empty
GitHub Release body matching the committed English manifest (workflow proof
plus the fetch-and-diff below); downloaded checksum and packaged launch
smoke; the relevant `download.eidos.space/lite/updates/...` route.

```bash
notes_copy="$(mktemp)"
gh release view "$tag" --json body \
  | jq --join-output '.body' > "$notes_copy"
diff -u apps/eidos-lite-desktop/RELEASE_NOTES.md "$notes_copy"
```

Report the exact tag, commit, workflow and Release URLs, notes sections,
platform coverage, update-route evidence, validation, and branch/worktree
state.
