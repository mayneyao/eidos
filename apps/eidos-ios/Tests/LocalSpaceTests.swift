import XCTest
@testable import EidosIOS

final class LocalSpaceTests: XCTestCase {
    func testMoveAndDuplicatePreserveContentsAndActivity() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: space.privateRoot) }
        let folder = try space.createFolder("旅行", in: root)
        let child = try space.createFolder("南京", in: folder)
        let note = try space.create(markdown: true, in: child, named: "行程")
        try Data("keep".utf8).write(to: note)
        try FileActivity(favorites: ["旅行/南京/行程.md"], recent: ["旅行"]).save(space)
        XCTAssertThrowsError(try space.move(folder, into: child))
        XCTAssertThrowsError(try space.move(folder, into: root.deletingLastPathComponent()))
        let duplicate = try space.duplicate(note)
        XCTAssertEqual(duplicate.lastPathComponent, "行程 2.md")
        XCTAssertEqual(try String(contentsOf: duplicate, encoding: .utf8), "keep")
        let backup = try space.duplicate(folder)
        XCTAssertThrowsError(try space.move(child, into: backup))
        XCTAssertEqual(try String(contentsOf: note, encoding: .utf8), "keep")
        let moved = try space.move(folder, into: backup)
        XCTAssertEqual(try String(contentsOf: moved.appendingPathComponent("南京/行程.md"), encoding: .utf8), "keep")
        let activity = try FileActivity.load(space)
        XCTAssertEqual(activity.recent, ["旅行 2/旅行"])
        XCTAssertEqual(activity.favorites, ["旅行 2/旅行/南京/行程.md"])
    }

    func testNamedCreationKeepsExistingFilesAndStaysInSelectedFolder() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: space.privateRoot) }
        let folder = try space.createFolder("旅行", in: root)
        let note = try space.create(markdown: true, in: folder, named: " 行程.md ")
        XCTAssertEqual(note.lastPathComponent, "行程.md")
        XCTAssertEqual(note.deletingLastPathComponent().path, folder.path)
        try Data("keep".utf8).write(to: note)
        XCTAssertThrowsError(try space.create(markdown: true, in: folder, named: "行程"))
        XCTAssertEqual(try String(contentsOf: note, encoding: .utf8), "keep")
        for invalid in ["", ".private", "../escape", "a/b", String(repeating: "a", count: 199)] {
            XCTAssertThrowsError(try space.create(markdown: false, in: folder, named: invalid))
        }
        let data = try space.create(markdown: false, in: folder, named: "独立书店")
        XCTAssertEqual(data.lastPathComponent, "独立书店.eidos")
        _ = try Runtime.call(data, "close")
        XCTAssertThrowsError(try space.create(markdown: false, in: folder, named: "独立书店.eidos"))
    }
    func testUntitledCreationAvoidsCollisionsInCurrentDirectory() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: space.privateRoot) }
        let first = try space.create(markdown: true)
        XCTAssertEqual(first.lastPathComponent, "Untitled.md")
        XCTAssertEqual(try String(contentsOf: first, encoding: .utf8), "")
        XCTAssertEqual(try space.create(markdown: true).lastPathComponent, "Untitled 2.md")
        let data = try space.create(markdown: false)
        XCTAssertEqual(data.lastPathComponent, "Untitled.eidos")
        _ = try Runtime.call(data, "close")
        let secondData = try space.create(markdown: false)
        XCTAssertEqual(secondData.lastPathComponent, "Untitled 2.eidos")
        _ = try Runtime.call(secondData, "close")
        let folder = try space.createFolder("Untitled", in: root)
        XCTAssertEqual(space.availableURL("Untitled", extension: "", in: root).lastPathComponent, "Untitled 2")
        XCTAssertEqual(try space.create(markdown: true, in: folder).lastPathComponent, "Untitled.md")
        XCTAssertEqual(try space.rename(first, to: "Named.md").lastPathComponent, "Named.md")
    }
    func testEditorImportsAttachmentsUsingCanonicalFileEntries() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root:root)
        defer { try? FileManager.default.removeItem(at:root); try? FileManager.default.removeItem(at:space.privateRoot) }
        let document = try space.create(markdown:false)
        let source = root.appendingPathComponent("photo sample.png")
        try Data([1,2,3]).write(to:source)
        let entries = try LocalSpace.importEditorFiles(document:document,sources:[source])
        let entry = try XCTUnwrap(entries.first as? [String:Any])
        XCTAssertNotNil(entry["id"])
        XCTAssertEqual(entry["mediaType"] as? String,"image/png")
        let uri = try XCTUnwrap(entry["uri"] as? String)
        XCTAssertTrue(uri.hasPrefix("assets/import-"))
        XCTAssertTrue(uri.contains("%20"))
        XCTAssertEqual(try Data(contentsOf:try LocalSpace.resource(uri.removingPercentEncoding!,under:root)),Data([1,2,3]))
        XCTAssertThrowsError(try LocalSpace.importEditorFiles(document:document,sources:Array(repeating:source,count:101)))
        _ = try Runtime.call(document,"close")
    }
    func testFoldersRenameTrashRestoreAndSnapshot() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: space.privateRoot) }
        let folder = try space.createFolder("Folder", in: root)
        let note = try space.create(markdown: true, in: folder)
        XCTAssertEqual(try space.files().map(\.path), [folder.path])
        XCTAssertEqual(try space.files(in: folder), [note])
        XCTAssertThrowsError(try space.createFolder("../escape", in: root))
        XCTAssertThrowsError(try space.createFolder(".graft", in: root))
        let renamed = try space.rename(note, to: "Renamed.md")
        XCTAssertThrowsError(try space.rename(renamed, to: "Renamed.eidos"))
        let snapshot = try space.exportSnapshot(renamed)
        defer { try? FileManager.default.removeItem(at: snapshot.deletingLastPathComponent()) }
        try Data("new".utf8).write(to: renamed)
        XCTAssertNotEqual(try Data(contentsOf: renamed), try Data(contentsOf: snapshot))
        try space.trash(folder)
        XCTAssertTrue(try space.files().isEmpty)
        let item = try XCTUnwrap(try space.trashItems().first)
        XCTAssertEqual(try space.restore(item).path, folder.path)
        XCTAssertEqual(try String(contentsOf: renamed, encoding: .utf8), "new")
        XCTAssertTrue(try space.trashItems().isEmpty)
        let imported = try space.importFile(renamed, in: folder)
        XCTAssertNotEqual(imported, renamed)
        XCTAssertEqual(try Data(contentsOf: imported), try Data(contentsOf: renamed))
        let link = root.appendingPathComponent("outside")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: root.deletingLastPathComponent())
        XCTAssertThrowsError(try space.create(markdown: true, in: link))
        XCTAssertThrowsError(try space.createFolder("escape", in: link))
    }
    func testTrashPreservesUncommittedMarkdownDraft() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        let note = root.appendingPathComponent("Note.md")
        defer { try? DraftStore.shared.discard(note); try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: space.privateRoot) }
        try Data("original".utf8).write(to: note)
        try DraftStore.shared.stage(note, text: "unsaved edit", digest: LocalSpace.digest(Data("original".utf8)))
        XCTAssertThrowsError(try space.trash(note))
        XCTAssertEqual(try String(contentsOf: note, encoding: .utf8), "original")
        try DraftStore.shared.discard(note)
        try space.trash(note)
        let removed = try XCTUnwrap(try space.trashItems().first)
        XCTAssertEqual(try space.restore(removed), note)
    }
    func testDraftSurvivesReopenAndNeverOverwritesExternalChanges() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { try? FileManager.default.removeItem(at: root) }
        let file = try space.create(markdown: true)
        let drafts = DraftStore(root: root.appendingPathComponent("private-drafts"))
        let initial = try LocalSpace.readMarkdown(file)
        let digest = try XCTUnwrap(initial["digest"] as? String)
        try drafts.stage(file, text: "Recovered", digest: digest)
        let reopened = DraftStore(root: drafts.root)
        XCTAssertEqual(try reopened.read(file)["text"] as? String, "Recovered")
        XCTAssertEqual(try reopened.read(file)["recovered"] as? Bool, true)
        try Data("External edit".utf8).write(to: file)
        XCTAssertThrowsError(try reopened.save(file, text: "Recovered", digest: digest))
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "External edit")
        XCTAssertEqual(try reopened.read(file)["digest"] as? String, digest)
        XCTAssertEqual(try reopened.read(file)["text"] as? String, "Recovered")
        let current = LocalSpace.digest(try Data(contentsOf: file))
        _ = try reopened.save(file, text: "Resolved", digest: current)
        XCTAssertNil(try reopened.read(file)["recovered"])
    }
    func testGraftCheckpointIncludesLocalFileAndReopens() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { _ = try? Runtime.call(root, "close"); try? FileManager.default.removeItem(at: root) }
        _ = try space.create(markdown: true)
        _ = try space.create(markdown: false)
        let saved = try XCTUnwrap(try Runtime.call(root, "graft:checkpoint") as? [String: Any])
        XCTAssertEqual(saved["initialized"] as? Bool, true)
        let history = try XCTUnwrap(try Runtime.call(root, "graft:history") as? [String: Any])
        XCTAssertEqual((history["commits"] as? [Any])?.count, 1)
        XCTAssertThrowsError(try Runtime.call(root, "graft:push"))
    }
    func testMarkdownAtomicSaveAndConflict() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let space = try LocalSpace(root: root)
        let file = try space.create(markdown: true)
        let initial = try LocalSpace.readMarkdown(file)
        let digest = try XCTUnwrap(initial["digest"] as? String)
        _ = try LocalSpace.saveMarkdown(file, text: "# 离线保存", expectedDigest: digest)
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "# 离线保存")
        XCTAssertThrowsError(try LocalSpace.saveMarkdown(file, text: "lost", expectedDigest: digest))
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "# 离线保存")
        XCTAssertNotEqual(space.availableURL("笔记", extension: "md"), file)
    }
    func testResourceTraversalAndSymlink() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let root = directory.appendingPathComponent("Space")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try Data("secret".utf8).write(to: directory.appendingPathComponent("secret"))
        XCTAssertThrowsError(try LocalSpace.resource("../secret", under: root))
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("escape"), withDestinationURL: root.deletingLastPathComponent())
        XCTAssertThrowsError(try LocalSpace.resource("escape/secret", under: root))
        XCTAssertThrowsError(try LocalSpace.resource("escape/missing", under: root))
    }
    func testRuntimeOnIOSCreateReopenAndRejectHostSQL() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        defer { _ = try? Runtime.call(root, "close"); try? FileManager.default.removeItem(at: root) }
        let file = try space.create(markdown: false)
        _ = try Runtime.call(file, "close")
        let snapshot = try XCTUnwrap(try Runtime.call(file, "getSnapshot") as? [String: Any])
        XCTAssertNotNil(snapshot["revision"])
        XCTAssertThrowsError(try Runtime.call(file, "executeSql", ["sql":"DROP TABLE x"]))
        XCTAssertThrowsError(try Runtime.call(file, "create", ["title":"overwrite"]))
    }
}
