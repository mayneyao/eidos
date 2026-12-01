import {
  EIDOS_FILE_FORMULA_FUNCTION_NAMES,
  type EidosFileFieldInfo,
} from "@eidos.space/eidos-file"
import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete"
import {
  eidosFileFieldDisplayName,
  isOptionalEidosFileSystemField,
} from "./eidos-file-field-visibility"

export type EidosFileFormulaCompletionKind = "field" | "function" | "syntax"

export interface EidosFileFormulaCompletion extends Completion {
  id: string
  kind: EidosFileFormulaCompletionKind
  info: string
  insert: string
  cursorOffset?: number
  example?: string
}

function isFormulaScalarField(field: EidosFileFieldInfo): boolean {
  if (["multi-select", "file", "relation"].includes(field.type)) return false
  if (field.type !== "lookup") return true
  if (field.property?.aggregate === "values") return false
  const valueType = field.property?.valueType
  return (
    typeof valueType !== "object" &&
    valueType !== "file-entry" &&
    valueType !== "multi-select" &&
    valueType !== "file" &&
    valueType !== "relation"
  )
}

const FUNCTION_DETAILS: Partial<
  Record<
    (typeof EIDOS_FILE_FORMULA_FUNCTION_NAMES)[number] | "today",
    { info: string; example: string }
  >
> = {
  acos: { info: "SQLite ACOS math function.", example: "ACOS(1)" },
  acosh: { info: "SQLite ACOSH math function.", example: "ACOSH(1)" },
  asin: { info: "SQLite ASIN math function.", example: "ASIN(1)" },
  asinh: { info: "SQLite ASINH math function.", example: "ASINH(1)" },
  atan: { info: "SQLite ATAN math function.", example: "ATAN(1)" },
  atan2: { info: "SQLite ATAN2 math function.", example: "ATAN2(1, 1)" },
  atanh: { info: "SQLite ATANH math function.", example: "ATANH(1)" },
  cos: { info: "SQLite COS math function.", example: "COS(1)" },
  cosh: { info: "SQLite COSH math function.", example: "COSH(1)" },
  degrees: { info: "SQLite DEGREES math function.", example: "DEGREES(1)" },
  exp: { info: "SQLite EXP math function.", example: "EXP(1)" },
  json_array: {
    info: "Builds a JSON array from up to sixteen scalar values.",
    example: "JSON_ARRAY(1, 'text')",
  },
  json_error_position: {
    info: "Returns the first JSON syntax error position, or zero for JSON or JSON5.",
    example: "JSON_ERROR_POSITION('[]')",
  },
  json_object: {
    info: "Builds JSON text from unique, nonempty literal keys and scalar values.",
    example: "JSON_OBJECT('count', 1)",
  },
  json_quote: {
    info: "Encodes a scalar as JSON text.",
    example: "JSON_QUOTE('text')",
  },
  json_valid: {
    info: "Checks whether text is strict JSON.",
    example: "JSON_VALID('[]')",
  },
  ln: { info: "SQLite LN math function.", example: "LN(1)" },
  log: {
    info: "Base-ten logarithm of x, or logarithm of x in base b with LOG(b, x).",
    example: "LOG(2, 8)",
  },
  log10: { info: "SQLite LOG10 math function.", example: "LOG10(1)" },
  log2: { info: "SQLite LOG2 math function.", example: "LOG2(1)" },
  mod: { info: "SQLite MOD math function.", example: "MOD(5, 2)" },
  pi: { info: "SQLite PI math function.", example: "PI()" },
  pow: { info: "SQLite POW math function.", example: "POW(2, 3)" },
  power: { info: "SQLite POWER math function.", example: "POWER(2, 3)" },
  radians: { info: "SQLite RADIANS math function.", example: "RADIANS(1)" },
  sin: { info: "SQLite SIN math function.", example: "SIN(1)" },
  sinh: { info: "SQLite SINH math function.", example: "SINH(1)" },
  sqrt: { info: "SQLite SQRT math function.", example: "SQRT(1)" },
  tan: { info: "SQLite TAN math function.", example: "TAN(1)" },
  tanh: { info: "SQLite TANH math function.", example: "TANH(1)" },
  trunc: { info: "SQLite TRUNC math function.", example: "TRUNC(1)" },
  abs: {
    info: "SQLite absolute value for an Integer or Number.",
    example: 'ABS("Balance")',
  },
  ceil: {
    info: "SQLite ceiling of an Integer or Number.",
    example: 'CEIL("Estimate")',
  },
  ceiling: {
    info: "Alias of SQLite CEIL.",
    example: 'CEILING("Estimate")',
  },
  char: {
    info: "Builds text from one or more Unicode code points.",
    example: "CHAR(65, 66)",
  },
  coalesce: {
    info: "Returns the first non-null value.",
    example: 'COALESCE("Nickname", "Name")',
  },
  concat: {
    info: "Converts values to text, skips nulls, and concatenates them.",
    example: "CONCAT(\"Count\", ' items')",
  },
  concat_ws: {
    info: "Concatenates non-null values with a separator.",
    example: 'CONCAT_WS(\' · \', "Project", "Owner")',
  },
  date: {
    info: "Returns a SQLite calendar date using literal safe modifiers.",
    example: "DATE(\"Due\", '+7 days')",
  },
  datetime: {
    info: "Returns a SQLite UTC date-time using literal safe modifiers.",
    example: "DATETIME(\"Starts\", '+1 hour')",
  },
  today: {
    info: "Returns the current calendar date in the query's time zone.",
    example: "TODAY()",
  },
  floor: {
    info: "SQLite floor of an Integer or Number.",
    example: 'FLOOR("Estimate")',
  },
  format: {
    info: "Formats values with SQLite printf formatting rules.",
    example: "FORMAT('%d hours', \"Hours\")",
  },
  ifnull: {
    info: "Returns the first value unless it is null.",
    example: 'IFNULL("Nickname", "Name")',
  },
  iif: {
    info: "Returns one of two same-typed values based on a condition.",
    example: "IIF(\"Done\", 'Done', 'Open')",
  },
  instr: {
    info: "Returns the one-based position of text inside text.",
    example: "INSTR(\"Name\", 'Smith')",
  },
  length: {
    info: "Returns SQLite text length in Unicode code points.",
    example: 'LENGTH("Name")',
  },
  lower: {
    info: "Lowercases ASCII letters using SQLite built-in behavior.",
    example: 'LOWER("Code")',
  },
  max: {
    info: "Returns the SQLite scalar maximum; null propagates.",
    example: 'MAX("Score", 0)',
  },
  min: {
    info: "Returns the SQLite scalar minimum; null propagates.",
    example: 'MIN("Progress", 100)',
  },
  nullif: {
    info: "Returns null when two comparable values are equal.",
    example: "NULLIF(\"Status\", 'Unknown')",
  },
  printf: {
    info: "Alias of SQLite FORMAT.",
    example: "PRINTF('%.2f', \"Amount\")",
  },
  replace: {
    info: "Replaces every matching text occurrence.",
    example: "REPLACE(\"Name\", '-', ' ')",
  },
  round: {
    info: "Rounds a numeric value with optional decimal precision.",
    example: 'ROUND("Amount", 2)',
  },
  sign: {
    info: "Returns -1, 0, or 1 for a numeric value.",
    example: 'SIGN("Balance")',
  },
  strftime: {
    info: "Formats a date-time with a literal SQLite format.",
    example: "STRFTIME('%Y-%m', \"Created\")",
  },
  substr: {
    info: "Returns a one-based SQLite substring; negative values are supported.",
    example: 'SUBSTR("Name", 1, 8)',
  },
  substring: {
    info: "Alias of SQLite SUBSTR.",
    example: 'SUBSTRING("Name", 1, 8)',
  },
  trim: {
    info: "Trims spaces or a supplied character set from both ends.",
    example: 'TRIM("Name")',
  },
  typeof: {
    info: "Returns the SQLite storage class name for a value.",
    example: 'TYPEOF("Amount")',
  },
  unicode: {
    info: "Returns the Unicode code point of the first character.",
    example: 'UNICODE("Name")',
  },
  unixepoch: {
    info: "Returns Unix seconds for a date or date-time.",
    example: 'UNIXEPOCH("Created")',
  },
  upper: {
    info: "Uppercases ASCII letters using SQLite built-in behavior.",
    example: 'UPPER("Code")',
  },
}

export function eidosFileFormulaCompletions(
  fields: readonly EidosFileFieldInfo[],
  currentColumnName?: string,
  supportsToday = false
): EidosFileFormulaCompletion[] {
  const fieldCompletions = fields
    .filter(
      (field) =>
        !field.isHidden &&
        field.tableColumnName !== currentColumnName &&
        isFormulaScalarField(field)
    )
    .sort(
      (left, right) =>
        Number(isOptionalEidosFileSystemField(left)) -
        Number(isOptionalEidosFileSystemField(right))
    )
    .map<EidosFileFormulaCompletion>((field) => {
      const info = isOptionalEidosFileSystemField(field) ? "System" : field.type
      const reference = `"${field.name.replace(/"/g, '""')}"`
      return {
        id: `field:${field.tableName}:${field.tableColumnName}`,
        kind: "field",
        label: field.name,
        displayLabel: eidosFileFieldDisplayName(field),
        type: "variable",
        detail:
          field.tableColumnName === field.id
            ? info
            : `${field.tableColumnName} · ${info}`,
        info,
        insert: reference,
        example: reference,
        boost: 100,
      }
    })
  const fieldFunctionCompletions: EidosFileFormulaCompletion[] = []
  const syntaxCompletions: EidosFileFormulaCompletion[] = [
    {
      id: "syntax:cast",
      kind: "syntax",
      label: "CAST",
      type: "keyword",
      detail: "SQLite expression",
      info: "Converts a scalar to TEXT, INTEGER, or REAL.",
      example: 'CAST("Count" AS TEXT)',
      insert: "CAST( AS TEXT)",
      cursorOffset: -9,
    },
    {
      id: "syntax:case",
      kind: "syntax",
      label: "CASE",
      type: "keyword",
      detail: "SQLite expression",
      info: "Selects a same-typed result with searched CASE WHEN branches.",
      example: "CASE WHEN \"Done\" THEN 'Done' ELSE 'Open' END",
      insert: "CASE WHEN  THEN  ELSE  END",
      cursorOffset: -16,
    },
    {
      id: "syntax:is-null",
      kind: "syntax",
      label: "IS NULL",
      type: "keyword",
      detail: "SQLite expression",
      info: "Tests whether a scalar value is null.",
      example: '"Estimate" IS NULL',
      insert: "IS NULL",
    },
    {
      id: "syntax:is-not-null",
      kind: "syntax",
      label: "IS NOT NULL",
      type: "keyword",
      detail: "SQLite expression",
      info: "Tests whether a scalar value is not null.",
      example: '"Estimate" IS NOT NULL',
      insert: "IS NOT NULL",
    },
  ]
  const coreFunctionCompletions = (
    supportsToday
      ? [...EIDOS_FILE_FORMULA_FUNCTION_NAMES, "today" as const]
      : EIDOS_FILE_FORMULA_FUNCTION_NAMES
  ).map<EidosFileFormulaCompletion>((name) => {
    const label = name.toUpperCase()
    const detail = FUNCTION_DETAILS[name] ?? {
      info: `SQLite ${label} scalar function in the Eidos Formula profile.`,
      example: `${label}()`,
    }
    return {
      id: `function:${name}`,
      kind: "function",
      label,
      type: "function",
      detail: "function",
      info: detail.info,
      example: detail.example,
      insert: `${label}()`,
      cursorOffset: -1,
    }
  })
  return [
    ...fieldCompletions,
    ...fieldFunctionCompletions,
    ...syntaxCompletions,
    ...coreFunctionCompletions,
  ]
}

export function eidosFileFormulaCompletionSource(
  completions: readonly EidosFileFormulaCompletion[]
) {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[\w-]*/)
    if (!word || (word.from === word.to && !context.explicit)) return null
    return {
      from: word.from,
      options: completions.map((completion) => ({
        label: completion.label,
        type: completion.type,
        detail: completion.detail,
        info: completion.info,
        apply: (view, _selected, from, to) => {
          view.dispatch({
            changes: { from, to, insert: completion.insert },
            selection: {
              anchor:
                from +
                completion.insert.length +
                (completion.cursorOffset ?? 0),
            },
          })
        },
      })),
    }
  }
}
