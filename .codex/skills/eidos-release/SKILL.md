---
name: eidos-release
description: Assess release impact and release Eidos packages, plugins, Lite, Android, iOS, CLI, Web or Publish. Use for release preparation, changelog screenshots and demo videos, publication, release notes, bundled dependency updates, and artifact verification. Trace shared Markdown/UI/Runtime changes into mobile app releases; plugin API changes also require registry and template compatibility checks.
---

# Eidos Release

Assess all affected surfaces before mutating release state, then release one
explicit surface at a time. Establish exact inputs, run the surface-specific
gates, create an immutable tag or deployment, monitor the publisher, and prove
the public result.

## Assess release impact

When the user asks what needs to ship, or the change set crosses shared Runtime,
Markdown, UI, mobile, CLI, or hosted-service boundaries, read
[references/release-impact.md](references/release-impact.md). Produce an
evidence-backed plan before choosing versions, tags, or deployment commands.

Impact assessment may identify multiple required surfaces. That does not make
their versions, publishers, release notes, or proof interchangeable. Prepare and
prove each selected surface independently.

Shared editor fixes require checking Android and iOS even when no mobile files
changed. Both apps bundle `packages/markdown` and shared Eidos File UI from
source. If a shipped mobile build contains the affected behavior, delivering
the fix requires a new app build on that platform. npm publication, Web
deployment, and `build:web` alone do not update an installed mobile app.

Every plugin API change requires a compatibility pass over all published entries
in `eidos-space/registry` and all plugin-tools templates. Read
[references/plugin-api-release.md](references/plugin-api-release.md) when SDK,
manifest, runtime, host capability or plugin behavior contracts change, even if
the API version is unchanged. Adapt affected plugin source and templates, then
validate their actual packages on the candidate hosts. SDK/host tests alone do
not complete this release gate. Record evidence for unaffected entries too.

## Select the release surface

- **Changelog screenshots, demo videos, shortcut annotations or media upload:**
  read [references/release-media.md](references/release-media.md). Choose the
  clearest format for each change. Use up to four screenshots and videos
  combined per release. Apply the same capture profile, review, storage and
  verification to both formats. A local capture request ends with reviewed
  local files.
- **Plugin SDK/tools, registry plugins and templates:** read
  [references/plugin-api-release.md](references/plugin-api-release.md).
- **Eidos File npm packages:** read
  [references/eidos-file-packages-release.md](references/eidos-file-packages-release.md).
- **Eidos Lite:** read
  [references/release-notes-policy.md](references/release-notes-policy.md), then
  [references/eidos-lite-release.md](references/eidos-lite-release.md).
- **Standalone CLI:** read
  [references/release-notes-policy.md](references/release-notes-policy.md), then
  [references/cli-release.md](references/cli-release.md).
- **Android:** read
  [references/android-release.md](references/android-release.md).
- **iOS / TestFlight:** read
  [references/ios-release.md](references/ios-release.md). Use the App Store
  Connect declaration path that requires no encryption attachment. Verify
  TestFlight availability for the intended group.
- **Eidos File Web:** read
  [references/web-editor-release.md](references/web-editor-release.md).
- **Eidos Publish:** read
  [references/publish-service-release.md](references/publish-service-release.md).

Do not conflate version namespaces or publishers:

- Eidos File packages use `eidos-file-packages-v<semver>` and
  `.github/workflows/publish-eidos-file-packages.yml`. Publish only through
  GitHub Actions with npm Trusted Publishing; never run `npm publish` locally.
- Lite uses `lite-v<semver>` and
  `.github/workflows/build-and-release-eidos-lite.yml`.
- Plugin SDK/tools use `plugin-packages-v<semver>` and
  `.github/workflows/publish-plugin-packages.yml`; its `plan` and `publish` modes
  are separate. Publish through the workflow's npm Trusted Publishing job.
  Plugin packages listed in the registry have their own repositories, versions
  and Release assets; publishing the SDK does not update them.
- CLI uses `cli-v<semver>` and
  `.github/workflows/build-and-release-cli.yml`.
- Android uses `android-v<versionName>` and
  `.github/workflows/build-and-release-android.yml` for signed stable or prerelease APKs.
  `versionName` and increasing `versionCode` live in
  `apps/eidos-android/app/build.gradle.kts`.
- iOS uses `MARKETING_VERSION` and increasing `CURRENT_PROJECT_VERSION` in
  `apps/eidos-ios/project.yml`, with signed archives uploaded to App Store
  Connect / TestFlight. No iOS tag-triggered publisher is configured.
- Web deploys independently through Wrangler to `editor.eidos.space`.
- Publish deploys independently through Wrangler to `publish.eidos.space`, its
  Container Runtime, and the public `*.eidos.ink` viewer path owned by Relay.
- Package, Lite, Android, iOS, CLI, Web, and Publish delivery remain independent even when
  the same source changes affect more than one surface.

## Preserve release invariants

- Read root and applicable nested `AGENTS.md` files first.
- Preserve unrelated user changes. Do not stage, format, stash, revert, or
  commit them.
- Keep functional, security, data-preservation and compatibility checks required.
  Lite performance is observation-only: measure once and record the result on
  the PR. GitHub CI timing fluctuations never block publication or support a
  release recommendation.
  Do not chase an absolute-budget fluctuation through repeated builds or reruns.
- Release Lite through a merged PR. Reuse its completed CI evidence; avoid
  repeating the same source suite, candidate build and final release build
  locally. CI-only or documentation edits do not invalidate unchanged runtime
  acceptance. The tagged publisher still verifies the final distributed package.
- Require the intended branch commit to exist on the remote before tagging.
- Use lightweight tags and never move a distributed tag.
- For tagged releases, require a curated, non-empty, surface-specific release
  body before creating the tag. An empty body, placeholder, or unreviewed
  generated commit list is a release blocker.
- Treat each checked-in `RELEASE_NOTES.md` as the body for one version, not as
  an accumulating changelog. Replace it completely during release preparation.
- For Lite, author and commit `RELEASE_NOTES.md` and `RELEASE_NOTES.zh-CN.md`
  together. They describe the same release in English and Simplified Chinese.
  Missing, stale, or semantically inconsistent translations block tagging.
  Verify both in the read-only What's New page, including its language switch.
  Keep the GitHub Release body in English.
- Use `changelog-writer` for release notes. Muse gathers evidence and checks
  the drafts. Astra writes and finalizes both languages. This skill owns
  release gates; invoking the writer does not bounce back for re-approval.
- Publish that committed body when the GitHub Release is first created. Never
  create a generated body and repair it later.
- Compare the candidate with the previous three same-surface releases. Reused
  feature sections, semantic restatements of an old change, and changes owned
  only by another release surface are blockers.
- Never claim success from a local tag, green build, or successful deploy
  command alone. Prove remote state and public artifacts.

## Run preflight

Inspect the repository and exact target:

Tag checks apply to tagged surfaces. For iOS, establish the candidate source
commit and App Store Connect version/build baseline instead of inventing a tag.

```bash
git status --short --branch
git log --oneline --decorate -8
git branch --show-current
git rev-list --left-right --count HEAD...@{upstream}
git tag --list <tag>
git ls-remote --tags origin refs/tags/<tag>
```

If the worktree contains unrelated changes, leave them untouched and determine
whether the release can proceed safely. Stop if the branch is behind or
diverged unless the user explicitly authorizes another source commit.

## Retry an unpublished release

Keep the planned version when a release attempt fails before public
distribution. GitHub Actions build artifacts, internal candidates, and
unpublished drafts are compatible with retrying the same tag.

- If the commit is ready and only a runner, credential, or external service
  failed, use `gh run rerun "$run_id" --failed`. GitHub Actions reruns use the
  original SHA.
- If the fix changes the commit, or the publisher needs a fresh trigger,
  delete and recreate the same tag at the validated remote commit. Finish or
  cancel any runs still active for that tag first. If the failed run left a
  draft, discard that draft before publishing from a different commit so its
  assets cannot carry over.
- A published GitHub Release (including a prerelease), a public installer or
  update for that version, or a published package version makes the tag
  immutable. Investigate verification failures against the published version.
  When the fix requires different distributed bytes, prepare a new version.

Record the existing ref before checking the failed run and the distribution
channel. Use the authenticated GitHub Release list to see drafts and published
Releases. A failed query leaves the publication state unresolved. If no run
started, skip `gh run view` after checking that no run is active for the tag.

```bash
set -euo pipefail
ref="refs/tags/$tag"
failed_ref="$(git ls-remote --exit-code --refs origin "$ref" | cut -f1)"
test -n "$failed_ref"
gh run view "$run_id" --json status,conclusion,headSha,url,jobs
gh api --paginate "repos/$repo/releases?per_page=100" |
  jq --arg tag "$tag" '.[] | select(.tag_name == $tag) | {id, draft, published_at, html_url}'
```

Record the failed run and old tag SHA. During an authorized release retry, use
the exact ref and the validated remote `candidate_sha`. The lease protects
against another operator updating the tag after it was checked.

```bash
git push --force-with-lease="$ref:$failed_ref" origin ":$ref"
if git show-ref --verify --quiet "$ref"; then git tag -d "$tag"; fi
git tag "$tag" "$candidate_sha"
git push origin "$ref:$ref"
test "$(git ls-remote --exit-code --refs origin "$ref" | cut -f1)" = "$candidate_sha"
```

Confirm the new remote SHA and monitor the run for that SHA. For a
dispatch-driven publisher, dispatch it from the recreated tag. A retry of the
same version keeps its release notes and media scoped to that version.

## Prove publication

For tagged releases, verify local and remote SHAs, the exact workflow run, the
GitHub Release, its non-empty curated body, expected assets, checksums, and an
installed or packaged smoke. For Web and Publish deployments, verify the active
Cloudflare version plus commit provenance, fresh public assets, and relevant
production user-flow evidence. Publish proof must also cover its Container
Runtime and public viewer path.

For mobile, include the source commit, app version/build, distribution channel,
signed artifact identity and installed-app verification. Android proof uses
the published APK; iOS proof includes Apple processing and tester availability.
Report built, uploaded, processing, and available separately. If a required
platform is deferred or blocked, keep it visible in the release report.

Always report the released/deployed commit, tag or deployment ID, public URLs,
validation performed, artifact/platform coverage, and branch/worktree state.
