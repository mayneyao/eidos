import {
  parseDiffFromFile,
  parsePatchFiles,
  type FileDiffMetadata,
} from "@pierre/diffs"

export type VersionTextDiffComputationRequest =
  | { path: string; before: string; after: string }
  | { path: string; patch: string }

export type VersionTextDiffComputationResponse =
  | { diff: FileDiffMetadata; error?: never }
  | { diff?: never; error: string }

export function computeVersionTextDiff(
  input: VersionTextDiffComputationRequest
): FileDiffMetadata {
  if ("patch" in input) {
    const files = parsePatchFiles(input.patch, undefined, true).flatMap(
      (patch) => patch.files
    )
    if (files.length !== 1 || !files[0].hunks.length)
      throw new Error("Expected a single file patch")
    return { ...files[0], name: input.path }
  }
  const { path, before, after } = input
  return parseDiffFromFile(
    { name: path, contents: before },
    { name: path, contents: after }
  )
}
