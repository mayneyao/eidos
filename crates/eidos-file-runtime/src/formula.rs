//! Eidos File 1.0 Formula SQL compiler (`sqlite-3.45` profile).
//!
//! Parses Eidos formula source text, resolves double-quoted field references
//! against table fields (including recursive formula dependencies with cycle
//! detection), validates allowed SQLite scalar functions + `TODAY()`, and
//! emits a safe SQLite SQL expression.

use std::collections::{HashMap, HashSet};

use eidos_file_core::model::{FieldMeta, FieldType, FormulaFieldMeta, FormulaResultType};
use eidos_file_core::naming::quote_identifier;

use crate::contract::{RuntimeDiagnostic, RuntimeErrorPayload, RuntimeResult};

pub const FORMULA_CALENDAR_CTE: &str = r#""__eidos_formula_calendar"("today") AS (VALUES (?))"#;

pub(crate) fn initialize_functions(conn: &rusqlite::Connection) -> RuntimeResult<()> {
    use rusqlite::{functions::FunctionFlags, types::Value};
    // Prepare a legal invocation of each SQLite built-in in the Formula 1.0 profile.
    conn.prepare(
        "SELECT coalesce(1,2), ifnull(1,2), iif(1,2,3), nullif(1,2),
                abs(1), ceil(1), ceiling(1), floor(1), round(1), sign(1), max(1,2), min(1,2),
                char(65), concat('x'), concat_ws(',', 'x'), format('%s','x'), printf('%s','x'),
                instr('x','x'), length('x'), octet_length('x'), lower('x'), upper('x'),
                ltrim('x'), rtrim('x'), trim('x'), replace('x','x','y'), substr('x',1),
                substring('x',1), unicode('x'), glob('*','x'), like('%','x'),
                hex('x'), quote('x'), typeof(1), date('2000-01-01'), datetime('2000-01-01'),
                time('00:00'), julianday('2000-01-01'), unixepoch('2000-01-01'),
                strftime('%Y','2000-01-01'), timediff('2000-01-02','2000-01-01')",
    )
    .map_err(|error| RuntimeErrorPayload::new("unsupported-feature", error.to_string()))?;
    conn.create_scalar_function(
        "eidos_formula_json_string_size",
        1,
        FunctionFlags::SQLITE_UTF8
            | FunctionFlags::SQLITE_DETERMINISTIC
            | FunctionFlags::SQLITE_INNOCUOUS,
        |ctx| {
            let mut size = 2i64;
            for byte in ctx.get_raw(0).as_bytes()? {
                size += match byte {
                    34 | 92 | 8 | 9 | 10 | 12 | 13 => 2,
                    0..=31 => 6,
                    _ => 1,
                };
                if size > 1048576 {
                    break;
                }
            }
            Ok(size)
        },
    )
    .map_err(|error| RuntimeErrorPayload::new("adapter-error", error.to_string()))?;
    conn.create_scalar_function(
        "eidos_formula_arithmetic",
        3,
        FunctionFlags::SQLITE_UTF8
            | FunctionFlags::SQLITE_INNOCUOUS
            | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let op = ctx.get::<String>(0)?;
            let left = ctx.get::<Value>(1)?;
            let right = ctx.get::<Value>(2)?;
            if let (Value::Integer(a), Value::Integer(b)) = (&left, &right)
                && op != "/"
            {
                let result = match op.as_str() {
                    "+" => a.checked_add(*b),
                    "-" => a.checked_sub(*b),
                    "*" => a.checked_mul(*b),
                    "%" if *b == -1 => Some(0),
                    "%" => a.checked_rem(*b),
                    _ => None,
                };
                return Ok(result.map_or(Value::Null, Value::Integer));
            }
            let number = |v| match v {
                Value::Real(n) => Some(n),
                Value::Integer(n) => Some(n as f64),
                _ => None,
            };
            let (Some(a), Some(b)) = (number(left), number(right)) else {
                return Ok(Value::Null);
            };
            let value = match op.as_str() {
                "+" => a + b,
                "-" => a - b,
                "*" => a * b,
                "/" => a / b,
                _ => return Ok(Value::Null),
            };
            Ok(if value.is_finite() {
                Value::Real(if value == 0.0 { 0.0 } else { value })
            } else {
                Value::Null
            })
        },
    )
    .map_err(|error| RuntimeErrorPayload::new("adapter-error", error.to_string()))
}

const ALLOWED_FUNCTIONS: &[&str] = &[
    "acos",
    "acosh",
    "asin",
    "asinh",
    "atan",
    "atan2",
    "atanh",
    "cos",
    "cosh",
    "degrees",
    "exp",
    "json_array",
    "json_error_position",
    "json_object",
    "json_quote",
    "json_valid",
    "ln",
    "log",
    "log10",
    "log2",
    "mod",
    "pi",
    "pow",
    "power",
    "radians",
    "sin",
    "sinh",
    "sqrt",
    "tan",
    "tanh",
    "trunc",
    "abs",
    "ceil",
    "ceiling",
    "char",
    "coalesce",
    "concat",
    "concat_ws",
    "date",
    "datetime",
    "floor",
    "format",
    "glob",
    "hex",
    "ifnull",
    "iif",
    "instr",
    "julianday",
    "length",
    "like",
    "lower",
    "ltrim",
    "max",
    "min",
    "nullif",
    "octet_length",
    "printf",
    "quote",
    "replace",
    "round",
    "rtrim",
    "sign",
    "strftime",
    "substr",
    "substring",
    "time",
    "timediff",
    "today",
    "trim",
    "typeof",
    "unicode",
    "unixepoch",
    "upper",
];

const ALLOWED_KEYWORDS: &[&str] = &[
    "and", "as", "between", "case", "cast", "else", "end", "escape", "false", "glob", "in", "is",
    "like", "not", "null", "or", "then", "true", "when", "integer", "real", "text", "numeric",
];

#[derive(Debug, Clone)]
pub struct CompiledFormula {
    pub sql: String,
    pub inferred: Option<FormulaResultType>,
    pub dependency_field_ids: Vec<String>,
    pub uses_today: bool,
}

use eidos_file_core::formula_source::{Token, tokenize};

fn has_unknown_function(source: &str) -> bool {
    tokenize(source).is_ok_and(|tokens| {
        tokens.windows(2).any(|pair| {
            let [Token::Ident(name), Token::Symbol(open)] = pair else {
                return false;
            };
            let name = name.to_ascii_lowercase();
            open == "("
                && !ALLOWED_FUNCTIONS.contains(&name.as_str())
                && !ALLOWED_KEYWORDS.contains(&name.as_str())
        })
    })
}

pub(crate) fn unsupported_fields(
    fields: &[FieldMeta],
    formulas: &HashMap<String, FormulaFieldMeta>,
    lookups: &HashMap<String, eidos_file_core::model::LookupFieldMeta>,
) -> HashSet<String> {
    let mut blocked: HashSet<_> = formulas
        .values()
        .filter(|def| has_unknown_function(&def.source_text))
        .map(|def| def.field_id.clone())
        .collect();
    if blocked.is_empty() {
        return blocked;
    }
    let names: HashMap<_, _> = fields
        .iter()
        .map(|f| ((f.table_id.as_str(), f.name.as_str()), f.id.as_str()))
        .collect();
    let mut dependents = HashMap::<&str, Vec<&str>>::new();
    for field in fields {
        if let Some(formula) = formulas.get(&field.id)
            && let Ok(tokens) = tokenize(&formula.source_text)
        {
            for token in tokens {
                if let Token::QuotedIdent(name) = token
                    && let Some(id) = names.get(&(field.table_id.as_str(), name.as_str()))
                {
                    dependents.entry(id).or_default().push(&field.id);
                }
            }
        }
    }
    for lookup in lookups.values() {
        dependents
            .entry(&lookup.target_field_id)
            .or_default()
            .push(&lookup.field_id);
    }
    let mut queue: Vec<_> = blocked.iter().cloned().collect();
    while let Some(id) = queue.pop() {
        for dependent in dependents.get(id.as_str()).into_iter().flatten() {
            if blocked.insert((*dependent).to_owned()) {
                queue.push((*dependent).to_owned());
            }
        }
    }
    blocked
}

#[allow(clippy::result_large_err)]
pub(crate) fn type_error(message: &str) -> RuntimeDiagnostic {
    RuntimeDiagnostic {
        code: "formula-type-invalid".into(),
        severity: "error".into(),
        message: Some(message.into()),
        path: None,
        table_id: None,
        field_id: None,
        row_id: None,
        view_id: None,
    }
}

#[allow(clippy::result_large_err)]
pub(crate) fn check_result(
    compiled: CompiledFormula,
    expected: &str,
) -> Result<CompiledFormula, RuntimeDiagnostic> {
    if compiled
        .inferred
        .is_some_and(|kind| kind.as_str() != expected)
    {
        return Err(type_error(
            "Formula result differs from its declared result type",
        ));
    }
    Ok(compiled)
}

#[allow(clippy::result_large_err)]
pub fn compile_formula_expression(
    source_text: &str,
    fields: &[FieldMeta],
    formula_defs: &HashMap<String, FormulaFieldMeta>,
    self_field_id: Option<&str>,
    table_alias: Option<&str>,
) -> std::result::Result<CompiledFormula, RuntimeDiagnostic> {
    compile_with_lookups(
        source_text,
        fields,
        formula_defs,
        self_field_id,
        table_alias,
        &mut |_| Err(type_error("Expected scalar Formula field")),
    )
}

type LookupResolver<'a> =
    dyn FnMut(&FieldMeta) -> Result<(String, FormulaResultType, bool), RuntimeDiagnostic> + 'a;

#[allow(clippy::result_large_err)]
pub(crate) fn compile_with_lookups(
    source_text: &str,
    fields: &[FieldMeta],
    formula_defs: &HashMap<String, FormulaFieldMeta>,
    self_field_id: Option<&str>,
    table_alias: Option<&str>,
    resolve_lookup: &mut LookupResolver,
) -> std::result::Result<CompiledFormula, RuntimeDiagnostic> {
    let mut visiting = HashSet::new();
    if let Some(id) = self_field_id {
        visiting.insert(id.to_string());
    }
    compile_recursive(
        source_text,
        fields,
        formula_defs,
        &mut visiting,
        table_alias,
        resolve_lookup,
    )
}

#[allow(clippy::result_large_err)]
fn compile_recursive(
    source_text: &str,
    fields: &[FieldMeta],
    formula_defs: &HashMap<String, FormulaFieldMeta>,
    visiting: &mut HashSet<String>,
    table_alias: Option<&str>,
    resolve_lookup: &mut LookupResolver,
) -> std::result::Result<CompiledFormula, RuntimeDiagnostic> {
    if source_text.trim().is_empty() {
        return Err(RuntimeDiagnostic {
            code: "formula-parse-invalid".into(),
            severity: "error".into(),
            message: Some("Formula sourceText cannot be empty".into()),
            path: None,
            table_id: None,
            field_id: None,
            row_id: None,
            view_id: None,
        });
    }
    let tokens = tokenize(source_text).map_err(|msg| RuntimeDiagnostic {
        code: "formula-parse-invalid".into(),
        severity: "error".into(),
        message: Some(msg),
        path: None,
        table_id: None,
        field_id: None,
        row_id: None,
        view_id: None,
    })?;

    // Check balanced parentheses
    let mut depth: i32 = 0;
    for tok in &tokens {
        if let Token::Symbol(s) = tok {
            if s == "(" {
                depth += 1;
            } else if s == ")" {
                depth -= 1;
                if depth < 0 {
                    return Err(RuntimeDiagnostic {
                        code: "formula-parse-invalid".into(),
                        severity: "error".into(),
                        message: Some("Unmatched ')' in formula".into()),
                        path: None,
                        table_id: None,
                        field_id: None,
                        row_id: None,
                        view_id: None,
                    });
                }
            }
        }
    }
    if depth != 0 {
        return Err(RuntimeDiagnostic {
            code: "formula-parse-invalid".into(),
            severity: "error".into(),
            message: Some("Unmatched '(' in formula".into()),
            path: None,
            table_id: None,
            field_id: None,
            row_id: None,
            view_id: None,
        });
    }

    let mut bindings = HashMap::new();
    let mut deps = Vec::new();
    let mut dep_seen = HashSet::new();
    let mut uses_today = false;

    let mut idx = 0;
    while idx < tokens.len() {
        match &tokens[idx] {
            Token::QuotedIdent(name) => {
                let field =
                    fields
                        .iter()
                        .find(|f| f.name == *name)
                        .ok_or_else(|| RuntimeDiagnostic {
                            code: "formula-name-invalid".into(),
                            severity: "error".into(),
                            message: Some(format!("Unknown field reference: \"{name}\"")),
                            path: None,
                            table_id: None,
                            field_id: None,
                            row_id: None,
                            view_id: None,
                        })?;

                if dep_seen.insert(field.id.clone()) {
                    deps.push(field.id.clone());
                }

                if field.field_type == FieldType::Formula {
                    if !visiting.insert(field.id.clone()) {
                        return Err(RuntimeDiagnostic {
                            code: "semantic-cycle".into(),
                            severity: "error".into(),
                            message: Some(format!(
                                "Cyclic formula dependency on \"{}\"",
                                field.name
                            )),
                            path: None,
                            table_id: None,
                            field_id: Some(field.id.clone()),
                            row_id: None,
                            view_id: None,
                        });
                    }
                    let def = formula_defs
                        .get(&field.id)
                        .ok_or_else(|| RuntimeDiagnostic {
                            code: "formula-parse-invalid".into(),
                            severity: "error".into(),
                            message: Some(format!("Missing formula definition for {}", field.name)),
                            path: None,
                            table_id: None,
                            field_id: Some(field.id.clone()),
                            row_id: None,
                            view_id: None,
                        })?;
                    let sub = compile_recursive(
                        &def.source_text,
                        fields,
                        formula_defs,
                        visiting,
                        table_alias,
                        resolve_lookup,
                    )?;
                    visiting.remove(&field.id);
                    if sub.uses_today {
                        uses_today = true;
                    }
                    bindings.insert(name.clone(), (format!("({})", sub.sql), def.result_type));
                } else if field.field_type == FieldType::Lookup {
                    let (sql, kind, clock) = resolve_lookup(field)?;
                    uses_today |= clock;
                    bindings.insert(name.clone(), (sql, kind));
                } else if let Some(phys) = &field.physical_name {
                    let quoted = quote_identifier(phys).map_err(|e| RuntimeDiagnostic {
                        code: "formula-parse-invalid".into(),
                        severity: "error".into(),
                        message: Some(e.to_string()),
                        path: None,
                        table_id: None,
                        field_id: Some(field.id.clone()),
                        row_id: None,
                        view_id: None,
                    })?;
                    let kind = if field.field_type == FieldType::Select {
                        FormulaResultType::Text
                    } else {
                        FormulaResultType::from_spec_str(field.field_type.as_str())
                            .map_err(|_| type_error("Expected scalar Formula field"))?
                    };
                    let sql = if let Some(alias) = table_alias {
                        format!("{alias}.{quoted}")
                    } else {
                        quoted
                    };
                    bindings.insert(name.clone(), (sql, kind));
                } else {
                    return Err(RuntimeDiagnostic {
                        code: "formula-type-invalid".into(),
                        severity: "error".into(),
                        message: Some(format!(
                            "Virtual field \"{}\" cannot be referenced in formula",
                            field.name
                        )),
                        path: None,
                        table_id: None,
                        field_id: Some(field.id.clone()),
                        row_id: None,
                        view_id: None,
                    });
                }
            }
            Token::Ident(ident) => {
                let lower = ident.to_ascii_lowercase();
                let next_is_lparen =
                    matches!(tokens.get(idx + 1), Some(Token::Symbol(s)) if s == "(");
                if next_is_lparen {
                    if lower != "cast" && !ALLOWED_FUNCTIONS.contains(&lower.as_str()) {
                        return Err(RuntimeDiagnostic {
                            code: "formula-parse-invalid".into(),
                            severity: "error".into(),
                            message: Some(format!("Unsupported formula function: {ident}")),
                            path: None,
                            table_id: None,
                            field_id: None,
                            row_id: None,
                            view_id: None,
                        });
                    }
                    if lower == "today" {
                        // TODAY() takes 0 arguments
                        if !matches!(tokens.get(idx + 2), Some(Token::Symbol(s)) if s == ")") {
                            return Err(RuntimeDiagnostic {
                                code: "formula-parse-invalid".into(),
                                severity: "error".into(),
                                message: Some("TODAY() accepts no arguments".into()),
                                path: None,
                                table_id: None,
                                field_id: None,
                                row_id: None,
                                view_id: None,
                            });
                        }
                        uses_today = true;
                        idx += 3;
                        continue;
                    }
                } else if !ALLOWED_KEYWORDS.contains(&lower.as_str()) {
                    return Err(RuntimeDiagnostic {
                        code: "formula-name-invalid".into(),
                        severity: "error".into(),
                        message: Some(format!(
                            "Unquoted identifier {ident:?} is not allowed; quote field names with double quotes"
                        )),
                        path: None,
                        table_id: None,
                        field_id: None,
                        row_id: None,
                        view_id: None,
                    });
                }
            }
            _ => {}
        }
        idx += 1;
    }

    let (sql, inferred) = eidos_file_core::formula_source::compile_bound_source(tokens, &bindings)
        .map_err(|e| type_error(&e.to_string()))?;
    // Normalize at each formula boundary, including references to other
    // formulas. SQLite's DATETIME() returns a space-separated timestamp.
    // strftime propagates NULL and evaluates the expression only once.
    let sql = match inferred {
        Some(FormulaResultType::Datetime) => format!("strftime('%Y-%m-%dT%H:%M:%fZ', ({sql}))"),
        Some(FormulaResultType::Date) => format!("strftime('%Y-%m-%d', ({sql}), '+0 days')"),
        _ => sql,
    };
    Ok(CompiledFormula {
        sql,
        inferred,
        dependency_field_ids: deps,
        uses_today,
    })
}

pub fn coerce_formula_sql_value(
    value: rusqlite::types::Value,
    result_type: &str,
) -> RuntimeResult<serde_json::Value> {
    use rusqlite::types::Value as SqlValue;
    match value {
        SqlValue::Null => Ok(serde_json::Value::Null),
        SqlValue::Integer(i) => match result_type {
            "integer" => Ok(serde_json::Value::String(i.to_string())),
            "checkbox" => Ok(serde_json::Value::Bool(i != 0)),
            "text" | "url" | "date" | "datetime" => Ok(serde_json::Value::String(i.to_string())),
            _ => Ok(serde_json::json!(i as f64)),
        },
        SqlValue::Real(f) => {
            if !f.is_finite() {
                return Err(RuntimeErrorPayload::new(
                    "invalid-formula",
                    "Formula produced non-finite number",
                ));
            }
            let normalized = if f == 0.0 { 0.0 } else { f };
            match result_type {
                "integer" => Ok(serde_json::Value::String((normalized as i64).to_string())),
                "checkbox" => Ok(serde_json::Value::Bool(normalized != 0.0)),
                "text" => Ok(serde_json::Value::String(normalized.to_string())),
                _ => Ok(serde_json::json!(normalized)),
            }
        }
        SqlValue::Text(s) => match result_type {
            "checkbox" => Ok(serde_json::Value::Bool(!s.is_empty() && s != "0")),
            "number" => s
                .parse::<f64>()
                .ok()
                .filter(|v| v.is_finite())
                .map(|v| serde_json::json!(v))
                .ok_or_else(|| {
                    RuntimeErrorPayload::new("invalid-formula", "Formula did not return a number")
                }),
            "integer" => s
                .parse::<i64>()
                .map(|v| serde_json::Value::String(v.to_string()))
                .map_err(|_| {
                    RuntimeErrorPayload::new("invalid-formula", "Formula did not return an integer")
                }),
            _ => Ok(serde_json::Value::String(s)),
        },
        SqlValue::Blob(_) => Err(RuntimeErrorPayload::new(
            "invalid-formula",
            "Formula cannot return BLOB",
        )),
    }
}
