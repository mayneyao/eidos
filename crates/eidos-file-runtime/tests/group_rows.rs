use std::collections::HashMap;
use std::ffi::{CStr, c_int, c_void};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use eidos_file_core::query::{FilterNode, NullsOrder, RowQuery, SortDirection, SortTerm};
use eidos_file_core::rows::RowChange;
use eidos_file_core::view_ops::{SavedViewQuery, ViewChange, ViewMutationRequest};
use eidos_file_core::view_row_order::ViewRowPlacement;
use eidos_file_runtime::{
    AggregateItem, AggregateResult, CalendarContext, GetSnapshotRequest, GroupRequest,
    GroupRowsRequest, ProjectionSpec, QueryRowsRequest, ReorderViewRowsRequest, RowMutationRequest,
    RustRuntimeService, SchemaMutationRequest, SchemaPreflightRequest,
};
use serde_json::{Map, Value, json};

/// Counts SQLite SELECT statements executed on `service.connection()` during `f`.
fn count_select_queries<T>(
    service: &mut RustRuntimeService,
    f: impl FnOnce(&mut RustRuntimeService) -> T,
) -> (T, usize) {
    unsafe extern "C" fn trace_cb(
        mask: u32,
        ctx: *mut c_void,
        _p: *mut c_void,
        x: *mut c_void,
    ) -> c_int {
        if mask == rusqlite::ffi::SQLITE_TRACE_STMT && !x.is_null() {
            let sql = unsafe { CStr::from_ptr(x as *const std::os::raw::c_char) }.to_string_lossy();
            let trimmed = sql.trim_start();
            // Count data queries (SELECT / WITH), ignoring transaction control and schema cache reads
            if (trimmed.starts_with("SELECT") || trimmed.starts_with("WITH"))
                && !trimmed.contains("eidos__")
            {
                let counter = unsafe { &*(ctx as *const AtomicUsize) };
                counter.fetch_add(1, Ordering::Relaxed);
            }
        }
        0
    }

    let counter = Arc::new(AtomicUsize::new(0));
    let ctx_ptr = Arc::as_ptr(&counter) as *mut c_void;
    unsafe {
        rusqlite::ffi::sqlite3_trace_v2(
            service.connection().handle(),
            rusqlite::ffi::SQLITE_TRACE_STMT,
            Some(trace_cb),
            ctx_ptr,
        );
    }
    let result = f(service);
    unsafe {
        rusqlite::ffi::sqlite3_trace_v2(
            service.connection().handle(),
            0,
            None,
            std::ptr::null_mut(),
        );
    }
    (result, counter.load(Ordering::Relaxed))
}

fn apply_schema(
    svc: &mut RustRuntimeService,
    rev: &str,
    change: Value,
) -> (String, HashMap<String, String>) {
    let plan = svc
        .preflight_schema(&SchemaPreflightRequest {
            change,
            expected_revision: rev.to_string(),
        })
        .unwrap();
    let res = svc
        .mutate_schema(&SchemaMutationRequest {
            plan_token: plan.plan_token,
            expected_revision: rev.to_string(),
            actions_hash: plan.actions_hash,
            confirm_lossy: None,
        })
        .unwrap();
    let mut ids = HashMap::new();
    for o in &res.created_objects {
        if let (Some(ck), Some(id)) = (o["clientKey"].as_str(), o["id"].as_str()) {
            ids.insert(ck.to_string(), id.to_string());
        }
    }
    (res.revision, ids)
}

fn insert_rows(
    svc: &mut RustRuntimeService,
    table_id: &str,
    rev: &str,
    rows: Vec<(&str, Map<String, Value>)>,
) -> (String, HashMap<String, String>) {
    let changes = rows
        .into_iter()
        .map(|(ck, values)| RowChange::Create {
            client_key: ck.to_string(),
            values,
            placement: None,
        })
        .collect();
    let res = svc
        .mutate_rows(&RowMutationRequest {
            creation_query: None,
            calendar: None,
            creation_context: None,
            table_id: table_id.to_string(),
            expected_revision: rev.to_string(),
            returning: None,
            changes,
        })
        .unwrap();
    let mut ids = HashMap::new();
    for c in res.created {
        ids.insert(c.client_key, c.row_id);
    }
    (res.revision, ids)
}

#[test]
fn group_rows_query_count_is_constant_regardless_of_group_count() {
    let dir = tempfile::tempdir().unwrap();
    let mut svc = RustRuntimeService::create(&dir.path().join("qcount.eidos"), "QCount").unwrap();
    let rev0 = svc
        .get_snapshot(&GetSnapshotRequest::default())
        .unwrap()
        .revision;

    let (rev1, ids) = apply_schema(
        &mut svc,
        &rev0,
        json!({
            "kind": "create-table",
            "clientKey": "t",
            "name": "Items",
            "position": "0",
            "labelFieldClientKey": "name",
            "fields": [
                {"clientKey": "name", "name": "Name", "kind": "text", "position": "0"},
                {"clientKey": "cat", "name": "Category", "kind": "text", "position": "1"},
                {"clientKey": "score", "name": "Score", "kind": "number", "position": "2"}
            ]
        }),
    );
    let table_id = ids["t"].clone();
    let f_name = ids["name"].clone();
    let f_cat = ids["cat"].clone();
    let f_score = ids["score"].clone();

    let mut row_specs = Vec::new();
    for g in 0..25 {
        for r in 0..4 {
            let mut m = Map::new();
            m.insert(f_name.clone(), json!(format!("item-{g:02}-{r}")));
            m.insert(f_cat.clone(), json!(format!("cat-{g:02}")));
            m.insert(f_score.clone(), json!((g * 10 + r) as f64));
            row_specs.push((Box::leak(format!("r-{g}-{r}").into_boxed_str()) as &str, m));
        }
    }
    let _ = insert_rows(&mut svc, &table_id, &rev1, row_specs);

    // Warm schema cache before counting queries
    let _ = svc.get_snapshot(&GetSnapshotRequest::default()).unwrap();

    let make_req = |group_limit: usize, rows_per_group: usize| GroupRequest {
        calendar: None,
        reference_instant: None,
        table_id: table_id.clone(),
        query: RowQuery::default(),
        group_by: vec![f_cat.clone()],
        aggregates: vec![
            AggregateItem::CountAll {
                key: "cnt_all".into(),
            },
            AggregateItem::Count {
                key: "cnt".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::DistinctCount {
                key: "dcnt".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::Sum {
                key: "sum".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::Average {
                key: "avg".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::Min {
                key: "min".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::Max {
                key: "max".into(),
                field_id: f_score.clone(),
            },
            AggregateItem::Statistics {
                key: "stats".into(),
                field_id: f_score.clone(),
            },
        ],
        projection: ProjectionSpec {
            fields: vec![f_name.clone(), f_score.clone()],
            resolve_relations: Vec::new(),
        },
        group_limit,
        rows_per_group,
        cursor: None,
        direction: None,
    };

    // 5 groups with rows_per_group > 0 -> at most 2 SQLite data queries
    let (page5, queries_5) =
        count_select_queries(&mut svc, |s| s.group_rows(&make_req(5, 2)).unwrap());
    assert_eq!(page5.groups.len(), 5);
    assert_eq!(
        queries_5, 2,
        "expected 2 SQLite queries for 5 groups, got {queries_5}"
    );

    // 20 groups with rows_per_group > 0 -> STILL 2 SQLite data queries (was 41 before!)
    let (page20, queries_20) =
        count_select_queries(&mut svc, |s| s.group_rows(&make_req(20, 2)).unwrap());
    assert_eq!(page20.groups.len(), 20);
    assert_eq!(
        queries_20, 2,
        "expected 2 SQLite queries for 20 groups, got {queries_20}"
    );

    // 20 groups with rows_per_group == 0 -> ONLY 1 SQLite data query (folded GROUP BY)
    let (page20_no_rows, queries_20_no_rows) =
        count_select_queries(&mut svc, |s| s.group_rows(&make_req(20, 0)).unwrap());
    assert_eq!(page20_no_rows.groups.len(), 20);
    assert_eq!(
        queries_20_no_rows, 1,
        "expected 1 SQLite query when rows_per_group == 0, got {queries_20_no_rows}"
    );
}

#[test]
fn group_rows_null_keys_multi_column_backward_and_pagination() {
    let dir = tempfile::tempdir().unwrap();
    let mut svc = RustRuntimeService::create(&dir.path().join("nulls.eidos"), "Nulls").unwrap();
    let rev0 = svc
        .get_snapshot(&GetSnapshotRequest::default())
        .unwrap()
        .revision;

    let (rev1, ids) = apply_schema(
        &mut svc,
        &rev0,
        json!({
            "kind": "create-table",
            "clientKey": "t",
            "name": "Tasks",
            "position": "0",
            "labelFieldClientKey": "title",
            "fields": [
                {"clientKey": "title", "name": "Title", "kind": "text", "position": "0"},
                {"clientKey": "g1", "name": "G1", "kind": "text", "position": "1", "nullable": true},
                {"clientKey": "g2", "name": "G2", "kind": "integer", "position": "2", "nullable": true},
                {"clientKey": "score", "name": "Score", "kind": "number", "position": "3", "nullable": true}
            ]
        }),
    );
    let table_id = ids["t"].clone();
    let f_title = ids["title"].clone();
    let f_g1 = ids["g1"].clone();
    let f_g2 = ids["g2"].clone();
    let f_score = ids["score"].clone();

    // Create 5 distinct (g1, g2) groups including NULL in g1, NULL in g2, and NULL in both:
    // (NULL, NULL), (NULL, 1), ("a", NULL), ("a", 1), ("b", 2)
    let data: Vec<(&str, Value, Value, Value)> = vec![
        ("nn1", Value::Null, Value::Null, json!(10.0)),
        ("nn2", Value::Null, Value::Null, json!(20.0)),
        ("nn3", Value::Null, Value::Null, Value::Null),
        ("n1_1", Value::Null, json!("1"), json!(5.0)),
        ("a_n1", json!("a"), Value::Null, json!(100.0)),
        ("a_n2", json!("a"), Value::Null, json!(50.0)),
        ("a_n3", json!("a"), Value::Null, json!(75.0)),
        ("a_1_1", json!("a"), json!("1"), json!(1.0)),
        ("b_2_1", json!("b"), json!("2"), json!(9.0)),
    ];
    let rows = data
        .into_iter()
        .map(|(title, g1, g2, score)| {
            let mut m = Map::new();
            m.insert(f_title.clone(), json!(title));
            m.insert(f_g1.clone(), g1);
            m.insert(f_g2.clone(), g2);
            m.insert(f_score.clone(), score);
            (title, m)
        })
        .collect();
    let _ = insert_rows(&mut svc, &table_id, &rev1, rows);

    let sort_query = RowQuery {
        filter: None,
        search: None,
        sort: Some(vec![SortTerm {
            field_id: f_score.clone(),
            direction: SortDirection::Desc,
            nulls: Some(NullsOrder::First),
        }]),
        manual_order_view_id: None,
    };

    // Page 1 (2 groups)
    let p1 = svc
        .group_rows(&GroupRequest {
            calendar: None,
            reference_instant: None,
            table_id: table_id.clone(),
            query: sort_query.clone(),
            group_by: vec![f_g1.clone(), f_g2.clone()],
            aggregates: vec![
                AggregateItem::Sum {
                    key: "sum".into(),
                    field_id: f_score.clone(),
                },
                AggregateItem::Count {
                    key: "non_null".into(),
                    field_id: f_score.clone(),
                },
            ],
            projection: ProjectionSpec {
                fields: vec![f_title.clone(), f_score.clone()],
                resolve_relations: Vec::new(),
            },
            group_limit: 2,
            rows_per_group: 1,
            cursor: None,
            direction: None,
        })
        .unwrap();

    assert_eq!(p1.groups.len(), 2);
    assert_eq!(p1.groups[0].key, vec![Value::Null, Value::Null]);
    assert_eq!(p1.groups[0].count, "3");
    assert_eq!(
        serde_json::to_value(&p1.groups[0].aggregates).unwrap(),
        serde_json::to_value(vec![
            AggregateResult::Value {
                key: "sum".into(),
                value: json!(30.0)
            },
            AggregateResult::Value {
                key: "non_null".into(),
                value: json!("2")
            }
        ])
        .unwrap()
    );
    // Score DESC NULLS FIRST -> nn3 (NULL), then nn2 (20.0), then nn1 (10.0)
    assert_eq!(p1.groups[0].rows.len(), 1);
    assert_eq!(p1.groups[0].rows[0].values[0], json!("nn3"));
    let mut row_cursor = p1.groups[0]
        .next_row_cursor
        .clone()
        .expect("NULL,NULL group has 3 rows so must have next_row_cursor");

    // Paginate remaining rows inside the (NULL, NULL) group using query_group_rows
    let mut remaining_titles = Vec::new();
    loop {
        let gp = svc
            .query_group_rows(&GroupRowsRequest {
                calendar: None,
                reference_instant: None,
                cursor: row_cursor,
                limit: 1,
                direction: None,
            })
            .unwrap();
        assert_eq!(gp.group_key, vec![Value::Null, Value::Null]);
        for row in gp.rows {
            remaining_titles.push(row.values[0].as_str().unwrap().to_string());
        }
        match gp.next_cursor {
            Some(c) => row_cursor = c,
            None => break,
        }
    }
    assert_eq!(remaining_titles, vec!["nn2", "nn1"]);

    // Page 2 forward
    let p2 = svc
        .group_rows(&GroupRequest {
            calendar: None,
            reference_instant: None,
            table_id: table_id.clone(),
            query: sort_query.clone(),
            group_by: vec![f_g1.clone(), f_g2.clone()],
            aggregates: vec![
                AggregateItem::Sum {
                    key: "sum".into(),
                    field_id: f_score.clone(),
                },
                AggregateItem::Count {
                    key: "non_null".into(),
                    field_id: f_score.clone(),
                },
            ],
            projection: ProjectionSpec {
                fields: vec![f_title.clone(), f_score.clone()],
                resolve_relations: Vec::new(),
            },
            group_limit: 2,
            rows_per_group: 1,
            cursor: p1.next_cursor.clone(),
            direction: None,
        })
        .unwrap();
    assert_eq!(p2.groups.len(), 2);
    assert_eq!(p2.groups[0].key, vec![json!("a"), Value::Null]);
    assert_eq!(p2.groups[1].key, vec![json!("a"), json!("1")]);

    // Backward from p2.previous_cursor should return the exact same groups as p1!
    let back = svc
        .group_rows(&GroupRequest {
            calendar: None,
            reference_instant: None,
            table_id: table_id.clone(),
            query: sort_query,
            group_by: vec![f_g1, f_g2],
            aggregates: vec![
                AggregateItem::Sum {
                    key: "sum".into(),
                    field_id: f_score.clone(),
                },
                AggregateItem::Count {
                    key: "non_null".into(),
                    field_id: f_score,
                },
            ],
            projection: ProjectionSpec {
                fields: vec![f_title.clone(), ids["score"].clone()],
                resolve_relations: Vec::new(),
            },
            group_limit: 2,
            rows_per_group: 1,
            cursor: p2.previous_cursor.clone(),
            direction: Some("backward".into()),
        })
        .unwrap();
    assert_eq!(back.groups.len(), p1.groups.len());
    for (a, b) in back.groups.iter().zip(p1.groups.iter()) {
        assert_eq!(a.key, b.key);
        assert_eq!(a.count, b.count);
        assert_eq!(
            serde_json::to_value(&a.aggregates).unwrap(),
            serde_json::to_value(&b.aggregates).unwrap()
        );
        assert_eq!(
            serde_json::to_value(&a.rows).unwrap(),
            serde_json::to_value(&b.rows).unwrap()
        );
    }
}

#[test]
fn group_rows_distinct_values_and_truncation() {
    let dir = tempfile::tempdir().unwrap();
    let mut svc =
        RustRuntimeService::create(&dir.path().join("distinct.eidos"), "Distinct").unwrap();
    let rev0 = svc
        .get_snapshot(&GetSnapshotRequest::default())
        .unwrap()
        .revision;

    let (rev1, ids) = apply_schema(
        &mut svc,
        &rev0,
        json!({
            "kind": "create-table",
            "clientKey": "t",
            "name": "Logs",
            "position": "0",
            "labelFieldClientKey": "msg",
            "fields": [
                {"clientKey": "msg", "name": "Msg", "kind": "text", "position": "0"},
                {"clientKey": "grp", "name": "Grp", "kind": "text", "position": "1", "nullable": true},
                {"clientKey": "tag", "name": "Tag", "kind": "text", "position": "2", "nullable": true}
            ]
        }),
    );
    let table_id = ids["t"].clone();
    let f_msg = ids["msg"].clone();
    let f_grp = ids["grp"].clone();
    let f_tag = ids["tag"].clone();

    let rows_data = vec![
        ("m1", json!("g1"), json!("c")),
        ("m2", json!("g1"), json!("a")),
        ("m3", json!("g1"), json!("b")),
        ("m4", json!("g1"), json!("a")),
        ("m5", json!("g2"), json!("x")),
        ("m6", json!("g2"), Value::Null),
        ("m7", Value::Null, json!("z")),
    ];
    let rows = rows_data
        .into_iter()
        .map(|(msg, grp, tag)| {
            let mut m = Map::new();
            m.insert(f_msg.clone(), json!(msg));
            m.insert(f_grp.clone(), grp);
            m.insert(f_tag.clone(), tag);
            (msg, m)
        })
        .collect();
    let _ = insert_rows(&mut svc, &table_id, &rev1, rows);
    let _ = svc.get_snapshot(&GetSnapshotRequest::default()).unwrap();

    let (page, query_count) = count_select_queries(&mut svc, |s| {
        s.group_rows(&GroupRequest {
            calendar: None,
            reference_instant: None,
            table_id: table_id.clone(),
            query: RowQuery::default(),
            group_by: vec![f_grp.clone()],
            aggregates: vec![
                AggregateItem::CountAll { key: "cnt".into() },
                AggregateItem::DistinctValues {
                    key: "tags".into(),
                    field_id: f_tag.clone(),
                    limit: 2,
                },
            ],
            projection: ProjectionSpec {
                fields: vec![f_msg.clone()],
                resolve_relations: Vec::new(),
            },
            group_limit: 10,
            rows_per_group: 2,
            cursor: None,
            direction: None,
        })
        .unwrap()
    });

    // 1 GROUP BY + 1 DistinctValues windowed query + 1 top-K rows windowed query = 3
    assert_eq!(query_count, 3);
    assert_eq!(page.groups.len(), 3);
    // Group 0: NULL -> ["z"], truncated = false
    assert_eq!(page.groups[0].key, vec![Value::Null]);
    assert_eq!(
        serde_json::to_value(&page.groups[0].aggregates[1]).unwrap(),
        serde_json::to_value(AggregateResult::DistinctValues {
            key: "tags".into(),
            values: vec![json!("z")],
            truncated: false
        })
        .unwrap()
    );
    // Group 1: "g1" -> ["a", "b"], truncated = true (had a, b, c)
    assert_eq!(page.groups[1].key, vec![json!("g1")]);
    assert_eq!(
        serde_json::to_value(&page.groups[1].aggregates[1]).unwrap(),
        serde_json::to_value(AggregateResult::DistinctValues {
            key: "tags".into(),
            values: vec![json!("a"), json!("b")],
            truncated: true
        })
        .unwrap()
    );
    // Group 2: "g2" -> ["x"], truncated = false (NULL excluded)
    assert_eq!(page.groups[2].key, vec![json!("g2")]);
    assert_eq!(
        serde_json::to_value(&page.groups[2].aggregates[1]).unwrap(),
        serde_json::to_value(AggregateResult::DistinctValues {
            key: "tags".into(),
            values: vec![json!("x")],
            truncated: false
        })
        .unwrap()
    );
}

#[test]
fn group_rows_formulas_calendar_lookups_and_resolved_relations() {
    let dir = tempfile::tempdir().unwrap();
    let mut svc = RustRuntimeService::create(&dir.path().join("rich.eidos"), "Rich").unwrap();
    let rev0 = svc
        .get_snapshot(&GetSnapshotRequest::default())
        .unwrap()
        .revision;

    let (rev1, dept_ids) = apply_schema(
        &mut svc,
        &rev0,
        json!({
            "kind": "create-table",
            "clientKey": "depts",
            "name": "Departments",
            "position": "0",
            "labelFieldClientKey": "dname",
            "fields": [
                {"clientKey": "dname", "name": "Name", "kind": "text", "position": "0"}
            ]
        }),
    );
    let dept_table = dept_ids["depts"].clone();
    let f_dname = dept_ids["dname"].clone();

    let (rev2, emp_ids) = apply_schema(
        &mut svc,
        &rev1,
        json!({
            "kind": "create-table",
            "clientKey": "emps",
            "name": "Employees",
            "position": "1",
            "labelFieldClientKey": "ename",
            "fields": [
                {"clientKey": "ename", "name": "Name", "kind": "text", "position": "0"},
                {"clientKey": "salary", "name": "Salary", "kind": "number", "position": "1"},
                {"clientKey": "bonus", "name": "Bonus", "kind": "formula", "position": "3",
                 "definition": {"sourceText": "\"Salary\" * 2", "resultType": "number"}},
                {"clientKey": "today_f", "name": "TodayF", "kind": "formula", "position": "4",
                 "definition": {"sourceText": "today()", "resultType": "date"}}
            ]
        }),
    );
    let emp_table = emp_ids["emps"].clone();
    let f_ename = emp_ids["ename"].clone();
    let f_salary = emp_ids["salary"].clone();
    let f_bonus = emp_ids["bonus"].clone();
    let f_today = emp_ids["today_f"].clone();

    let (rev2b, rel_ids) = apply_schema(
        &mut svc,
        &rev2,
        json!({
            "kind": "create-field",
            "tableId": emp_table,
            "field": {
                "clientKey": "dept",
                "name": "Dept",
                "kind": "relation",
                "position": "2",
                "definition": {
                    "targetTableId": dept_table,
                    "cardinality": "one",
                    "direction": "forward"
                }
            }
        }),
    );
    let f_dept = rel_ids["dept"].clone();

    // Add lookup field DeptName -> Departments.Name (aggregate = "first" makes it a scalar lookup)
    let (rev3, lk_ids) = apply_schema(
        &mut svc,
        &rev2b,
        json!({
            "kind": "create-field",
            "tableId": emp_table,
            "field": {
                "clientKey": "dept_name",
                "name": "DeptName",
                "kind": "lookup",
                "position": "5",
                "definition": {
                    "relationFieldId": f_dept,
                    "targetFieldId": f_dname,
                    "aggregate": "first"
                }
            }
        }),
    );
    let f_dept_name = lk_ids["dept_name"].clone();

    let mut d_eng = Map::new();
    d_eng.insert(f_dname.clone(), json!("Engineering"));
    let mut d_sales = Map::new();
    d_sales.insert(f_dname.clone(), json!("Sales"));
    let (rev4, d_rows) = insert_rows(
        &mut svc,
        &dept_table,
        &rev3,
        vec![("eng", d_eng), ("sales", d_sales)],
    );

    let make_emp = |name: &'static str, salary: f64, dept_row: &str| {
        let mut m = Map::new();
        m.insert(f_ename.clone(), json!(name));
        m.insert(f_salary.clone(), json!(salary));
        m.insert(f_dept.clone(), json!([dept_row]));
        (name, m)
    };
    let _ = insert_rows(
        &mut svc,
        &emp_table,
        &rev4,
        vec![
            make_emp("Alice", 100.0, &d_rows["eng"]),
            make_emp("Bob", 150.0, &d_rows["eng"]),
            make_emp("Carol", 80.0, &d_rows["sales"]),
        ],
    );

    let calendar = Some(CalendarContext {
        time_zone: Some("Asia/Shanghai".into()),
        time_zone_data: Some("2026f".into()),
        week_starts_on: Some(1),
    });
    let ref_instant = Some("2026-11-26T16:30:00.000Z".into()); // 2026-11-27 in Asia/Shanghai

    let page = svc
        .group_rows(&GroupRequest {
            calendar,
            reference_instant: ref_instant.clone(),
            table_id: emp_table.clone(),
            query: RowQuery::default(),
            group_by: vec![f_dept_name.clone()],
            aggregates: vec![AggregateItem::Sum {
                key: "bonus_sum".into(),
                field_id: f_bonus.clone(),
            }],
            projection: ProjectionSpec {
                fields: vec![
                    f_ename.clone(),
                    f_bonus.clone(),
                    f_today.clone(),
                    f_dept_name.clone(),
                    f_dept.clone(),
                ],
                resolve_relations: vec![f_dept.clone()],
            },
            group_limit: 10,
            rows_per_group: 5,
            cursor: None,
            direction: None,
        })
        .unwrap();

    assert_eq!(page.reference_instant, ref_instant);
    assert_eq!(page.groups.len(), 2);

    // Engineering: Alice (bonus 200) + Bob (bonus 300) = 500
    assert_eq!(page.groups[0].key, vec![json!("Engineering")]);
    assert_eq!(page.groups[0].count, "2");
    assert_eq!(
        serde_json::to_value(&page.groups[0].aggregates).unwrap(),
        serde_json::to_value(vec![AggregateResult::Value {
            key: "bonus_sum".into(),
            value: json!(500.0)
        }])
        .unwrap()
    );
    assert_eq!(page.groups[0].rows.len(), 2);
    for row in &page.groups[0].rows {
        assert_eq!(row.values[2], json!("2026-11-27")); // today() in Asia/Shanghai
        assert_eq!(row.values[3], json!("Engineering")); // lookup populated in batch
        let resolved = row
            .resolved_relations
            .as_ref()
            .expect("resolved_relations populated in batch");
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].items[0]["label"], json!("Engineering"));
    }

    // Sales: Carol (bonus 160)
    assert_eq!(page.groups[1].key, vec![json!("Sales")]);
    assert_eq!(page.groups[1].count, "1");
    assert_eq!(
        serde_json::to_value(&page.groups[1].aggregates).unwrap(),
        serde_json::to_value(vec![AggregateResult::Value {
            key: "bonus_sum".into(),
            value: json!(160.0)
        }])
        .unwrap()
    );
    assert_eq!(page.groups[1].rows[0].values[0], json!("Carol"));
    assert_eq!(page.groups[1].rows[0].values[1], json!(160.0));
}

#[test]
fn group_rows_manual_order_view_id_and_query_group_rows() {
    let dir = tempfile::tempdir().unwrap();
    let mut svc = RustRuntimeService::create(&dir.path().join("manual.eidos"), "Manual").unwrap();
    let rev0 = svc
        .get_snapshot(&GetSnapshotRequest::default())
        .unwrap()
        .revision;

    let (rev1, ids) = apply_schema(
        &mut svc,
        &rev0,
        json!({
            "kind": "create-table",
            "clientKey": "t",
            "name": "Board",
            "position": "0",
            "labelFieldClientKey": "title",
            "fields": [
                {"clientKey": "title", "name": "Title", "kind": "text", "position": "0"},
                {"clientKey": "status", "name": "Status", "kind": "text", "position": "1"}
            ]
        }),
    );
    let table_id = ids["t"].clone();
    let f_title = ids["title"].clone();
    let f_status = ids["status"].clone();

    let view_res = svc
        .mutate_view(&ViewMutationRequest {
            expected_revision: rev1,
            calendar_query_version: None,
            calendar_window_version: None,
            changes: vec![ViewChange::CreateView {
                client_key: "v".into(),
                table_id: table_id.clone(),
                name: "Board View".into(),
                view_type: "grid".into(),
                query: SavedViewQuery::default(),
                layout: json!({}),
                position: "0".into(),
            }],
        })
        .unwrap();
    let rev2 = view_res.revision;
    let view_id = view_res.created_views[0].view_id.clone();

    let make_row = |title: &'static str, status: &str| {
        let mut m = Map::new();
        m.insert(f_title.clone(), json!(title));
        m.insert(f_status.clone(), json!(status));
        (title, m)
    };
    let (rev3, r_ids) = insert_rows(
        &mut svc,
        &table_id,
        &rev2,
        vec![
            make_row("A", "todo"),
            make_row("B", "todo"),
            make_row("C", "todo"),
            make_row("X", "done"),
            make_row("Y", "done"),
        ],
    );

    // Reorder: move C to start -> todo order becomes [C, A, B]; move Y before X -> done order [Y, X]
    let r1 = svc
        .reorder_view_rows(&ReorderViewRowsRequest {
            view_id: view_id.clone(),
            row_ids: vec![r_ids["C"].clone()],
            placement: ViewRowPlacement::Start,
            expected_revision: rev3,
        })
        .unwrap();
    let _r2 = svc
        .reorder_view_rows(&ReorderViewRowsRequest {
            view_id: view_id.clone(),
            row_ids: vec![r_ids["Y"].clone()],
            placement: ViewRowPlacement::Before {
                anchor_row_id: r_ids["X"].clone(),
            },
            expected_revision: r1.revision,
        })
        .unwrap();

    let manual_query = RowQuery {
        filter: None,
        search: None,
        sort: None,
        manual_order_view_id: Some(view_id),
    };

    let page = svc
        .group_rows(&GroupRequest {
            calendar: None,
            reference_instant: None,
            table_id: table_id.clone(),
            query: manual_query.clone(),
            group_by: vec![f_status.clone()],
            aggregates: vec![],
            projection: ProjectionSpec {
                fields: vec![f_title.clone()],
                resolve_relations: Vec::new(),
            },
            group_limit: 10,
            rows_per_group: 2,
            cursor: None,
            direction: None,
        })
        .unwrap();

    // Groups sorted ASC: "done", "todo"
    assert_eq!(page.groups[0].key, vec![json!("done")]);
    assert_eq!(
        page.groups[0]
            .rows
            .iter()
            .map(|r| r.values[0].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["Y", "X"]
    );
    assert!(page.groups[0].next_row_cursor.is_none());

    assert_eq!(page.groups[1].key, vec![json!("todo")]);
    assert_eq!(
        page.groups[1]
            .rows
            .iter()
            .map(|r| r.values[0].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["C", "A"]
    );
    let next_cursor = page.groups[1]
        .next_row_cursor
        .clone()
        .expect("todo group has 3 rows, rows_per_group=2");

    let page2 = svc
        .query_group_rows(&GroupRowsRequest {
            calendar: None,
            reference_instant: None,
            cursor: next_cursor,
            limit: 5,
            direction: None,
        })
        .unwrap();
    assert_eq!(
        page2
            .rows
            .iter()
            .map(|r| r.values[0].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["B"]
    );
    assert!(page2.next_cursor.is_none());

    // Verify exact equivalence with direct query_rows for the "todo" group
    let direct = svc
        .query_rows(&QueryRowsRequest {
            calendar: None,
            reference_instant: None,
            table_id,
            query: RowQuery {
                filter: Some(FilterNode::Eq {
                    field_id: f_status,
                    value: json!("todo"),
                }),
                ..manual_query
            },
            projection: ProjectionSpec {
                fields: vec![f_title],
                resolve_relations: Vec::new(),
            },
            limit: 10,
            offset: None,
            cursor: None,
            direction: None,
        })
        .unwrap();
    let direct_titles: Vec<&str> = direct
        .rows
        .iter()
        .map(|r| r.values[0].as_str().unwrap())
        .collect();
    assert_eq!(direct_titles, vec!["C", "A", "B"]);
}
