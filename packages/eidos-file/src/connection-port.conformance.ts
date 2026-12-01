import { ConnectionPortEidosFileConnection } from "./connection-port"
import { registerEidosFormulaFunctions } from "./formula-functions"
import { compileEidosFileFormulaSource } from "./formula"
import { expect } from "vitest"

import type { ConnectionPort, SqlValue } from "./adapter-contract"

const publicationContext = {
  cancellation: {
    cancelled: () => false,
    onCancel: () => () => undefined,
  },
  deadlineMilliseconds: 30_000,
}

/** Shared EA-Connection-1.0 transcript for Browser and Desktop bindings. */
export async function expectConnectionPortConformance(
  connection: ConnectionPort
): Promise<void> {
  expect(connection.capabilities()).toMatchObject({
    adapterVersion: "1.0",
    json1: true,
    returning: true,
    strict: true,
    int64: true,
    scalarFunctions: true,
    snapshot: true,
  })

  const engine = new ConnectionPortEidosFileConnection(connection)
  registerEidosFormulaFunctions(engine)
  const evaluate = (source: string, resultType: string) => {
    const compiled = compileEidosFileFormulaSource(
      source,
      [],
      () => {
        throw new Error("unexpected field")
      },
      resultType
    )
    return connection.get(`SELECT ${compiled.expression}`, []).row?.[0]
  }
  for (const source of ["ATANH(1)", "EXP(1000)", "SQRT(-1)", "LOG(0.5,2)"])
    expect(evaluate(source, "number")).toEqual({ tag: "null" })
  for (const [source, expected] of [
    ["PI()", Math.PI],
    ["ATAN2(1,-1)", (3 * Math.PI) / 4],
    ["LOG(2,8)", 3],
    ["TAN(1.5707963267948966)", Math.tan(Math.PI / 2)],
  ] as const) {
    const actual = evaluate(source, "number")
    expect(actual?.tag).toBe("real")
    if (actual?.tag === "real")
      expect(Math.abs(actual.value - expected)).toBeLessThanOrEqual(
        Math.abs(expected) * 1e-14
      )
  }
  expect(evaluate("TRUNC(9223372036854775807)", "integer")).toEqual({
    tag: "integer",
    value: "9223372036854775807",
  })
  expect(
    evaluate(
      "JSON_ARRAY('[1]',JSON_ARRAY(TRUE),9223372036854775807,NULL)",
      "text"
    )
  ).toEqual({ tag: "text", value: '["[1]",[1],9223372036854775807,null]' })
  const bounded = compileEidosFileFormulaSource(
    "JSON_ARRAY(PRINTF('%0*d',1,1))",
    [],
    () => "",
    "text"
  )
  expect(bounded.expression).toContain("eidos_formula_json_string_size")
  expect(evaluate("JSON_ARRAY(PRINTF('%01048576d',1))", "text")).toEqual({
    tag: "null",
  })
  const tagged = connection.get(
    "SELECT ?1 AS minimum, ?2 AS maximum, ?3 AS real_value, " +
      "?4 AS text_value, ?5 AS blob_value, NULL AS null_value",
    [
      { tag: "integer", value: "-9223372036854775808" },
      { tag: "integer", value: "9223372036854775807" },
      { tag: "real", value: 1.5 },
      { tag: "text", value: "text" },
      { tag: "blob", value: new Uint8Array([0, 1, 255]) },
    ]
  )
  expect(tagged.row).toEqual([
    { tag: "integer", value: "-9223372036854775808" },
    { tag: "integer", value: "9223372036854775807" },
    { tag: "real", value: 1.5 },
    { tag: "text", value: "text" },
    { tag: "blob", value: new Uint8Array([0, 1, 255]) },
    { tag: "null" },
  ])
  expect(() => connection.get("SELECT ?1", [])).toThrow(/requires 1 bindings/)
  expect(() =>
    connection.get("SELECT ?1, ?1", [{ tag: "integer", value: "1" }])
  ).toThrow(/exactly once/)
  expect(() =>
    connection.get("SELECT :named", [{ tag: "integer", value: "1" }])
  ).toThrow(/named SQL parameters/)

  connection.registerScalar(
    {
      name: "eidos_adapter_conformance_second",
      arity: 2,
      deterministic: true,
      directOnly: true,
    },
    (_first, second) => second ?? ({ tag: "null" } satisfies SqlValue)
  )
  expect(
    connection.get("SELECT eidos_adapter_conformance_second(1, 2)").row
  ).toEqual([{ tag: "integer", value: "2" }])
  expect(() =>
    connection.get("SELECT eidos_adapter_conformance_second(1)")
  ).toThrow()

  connection.transaction("read", () => {
    expect(() =>
      connection.execSchema("CREATE TEMP TABLE forbidden(value TEXT)")
    ).toThrow(/read transaction|read-only/)
    expect(() => connection.transaction("write", () => undefined)).toThrow(
      /read transaction|read-only|escalate/
    )
  })

  connection.transaction("write", () => {
    connection.execSchema(
      "CREATE TEMP TABLE eidos_adapter_conformance(value INTEGER NOT NULL) STRICT"
    )
    connection.runMany(
      "INSERT INTO eidos_adapter_conformance(value) VALUES (?1)",
      [[{ tag: "integer", value: "1" }], [{ tag: "integer", value: "2" }]]
    )
    connection.transaction("read", () => {
      connection.run("INSERT INTO eidos_adapter_conformance(value) VALUES (3)")
    })
    expect(
      connection.get("SELECT sum(value) FROM eidos_adapter_conformance").row
    ).toEqual([{ tag: "integer", value: "6" }])
  })

  const callbackFailure = new Error("connection callback failure")
  expect(() =>
    connection.transaction("write", () => {
      connection.run("INSERT INTO eidos_adapter_conformance(value) VALUES (99)")
      throw callbackFailure
    })
  ).toThrow(callbackFailure)
  expect(
    connection.get(
      "SELECT count(*) FROM eidos_adapter_conformance WHERE value=99"
    ).row
  ).toEqual([{ tag: "integer", value: "0" }])

  const snapshot = await connection.transaction("read", async () => {
    connection.get("SELECT count(*) FROM sqlite_schema")
    return connection.snapshot({
      ...publicationContext,
      maxBytes: "16777216",
    })
  })
  const header = await snapshot.bytes.read("0", 16, publicationContext)
  expect(new TextDecoder().decode(header)).toBe("SQLite format 3\u0000")
  await snapshot.release()
  await snapshot.release()
  await expect(
    snapshot.bytes.read("0", 1, publicationContext)
  ).rejects.toMatchObject({ code: "adapter-closed" })
}
