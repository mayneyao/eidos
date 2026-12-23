# Release notes policy

Apply this policy to every tagged Eidos Lite or standalone CLI release.

## Use one source for one release

- The checked-in surface `RELEASE_NOTES.md` is a **single-release manifest**.
  It is not a changelog and must never accumulate previous versions.
- GitHub Releases are the immutable history after publication. Do not maintain
  a second cumulative release-history document in the repository.
- Replace the whole manifest during version preparation. Do not append new
  sections to the previous version and do not start by copying the previous
  body.
- The tag workflow must use the committed manifest as `body_path` when it first
  creates the Release. `generate_release_notes` must remain `false`.
- Do not publish a generated body temporarily and edit it after subscribers may
  have received a notification.

### Lite translations

Lite bundles `apps/eidos-lite-desktop/RELEASE_NOTES.md` (English) and
`apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md` (Simplified Chinese) for the
in-app What's New page. Replace both together during release preparation and
verify that their changes, categories, and required actions match the same
version. The Chinese file is a translation, not a separate changelog. The app
uses its resolved interface language, including the system-language setting;
GitHub Release `body_path` continues to use the English manifest.

The inline Chinese/English selector overrides the language for the current
document only; it must not change global preferences. During preparation,
compare both bodies item by item and preview each in the app. The existing
audit script validates English structure and history, not cross-language
equivalence; an agent must check translation completeness and accuracy.
Draft both languages from one internal fact list (see Workflow below): write
the Chinese naturally first, then render idiomatic English. Do not translate
sentence by sentence. Keep item order, conditions, limitations, required
actions, version numbers, commands, paths and URLs identical in both.

## Structure and categories

Release notes organize user-visible changes into standard, focused sections:

1. **`## What's new`**: New features and major capabilities introduced in this
   version. Format items with `### <Feature Title>` followed by a concise narrative
   explaining what changed, user value, and required actions.
2. **`## Improvements`**: User-visible enhancements, performance optimizations,
   and ergonomic refinements to pre-existing features. Format items with `### <Title>`
   or bullet points `- **<Area>**: <Description>`.
3. **`## Bug fixes`**: Fixes for bugs or unexpected behaviors in pre-existing
   functionality that shipped in prior releases. Format items with `### <Title>`
   or bullet points `- **<Area>**: <Description>`.
4. **Operational sections (CLI only)**: `## Install` and `## Use with Codex` /
   `## Use with an Agent` are reference material placed under separate level-two
   headings.

Notes must contain at least one user-visible content section (`What's new`,
`Improvements`, or `Bug fixes`). Sections with no applicable changes can be
omitted (for example, a maintenance patch may contain only `## Bug fixes`). Empty
headings, generic placeholders (such as "Bug fixes and improvements" with no
specific detail), and unreviewed GitHub monorepo-generated logs are blockers.

## Derive only this version's delta

Identify the previous tag in the same surface namespace. Release notes must
describe only the delta that is user-visible or perceivable when upgrading from
the previous release to the current candidate.

### Consolidate iterative fixes for new features

During development between two releases, a new feature is often introduced and
subsequently tweaked, refactored, or debugged across multiple commits.
**Do not list internal fixes for a new feature as separate bug fixes.**
To an end user upgrading from the previous version, the feature is entirely new;
intermediate bugs introduced and resolved during the same iteration were never
visible in a published release. All development fixes and adjustments targeting
a new feature must be consolidated and absorbed into that feature's description
under `## What's new`.

Only fixes addressing issues in functionality that existed in prior releases
belong under `## Bug fixes`.

### Exclude internal engineering and release bookkeeping

Exclude commits that do not produce an observable user outcome:

- The release manifest (`RELEASE_NOTES.md`) itself
- Version bumps and lockfile churn caused solely by version changes
- Workflow mechanics, CI definitions, and build tool adjustments
- Internal unit/integration test fixtures and refactors
- Generated bundles and artifacts

Before finalizing prose, build one internal fact list (not a ledger imposed
on the user). For each candidate it records keep/merge/omit and reason, its
category, owning surface, and evidence:

| Candidate note     | Category            | User-visible evidence            | Owning surface | First shipped here? |
| ------------------ | ------------------- | -------------------------------- | -------------- | ------------------- |
| One concise change | New / Improve / Fix | Commit, test, or measured result | Lite or CLI    | Yes                 |

## Workflow: Candidate Collection → Agent Authoring → Audit Gate

Writing release notes is a collaborative pipeline between deterministic tooling and the AI Agent:

1. **Step 1: Deterministic Evidence Extraction (Script)**
   Candidates come from the user-mentioned feedback, the existing SwarmX
   iteration board (outcomes recorded incrementally on each board item as
   slices close: implemented / dropped / deferred with source — no new ledger or
   approval), original issue text, plus the diff since the previous
   same-surface tag.
   Run `prepare-release-notes.mjs` only as a lead to structure the delta:

   ```bash
   node .codex/skills/eidos-release/scripts/prepare-release-notes.mjs \
     --surface <lite|cli> \
     [--from <tag>] \
     [--to <ref>] \
     [--json]
   ```

   Script output is a clue, not verified copy. Judge keep/merge/omit
   internally for each candidate and verify the real entry point, trigger
   condition, default state and relevant tests or runtime evidence before
   keeping it. The script helpfully:
   - Resolves the baseline tag and scopes git diffs;
   - Clusters `feat:` commits into cohesive feature concepts;
   - Detects all development fixes/refactors targeting those new features and absorbs them into the feature entity;
   - Extracts genuine fixes for pre-existing features into `Bug fixes` and enhancements into `Improvements`;
   - Strips out internal CI, build, and bookkeeping churn.

2. **Step 2: Draft and review with `changelog-writer`**
   Muse checks Step 1 candidates against the release diff, tests and supplied
   sources. Astra selects and writes the user-facing changes from that evidence.
   Muse checks the drafts for factual errors, omissions and differences between
   languages. Astra revises and finalizes the copy before the release audit.
   Apply the following editorial rules:
   - Write clustered features as product-oriented sections under `## What's new`, explaining _what changed_, _why it matters to users_, and _how to use it_. Give headline features `### <Title>` treatment; keep minor changes to one line. Fixes name the original symptom and the condition under which it is resolved;
   - Developer-facing detail readers need (CLI/API behavior changes) sits as its own item inside the three existing categories — no new category. Do not exaggerate beyond the evidence;
   - Fold the absorbed iterative fixes into the feature narrative (e.g., highlighting that search handles scrollbars, focus, and layout smoothly);
   - Polish the items under `## Improvements` and `## Bug fixes` into concise, readable summaries;
   - Write the finalized Markdown to `apps/<surface>/RELEASE_NOTES.md`.
   - For Lite, commit both manifests together from the single fact list:
     draft `RELEASE_NOTES.zh-CN.md` first in natural Chinese, then write
     idiomatic English for `RELEASE_NOTES.md` (no sentence-by-sentence
     translation). Use `新功能`, `改进`, and `问题修复` for the corresponding
     section headings, with matching item order, conditions and meaning.
     Preserve exact identifiers, commands, URLs, and version numbers.

3. **Step 3: Quality Gate Audit (Script)**
   Run `audit-release-notes.mjs` to verify the Agent's written notes against historical releases and formatting invariants.
   For Lite, also perform the translation review and bilingual UI checks above;
   the script passing alone does not satisfy the multilingual release gate.

For Lite, consolidate both languages, the UI preview, the audit, and the
previous-three-releases review before the single release-PR push. Group late
edits into one follow-up push rather than drip-pushing and retriggering CI per
tweak.

## Compare history before tagging

Read the complete bodies of the previous three releases from the same surface,
not the repository-wide latest Release. Compare headings and meaning, not just
exact text.

Run the deterministic local audit after writing the manifest:

```bash
node .codex/skills/eidos-release/scripts/audit-release-notes.mjs \
  --surface <lite|cli> \
  --tag <lite-vX.Y.Z|cli-vX.Y.Z>
```

The audit verifies that:

- Headings are recognized and non-empty.
- At least one user-visible content section exists.
- Headings and bodies are not duplicated within the candidate.
- Content does not duplicate items from the recent three same-surface releases
  (structural and token similarity check).
- GitHub-generated monorepo-note boilerplate is rejected.

Use the [unpublished release retry](retry.md)
to recover the current version. For an earlier unpublished tag retained in
history, `--unpublished-tag <tag>` skips that tag in the notes audit after
verifying that it has no GitHub Release. Export `GH_TOKEN` in CI. Include all
published same-surface releases in the historical comparison.

## Require exact publication

Before the tag, read the final rendered Markdown and verify every claim against
the evidence table. After the workflow publishes, fetch the body through the
GitHub API and byte-compare it with the manifest at the release tag. A missing,
generated, stale, or subsequently edited body is a failed release even if all
binary assets exist.

If an already-published release contains duplicate or incorrect notes, do not
rewrite history silently. Report the affected tags, correct the public body
only with explicit authorization, and make the next release describe only its
own delta.
