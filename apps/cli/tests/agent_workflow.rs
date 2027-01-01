use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use rusqlite::Connection;
use serde_json::{Value, json};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_eidos"))
        .args(args)
        .output()
        .expect("run eidos CLI")
}

fn run_json(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_eidos"))
        .args(args)
        .arg("--json")
        .output()
        .expect("run eidos CLI with JSON output")
}

fn success(args: &[&str]) -> Value {
    let output = run_json(args);
    assert!(
        output.status.success(),
        "command failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("stdout is JSON")
}

fn path_string(path: &Path) -> String {
    path.to_str().expect("UTF-8 test path").to_string()
}

#[test]
fn release_notes_file_creation_examples_execute() {
    let notes = include_str!("../RELEASE_NOTES.md");
    for line in notes
        .lines()
        .filter_map(|line| line.strip_prefix("eidos file new "))
    {
        let (arguments, fields) = line.split_once(" --fields '").expect("quoted fields JSON");
        let fields = fields.strip_suffix('\'').expect("closing fields quote");
        let dir = tempfile::tempdir().unwrap();
        let file = path_string(&dir.path().join("example.eidos"));
        let mut args = vec!["file", "new", &file];
        args.extend(arguments.split_whitespace().skip(1));
        args.extend(["--fields", fields]);
        let created = success(&args);
        assert_eq!(created["created"], true);
        success(&["file", "validate", &file]);
    }
}

#[test]
fn agent_can_create_query_mutate_and_validate_a_file() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tracker.eidos");
    let file = path_string(&file);

    let created = success(&[
        "create",
        &file,
        "--title",
        "Project Tracker",
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select"},{"name":"Estimate","type":"integer"}]"#,
    ]);
    assert_eq!(created["file"]["revision"], "1");
    let default_table_id = created["file"]["defaultTableId"]
        .as_str()
        .expect("initial table is the file default");
    let schema = success(&[&file, "schema", "Tasks"]);
    assert_eq!(schema["defaultTableId"], default_table_id);
    assert_eq!(schema["tables"][0]["id"], default_table_id);
    assert_eq!(schema["views"].as_array().unwrap().len(), 1);
    assert_eq!(schema["views"][0]["name"], "Grid");
    assert_eq!(schema["views"][0]["type"], "grid");

    let added = success(&[
        &file,
        "rows",
        "add",
        "Tasks",
        "--expected-revision",
        "1",
        "--values",
        r#"[{"Title":"Ship CLI","Status":"doing","Estimate":3},{"Title":"Dogfood skill","Status":"todo","Estimate":2}]"#,
    ]);
    assert_eq!(added["revision"], "2");
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    let queried = success(&[
        &file,
        "query",
        "Tasks",
        "--where",
        r#"{"kind":"comparison","field":"Status","op":"eq","value":"doing"}"#,
    ]);
    assert_eq!(queried["rows"].as_array().unwrap().len(), 1);
    assert_eq!(queried["rows"][0]["Title"], "Ship CLI");

    let updated = success(&[
        &file,
        "rows",
        "update",
        "Tasks",
        row_id,
        "--expected-revision",
        "2",
        "--values",
        r#"{"Status":"done"}"#,
    ]);
    assert_eq!(updated["revision"], "3");

    let preview = success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "3",
        "--dry-run",
        "--op",
        r#"{"kind":"create-field","table":"Tasks","name":"Owner","type":"text"}"#,
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["createdIdsAreEphemeral"], true);
    assert_eq!(success(&[&file, "inspect"])["revision"], "3");

    let applied = success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "3",
        "--op",
        r#"{"kind":"create-field","table":"Tasks","name":"Owner","type":"text"}"#,
    ]);
    assert_eq!(applied["result"]["revision"], "4");

    let report = success(&[&file, "validate", "--level", "full"]);
    assert_eq!(report["valid"], true);

    let stale = run_json(&[
        &file,
        "rows",
        "update",
        "Tasks",
        row_id,
        "--expected-revision",
        "1",
        "--values",
        r#"{"Status":"todo"}"#,
    ]);
    assert_eq!(stale.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&stale.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "stale-revision");
}

#[test]
fn agent_can_import_attach_detach_and_verify_attachments() {
    let dir = tempfile::tempdir().unwrap();
    let file_path = dir.path().join("library.eidos");
    let file = path_string(&file_path);
    let source = dir.path().join("report.pdf");
    fs::write(&source, b"%PDF-1.7\nfixture").unwrap();

    success(&[
        "create",
        &file,
        "--table",
        "Items",
        "--label-field",
        "Title",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Files","type":"file"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Items",
        "--expected-revision",
        "1",
        "--values",
        r#"{"Title":"Spec"}"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    let imported = success(&[
        &file,
        "attachment",
        "import",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--source",
        &path_string(&source),
        "--expected-revision",
        "2",
    ]);
    assert_eq!(imported["revision"], "3");
    assert_eq!(imported["entries"][0]["mediaType"], "application/pdf");
    assert_eq!(imported["entries"][0]["uri"], "assets/report.pdf");
    assert_eq!(imported["assets"][0]["copied"], true);
    assert_eq!(
        fs::read(dir.path().join("assets/report.pdf")).unwrap(),
        b"%PDF-1.7\nfixture"
    );
    let imported_id = imported["entries"][0]["id"].as_str().unwrap();

    fs::write(dir.path().join("assets/existing.txt"), b"notes").unwrap();
    let attached = success(&[
        "attachment",
        "attach",
        &file,
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--uri",
        "assets/existing.txt",
        "--expected-revision",
        "3",
    ]);
    assert_eq!(attached["revision"], "4");
    assert_eq!(attached["entries"][0]["mediaType"], "text/plain");
    assert_eq!(attached["assets"][0]["copied"], false);

    let verified = success(&[&file, "attachment", "verify"]);
    assert_eq!(verified["valid"], true);
    assert_eq!(verified["summary"]["local"], 2);
    assert_eq!(verified["summary"]["orphaned"], 0);

    let detached = success(&[
        &file,
        "attachment",
        "detach",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--entry",
        imported_id,
        "--expected-revision",
        "4",
    ]);
    assert_eq!(detached["revision"], "5");
    assert_eq!(detached["physicalFilesRetained"], true);
    assert!(dir.path().join("assets/report.pdf").is_file());

    let verified = success(&[&file, "attachment", "verify"]);
    assert_eq!(verified["valid"], true);
    assert_eq!(verified["summary"]["orphaned"], 1);
    assert_eq!(verified["summary"]["warnings"], 1);
    assert_eq!(verified["diagnostics"][0]["code"], "orphaned-asset");

    let queried = success(&[&file, "query", "Items"]);
    assert_eq!(queried["rows"][0]["Files"].as_array().unwrap().len(), 1);
    assert_eq!(queried["rows"][0]["Files"][0]["uri"], "assets/existing.txt");

    let replaced = success(&[
        &file,
        "attachment",
        "import",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--source",
        &path_string(&source),
        "--expected-revision",
        "5",
        "--replace",
    ]);
    assert_eq!(replaced["revision"], "6");
    assert_eq!(replaced["mode"], "replace");
    assert_eq!(replaced["detached"][0]["uri"], "assets/existing.txt");
    assert_eq!(replaced["detachedPhysicalFilesRetained"], true);
    assert_eq!(replaced["entries"][0]["uri"], "assets/report%20(2).pdf");
    assert!(dir.path().join("assets/existing.txt").is_file());
}

#[test]
fn attachment_import_cleans_stages_and_visible_assets_on_failure() {
    let dir = tempfile::tempdir().unwrap();
    let file_path = dir.path().join("rollback.eidos");
    let file = path_string(&file_path);
    let source = dir.path().join("source.txt");
    fs::write(&source, b"source").unwrap();
    success(&[
        "create",
        &file,
        "--table",
        "Items",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Files","type":"file"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Items",
        "--expected-revision",
        "1",
        "--values",
        r#"{"Title":"One"}"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    let stale = run_json(&[
        &file,
        "attachment",
        "import",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--source",
        &path_string(&source),
        "--expected-revision",
        "1",
    ]);
    assert_eq!(stale.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&stale.stderr).unwrap();
    assert_eq!(error["error"]["code"], "stale-revision");
    assert!(!dir.path().join("assets").exists());

    let unsafe_uri = run_json(&[
        &file,
        "attachment",
        "attach",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--uri",
        "../source.txt",
        "--expected-revision",
        "2",
    ]);
    assert_eq!(unsafe_uri.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&unsafe_uri.stderr).unwrap();
    assert_eq!(error["error"]["code"], "invalid-request");
    assert_eq!(success(&[&file, "inspect"])["revision"], "2");
}

#[test]
fn attachment_verify_reports_local_metadata_drift() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("drift.eidos"));
    let source = dir.path().join("cover.png");
    fs::write(&source, [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]).unwrap();
    success(&[
        "create",
        &file,
        "--table",
        "Items",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Cover","type":"file"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Items",
        "--expected-revision",
        "1",
        "--values",
        r#"{"Title":"One"}"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();
    success(&[
        &file,
        "attachment",
        "import",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Cover",
        "--source",
        &path_string(&source),
        "--expected-revision",
        "2",
    ]);

    fs::write(dir.path().join("assets/cover.png"), b"%PDF-1.7\nchanged").unwrap();
    let verify = run_json(&[&file, "attachment", "verify"]);
    assert_eq!(verify.status.code(), Some(1));
    let report: Value = serde_json::from_slice(&verify.stdout).unwrap();
    assert_eq!(report["valid"], false);
    let codes = report["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|diagnostic| diagnostic["code"].as_str().unwrap())
        .collect::<Vec<_>>();
    assert!(codes.contains(&"size-mismatch"));
    assert!(codes.contains(&"media-type-mismatch"));

    fs::remove_file(dir.path().join("assets/cover.png")).unwrap();
    let verify = run_json(&[&file, "attachment", "verify"]);
    assert_eq!(verify.status.code(), Some(1));
    let report: Value = serde_json::from_slice(&verify.stdout).unwrap();
    assert_eq!(report["diagnostics"][0]["code"], "unavailable-local-asset");
}

#[cfg(unix)]
#[test]
fn attachment_commands_reject_symlink_sources_and_targets() {
    use std::os::unix::fs::symlink;

    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("symlink.eidos"));
    let source = dir.path().join("source.txt");
    let linked_source = dir.path().join("linked-source.txt");
    fs::write(&source, b"source").unwrap();
    symlink(&source, &linked_source).unwrap();
    success(&[
        "create",
        &file,
        "--table",
        "Items",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Files","type":"file"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Items",
        "--expected-revision",
        "1",
        "--values",
        r#"{"Title":"One"}"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    let imported = run_json(&[
        &file,
        "attachment",
        "import",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--source",
        &path_string(&linked_source),
        "--expected-revision",
        "2",
    ]);
    assert_eq!(imported.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&imported.stderr).unwrap();
    assert_eq!(error["error"]["code"], "attachment-error");

    symlink(&source, dir.path().join("assets/linked.txt")).unwrap();
    let attached = run_json(&[
        &file,
        "attachment",
        "attach",
        "--table",
        "Items",
        "--row",
        row_id,
        "--field",
        "Files",
        "--uri",
        "assets/linked.txt",
        "--expected-revision",
        "2",
    ]);
    assert_eq!(attached.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&attached.stderr).unwrap();
    assert_eq!(error["error"]["code"], "attachment-error");
    assert_eq!(success(&[&file, "inspect"])["revision"], "2");
}

#[test]
fn agent_can_create_a_calendar_view_from_stable_schema_ids() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("calendar.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--label-field",
        "Title",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Due","type":"date"}]"#,
    ]);
    let schema = success(&[&file, "schema", "Tasks"]);
    let table_id = schema["tables"][0]["id"].as_str().unwrap();
    let due_id = schema["tables"][0]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .find(|field| field["name"] == "Due")
        .unwrap()["id"]
        .as_str()
        .unwrap();
    let request = json!({
        "expectedRevision": "1",
        "changes": [{
            "kind": "create-view",
            "clientKey": "calendar",
            "tableId": table_id,
            "name": "Calendar",
            "type": "calendar",
            "query": {},
            "layout": {"dateField": due_id},
            "position": "1"
        }]
    })
    .to_string();
    let applied = success(&[&file, "view-apply", &request]);
    assert_eq!(applied["revision"], "2");
    assert_eq!(applied["changed"], true);
    assert_eq!(applied["createdViews"][0]["clientKey"], "calendar");

    let schema = success(&[&file, "schema", "Tasks"]);
    let calendar = schema["views"]
        .as_array()
        .unwrap()
        .iter()
        .find(|view| view["name"] == "Calendar")
        .unwrap();
    assert_eq!(calendar["type"], "calendar");
    assert_eq!(calendar["layout"]["dateField"], due_id);
    assert_eq!(
        success(&[&file, "inspect"])["capabilities"]["mutateView"],
        true
    );
    assert_eq!(
        success(&[&file, "validate", "--level", "full"])["valid"],
        true
    );
}

#[test]
fn agent_can_create_update_preview_and_delete_view_by_intent() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("view-intent.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--label-field",
        "Title",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select","settings":{"options":[{"name":"todo"},{"name":"doing"}]}},{"name":"Due","type":"date"}]"#,
    ]);

    let created = success(&[
        "view",
        "create",
        &file,
        "--table",
        "Tasks",
        "--name",
        "Delivery calendar",
        "--type",
        "calendar",
        "--date-by",
        "Due",
    ]);
    assert_eq!(created["result"]["revision"], "2");
    assert_eq!(created["resolved"]["table"]["name"], "Tasks");
    let due_id = success(&[&file, "schema", "Tasks"])["tables"][0]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .find(|field| field["name"] == "Due")
        .unwrap()["id"]
        .clone();
    assert_eq!(
        created["request"]["changes"][0]["layout"]["dateField"],
        due_id
    );

    let updated = success(&[
        &file,
        "view",
        "update",
        "Delivery calendar",
        "--name",
        "Delivery Calendar",
        "--hide-fields",
        "Status",
    ]);
    assert_eq!(updated["result"]["revision"], "3");

    let preview = success(&[
        "view",
        "create",
        &file,
        "--table",
        "Tasks",
        "--name",
        "By status",
        "--type",
        "kanban",
        "--group-by",
        "Status",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["createdIdsAreEphemeral"], true);
    assert_eq!(preview["result"]["revision"], "4");
    assert_eq!(success(&[&file, "inspect"])["revision"], "3");

    let deleted = success(&[&file, "view", "delete", "Delivery Calendar"]);
    assert_eq!(deleted["result"]["revision"], "4");
    assert_eq!(
        success(&["view", "list", &file])["views"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn agent_can_round_trip_calendar_windows_through_view_commands() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("windows.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Due","type":"date"}]"#,
    ]);
    let past =
        r#"{"op":"calendar-window","fieldId":"Due","direction":"past","count":1,"unit":"month"}"#;
    let created = success(&[
        "view", "create", &file, "--name", "Rolling", "--type", "grid", "--where", past,
    ]);
    assert_eq!(created["request"]["calendarQueryVersion"], 2);
    assert_eq!(created["request"]["calendarWindowVersion"], 1);
    let next =
        r#"{"op":"calendar-window","fieldId":"Due","direction":"next","count":2,"unit":"day"}"#;
    success(&["view", "update", &file, "Rolling", "--where", next]);
    let before = success(&["view", "inspect", &file, "Rolling"])["view"]["query"].clone();
    assert!(before.to_string().contains("calendar-window"));
    assert!(before.to_string().contains("\"count\":2"));
    success(&["view", "update", &file, "Rolling", "--name", "Renamed"]);
    assert_eq!(
        success(&["view", "inspect", &file, "Renamed"])["view"]["query"],
        before
    );
    let connection =
        Connection::open_with_flags(&file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let count:i64=connection.query_row("SELECT count(*) FROM eidos__features WHERE (name='eidos:calendar-query' AND version='2') OR (name='eidos:calendar-window' AND version='1')",[],|row|row.get(0)).unwrap();
    assert_eq!(count, 2);
    assert_eq!(
        success(&[&file, "validate", "--level", "full"])["valid"],
        true
    );
}

#[test]
fn agent_can_validate_and_update_rows_in_files_with_temporal_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("temporal-defaults.eidos"));
    success(&[
        "file",
        "new",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Day","type":"date","settings":{"defaultValue":"now"}},{"name":"Moment","type":"datetime","settings":{"defaultValue":"now"}}]"#,
    ]);
    let inserted = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"{"Title":"First"}"#,
    ]);
    assert_eq!(inserted["revision"], "2");

    assert_eq!(
        success(&["file", "validate", &file, "--level", "full"])["valid"],
        true
    );
    let updated = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--match",
        r#"{"Title":"First"}"#,
        "--set",
        r#"{"Title":"Updated"}"#,
        "--expect",
        "1",
        "--expected-revision",
        "2",
    ]);
    assert_eq!(updated["applied"], true);
    let result = success(&["data", "query", &file, "Tasks"]);
    let row = &result["rows"][0];
    assert_eq!(row["Title"], "Updated");
    let created_at = row["_created_at"].as_str().unwrap();
    assert_eq!(row["Day"], &created_at[..10]);
    assert_eq!(row["Moment"], created_at);
}

#[test]
fn agent_can_mutate_schema_by_table_field_and_relation_intent() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("schema-intent.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Due","type":"date"}]"#,
    ]);

    let preview = success(&[
        "field",
        "add",
        &file,
        "--table",
        "Tasks",
        "--name",
        "Owner",
        "--type",
        "text",
        "--expected-revision",
        "1",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["result"]["revision"], "2");
    assert_eq!(success(&[&file, "inspect"])["revision"], "1");

    let added = success(&[
        &file,
        "field",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Owner",
        "--type",
        "text",
        "--expected-revision",
        "1",
    ]);
    assert_eq!(added["result"]["revision"], "2");

    let people = success(&[
        "table",
        "create",
        &file,
        "--name",
        "People",
        "--label-field",
        "Name",
        "--fields",
        r#"[{"name":"Name","type":"text"}]"#,
    ]);
    assert_eq!(people["result"]["revision"], "3");

    let relation = success(&[
        &file,
        "relation",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Assignee",
        "--target-table",
        "People",
        "--cardinality",
        "one",
    ]);
    assert_eq!(relation["result"]["revision"], "4");
    let people_id = success(&[&file, "schema", "People"])["tables"][0]["id"].clone();
    let tasks_schema = success(&[&file, "schema", "Tasks"]);
    let assignee_id = tasks_schema["tables"][0]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .find(|field| field["name"] == "Assignee")
        .unwrap()["id"]
        .clone();
    let relation_meta = tasks_schema["relations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|relation| relation["fieldId"] == assignee_id)
        .unwrap();
    assert_eq!(relation_meta["targetTableId"], people_id);
    assert_eq!(relation_meta["cardinality"], "one");

    let renamed_table = success(&[
        "table",
        "rename",
        &file,
        "People",
        "--name",
        "Contacts",
        "--expected-revision",
        "4",
    ]);
    assert_eq!(renamed_table["result"]["revision"], "5");
    let renamed_field = success(&[
        &file, "field", "rename", "Due", "--table", "Tasks", "--name", "Deadline",
    ]);
    assert_eq!(renamed_field["result"]["revision"], "6");

    success(&[
        &file,
        "field",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Temporary",
        "--type",
        "text",
    ]);
    let deleted_field = success(&["field", "delete", &file, "Temporary", "--table", "Tasks"]);
    assert_eq!(deleted_field["result"]["revision"], "8");

    success(&[
        "table",
        "create",
        &file,
        "--name",
        "Temporary Table",
        "--fields",
        r#"[{"name":"Name","type":"text"}]"#,
    ]);
    let deleted_table = success(&[&file, "table", "delete", "Temporary Table"]);
    assert_eq!(deleted_table["result"]["revision"], "10");
}

#[test]
fn agent_can_update_table_field_and_relation_metadata_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("schema-update-intent.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--label-field",
        "Title",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Notes","type":"text"},{"name":"Estimate","type":"number"},{"name":"Status","type":"select"}]"#,
    ]);
    success(&[
        &file,
        "table",
        "create",
        "--name",
        "People",
        "--label-field",
        "Name",
        "--fields",
        r#"[{"name":"Name","type":"text"}]"#,
    ]);
    success(&[
        &file,
        "rows",
        "add",
        "Tasks",
        "--expected-revision",
        "2",
        "--values",
        r##"{"Title":"Ship","Notes":"# Plan","Estimate":2.6,"Status":"todo"}"##,
    ]);

    let table_update = success(&[
        &file,
        "table",
        "update",
        "Tasks",
        "--name",
        "Work",
        "--settings",
        r#"{"icon":"check"}"#,
        "--record-label",
        "Title",
        "--content-field",
        "Notes",
        "--position",
        "9",
        "--expected-revision",
        "3",
    ]);
    assert_eq!(table_update["result"]["revision"], "4");
    assert_eq!(
        table_update["operation"]["changes"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    let work_schema = success(&[&file, "schema", "Work"]);
    let fields = work_schema["tables"][0]["fields"].as_array().unwrap();
    let title_id = fields
        .iter()
        .find(|field| field["name"] == "Title")
        .unwrap()["id"]
        .clone();
    let notes_id = fields
        .iter()
        .find(|field| field["name"] == "Notes")
        .unwrap()["id"]
        .clone();
    assert_eq!(work_schema["tables"][0]["name"], "Work");
    assert_eq!(work_schema["tables"][0]["labelFieldId"], title_id);
    assert_eq!(work_schema["tables"][0]["settings"]["icon"], "check");
    assert_eq!(
        work_schema["tables"][0]["settings"]["contentFieldId"],
        notes_id
    );
    assert_eq!(work_schema["tables"][0]["position"], "9");

    let conversion_preview = success(&[
        &file,
        "field",
        "update",
        "Estimate",
        "--table",
        "Work",
        "--type",
        "integer",
        "--expected-revision",
        "4",
        "--dry-run",
    ]);
    assert_eq!(
        conversion_preview["result"]["classification"],
        "explicit-lossy"
    );
    assert!(conversion_preview["operation"].get("toNullable").is_none());
    assert_eq!(
        conversion_preview["operation"]["policies"][0],
        "round-ties-even"
    );
    assert_eq!(success(&[&file, "inspect"])["revision"], "4");

    let rejected = run_json(&[
        &file,
        "field",
        "update",
        "Estimate",
        "--table",
        "Work",
        "--type",
        "integer",
        "--expected-revision",
        "4",
    ]);
    assert!(!rejected.status.success());
    let rejected_error: Value = serde_json::from_slice(&rejected.stderr).unwrap();
    assert_eq!(
        rejected_error["error"]["code"],
        "lossy-confirmation-required"
    );

    let converted = success(&[
        &file,
        "field",
        "update",
        "Estimate",
        "--table",
        "Work",
        "--type",
        "integer",
        "--settings",
        r#"{"display":{"kind":"number"}}"#,
        "--position",
        "8",
        "--confirm-lossy",
        "--expected-revision",
        "4",
    ]);
    assert_eq!(converted["result"]["revision"], "5");
    let renamed_option = success(&[
        &file,
        "field",
        "update",
        "Status",
        "--table",
        "Work",
        "--rename-options",
        r#"[{"from":"todo","to":"backlog","collision":"reject"}]"#,
        "--expected-revision",
        "5",
    ]);
    assert_eq!(renamed_option["result"]["revision"], "6");
    let rows = success(&[&file, "query", "Work", "--fields", "Title,Estimate,Status"]);
    assert_eq!(rows["rows"][0]["Estimate"], "3");
    assert_eq!(rows["rows"][0]["Status"], "backlog");

    success(&[
        &file,
        "relation",
        "add",
        "--table",
        "Work",
        "--name",
        "Owner",
        "--target-table",
        "People",
        "--cardinality",
        "one",
        "--expected-revision",
        "6",
    ]);
    let relation_update = success(&[
        &file,
        "relation",
        "update",
        "Owner",
        "--table",
        "Work",
        "--cardinality",
        "many",
        "--on-delete",
        "detach",
        "--expected-revision",
        "7",
    ]);
    assert_eq!(relation_update["result"]["revision"], "8");
    let work_schema = success(&[&file, "schema", "Work"]);
    assert_eq!(work_schema["relations"][0]["cardinality"], "many");
    assert_eq!(work_schema["relations"][0]["onDelete"], "detach");

    let made_default = success(&[
        &file,
        "table",
        "update",
        "People",
        "--make-default",
        "--expected-revision",
        "8",
    ]);
    assert_eq!(made_default["result"]["revision"], "9");
    let people_id = success(&[&file, "schema", "People"])["tables"][0]["id"].clone();
    assert_eq!(
        success(&[&file, "inspect"])["file"]["defaultTableId"],
        people_id
    );

    let batch = success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "9",
        "--op",
        r#"{"kind":"batch","changes":[{"kind":"set-table-position","table":"People","position":"2"},{"kind":"set-field-position","table":"Work","field":"Title","position":"1"}]}"#,
    ]);
    assert_eq!(batch["result"]["revision"], "10");

    let converted_content = success(&[
        &file,
        "field",
        "update",
        "Notes",
        "--table",
        "Work",
        "--type",
        "select",
        "--expected-revision",
        "10",
    ]);
    assert_eq!(converted_content["result"]["revision"], "11");
    assert_eq!(
        converted_content["operation"]["changes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let work_schema = success(&[&file, "schema", "Work"]);
    assert!(
        work_schema["tables"][0]["settings"]
            .get("contentFieldId")
            .is_none()
    );
}

#[test]
fn agent_can_upsert_and_batch_mutate_rows_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("row-intent.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--label-field",
        "Title",
        "--fields",
        r#"[{"name":"External ID","type":"text"},{"name":"Title","type":"text"},{"name":"Status","type":"select"}]"#,
    ]);

    let preview = success(&[
        "rows",
        "upsert",
        &file,
        "--table",
        "Tasks",
        "--key",
        "External ID",
        "--values",
        r#"[{"External ID":"a-1","Title":"Ship CLI","Status":"doing"},{"External ID":"b-2","Title":"Write docs","Status":"todo"}]"#,
        "--expected-revision",
        "1",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["createdIdsAreEphemeral"], true);
    assert_eq!(preview["plan"][0]["action"], "create");
    assert_eq!(preview["result"]["revision"], "2");
    assert_eq!(success(&[&file, "inspect"])["revision"], "1");

    let first = success(&[
        &file,
        "rows",
        "upsert",
        "--table",
        "Tasks",
        "--key",
        "External ID",
        "--values",
        r#"[{"External ID":"a-1","Title":"Ship CLI","Status":"doing"},{"External ID":"b-2","Title":"Write docs","Status":"todo"}]"#,
        "--expected-revision",
        "1",
    ]);
    assert_eq!(first["result"]["revision"], "2");
    assert_eq!(first["plan"][1]["action"], "create");

    let second = success(&[
        "rows",
        "upsert",
        &file,
        "--table",
        "Tasks",
        "--key",
        "External ID",
        "--values",
        r#"[{"External ID":"a-1","Title":"Ship the CLI","Status":"done"},{"External ID":"c-3","Title":"Add examples","Status":"todo"}]"#,
        "--expected-revision",
        "2",
    ]);
    assert_eq!(second["result"]["revision"], "3");
    assert_eq!(second["plan"][0]["action"], "update");
    assert_eq!(second["plan"][1]["action"], "create");

    let rows = success(&[&file, "query", "Tasks", "--fields", "External ID,Title"])["rows"]
        .as_array()
        .unwrap()
        .clone();
    let row_id = |external_id: &str| {
        rows.iter()
            .find(|row| row["External ID"] == external_id)
            .unwrap()["_id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let a_id = row_id("a-1");
    let b_id = row_id("b-2");
    let batch = success(&[
        &file,
        "rows",
        "mutate",
        "--table",
        "Tasks",
        "--expected-revision",
        "3",
        "--changes",
        &format!(
            r#"[{{"kind":"update","rowId":"{a_id}","values":{{"Status":"doing"}}}},{{"kind":"create","clientKey":"batch-new","values":{{"External ID":"d-4","Title":"Batch row"}}}},{{"kind":"delete","rowId":"{b_id}"}}]"#
        ),
    ]);
    assert_eq!(batch["result"]["revision"], "4");
    assert_eq!(batch["result"]["created"][0]["clientKey"], "batch-new");
    assert_eq!(batch["result"]["affectedRows"].as_array().unwrap().len(), 3);

    let duplicate = run_json(&[
        &file,
        "rows",
        "upsert",
        "--table",
        "Tasks",
        "--key",
        "External ID",
        "--values",
        r#"[{"External ID":"duplicate","Title":"One"},{"External ID":"duplicate","Title":"Two"}]"#,
        "--expected-revision",
        "4",
    ]);
    assert_eq!(duplicate.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&duplicate.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "invalid-request");
    assert_eq!(success(&[&file, "inspect"])["revision"], "4");
}

#[test]
fn compact_context_and_atomic_apply_cover_the_common_agent_loop() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("agent-loop.eidos"));
    success(&[
        "create",
        &file,
        "--title",
        "Agent Loop",
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select","settings":{"options":[{"name":"todo"},{"name":"doing"},{"name":"done"}]}}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Tasks",
        "--expected-revision",
        "1",
        "--values",
        r#"[{"Title":"Ship context","Status":"doing"},{"Title":"Keep compatibility","Status":"todo"}]"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    let context = success(&[
        &file,
        "context",
        "--fields",
        "Title,Status",
        "--limit",
        "10",
    ]);
    assert_eq!(context["compact"], true);
    assert_eq!(context["revision"], "2");
    assert_eq!(context["table"]["name"], "Tasks");
    assert_eq!(context["fields"].as_array().unwrap().len(), 2);
    assert_eq!(
        context["fields"][1]["options"],
        json!(["todo", "doing", "done"])
    );
    assert_eq!(context["rows"].as_array().unwrap().len(), 2);
    assert!(context["rows"][0].get("_created_at").is_none());

    let request = json!({
        "revision": "2",
        "table": "Tasks",
        "match": { "_id": row_id },
        "expect": 1,
        "set": { "Status": "done" },
        "validate": "full",
        "returning": ["Title", "Status"]
    })
    .to_string();
    let applied = success(&[&file, "apply", &request]);
    assert_eq!(applied["applied"], true);
    assert_eq!(applied["baseRevision"], "2");
    assert_eq!(applied["revision"], "3");
    assert_eq!(applied["matched"], 1);
    assert_eq!(applied["validation"]["valid"], true);
    assert_eq!(applied["rows"][0]["Title"], "Ship context");
    assert_eq!(applied["rows"][0]["Status"], "done");

    let no_match = json!({
        "revision": "3",
        "table": "Tasks",
        "match": { "Title": "Missing" },
        "expect": 1,
        "set": { "Status": "done" }
    })
    .to_string();
    let failed = run_json(&[&file, "apply", &no_match]);
    assert_eq!(failed.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&failed.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "invalid-request");
    assert_eq!(success(&[&file, "inspect"])["revision"], "3");

    let stale = json!({
        "revision": "2",
        "table": "Tasks",
        "match": { "_id": row_id },
        "set": { "Status": "todo" }
    })
    .to_string();
    let failed = run_json(&[&file, "apply", &stale]);
    assert_eq!(failed.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&failed.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "stale-revision");
}

#[test]
fn apply_rolls_back_when_the_proposed_file_fails_validation() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("validation-rollback.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Tasks",
        "--expected-revision",
        "1",
        "--values",
        r#"{"Title":"Do not commit","Status":"doing"}"#,
    ]);
    let row_id = added["created"][0]["rowId"].as_str().unwrap();

    // Deliberately corrupt a temporary fixture to prove apply validates the
    // uncommitted state and rolls its otherwise-valid row update back.
    let conn = Connection::open(&file).unwrap();
    let trigger: String = conn
        .query_row(
            "SELECT name FROM sqlite_schema \
             WHERE type='trigger' AND name GLOB 'eidos__row_id_immutable__*'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    conn.execute_batch(&format!("DROP TRIGGER \"{trigger}\""))
        .unwrap();
    drop(conn);

    let request = json!({
        "revision": "2",
        "table": "Tasks",
        "match": { "_id": row_id },
        "set": { "Status": "done" }
    })
    .to_string();
    let failed = run_json(&[&file, "apply", &request]);
    assert_eq!(failed.status.code(), Some(1));
    let result: Value = serde_json::from_slice(&failed.stdout).expect("stdout is JSON");
    assert_eq!(result["applied"], false);
    assert_eq!(result["rolledBack"], true);
    assert_eq!(result["validation"]["valid"], false);
    assert_eq!(success(&[&file, "inspect"])["revision"], "2");
    let rows = success(&[
        &file,
        "query",
        "Tasks",
        "--where",
        &json!({ "op": "eq", "field": "_id", "value": row_id }).to_string(),
        "--fields",
        "Status",
    ]);
    assert_eq!(rows["rows"][0]["Status"], "doing");
}

#[test]
fn relation_schema_uses_agent_friendly_camel_case() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("relations.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"}]"#,
    ]);
    success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "1",
        "--op",
        r#"{"kind":"create-table","name":"People","fields":[{"name":"Name","type":"text"}]}"#,
    ]);
    success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "2",
        "--op",
        r#"{"kind":"create-field","table":"Tasks","name":"Owner","type":"relation","definition":{"targetTable":"People","cardinality":"one","onDelete":"detach"}}"#,
    ]);

    let schema = success(&[&file, "schema", "Tasks"]);
    let relation = schema["relations"][0].as_object().unwrap();
    assert!(relation.contains_key("fieldId"));
    assert!(relation.contains_key("targetTableId"));
    assert!(relation.contains_key("inverseOfFieldId"));
    assert!(relation.contains_key("onDelete"));
    assert!(!relation.contains_key("target_table_id"));
}

#[test]
fn native_cli_writers_preserve_files_with_an_unavailable_formula() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("future-formula.eidos"));
    let source = path_string(&dir.path().join("attachment.txt"));
    fs::write(&source, b"test attachment").unwrap();
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Files","type":"file"}]"#,
    ]);
    let row = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"{"Title":"Original"}"#,
        "--expected-revision",
        "1",
    ]);
    let row_id = row["created"][0]["rowId"].as_str().unwrap();
    success(&[
        &file,
        "formula",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Day",
        "--formula",
        "DATE('2026-11-20')",
        "--type",
        "date",
        "--expected-revision",
        "2",
    ]);
    let match_row = json!({"_id": row_id}).to_string();
    let apply = |revision| {
        [
            "data",
            "mutate",
            &file,
            "--table",
            "Tasks",
            "--match",
            &match_row,
            "--set",
            r#"{"Title":"Updated"}"#,
            "--expect",
            "1",
            "--expected-revision",
            revision,
        ]
    };
    assert_eq!(success(&apply("3"))["revision"], "4");

    // Simulate a future writer on an isolated fixture.
    let sql = Connection::open(&file).unwrap();
    sql.execute_batch(
        "BEGIN IMMEDIATE;
        UPDATE eidos__formula_fields SET source_text = 'FUTURE_DATE()';
        UPDATE eidos__meta SET revision = 5;
        COMMIT;",
    )
    .unwrap();
    drop(sql);
    let original = fs::read(&file).unwrap();
    let rows = success(&["data", "query", &file, "Tasks"]);
    assert_eq!(rows["rows"][0]["Title"], "Updated");
    assert_eq!(rows["rows"][0]["Day"], Value::Null);

    let schema = [
        "schema",
        "apply",
        &file,
        "--op",
        r#"{"kind":"rename-table","table":"Tasks","name":"Renamed"}"#,
        "--expected-revision",
        "5",
    ];
    let view = [
        "schema",
        "view",
        &file,
        "create",
        "--name",
        "Another Grid",
        "--type",
        "grid",
        "--expected-revision",
        "5",
    ];
    let asset = [
        "data",
        "asset",
        &file,
        "import",
        "--table",
        "Tasks",
        "--row",
        row_id,
        "--field",
        "Files",
        "--source",
        &source,
        "--expected-revision",
        "5",
    ];
    let mut schema_preview = schema.to_vec();
    schema_preview.push("--dry-run");
    let mut view_preview = view.to_vec();
    view_preview.push("--dry-run");
    for command in [
        &apply("5")[..],
        &schema,
        &schema_preview,
        &view,
        &view_preview,
        &asset,
    ] {
        let output = run_json(command);
        assert!(!output.status.success(), "{command:?}");
        let error: Value = serde_json::from_slice(&output.stderr).unwrap();
        assert_eq!(
            error["error"]["code"], "unsupported",
            "{command:?}: {error}"
        );
        assert_eq!(
            error["error"]["currentRevision"], "5",
            "{command:?}: {error}"
        );
        assert_eq!(fs::read(&file).unwrap(), original, "{command:?}");
    }
    assert!(!dir.path().join("assets").exists());
}

#[test]
fn agent_can_use_runtime_formula_and_lookup_fields() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("derived.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Amount","type":"integer"}]"#,
    ]);
    let added = success(&[
        &file,
        "rows",
        "add",
        "Tasks",
        "--expected-revision",
        "1",
        "--values",
        r#"[{"Title":"One","Amount":2},{"Title":"Two","Amount":5}]"#,
    ]);
    let first_row_id = added["created"][0]["rowId"].as_str().unwrap().to_string();

    let table_formula_preview = success(&[
        &file,
        "schema-apply",
        "--expected-revision",
        "2",
        "--dry-run",
        "--op",
        r#"{"kind":"create-field","table":"Tasks","name":"Projected","type":"formula","definition":{"sourceText":"\"Amount\" + 4","resultType":"integer"}}"#,
    ]);
    assert_eq!(table_formula_preview["dryRun"], true);
    assert_eq!(
        table_formula_preview["result"]["classification"],
        "metadata-only"
    );
    assert_eq!(success(&[&file, "inspect"])["revision"], "2");

    let preview = success(&[
        &file,
        "formula",
        "preview",
        "--table",
        "Tasks",
        "--name",
        "Total",
        "--formula",
        "\"Amount\" + 1",
        "--type",
        "integer",
        "--row-ids",
        &first_row_id,
    ]);
    assert_eq!(preview["valid"], true);
    assert_eq!(preview["inferredType"], "integer");
    assert_eq!(preview["rows"][0]["value"], "3");

    let formula = success(&[
        &file,
        "formula",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Total",
        "--formula",
        "\"Amount\" + 1",
        "--type",
        "integer",
        "--expected-revision",
        "2",
    ]);
    assert_eq!(formula["result"]["revision"], "3");
    assert_eq!(
        success(&[&file, "inspect"])["capabilities"]["formulaEvaluation"],
        true
    );

    let formula_update = success(&[
        &file,
        "formula",
        "update",
        "Total",
        "--table",
        "Tasks",
        "--formula",
        "\"Amount\" + 2",
        "--type",
        "integer",
        "--expected-revision",
        "3",
    ]);
    assert_eq!(formula_update["result"]["revision"], "4");

    let filtered = success(&[
        &file,
        "query",
        "Tasks",
        "--where",
        r#"{"op":"gt","field":"Total","value":"5"}"#,
        "--fields",
        "Title,Total",
    ]);
    assert_eq!(filtered["rows"].as_array().unwrap().len(), 1);
    assert_eq!(filtered["rows"][0]["Total"], "7");

    let renamed = success(&[
        &file,
        "field",
        "rename",
        "Amount",
        "--table",
        "Tasks",
        "--name",
        "Quantity",
        "--expected-revision",
        "4",
    ]);
    assert_eq!(renamed["result"]["revision"], "5");
    let after_rename = success(&[&file, "query", "Tasks", "--fields", "Title,Total"]);
    assert_eq!(after_rename["rows"][0]["Total"], "4");

    let people = success(&[
        &file,
        "table",
        "create",
        "--name",
        "People",
        "--fields",
        r#"[{"name":"Name","type":"text"},{"name":"Score","type":"integer"}]"#,
        "--expected-revision",
        "5",
    ]);
    assert_eq!(people["result"]["revision"], "6");
    let person = success(&[
        &file,
        "rows",
        "add",
        "People",
        "--expected-revision",
        "6",
        "--values",
        r#"{"Name":"Ada","Score":7}"#,
    ]);
    let person_id = person["created"][0]["rowId"].as_str().unwrap().to_string();
    success(&[
        &file,
        "relation",
        "add",
        "--table",
        "Tasks",
        "--name",
        "People",
        "--target-table",
        "People",
        "--expected-revision",
        "7",
    ]);
    let lookup = success(&[
        &file,
        "lookup",
        "add",
        "--table",
        "Tasks",
        "--name",
        "Scores",
        "--relation-field",
        "People",
        "--target-field",
        "Score",
        "--aggregate",
        "values",
        "--expected-revision",
        "8",
    ]);
    assert_eq!(lookup["result"]["revision"], "9");
    let lookup_update = success(&[
        &file,
        "lookup",
        "update",
        "Scores",
        "--table",
        "Tasks",
        "--relation-field",
        "People",
        "--target-field",
        "Score",
        "--aggregate",
        "first",
        "--expected-revision",
        "9",
    ]);
    assert_eq!(lookup_update["result"]["revision"], "10");
    success(&[
        &file,
        "rows",
        "update",
        "Tasks",
        &first_row_id,
        "--expected-revision",
        "10",
        "--values",
        &format!(r#"{{"People":["{person_id}"]}}"#),
    ]);
    let derived = success(&[&file, "query", "Tasks", "--fields", "Title,Total,Scores"]);
    assert_eq!(derived["rows"][0]["Total"], "4");
    assert_eq!(derived["rows"][0]["Scores"], "7");
    assert_eq!(
        success(&[&file, "validate", "--level", "full"])["valid"],
        true
    );
    assert_eq!(
        success(&[&file, "context", "Tasks", "--fields", "Total,Scores"])["capabilities"]["lookupEvaluation"],
        true
    );

    let deleted_lookup = success(&[
        &file,
        "lookup",
        "delete",
        "Scores",
        "--table",
        "Tasks",
        "--expected-revision",
        "11",
        "--confirm-lossy",
    ]);
    assert_eq!(deleted_lookup["result"]["revision"], "12");
    let deleted_formula = success(&[
        &file,
        "formula",
        "delete",
        "Total",
        "--table",
        "Tasks",
        "--expected-revision",
        "12",
        "--confirm-lossy",
    ]);
    assert_eq!(deleted_formula["result"]["revision"], "13");

    let formula_table = success(&[
        &file,
        "table",
        "create",
        "--name",
        "Formula Table",
        "--fields",
        r#"[{"name":"Amount","type":"integer"},{"name":"Total","type":"formula","definition":{"sourceText":"\"Amount\" + 1","resultType":"integer"}}]"#,
        "--expected-revision",
        "13",
    ]);
    assert_eq!(formula_table["result"]["revision"], "14");
    let formula_table_schema = success(&[&file, "schema", "Formula Table"]);
    assert_eq!(
        formula_table_schema["tables"][0]["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|field| field["name"] == "Total")
            .unwrap()["type"],
        "formula"
    );
    assert_eq!(
        success(&[&file, "validate", "--level", "full"])["valid"],
        true
    );
}

#[test]
fn human_output_is_default_and_json_is_explicit() {
    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("readable.eidos"));
    success(&[
        "create",
        &file,
        "--title",
        "Readable CLI",
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select"}]"#,
    ]);

    let human = run(&["inspect", &file]);
    assert!(human.status.success());
    let stdout = String::from_utf8(human.stdout).unwrap();
    assert!(stdout.contains("revision: 1"));
    assert!(stdout.contains("file:"));
    assert!(stdout.contains("title: Readable CLI"));
    assert!(!stdout.trim_start().starts_with('{'));

    let json_output = run_json(&["inspect", &file]);
    assert!(json_output.status.success());
    let value: Value = serde_json::from_slice(&json_output.stdout).expect("stdout is JSON");
    assert_eq!(value["revision"], "1");

    let missing = run(&["inspect", "missing.eidos"]);
    assert_eq!(missing.status.code(), Some(1));
    assert!(
        String::from_utf8(missing.stderr)
            .unwrap()
            .starts_with("error [not-found]:")
    );

    let missing_json = run_json(&["inspect", "missing.eidos"]);
    assert_eq!(missing_json.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&missing_json.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "not-found");

    let usage = run(&["inspect"]);
    assert_eq!(usage.status.code(), Some(2));
    assert!(
        String::from_utf8(usage.stderr)
            .unwrap()
            .starts_with("error:")
    );

    let usage_json = run_json(&["inspect"]);
    assert_eq!(usage_json.status.code(), Some(2));
    let error: Value = serde_json::from_slice(&usage_json.stderr).expect("stderr is JSON");
    assert_eq!(error["error"]["code"], "invalid-request");
}

#[test]
fn agent_skill_can_be_initialized_in_a_space_without_npx() {
    let dir = tempfile::tempdir().unwrap();
    let root = path_string(dir.path());

    let initialized = success(&["skills", "init", "--path", &root]);
    assert_eq!(initialized["skill"], "eidos");
    assert_eq!(initialized["scope"], "project");
    assert_eq!(initialized["changed"], true);

    for relative in [
        "SKILL.md",
        "agents/openai.yaml",
        "references/attachments.md",
        "references/cli.md",
        "references/operations.md",
        "references/plugins.md",
    ] {
        assert!(
            dir.path()
                .join(".agents/skills/eidos")
                .join(relative)
                .is_file()
        );
    }

    let second = success(&["skills", "init", "--path", &root]);
    assert_eq!(second["changed"], false);

    let skill = dir.path().join(".agents/skills/eidos/SKILL.md");
    fs::write(&skill, "local edit\n").unwrap();
    let protected = run_json(&["skills", "init", "--path", &root]);
    assert_eq!(protected.status.code(), Some(1));
    let error: Value = serde_json::from_slice(&protected.stderr).unwrap();
    assert_eq!(error["error"]["code"], "already-exists");

    let forced = success(&["skills", "init", "--path", &root, "--force"]);
    assert_eq!(forced["changed"], true);
}

#[test]
fn cli_v2_namespaced_workflow() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("v2-tracker.eidos");
    let file = path_string(&file);

    // 1. file new
    let created = success(&[
        "file",
        "new",
        &file,
        "--title",
        "V2 Project Tracker",
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"}]"#,
    ]);
    assert_eq!(created["file"]["revision"], "1");

    // 2. file inspect
    let inspected = success(&["file", "inspect", &file]);
    assert_eq!(inspected["file"]["title"], "V2 Project Tracker");

    // 3. schema dump
    let schema_dump = success(&["schema", "dump", &file]);
    assert_eq!(schema_dump["tables"].as_array().unwrap().len(), 1);

    // 4. schema table list
    let table_list = success(&["schema", "table", "list", &file]);
    assert_eq!(table_list["tables"].as_array().unwrap().len(), 1);

    // 5. schema field add
    let field_add = success(&[
        "schema", "field", "add", &file, "--table", "Tasks", "--name", "Status", "--type", "text",
    ]);
    assert_eq!(field_add["result"]["revision"], "2");

    // 6. schema field preview (formula)
    let preview = success(&[
        "schema",
        "field",
        "preview",
        &file,
        "--table",
        "Tasks",
        "--name",
        "Calc",
        "--formula",
        "1 + 1",
        "--type",
        "integer",
    ]);
    assert_eq!(preview["valid"], true);

    // 7. schema view list
    let views = success(&["schema", "view", "list", &file]);
    assert!(views["views"].is_array());

    // 8. data mutate (--insert)
    let mutate = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"{"Title":"Task 1","Status":"todo"}"#,
    ]);
    assert!(mutate["revision"].is_string() || mutate["result"]["revision"].is_string());

    // 9. data query
    let rows = success(&["data", "query", &file, "--table", "Tasks"]);
    assert_eq!(rows["rows"].as_array().unwrap().len(), 1);

    // 10. data query --compact
    let compact = success(&["data", "query", &file, "--compact"]);
    assert_eq!(compact["compact"], true);
    assert_eq!(compact["table"]["name"], "Tasks");

    // 11. self skill init
    let skill_dir = dir.path().join("skill_test");
    let skill_path = path_string(&skill_dir);
    let skill_init = success(&["self", "skill", "init", "--path", &skill_path]);
    assert_eq!(skill_init["skill"], "eidos");
    assert_eq!(skill_init["changed"], true);
}

#[test]
fn agent_row_writes_create_missing_select_options() {
    fn options_of(file: &str, field_name: &str) -> Value {
        let conn = Connection::open(file).unwrap();
        let settings: String = conn
            .query_row(
                "SELECT settings_json FROM eidos__fields WHERE name = ?1",
                [field_name],
                |row| row.get(0),
            )
            .unwrap();
        serde_json::from_str::<Value>(&settings).unwrap()["options"].clone()
    }

    let dir = tempfile::tempdir().unwrap();
    let file = path_string(&dir.path().join("options.eidos"));
    success(&[
        "create",
        &file,
        "--table",
        "Tasks",
        "--fields",
        r#"[{"name":"Title","type":"text"},{"name":"Status","type":"select"},{"name":"Tags","type":"multi-select"}]"#,
    ]);

    // Insert names new values: both catalogs gain the options atomically.
    let inserted = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"{"Title":"Ship","Status":"Blocked","Tags":["Fresh","New"]}"#,
        "--expected-revision",
        "1",
    ]);
    assert_eq!(inserted["revision"], "2");
    assert_eq!(
        options_of(&file, "Status"),
        json!([{"name": "Blocked", "color": "gray"}])
    );
    assert_eq!(
        options_of(&file, "Tags"),
        Value::Array(vec![
            json!({"name": "Fresh", "color": "gray"}),
            json!({"name": "New", "color": "brown"})
        ])
    );

    // A dry-run insert creates neither the row nor its option.
    let preview = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"{"Title":"Preview","Status":"Dry"}"#,
        "--expected-revision",
        "2",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(success(&[&file, "inspect"])["revision"], "2");
    assert_eq!(options_of(&file, "Status").as_array().unwrap().len(), 1);

    // A matched update to a new name appends the next palette color.
    let updated = success(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--match",
        r#"{"Title":"Ship"}"#,
        "--set",
        r#"{"Status":"Doing"}"#,
        "--expected-revision",
        "2",
    ]);
    assert_eq!(updated["revision"], "3");
    assert_eq!(
        options_of(&file, "Status"),
        Value::Array(vec![
            json!({"name": "Blocked", "color": "gray"}),
            json!({"name": "Doing", "color": "brown"})
        ])
    );

    // A failing batch rolls back rows and options together.
    let failed = run_json(&[
        "data",
        "mutate",
        &file,
        "--table",
        "Tasks",
        "--insert",
        r#"[{"Title":"Fine","Status":"Phantom"},{"Title":"Broken","Tags":"not-an-array"}]"#,
        "--expected-revision",
        "3",
    ]);
    assert_eq!(failed.status.code(), Some(1));
    assert_eq!(success(&[&file, "inspect"])["revision"], "3");
    assert_eq!(options_of(&file, "Status").as_array().unwrap().len(), 2);
    let rows = success(&["data", "query", &file, "--table", "Tasks"])["rows"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(rows.len(), 1);
}
