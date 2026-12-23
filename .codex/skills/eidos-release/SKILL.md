---
name: eidos-release
description: Assess release impact and release Eidos packages, plugins, Lite, Android, iOS, CLI, Web or Publish. Use for release preparation, changelog screenshots and demo videos, publication, release notes, bundled dependency updates, and artifact verification. Route Lite as patch, standard, or coordinated; trace shared Markdown/UI/Runtime changes into mobile app releases; plugin API changes also require registry and template compatibility checks.
---

# Eidos Release

For assessment or drafting, stop before publishing. Assess affected surfaces
before changing release state. With authorization, release one
explicit surface at a time. Establish exact inputs, run the surface-specific
gates, create an immutable tag or deployment, monitor the publisher, and prove
the public result.

## Assess release impact

When the user asks what needs to ship, or the change set crosses shared
Runtime, Markdown, UI, mobile, CLI, or hosted-service boundaries, read
[references/release-impact.md](references/release-impact.md) and produce an
evidence-backed plan before choosing versions, tags, or deployment commands.
Multiple required surfaces do not make their versions, publishers, release
notes, or proof interchangeable: prepare and prove each independently.

Shared editor fixes require checking Android and iOS even when no mobile
files changed. Both apps bundle `packages/markdown` and shared Eidos File UI
from source; if a shipped mobile build contains the affected behavior, the
fix needs a new app build on that platform. npm publication, Web deployment,
and `build:web` alone do not update an installed mobile app.

Every plugin API change requires a compatibility pass over all published
`eidos-space/registry` entries and plugin-tools templates. Read
[references/plugin-api-release.md](references/plugin-api-release.md) when SDK,
manifest, runtime, plugin behavior or host-capability contracts change, even if the API
version is unchanged. Adapt affected source and templates and validate their
actual packages on the candidate hosts; SDK/host tests alone do not complete
the gate. Record evidence for unaffected entries too, and do this work
**before** the release PR (see below).

## Select the release surface

- **Changelog screenshots / demo videos / media upload:** read
  [references/release-media.md](references/release-media.md). Clearest format
  per change; up to four captures combined per release; same capture, review,
  storage, and verification profile for both formats. Stop at reviewed local
  files for a local capture request.
- **Plugin SDK/tools, registry plugins, templates:**
  [references/plugin-api-release.md](references/plugin-api-release.md).
- **Eidos File npm packages:**
  [references/eidos-file-packages-release.md](references/eidos-file-packages-release.md).
- **Eidos Lite:** [references/release-notes-policy.md](references/release-notes-policy.md),
  then [references/eidos-lite-release.md](references/eidos-lite-release.md).
- **Standalone CLI:** release-notes policy, then
  [references/cli-release.md](references/cli-release.md).
- **Android:** [references/android-release.md](references/android-release.md).
- **iOS / TestFlight:** [references/ios-release.md](references/ios-release.md);
  no-encryption declaration path; verify TestFlight group availability.
- **Eidos File Web:** [references/web-editor-release.md](references/web-editor-release.md).
- **Eidos Publish:** [references/publish-service-release.md](references/publish-service-release.md).

Do not conflate version namespaces or publishers:

- Eidos File packages: `eidos-file-packages-v<semver>`,
  `publish-eidos-file-packages.yml`, npm Trusted Publishing only; never
  `npm publish` locally.
- Lite: `lite-v<semver>`, `build-and-release-eidos-lite.yml`.
- Plugin SDK/tools: `plugin-packages-v<semver>`,
  `publish-plugin-packages.yml` (`plan` and `publish` are separate gates;
  neither is bypassed). Registry plugins keep their own versions/assets.
- CLI: `cli-v<semver>`, `build-and-release-cli.yml`.
- Android: `android-v<versionName>`, `build-and-release-android.yml`;
  versionName and increasing versionCode in `apps/eidos-android/app/build.gradle.kts`.
- iOS: `MARKETING_VERSION` / increasing `CURRENT_PROJECT_VERSION` in
  `apps/eidos-ios/project.yml`; no tag publisher.
- Web and Publish deploy independently through Wrangler
  (`editor.eidos.space`, `publish.eidos.space` + Container Runtime + Relay
  viewer path).

## Lite fast path

1. Confirm the previous published Lite tag on the intended channel. Run the
   [early preflight](references/eidos-lite-release.md#prepare-before-the-pr-parallel-exact-sha)
   on committed changes. Review uncommitted scope separately.
2. **Patch** covers isolated fixes. **Standard** covers Lite-only features.
   **Coordinated** takes precedence for shared contracts, plugin changes,
   generated assets, Graft updates, bundled CLI changes or other affected
   products. Follow the corresponding impact and package references.
   All routes use the same release gates.
3. Run independent checks, evidence gathering and notes preparation in
   parallel. Reuse the current SwarmX board if available. Resolve source
   issues and consolidate both languages before pushing the release PR.
4. Wait for [PR and publisher evidence](references/eidos-lite-release.md#tag-and-monitor)
   using the exact SHA for each. Reuse PR tests and builds for unchanged
   inputs. Measure performance once and report on the PR as an observation.
   Never chase a timing threshold. The tag workflow checks the final packages.

## Preserve release invariants

- Read root and applicable nested `AGENTS.md` first; preserve unrelated user
  changes — do not stage, format, stash, revert, or commit them.
- Keep functional, security, data-preservation, and compatibility checks
  required on every route.
- Require the intended branch commit on the remote before tagging. Use
  lightweight tags; never move a distributed tag.
- Tagged releases need a curated, non-empty, surface-specific body before
  the tag exists; an empty, placeholder, or unreviewed generated body blocks.
- Each checked-in `RELEASE_NOTES.md` is one version's body, replaced
  completely — never an accumulating changelog. For Lite, commit English and
  Simplified Chinese together, verify both in the read-only What's New page
  including the language switch, and keep the GitHub Release body English.
- Use `changelog-writer`: Muse gathers facts and reviews drafts; Astra
  writes and finalizes both languages. This skill owns the gates; invoking
  the writer does not bounce back for re-approval.
- Publish the committed body when the GitHub Release is first created; never
  repair a generated body after the fact.
- Compare against the previous three same-surface releases: reused sections,
  semantic restatements, and other surfaces' changes are blockers.
- Never claim success from a local tag, green build, or deploy command alone;
  prove remote state and public artifacts.

## Run preflight

For iOS use the candidate commit and App Store Connect
baseline instead of inventing a tag.

```bash
git status --short --branch
git log --oneline --decorate -8
git branch --show-current
git rev-list --left-right --count HEAD...@{upstream}
# Tagged surfaces only, after choosing the version:
git tag --list "$tag"
git ls-remote --tags origin "refs/tags/$tag"
```

Leave unrelated worktree changes untouched; stop if the branch is behind or
diverged unless the user explicitly authorizes another source commit.

## Retry an unpublished release

Keep the planned version while nothing has been publicly distributed; a
published Release, installer/update, or package version makes the tag
immutable and a fix then needs a new version. The detailed procedure —
`gh run rerun --failed` for same-SHA runner/credential failures, and
force-with-lease tag recreation at a validated remote commit when the fix
changes the commit — lives in [references/retry.md](references/retry.md).

## Prove publication

Tagged surfaces: local and remote SHAs, exact workflow run, GitHub Release
with non-empty curated body, expected assets, checksums, and an installed or
packaged smoke. Web/Publish: active Cloudflare version, commit provenance,
fresh public assets, production user-flow evidence (Publish also covers
Container Runtime and the public viewer path). Mobile: source commit,
version/build, channel, signed artifact identity, installed-app verification;
use the published Android APK and check Apple processing and tester access;
report built / uploaded / processing / available separately, and keep any
deferred or blocked platform visible.

Always report the released/deployed commit, tag or deployment ID, public
URLs, validation performed, artifact/platform coverage, and
branch/worktree state.
