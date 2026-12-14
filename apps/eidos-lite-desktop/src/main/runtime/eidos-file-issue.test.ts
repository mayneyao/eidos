import { describe, expect, it } from "vitest"

import {
  classifyEidosFileIssue,
  createEidosFileIssue,
} from "./eidos-file-issue"

describe("Eidos File recovery issues", () => {
  it.each([
    [{ code: "ENOENT" }, "missing"],
    [{ code: "EACCES" }, "unreadable"],
    [{ code: "SQLITE_BUSY" }, "locked"],
    [new Error("database disk image is malformed"), "corrupt"],
    [new Error("file is not a database"), "corrupt"],
    [new Error("no such table: eidos__meta"), "not-eidos-file"],
    [{ code: "not-eidos-file" }, "not-eidos-file"],
    [new Error("Unsupported Eidos File format: 2.0"), "unsupported-version"],
    [
      new Error("Missing required metadata table: eidos__fields"),
      "not-eidos-file",
    ],
    [new Error("unexpected native open failure"), "open-failed"],
  ])("classifies %o as %s without exposing diagnostics", (source, reason) => {
    expect(classifyEidosFileIssue("data.eidos", source)).toMatchObject({
      relativePath: "data.eidos",
      reason,
      localSafe: true,
    })
  })

  it("keeps error codes without leaking private paths or worker messages", () => {
    const error = Object.assign(new Error("private contents"), {
      code: "SQLITE_IOERR",
    })
    const issue = classifyEidosFileIssue("a.eidos", error)
    expect(issue.diagnosticCode).toBe("SQLITE_IOERR")
    expect(JSON.stringify(issue)).not.toContain("private contents")
    error.code = "/Users/example/secret"
    expect(
      classifyEidosFileIssue("a.eidos", error).diagnosticCode
    ).toBeUndefined()
  })

  it("keeps an invalidated session attached to its recovery issue", () => {
    expect(
      createEidosFileIssue("data.eidos", "replaced", "session-1")
    ).toMatchObject({
      sessionId: "session-1",
      retryable: true,
      canReviewHistory: true,
    })
  })

  it("allows an explicit retry after a missing file is restored", () => {
    expect(createEidosFileIssue("data.eidos", "missing")).toMatchObject({
      retryable: true,
      canReveal: false,
      localSafe: true,
    })
  })
})
