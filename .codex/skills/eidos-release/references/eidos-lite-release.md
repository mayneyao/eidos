# Eidos Lite release

Use this runbook for `apps/eidos-lite-desktop` and `lite-v*` tags.

If this release changes plugin API behavior, also complete
[plugin-api-release.md](plugin-api-release.md): adapt and verify registry plugins
and templates before the stable host cutover, and include their publication in
the coordinated rollout.

## Establish the contract

- `apps/eidos-lite-desktop/package.json` owns the committed base version.
- Tags use `lite-v<base>` for stable releases or
  `lite-v<base>-<alpha|beta|rc>.<number>` for prereleases.
- The tag triggers `.github/workflows/build-and-release-eidos-lite.yml`.
- `apps/eidos-lite-desktop/RELEASE_NOTES.md` is the exact body for one Lite
  version. It is a single-release manifest, not a cumulative changelog.
- `apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md` is its Simplified Chinese
  translation. Both are bundled offline for What's New and must be prepared
  and committed together. The app defaults to its resolved interface language
  and offers a document-local Chinese/English switch.
- The workflow audits that manifest and uses it when the GitHub Release is first
  created. GitHub-generated monorepo notes and post-publication body repair are
  forbidden.
- The workflow builds macOS arm64/x64, Windows x64, and Linux arm64/x64
  AppImage plus Debian packages.
- `apps/download` routes stable and beta updater metadata independently by
  platform and architecture.
- Lite packaging builds the current `apps/cli` workspace per platform and
  bundles the resulting `eidos` binary as its Publish engine. It does not
  download a standalone CLI Release. CLI Publish/Collect/Runtime changes may
  therefore require a Lite release even when the Lite renderer is unchanged;
  unrelated CLI commands and docs do not.
- A bundled Graft update changes the Lite dependency and lockfile; it does not
  modify a sibling Graft repository or publish Graft itself.

Before changing the version, read
`apps/eidos-lite-desktop/docs/RELEASE-RUNBOOK.md` and
`apps/eidos-lite-desktop/docs/OPERATIONS.md` completely.

## Prepare and validate

Use a release PR for every Lite version. Include the version, exact published
dependencies and both release-note languages in that PR. Run focused tests for
the changes and rely on Desktop Gates for the full functional matrix. Do not
manually repeat the same full suite or build signed candidates for each CI-only
iteration. Use signed candidates only to investigate a concrete package issue.

CI does not run a separate performance measurement workflow or post performance
comments on PRs. GitHub-hosted runner variability makes timing unsuitable for
release recommendations or blocking. Use local performance tools for targeted
investigations. Publication still requires functional, security, signing and
installer checks.

Require a clean worktree for version preparation. Update the exact base version
in `apps/eidos-lite-desktop/package.json`, refresh `pnpm-lock.yaml`, rewrite the
Lite release notes, and commit the preparation coherently.

## Prepare release notes

Write the notes before tagging. Derive them from the previous Lite tag, not the
repository's latest GitHub Release, because CLI and Lite use independent tag
namespaces. Apply the shared release-notes policy and replace the previous
manifest completely.

Collect candidates from the user-mentioned feedback, iteration board and
original issue text, plus the diff since the previous Lite tag. Use the
preparation tool only as a lead to structure that delta:

```bash
node .codex/skills/eidos-release/scripts/prepare-release-notes.mjs \
  --surface lite
```

Script output is a clue, not verified copy. Judge keep/merge/omit internally
for each candidate (no ledger imposed on the user) and verify the real entry
point, trigger condition, default state and relevant tests or runtime
evidence before keeping it. The script helpfully:

- Resolves the previous Lite baseline tag;
- Identifies new features and clusters related commits;
- Absorbs iterative development fixes for those new features so they do not pollute `## Bug fixes`;
- Categorizes pre-existing bug fixes into `## Bug fixes` and enhancements into `## Improvements`;
- Filters out internal chores, CI churn, and build configs.

Use `changelog-writer` for the copy. Muse gathers the evidence. Astra drafts
both languages. Muse checks the drafts against the evidence and each other.
Astra resolves findings and finalizes both files. All release gates still apply.
Headline features get
`### <Title>` treatment (what changed, why it matters, any user action);
minor changes stay to one line, and fixes name the original symptom and the
condition under which it is resolved. Developer-facing detail readers need
sits inside the three existing categories, without exaggeration:

```markdown
## What's new

### <user-visible feature>

<What changed, why it matters, and any action the user needs to take.>

## Improvements

- **<Area>**: <Concise user-visible improvement>

## Bug fixes

- **<Area>**: <Concise bug fix for pre-existing behavior>
```

Draft `apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md` first in natural
Chinese, then write idiomatic English for `RELEASE_NOTES.md` from the same
fact list (no sentence-by-sentence translation). Use `## 新功能`, `## 改进`,
and `## 问题修复` for the corresponding categories. Preserve item order,
conditions, capabilities, limitations, and required actions; keep version
numbers, commands, paths, URLs, and product identifiers exact. Do not add
claims or retain previous-release items in either language.

Add further improvement or fix sections only when supported by the scoped diff.
For a maintenance release, describe concrete reliability or compatibility
fixes; never publish an empty section or say only "bug fixes and
improvements." Do not fill the notes with commit subjects, signing policy,
internal package versions, or unrelated CLI/Web changes. Mention a migration,
limitation, or access requirement only when it affects users of this release.
Do not retain a section merely because it is still important: if it shipped in
an earlier Lite tag, it belongs in that historical GitHub Release.

Before tagging, require a substantive body and run the audit:

```bash
test -s apps/eidos-lite-desktop/RELEASE_NOTES.md
test -s apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md
git diff --check -- apps/eidos-lite-desktop/RELEASE_NOTES.md apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md
node .codex/skills/eidos-release/scripts/audit-release-notes.mjs \
  --surface lite \
  --tag lite-v<version>
```

The audit script checks the English publication body; it does not verify
translation accuracy. Review the two files side by side, checking every item,
category, version reference, link, and migration/access instruction. A missing
or stale Chinese translation is a release blocker even when the script passes.
Preview both languages in the app's read-only Markdown view and exercise the
inline language switch. Confirm that switching notes does not change the app's
language preference. Record these checks with the release proof.

Use the [unpublished release retry](../SKILL.md#retry-an-unpublished-release)
for a failed attempt at the target version. Use `--unpublished-tag` only when
auditing history that still contains an earlier unpublished tag. The audit
checks that the historical tag has no GitHub Release.

Read the complete file, the previous three Lite Release bodies, and compare
every claim with the scoped diff and test evidence. Treat missing, generic,
stale-version, duplicated, or unsupported notes as a release blocker. The
script detects structural and near-copy duplication; the human review must
also reject semantic restatements.

The commands below are the validation surfaces, not a requirement to execute
all of them locally and again in CI. Run the subset relevant to the changes;
reuse the PR's successful source/native/packaged results. Performance runs once
in its independent workflow and is retained in the PR comments.

```bash
pnpm install --frozen-lockfile
pnpm --filter @eidos.space/eidos-file test:node-sqlite
pnpm --filter @eidos.space/eidos-lite-desktop typecheck
pnpm test:eidos-lite
node --test apps/download/src/release-routing.test.mjs
pnpm --filter @eidos.space/eidos-lite-desktop build:release
pnpm build:eidos-lite:dev
pnpm smoke:eidos-lite-packaged
git diff --check
```

When Graft changes, update the root and all five native package pins, the
`GRAFT_SDK_VERSION` and `GRAFT_LOCAL_MERGE_SDK_VERSION` constants in
`src/main/graft/graft-client.ts`, the packaged smoke's expected SDK version,
and the current operational documentation. Search for the previous version to
catch remaining runtime checks. Inspect the resolved dependency in the lockfile
and run the real Graft integration suite against the published package. A local
native build can provide early regression evidence while npm publication is in
progress, but final packaging and integration proof must use the published
dependency without native-path overrides. Do not substitute mocked transport
tests for the real SDK gate.

When the bundled CLI Publish engine changed, also run the CLI formatter,
Clippy, workspace tests, and Publish/Collect integration coverage. Include only
outcomes observable through Lite in Lite release notes; the standalone CLI has
its own release history.

## Tag and monitor

If the release includes screenshots or videos, follow [release-media.md](release-media.md).
Draft the notes, choose the clearest format for each change, and review the
captured files before uploading and verifying them once.
Compose and check both app-note languages, the English GitHub body and the
changelog candidate from the same receipts before merging and tagging.
The tag workflow checks the receipts and the bilingual Markdown before building.
Publish the website entry after the product Release exists, using
its real publication timestamp and verified public assets.

Performance reports do not determine release readiness. Merge the release PR, check out its exact merge commit on the
intended remote, prove the tag is absent, then create one lightweight tag:

```bash
git tag lite-v<version>
git push origin <branch> lite-v<version>
gh run list --workflow build-and-release-eidos-lite.yml --limit 10
gh run watch <run-id> --exit-status
```

Do not manually create a duplicate GitHub Release. The workflow verifies the
merged-PR association and tag/base-version contract. Performance measurements
are observation-only. The workflow builds signed and notarized macOS packages plus
explicitly unsigned Windows/Linux packages, deploys the update router,
normalizes update metadata, writes `SHA256SUMS`, audits the notes against recent
Lite tags, and publishes the Release with the committed curated body in the
same operation. Never run `gh release edit` as the normal publication path.

### Retry a failed Lite release

Use the [same-version retry](../SKILL.md#retry-an-unpublished-release) if the
version never reached users. A successful download Worker deployment can
precede the failed build or Release job. Lite's update router selects published
GitHub Releases, so a router deploy, CI installer, or draft Release alone
allows a retry. Confirm that the target version has no public Release and
is absent from the relevant download and update routes.

If a check fails after GitHub publishes the Release, keep its tag and inspect
the body, assets and updater response. If the failure is in a separate
component such as the download router, repair that component and verify the
same published installer. A correction that needs different installers ships
under a new version.

## Prove publication

Verify:

- remote tag and exact workflow SHA;
- successful release and update-router jobs;
- macOS arm64/x64 DMG and ZIP assets plus standalone blockmaps;
- Windows x64 EXE plus a standalone blockmap;
- Linux arm64/x64 AppImage and Debian assets, with both package types present
  in their per-architecture update metadata; AppImages have embedded blockmaps
  whose `blockMapSize` values appear in that metadata;
- channel-specific metadata for all five targets and `SHA256SUMS`;
- stable/prerelease classification;
- a non-empty GitHub Release body that matches the committed
  `apps/eidos-lite-desktop/RELEASE_NOTES.md`;
- workflow proof that the exact-body comparison passed immediately after
  Release creation;
- a downloaded checksum and packaged launch smoke;
- the relevant `download.eidos.space/lite/updates/...` route.

Fetch the published body and compare it with the committed source. Do not rely
on the browser rendering alone:

```bash
notes_copy="$(mktemp)"
gh release view lite-v<version> --json body \
  | jq --join-output '.body' > "$notes_copy"
diff -u apps/eidos-lite-desktop/RELEASE_NOTES.md "$notes_copy"
```

Report the exact tag, commit, workflow and Release URLs, the release notes
sections, platform coverage, update-route evidence, validation, and
branch/worktree state.
