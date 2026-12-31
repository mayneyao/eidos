import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, it } from "vitest"

/**
 * Lite production must execute Eidos Files through the Rust runtime only.
 * Re-introducing the JavaScript runtime — instantiating `EidosFileRuntime`,
 * opening/creating through `Runtime.create`/`Runtime.open`, using the
 * `openEidosFile`/`createEidosFile` node-sqlite wrappers, or switching
 * backends at runtime — must fail this guard.
 *
 * Detection is import-bound AST analysis, not text search: a name is only
 * forbidden when it is value-imported from the JS runtime modules
 * `@eidos.space/eidos-file` (barrel), `@eidos.space/eidos-file/node-sqlite`
 * (or a relative path into `packages/eidos-file/src/{index,runtime,
 * runtime-service,node-sqlite,browser,better-sqlite3}`). Pure helpers and
 * types exported by the same packages stay legal, as do the Rust N-API
 * `NativeEidosRuntime.create/open`, Pi's `ModelRuntime.create`, and Lite's
 * own IPC/session methods named `openEidosFile`/`createEidosFile`. Test
 * files, manual tests, and benchmark fixture builders are out of scope:
 * they legitimately build fixture files with the JS runtime and are not
 * reachable from the Vite production entries.
 */
const FORBIDDEN_RUNTIME_IMPORTS = new Set([
  "EidosFileRuntime",
  "Runtime",
  "openEidosFile",
  "createEidosFile",
])
const FORBIDDEN_BACKEND_IMPORTS = new Set([
  "resolveEidosLiteRuntimeBackend",
  "createShadowRuntimeClient",
])
const BACKEND_ENV_VAR = "EIDOS_LITE_RUNTIME_BACKEND"
const RUNTIME_MODULE_SUFFIXES = new Set([
  "",
  "/index",
  "/runtime",
  "/runtime-service",
  "/node-sqlite",
  "/browser",
  "/better-sqlite3",
])

interface RuntimeBinding {
  importedName: string
  specifier: string
}

interface Violation {
  file: string
  line: number
  column: number
  symbol: string
  reason: string
}

function isEidosFileRuntimeModule(
  specifier: string,
  fromFilePosix: string
): boolean {
  if (specifier.startsWith("@eidos.space/eidos-file")) {
    const rest = specifier.slice("@eidos.space/eidos-file".length)
    return RUNTIME_MODULE_SUFFIXES.has(rest.replace(/\.(ts|tsx|js|mjs)$/, ""))
  }
  if (specifier.startsWith(".")) {
    const resolved = path.posix.normalize(
      path.posix.join(path.posix.dirname(fromFilePosix), specifier)
    )
    return /\/packages\/eidos-file\/src\/(index|runtime|runtime-service|node-sqlite|browser|better-sqlite3)(\.[a-z]+)?$/.test(
      resolved
    )
  }
  return false
}

function findForbiddenReferences(
  sourceText: string,
  displayFile: string,
  resolveFilePosix: string
): Violation[] {
  const scriptKind = /\.tsx$/.test(resolveFilePosix)
    ? ts.ScriptKind.TSX
    : /\.jsx$/.test(resolveFilePosix)
      ? ts.ScriptKind.JSX
      : /\.js$|\.mjs$|\.cjs$/.test(resolveFilePosix)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(
    resolveFilePosix,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind
  )
  const violations: Violation[] = []
  const seen = new Set<string>()
  const addViolation = (node: ts.Node, symbol: string, reason: string) => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(
      node.getStart(sourceFile)
    )
    const key = `${line + 1}:${character + 1}:${symbol}`
    if (seen.has(key)) return
    seen.add(key)
    violations.push({
      file: displayFile,
      line: line + 1,
      column: character + 1,
      symbol,
      reason,
    })
  }

  const bindings = new Map<string, RuntimeBinding>()
  const registerImportClause = (
    clause: ts.ImportClause | undefined,
    specifier: string
  ) => {
    if (!clause) return
    if (clause.isTypeOnly) return
    const runtimeModule = isEidosFileRuntimeModule(specifier, resolveFilePosix)
    const named = clause.namedBindings
    if (named && ts.isNamespaceImport(named) && runtimeModule) {
      addViolation(
        named,
        named.name.text,
        `namespace value-import of JS Eidos File Runtime module "${specifier}" is uninspectable`
      )
      bindings.set(named.name.text, { importedName: "*", specifier })
    }
    if (clause.name && runtimeModule) {
      addViolation(
        clause.name,
        clause.name.text,
        `default value-import of JS Eidos File Runtime module "${specifier}" is uninspectable`
      )
      bindings.set(clause.name.text, { importedName: "*", specifier })
    }
    if (clause.isTypeOnly || !named || !ts.isNamedImports(named)) return
    for (const element of named.elements) {
      if (element.isTypeOnly) continue
      const importedName = element.propertyName?.text ?? element.name.text
      if (runtimeModule && FORBIDDEN_RUNTIME_IMPORTS.has(importedName)) {
        addViolation(
          element,
          importedName,
          `value-imports JS Eidos File Runtime "${importedName}" from "${specifier}"; Lite production must use the Rust runtime`
        )
      } else if (FORBIDDEN_BACKEND_IMPORTS.has(importedName)) {
        addViolation(
          element,
          importedName,
          `value-imports runtime backend switch "${importedName}" from "${specifier}"`
        )
      }
      bindings.set(element.name.text, { importedName, specifier })
    }
  }

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const specifier = ts.isStringLiteralLike(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : ""
      registerImportClause(statement.importClause, specifier)
    } else if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const specifier = statement.moduleSpecifier.text
      const runtimeModule = isEidosFileRuntimeModule(
        specifier,
        resolveFilePosix
      )
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) continue
        const importedName = element.propertyName?.text ?? element.name.text
        if (
          (runtimeModule && FORBIDDEN_RUNTIME_IMPORTS.has(importedName)) ||
          FORBIDDEN_BACKEND_IMPORTS.has(importedName)
        ) {
          addViolation(
            element,
            importedName,
            `re-exports JS Eidos File Runtime "${importedName}" from "${specifier}"`
          )
        }
      }
    }
  }

  const isProcessEnv = (node: ts.Node): boolean =>
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "env" &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "process"
  const isBackendEnvAccess = (node: ts.Node): boolean => {
    if (ts.isPropertyAccessExpression(node)) {
      return node.name.text === BACKEND_ENV_VAR && isProcessEnv(node.expression)
    }
    if (ts.isElementAccessExpression(node)) {
      return (
        isProcessEnv(node.expression) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === BACKEND_ENV_VAR
      )
    }
    return false
  }
  const isDeclarationName = (node: ts.Identifier): boolean => {
    const parent = node.parent
    if (!parent) return false
    if (
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassExpression(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isImportSpecifier(parent) ||
      ts.isExportSpecifier(parent) ||
      ts.isImportClause(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isTypeParameterDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isLabeledStatement(parent) ||
      ts.isBreakStatement(parent) ||
      ts.isContinueStatement(parent)
    ) {
      return (
        (parent as { name?: ts.Node }).name === node ||
        (parent as { label?: ts.Node }).label === node
      )
    }
    if (ts.isPropertyAccessExpression(parent)) return parent.name === node
    if (ts.isPropertyAssignment(parent)) return parent.name === node
    if (ts.isPropertySignature(parent)) return parent.name === node
    if (ts.isMethodSignature(parent)) return parent.name === node
    if (ts.isQualifiedName(parent)) return parent.right === node
    return false
  }

  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (isBackendEnvAccess(node)) {
      addViolation(
        node,
        BACKEND_ENV_VAR,
        `reads the runtime backend switch environment variable; Lite production has exactly one (Rust) backend`
      )
      return
    }
    if (
      ts.isBindingElement(node) &&
      ((node.initializer && isProcessEnv(node.initializer)) ||
        (ts.isVariableDeclaration(node.parent.parent) &&
          node.parent.parent.initializer &&
          isProcessEnv(node.parent.parent.initializer)))
    ) {
      const boundName =
        (node.propertyName && ts.isIdentifier(node.propertyName)
          ? node.propertyName.text
          : undefined) ??
        (ts.isIdentifier(node.name) ? node.name.text : undefined)
      if (boundName === BACKEND_ENV_VAR) {
        addViolation(
          node,
          BACKEND_ENV_VAR,
          `destructures the runtime backend switch environment variable; Lite production has exactly one (Rust) backend`
        )
      }
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteralLike(node.arguments[0]!) &&
      isEidosFileRuntimeModule(node.arguments[0]!.text, resolveFilePosix)
    ) {
      addViolation(
        node,
        "import()",
        `dynamically imports JS Eidos File Runtime module "${node.arguments[0]!.text}"`
      )
    }
    if (
      ts.isIdentifier(node) &&
      !isDeclarationName(node) &&
      bindings.has(node.text)
    ) {
      const binding = bindings.get(node.text)!
      if (
        FORBIDDEN_RUNTIME_IMPORTS.has(binding.importedName) ||
        FORBIDDEN_BACKEND_IMPORTS.has(binding.importedName) ||
        binding.importedName === "*"
      ) {
        addViolation(
          node,
          binding.importedName === "*" ? node.text : binding.importedName,
          `uses value-imported JS Eidos File Runtime "${binding.importedName}" from "${binding.specifier}"; Lite production must use the Rust runtime`
        )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return violations
}

const PROBE_FILE = "/repo/apps/eidos-lite-desktop/src/runtime/probe.ts"
function probe(sourceText: string): Violation[] {
  return findForbiddenReferences(sourceText, "probe.ts", PROBE_FILE)
}
function symbols(sourceText: string): string[] {
  return probe(sourceText).map((violation) => violation.symbol)
}

describe("Lite JS-runtime source guard (synthetic cases)", () => {
  it("rejects instantiating the JS EidosFileRuntime from the barrel", () => {
    expect(
      symbols(
        `import { EidosFileRuntime } from "@eidos.space/eidos-file";\nnew EidosFileRuntime(conn);`
      )
    ).toContain("EidosFileRuntime")
  })

  it("rejects Runtime.create/open even when aliased", () => {
    expect(
      symbols(
        `import { Runtime as R } from "@eidos.space/eidos-file";\nawait R.create(a, b, c, d); await R.open(a, b, "read", c);`
      )
    ).toContain("Runtime")
  })

  it("rejects the node-sqlite open/create wrappers", () => {
    expect(
      symbols(
        `import { openEidosFile, createEidosFile } from "@eidos.space/eidos-file/node-sqlite";\nopenEidosFile(p); createEidosFile(p);`
      )
    ).toEqual(expect.arrayContaining(["openEidosFile", "createEidosFile"]))
  })

  it("rejects relative deep imports into the JS runtime sources", () => {
    expect(
      symbols(
        `import { Runtime } from "../../../../packages/eidos-file/src/runtime-service";\nRuntime.open(a, b, "readwrite", c);`
      )
    ).toContain("Runtime")
  })

  it("rejects namespace and dynamic imports of JS runtime modules", () => {
    expect(
      symbols(
        `import * as file from "@eidos.space/eidos-file";\nfile.Runtime.create(a, b, c, d);`
      ).length
    ).toBeGreaterThan(0)
    expect(
      symbols(
        `const m = await import("@eidos.space/eidos-file/node-sqlite");\nm.openEidosFile(p);`
      ).length
    ).toBeGreaterThan(0)
  })

  it("rejects backend-switch helpers and the backend environment variable", () => {
    expect(
      symbols(
        `import { resolveEidosLiteRuntimeBackend } from "./rust-runtime-adapter";\nresolveEidosLiteRuntimeBackend();`
      )
    ).toContain("resolveEidosLiteRuntimeBackend")
    expect(symbols(`process.env.EIDOS_LITE_RUNTIME_BACKEND`)).toContain(
      "EIDOS_LITE_RUNTIME_BACKEND"
    )
    expect(symbols(`process.env["EIDOS_LITE_RUNTIME_BACKEND"]`)).toContain(
      "EIDOS_LITE_RUNTIME_BACKEND"
    )
    expect(
      symbols(
        `const { EIDOS_LITE_RUNTIME_BACKEND } = process.env; void EIDOS_LITE_RUNTIME_BACKEND;`
      )
    ).toContain("EIDOS_LITE_RUNTIME_BACKEND")
  })

  it("allows types, pure helpers, and look-alike non-JS-runtime APIs", () => {
    const allowed: Array<[string, string]> = [
      [
        "type-only barrel imports",
        `import type { EidosFileRuntime, Runtime } from "@eidos.space/eidos-file";\ntype B = ReturnType<EidosFileRuntime["close"]>; type C = Awaited<ReturnType<typeof Runtime.open>>;`,
      ],
      [
        "inline type specifiers mixed with pure helpers",
        `import { type EidosFileRuntime, decodeEidosFileValues, createEidosFileCsvImportPlan, validateEidosFile } from "@eidos.space/eidos-file";\ndecodeEidosFileValues("[]");`,
      ],
      [
        "declaration-level type-only re-export and namespace type import",
        `export type { EidosFileRuntime } from "../../../../packages/eidos-file/src/runtime";\nimport type * as fileTypes from "@eidos.space/eidos-file";\ntype T = fileTypes.EidosFileRuntime;`,
      ],
      [
        "pure node-sqlite helpers",
        `import { NodeSqliteConnectionPort, hasSqliteHeader } from "@eidos.space/eidos-file/node-sqlite";\nnew NodeSqliteConnectionPort(db); hasSqliteHeader(p);`,
      ],
      [
        "Rust N-API runtime",
        `declare const addon: { NativeEidosRuntime: { create(p: string, t: string): unknown; open(p: string, r: boolean): unknown } };\naddon.NativeEidosRuntime.create(p, t); addon.NativeEidosRuntime.open(p, false);`,
      ],
      [
        "Pi ModelRuntime",
        `declare const ModelRuntime: { create(o: object): Promise<unknown> };\nawait ModelRuntime.create({});`,
      ],
      [
        "Lite session/IPC methods",
        `declare const session: { openEidosFile(p: string): Promise<unknown>; createEidosFile(p: string): Promise<unknown> };\nawait session.openEidosFile(p); await session.createEidosFile(p);`,
      ],
      [
        "unimported local helpers and error types",
        `import { EidosFileRuntimeError } from "@eidos.space/eidos-file";\nfunction openEidosFile(p: string) { return p; }\nopenEidosFile(p); throw new EidosFileRuntimeError(issue);`,
      ],
      [
        "forbidden names in strings and comments",
        `const s = "Runtime.create openEidosFile EidosFileRuntime"; /* new EidosFileRuntime() */ void s;`,
      ],
    ]
    for (const [name, sourceText] of allowed) {
      expect(probe(sourceText), name).toEqual([])
    }
  })
})

describe("Lite JS-runtime source guard (production tree)", () => {
  it("finds no JS-runtime or backend-switch references in Lite production sources", async () => {
    const appRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../.."
    )
    const srcRoot = path.join(appRoot, "src")
    const extensions = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"])
    const isScanned = (relativePosix: string): boolean => {
      if (!extensions.has(path.posix.extname(relativePosix))) return false
      if (/(^|\/)(node_modules|dist|dist-electron)(\/|$)/.test(relativePosix))
        return false
      if (/\.test\.[^.]+$/.test(relativePosix)) return false
      if (/\.manual\./.test(relativePosix)) return false
      if (/\.bench\./.test(relativePosix)) return false
      if (/(^|\/)benchmark(\/|$)/.test(relativePosix)) return false
      return true
    }
    const files: string[] = []
    const walk = async (directory: string): Promise<void> => {
      for (const entry of await fs.readdir(directory, {
        withFileTypes: true,
      })) {
        const fullPath = path.join(directory, entry.name)
        if (entry.isDirectory()) await walk(fullPath)
        else if (entry.isFile()) files.push(fullPath)
      }
    }
    await walk(srcRoot)
    const scanned = files
      .map((file) => ({
        file,
        relative: path.relative(appRoot, file).split(path.sep).join("/"),
      }))
      .filter(({ relative }) => isScanned(relative))
    expect(
      scanned.length,
      "guard must scan a substantial production tree (empty scan must not pass vacuously)"
    ).toBeGreaterThan(100)
    const violations: Violation[] = []
    for (const { file, relative } of scanned) {
      const text = await fs.readFile(file, "utf8")
      violations.push(
        ...findForbiddenReferences(
          text,
          relative,
          file.split(path.sep).join("/")
        )
      )
    }
    if (violations.length > 0) {
      const lines = violations
        .sort(
          (a, b) =>
            a.file.localeCompare(b.file) ||
            a.line - b.line ||
            a.column - b.column
        )
        .map(
          (violation) =>
            `${violation.file}:${violation.line}:${violation.column} ${violation.symbol}: ${violation.reason}`
        )
      throw new Error(
        `Lite production must not reference the JS Eidos File Runtime or switch runtime backends (${violations.length} violation(s)):\n- ${lines.join("\n- ")}`
      )
    }
  })
})
