import XCTest

final class EditorTests: XCTestCase {
    private func chineseApp() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-app-language", "zh"]
        return app
    }
    private func confirmNewFile(_ app: XCUIApplication) {
        let input = app.textFields["名称"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText("Test-" + String(UUID().uuidString.prefix(8)))
        app.buttons["创建"].tap()
    }
    /// Seed only the disposable simulator device with testSeedUnpairRegressionFixture first.
    func testConfirmUnpairRemovesSelectedFixture() throws {
        continueAfterFailure = false
        let app = chineseApp()
        app.launchArguments += ["-sync-selected-device", "unpair-regression-fixture"]
        app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        guard app.staticTexts["Unpair regression fixture"].waitForExistence(timeout: 10) else {
            throw XCTSkip("Requires the isolated unpair fixture")
        }
        app.buttons["设备操作"].tap()
        app.buttons["解除配对"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
        app.alerts.firstMatch.buttons["取消"].tap()
        XCTAssertTrue(app.staticTexts["Unpair regression fixture"].exists)
        app.buttons["设备操作"].tap()
        app.buttons["解除配对"].tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        alert.buttons["解除配对"].tap()
        let removed = NSPredicate(format: "exists == false")
        expectation(for: removed, evaluatedWith: app.staticTexts["Unpair regression fixture"])
        waitForExpectations(timeout: 20)
        app.terminate(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        XCTAssertFalse(app.staticTexts["Unpair regression fixture"].waitForExistence(timeout: 3))
    }
    /// Seed an isolated Space with Scroll-00.md through Scroll-39.md.
    func testFileRowsAllowScrollingAndActions() throws {
        XCUIDevice.shared.orientation = .portrait
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-files"].waitForExistence(timeout: 10))
        app.buttons["main-tab-files"].tap()
        let first = app.buttons["Scroll-00.md"]
        guard first.waitForExistence(timeout: 10) else { throw XCTSkip("Requires the isolated scroll fixture Space") }
        XCTAssertTrue(first.isEnabled)
        let originalY = first.frame.minY
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.7))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.25))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(!first.isHittable || first.frame.minY < originalY - 50, "Dragging on a file row must scroll the list")
        XCTAssertFalse(app.buttons["重命名"].exists, "Scrolling must not open file actions")
        app.swipeDown()
        for _ in 0..<4 where !first.isHittable { app.swipeDown() }
        XCTAssertTrue(first.isHittable)
        first.press(forDuration: 1)
        XCTAssertTrue(app.buttons["重命名"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["返回"].exists, "Long press must not also open the editor")
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "File row actions after scrolling"; attachment.lifetime = .keepAlways; add(attachment)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.95)).tap()
        first.tap()
        XCTAssertTrue(app.buttons["返回"].waitForExistence(timeout: 10), "A normal tap must still open the file")
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["main-tab-files"].waitForExistence(timeout: 5))
    }

    func testCancelSpaceDeletionPreservesCurrentSpace() {
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-files"].waitForExistence(timeout: 10))
        app.buttons["main-tab-files"].tap()
        app.buttons["切换空间"].tap()
        tapEditorElement(app.buttons["更多"].firstMatch)
        tapEditorElement(app.buttons["删除此 Space 的本地数据"])
        XCTAssertTrue(app.buttons["验证身份并删除"].waitForExistence(timeout: 5))
        app.buttons["取消"].tap()
        XCTAssertTrue(app.buttons["切换空间"].exists)
        XCTAssertFalse(app.buttons["验证身份并删除"].exists)
    }
    func testPairedComputerHierarchy() throws {
        XCUIDevice.shared.orientation = .portrait
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        let picker = app.buttons["sync-device-selector"]
        guard picker.waitForExistence(timeout: 5) else { throw XCTSkip("Requires a paired simulator computer") }
        XCTAssertTrue(app.staticTexts["这台电脑的 Spaces"].exists)
        XCTAssertFalse(app.buttons["扫描配对二维码"].exists)
        XCTAssertFalse(app.buttons["管理此设备"].exists)
        app.buttons["设备操作"].tap()
        app.buttons["解除配对"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
        app.alerts.buttons["取消"].tap()
        XCTAssertTrue(picker.exists)
        let screen = XCTAttachment(screenshot: app.screenshot())
        screen.name = "iOS device spaces"; screen.lifetime = .keepAlways; add(screen)
        picker.tap()
        XCTAssertTrue(app.buttons["连接新设备"].waitForExistence(timeout: 5))
        let sheet = XCTAttachment(screenshot: app.screenshot())
        sheet.name = "iOS device picker"; sheet.lifetime = .keepAlways; add(sheet)
    }
    private func showPairing(_ app: XCUIApplication) {
        let picker = app.buttons["sync-device-selector"]
        if picker.waitForExistence(timeout: 2) {
            picker.tap()
            if !app.buttons["连接新设备"].isHittable { app.swipeUp() }
            if !app.buttons["连接新设备"].isHittable { app.swipeUp() }
            app.buttons["连接新设备"].tap()
        }
    }
    func testScannerFallbackAndCancellationPreserveSyncInput() {
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        showPairing(app)
        app.buttons["使用配对码"].tap()
        app.swipeUp()
        let input = app.descendants(matching: .any)["peer-pairing-code"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap(); input.typeText("unfinished-pairing")
        app.buttons["返回"].tap()
        app.buttons["扫描配对二维码"].tap()
        XCTAssertTrue(app.buttons["peer-scanner-manual"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["当前设备无法使用相机"].waitForExistence(timeout: 5))
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "iOS QR scanner fallback"; capture.lifetime = .keepAlways; add(capture)
        app.buttons["取消"].tap()
        app.buttons["使用配对码"].tap()
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        XCTAssertEqual(input.value as? String, "unfinished-pairing")
        app.buttons["返回"].tap()
        app.buttons["扫描配对二维码"].tap()
        app.buttons["peer-scanner-manual"].tap()
        XCTAssertEqual(input.value as? String, "unfinished-pairing")
        app.buttons["返回"].tap()
        if app.buttons["返回同步"].exists { app.buttons["返回同步"].tap() }
        app.buttons["main-tab-files"].tap()
    }
    func testSyncScannerWithLargeTextAndLandscape() {
        let app = chineseApp()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        defer { XCUIDevice.shared.orientation = .portrait }
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        showPairing(app)
        let scan = app.buttons["扫描配对二维码"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        if !scan.isHittable { app.swipeUp() }
        scan.tap()
        XCUIDevice.shared.orientation = .landscapeLeft
        let landscape = NSPredicate { _, _ in app.frame.width > app.frame.height }
        expectation(for: landscape, evaluatedWith: app)
        waitForExpectations(timeout: 5)
        XCTAssertTrue(app.buttons["peer-scanner-manual"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["peer-scanner-manual"].isHittable)
        XCTAssertTrue(app.buttons["取消"].isHittable)
        let manual = app.buttons["peer-scanner-manual"]
        let settled = NSPredicate { _, _ in app.frame.contains(manual.frame) && manual.frame.width > 0 }
        expectation(for: settled, evaluatedWith: manual)
        waitForExpectations(timeout: 5)
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "iOS scanner large text landscape"; capture.lifetime = .keepAlways; add(capture)
        app.buttons["peer-scanner-manual"].tap()
        app.swipeUp()
        XCTAssertTrue(app.descendants(matching: .any)["peer-pairing-code"].firstMatch.waitForExistence(timeout: 5))
    }
    func testAndroidAlignedLayoutScreens() {
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-files"].waitForExistence(timeout: 10))
        func capture(_ name: String) {
            let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = name; shot.lifetime = .keepAlways; add(shot)
        }
        capture("Aligned files")
        let files = app.buttons["main-tab-files"], sync = app.buttons["main-tab-sync"]
        XCTAssertEqual(files.frame.midY, sync.frame.midY, accuracy: 2)
        XCTAssertGreaterThanOrEqual(files.frame.height, 44)
        sync.tap()
        XCTAssertTrue(app.staticTexts["扫码连接空间"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["登录 Eidos 账号"].exists)
        capture("Aligned sync")
        files.tap()
        app.buttons["设置"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["已安装"].waitForExistence(timeout: 10))
        XCTAssertFalse(files.isHittable)
        capture("Aligned plugin manager")
        app.buttons["返回"].tap()
        XCTAssertTrue(files.waitForExistence(timeout: 10))
        let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '更多 '")).firstMatch
        if more.exists {
            more.tap()
            XCTAssertTrue(app.buttons["重命名"].waitForExistence(timeout: 5))
            capture("Aligned file actions")
        }
    }
    func testBottomTabsPreserveDirectoryAndSyncInput() {
        let app = chineseApp()
        app.launch()
        XCTAssertTrue(app.buttons["main-tab-files"].waitForExistence(timeout: 10))
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["新建文件夹"].waitForExistence(timeout: 5))
        app.buttons["新建文件夹"].tap()
        let name = "Tabs-" + String(UUID().uuidString.prefix(6))
        let input = app.textFields["名称"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap(); input.typeText(name)
        app.buttons["保存"].tap()
        XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 10))
        app.buttons[name].tap()
        XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 5))
        app.buttons["main-tab-sync"].tap()
        XCTAssertTrue(app.buttons["使用配对码"].waitForExistence(timeout: 10))
        app.buttons["main-tab-files"].tap()
        XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 5))
        app.buttons["main-tab-sync"].tap()
        XCTAssertTrue(app.buttons["使用配对码"].waitForExistence(timeout: 10))
        app.buttons["main-tab-files"].tap()
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["新建笔记"].waitForExistence(timeout: 5))
        app.buttons["新建笔记"].tap()
        confirmNewFile(app)
        XCTAssertTrue(app.buttons["返回"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["main-tab-sync"].isHittable)
        let editorCapture = XCTAttachment(screenshot: app.screenshot())
        editorCapture.name = "Compact editor header"; editorCapture.lifetime = .keepAlways; add(editorCapture)
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 10))
        app.buttons["上一级"].tap()
        app.buttons[name].press(forDuration: 1.2)
        app.buttons["移到回收站"].tap()
        app.buttons["确认删除"].tap()
    }
    func testInstalledJournalsNavigationEntry() throws {
        let app = chineseApp()
        app.launch()
        let journals = app.buttons["Journals"]
        if !journals.waitForExistence(timeout: 3) {
            app.buttons["设置"].tap()
            app.buttons["插件管理"].tap()
            let enabled = app.switches["启用 Journals"]
            try XCTSkipUnless(enabled.waitForExistence(timeout: 10), "Install the published Journals plugin")
            if enabled.value as? String == "0" {
                enabled.tap()
                XCTAssertTrue(app.alerts["启用插件"].waitForExistence(timeout: 5))
                app.alerts["启用插件"].buttons["启用"].tap()
                expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: enabled)
                waitForExpectations(timeout: 10)
            }
            app.buttons["返回"].tap()
        }
        XCTAssertTrue(journals.waitForExistence(timeout: 10))
        journals.tap()
        XCTAssertTrue(app.navigationBars["Journals"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 10))
        app.buttons["main-tab-files"].tap()
        XCTAssertTrue(journals.waitForExistence(timeout: 10))
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "iOS plugin navigation entry"; capture.lifetime = .keepAlways; add(capture)
    }
    func testSyncHidesAccountCloudAndPublishActions() {
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        showPairing(app)
        XCTAssertTrue(app.buttons["扫描配对二维码"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["在电脑上打开目标空间，选择「在手机上打开」。"].exists)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Device relationship onboarding"; screenshot.lifetime = .keepAlways; add(screenshot)
        XCTAssertFalse(app.buttons["登录 Eidos 账号"].exists)
        XCTAssertFalse(app.buttons["查看云端 Space"].exists)
        XCTAssertFalse(app.buttons["发布"].exists)
        XCTAssertFalse(app.switches["后台自动同步"].exists)
        if app.buttons["返回同步"].exists { app.buttons["返回同步"].tap() }
        app.buttons["main-tab-files"].tap()
        let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '更多 '")).firstMatch
        if more.exists {
            more.tap()
            XCTAssertFalse(app.buttons["发布"].exists)
            XCTAssertFalse(app.buttons["取消发布"].exists)
            XCTAssertFalse(app.navigationBars["发布"].exists)
        }
        XCTAssertFalse(app.buttons["发布"].exists)
    }
    func testCustomServerConfigurationIsAvailableWithoutAnAccount() {
        let app = chineseApp(); app.launch()
        XCTAssertTrue(app.buttons["main-tab-sync"].waitForExistence(timeout: 10))
        app.buttons["main-tab-sync"].tap()
        let entry = app.buttons["custom-server-entry"]
        XCTAssertTrue(entry.waitForExistence(timeout: 10)); entry.tap()
        let origin = app.textFields["custom-server-origin"]
        XCTAssertTrue(origin.waitForExistence(timeout: 10))
        XCTAssertTrue(app.secureTextFields["custom-server-token"].exists)
        XCTAssertTrue(app.buttons["custom-server-load"].exists)
        XCTAssertFalse(app.buttons["登录 Eidos 账号"].exists)
        XCTAssertFalse(app.buttons["查看云端 Space"].exists)
        origin.tap(); origin.typeText("http://192.168.1.20:8080")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Custom server HTTP configuration"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    func testSpaceSelectionAndSyncScreenSurviveRelaunch() {
        let app = chineseApp()
        app.launch()
        let picker = app.buttons["切换空间"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        picker.tap()
        tapEditorElement(app.buttons["新建本地空间"])
        let name = "iOS QA " + String(UUID().uuidString.prefix(6))
        let field = app.textFields["空间名称"]
        tapEditorElement(field)
        field.typeText(name)
        app.buttons["创建并打开"].tap()
        XCTAssertTrue(app.buttons["添加文件"].waitForExistence(timeout: 10))
        app.terminate(); app.launch()
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        XCTAssertEqual(picker.value as? String, name)
        app.buttons["main-tab-sync"].tap()
        XCTAssertTrue(app.buttons["使用配对码"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["登录 Eidos 账号"].exists)
        app.buttons["使用配对码"].tap()
        XCTAssertTrue(app.buttons["连接电脑"].exists)
        let input = app.descendants(matching: .any)["peer-pairing-code"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap(); input.typeText("unfinished-pairing")
        app.buttons["main-tab-files"].tap()
        app.buttons["main-tab-sync"].tap()
        XCTAssertEqual(input.value as? String, "unfinished-pairing")
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "iOS LAN sync"
        capture.lifetime = .keepAlways; add(capture)
        app.buttons["main-tab-files"].tap()
        XCTAssertTrue(app.buttons["添加文件"].waitForExistence(timeout: 10))
    }
    // Atlas.eidos is a simulator-only copy of the six-view bookstore fixture.
    // Reading.eidos is the Android reading fixture with Markdown and all six covers.
    private func withBookstoreFeed(
        fileName: String = "Reading.eidos",
        exercise: (XCUIApplication, XCUIElementQuery) -> Void
    ) throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_BOOKSTORE_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons[fileName]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()
        let web = app.webViews
        tapEditorElement(web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH '切换视图：'")).firstMatch)
        tapEditorElement(web.switches["动态流"].firstMatch)
        XCTAssertTrue(web.staticTexts["大隐书局"].firstMatch.waitForExistence(timeout: 8))
        exercise(app, web.descendants(matching: .any))
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    private func tapEditorElement(_ element: XCUIElement) {
        XCTAssertTrue(element.exists || element.waitForExistence(timeout: 10))
        element.tap()
    }

    private func captureEditor(_ key: String, app: XCUIApplication) {
        Thread.sleep(forTimeInterval: 0.65)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "editor-" + key
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testBookstoreFeedNavigation() throws {
        try withBookstoreFeed { app, elements in
            func control(_ label: String) -> XCUIElement {
                elements.matching(identifier: label).firstMatch
            }
            let actions = control("大隐书局的操作")
            captureEditor("reading-feed", app: app)
            tapEditorElement(actions)
            let edit = control("编辑记录")
            XCTAssertTrue(edit.waitForExistence(timeout: 5))
            captureEditor("feed-actions", app: app)
            tapEditorElement(edit)
            let next = control("下一条记录")
            XCTAssertTrue(next.waitForExistence(timeout: 5))
            captureEditor("feed-record", app: app)
            tapEditorElement(next)
            XCTAssertTrue(app.webViews.staticTexts["2 / 6"].firstMatch.waitForExistence(timeout: 5))
            tapEditorElement(control("上一条记录"))
            XCTAssertTrue(app.webViews.staticTexts["1 / 6"].firstMatch.waitForExistence(timeout: 5))
            tapEditorElement(control("关闭记录详情"))
            XCTAssertTrue(actions.waitForExistence(timeout: 5))
        }
    }

    func testFeedDraftRecovery() throws {
        try withBookstoreFeed { app, elements in
            func control(_ label: String) -> XCUIElement {
                elements.matching(identifier: label).firstMatch
            }
            let actions = control("大隐书局的操作")
            tapEditorElement(actions)
            tapEditorElement(control("复制记录"))
            XCTAssertTrue(control("稍后继续").waitForExistence(timeout: 6))
            captureEditor("feed-copy", app: app)
            tapEditorElement(control("稍后继续"))
            tapEditorElement(control("方所书店的操作"))
            tapEditorElement(control("复制记录"))
            XCTAssertTrue(control("请先保存未完成的记录草稿").waitForExistence(timeout: 6))
            tapEditorElement(control("新建记录"))
            XCTAssertTrue(control("稍后继续").waitForExistence(timeout: 6))
            XCTAssertTrue(elements.matching(NSPredicate(format: "value == '大隐书局'")).firstMatch.exists)
            tapEditorElement(control("取消"))
            tapEditorElement(control("放弃修改"))
            XCTAssertTrue(actions.waitForExistence(timeout: 6))
            tapEditorElement(control("新建记录"))
            XCTAssertTrue(control("稍后继续").waitForExistence(timeout: 6))
            captureEditor("new-record", app: app)
            tapEditorElement(control("取消"))
            XCTAssertTrue(actions.waitForExistence(timeout: 6))
        }
    }

    // Only run against a disposable, six-row copy of the reading fixture.
    func testFeedDraftSaveAndReopen() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_DRAFT_COMMIT"] == "1")
        let name = "SaveCheck.eidos"
        try withBookstoreFeed(fileName: name) { app, elements in
            func tap(_ label: String) {
                tapEditorElement(elements.matching(identifier: label).firstMatch)
            }
            tap("大隐书局的操作")
            tap("复制记录")
            tap("稍后继续")
            app.terminate()
            app.launch()
            tapEditorElement(app.buttons[name])
            XCTAssertTrue(elements.matching(identifier: "稍后继续").firstMatch.waitForExistence(timeout: 8))
            XCTAssertTrue(elements.matching(NSPredicate(format: "value == '大隐书局'")).firstMatch.exists)
            tap("保存")
            let header = app.buttons["mobile-table-switcher"]
            let seven = NSPredicate(format: "label CONTAINS '7 条'")
            XCTAssertTrue(app.buttons.matching(seven).firstMatch.waitForExistence(timeout: 12))
            app.buttons["返回"].tap()
            tapEditorElement(app.buttons[name])
            XCTAssertTrue(header.waitForExistence(timeout: 10))
            XCTAssertTrue(app.buttons.matching(seven).firstMatch.waitForExistence(timeout: 12))
            XCTAssertFalse(elements.matching(identifier: "稍后继续").firstMatch.exists)
        }
    }

    // Empty five-field newRecordJourney fixture with board and calendar views.
    func testBookstoreDraftDefaults() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_BOOKSTORE_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["独立书店.eidos"]
        XCTAssertTrue(app.buttons["Atlas.eidos"].waitForExistence(timeout: 8))
        if !file.exists { app.swipeUp() }
        tapEditorElement(file)
        let web = app.webViews.descendants(matching: .any)
        func control(_ label: String) -> XCUIElement {
            web.matching(identifier: label).firstMatch
        }
        func openDraft(_ key: String) {
            tapEditorElement(control("新建记录"))
            XCTAssertTrue(control("稍后继续").waitForExistence(timeout: 8))
            XCTAssertFalse(app.buttons["mobile-table-switcher"].exists)
            captureEditor(key, app: app)
        }
        func discard() {
            tapEditorElement(control("取消"))
            tapEditorElement(control("放弃修改"))
            XCTAssertTrue(app.buttons["mobile-table-switcher"].waitForExistence(timeout: 6))
        }
        tapEditorElement(app.webViews.switches.matching(NSPredicate(format: "label BEGINSWITH '已走访'")).firstMatch)
        openDraft("draft-board")
        XCTAssertTrue(web.matching(NSPredicate(format: "label CONTAINS '已走访'")).firstMatch.exists)
        discard()
        tapEditorElement(control("切换视图：看板"))
        tapEditorElement(app.webViews.switches["日历"].firstMatch)
        let calendar = Calendar(identifier: .gregorian)
        let now = Date()
        let offset = calendar.component(.day, from: now) == calendar.range(of: .day, in: .month, for: now)?.count ? -1 : 1
        let day = try XCTUnwrap(calendar.date(byAdding: .day, value: offset, to: now))
        let date = calendar.dateComponents([.year, .month, .day], from: day)
        let label = "\(date.year!)/\(date.month!)/\(date.day!)"
        tapEditorElement(control(label))
        openDraft("draft-calendar")
        XCTAssertTrue(web.matching(NSPredicate(format: "label CONTAINS %@", "\(date.day!) 日")).firstMatch.exists)
        discard()
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["Atlas.eidos"].waitForExistence(timeout: 10) || file.exists)
    }

    // Quick.eidos is a private test copy of the reading fixture. Restore its
    // initial status after checking that the chosen value survives reopen.
    func testBookstoreQuickStatusAndRecord() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_QUICK_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Quick.eidos"]
        let web = app.webViews
        let status = web.buttons["状态"].firstMatch
        let wanted = web.switches["想去"].firstMatch
        let visited = web.switches["已走访"].firstMatch
        func openStatus() {
            tapEditorElement(file)
            tapEditorElement(status)
            XCTAssertTrue(wanted.waitForExistence(timeout: 6))
        }
        func choose(_ option: XCUIElement) {
            tapEditorElement(option)
            XCTAssertTrue(wanted.waitForNonExistence(timeout: 6))
            XCTAssertTrue(status.waitForExistence(timeout: 6))
        }
        openStatus()
        XCTAssertEqual(wanted.value as? String, "1")
        captureEditor("quick", app: app)
        choose(visited)
        app.buttons["返回"].tap()
        openStatus()
        XCTAssertEqual(visited.value as? String, "1")
        captureEditor("quick-reopen", app: app)
        choose(wanted)
        tapEditorElement(web.buttons["先锋书店"].firstMatch)
        let elements = web.descendants(matching: .any)
        let next = elements["下一条记录"].firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 6))
        XCTAssertTrue(web.staticTexts["1 / 6"].firstMatch.waitForExistence(timeout: 5))
        captureEditor("record", app: app)
        let more = elements.matching(NSPredicate(format: "label BEGINSWITH '更多字段'")).firstMatch
        tapEditorElement(more)
        captureEditor("record-more", app: app)
        tapEditorElement(next)
        XCTAssertTrue(web.staticTexts["2 / 6"].firstMatch.waitForExistence(timeout: 5))
        captureEditor("record-next", app: app)
        tapEditorElement(elements["关闭记录详情"].firstMatch)
        XCTAssertTrue(status.waitForExistence(timeout: 6))
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    // Query.eidos comes from querySummaryKeepsNestedConditionsAndSortsIndependent.
    func testBookstoreQueryPanels() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_QUERY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Query.eidos"]
        tapEditorElement(file)
        let web = app.webViews.descendants(matching: .any)
        func control(_ label: String) -> XCUIElement {
            web.matching(identifier: label).firstMatch
        }
        func tap(_ label: String) { tapEditorElement(control(label)) }
        XCTAssertTrue(control("先锋书店").waitForExistence(timeout: 10))
        captureEditor("query-results", app: app)
        tap("切换视图：列表")
        tap("表格")
        XCTAssertTrue(control("切换视图：表格").waitForExistence(timeout: 6))
        captureEditor("query-grid", app: app)
        tap("切换视图：表格")
        tap("列表")
        XCTAssertTrue(control("先锋书店").waitForExistence(timeout: 6))
        for (title, key, add, picker) in [
            ("筛选", "filter", "添加条件", "选择筛选字段"),
            ("排序", "sort", "添加排序", "选择排序字段")
        ] {
            tap(title + " Eidos File 记录")
            XCTAssertTrue(control(add).waitForExistence(timeout: 6))
            captureEditor(key, app: app)
            if key == "filter" {
                for label in ["全部满足", "任一满足"] {
                    let segment = control(label)
                    XCTAssertTrue(segment.exists)
                    XCTAssertLessThanOrEqual(segment.frame.height, 44, label)
                }
            }
            tap(add)
            XCTAssertTrue(control(picker).waitForExistence(timeout: 6))
            captureEditor(key + "pick", app: app)
            tap("返回")
            tap("完成")
            XCTAssertTrue(control(add).waitForNonExistence(timeout: 6))
        }
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    func testBookstoreFilterDrafts() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_QUERY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Query.eidos"]
        tapEditorElement(file)
        let elements = app.webViews.descendants(matching: .any)
        func tap(_ label: String) { tapEditorElement(elements.matching(identifier: label).firstMatch) }
        func tapPrefix(_ label: String) {
            tapEditorElement(elements.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch)
        }
        func check(_ label: String) {
            XCTAssertTrue(elements.matching(identifier: label).firstMatch.waitForExistence(timeout: 6), label)
        }
        check("先锋书店")
        tap("筛选 Eidos File 记录")
        check("4 条匹配")
        tapPrefix("城市 或 评分")
        check("确认分组")
        captureEditor("filtergroup", app: app)
        tap("返回")
        tapPrefix("走访日期")
        check("确认条件")
        captureEditor("query-window", app: app)
        tap("筛选运算符")
        tap("自然周期")
        tap("周")
        tap("下周")
        check("0 条匹配")
        captureEditor("filterdate", app: app)
        tap("返回")
        check("4 条匹配")
        for (field, option, key) in [("状态", "想去", "filterselect"), ("已预约", "未勾选或为空", "query-checkbox")] {
            tap("添加条件")
            check("选择筛选字段")
            tapPrefix(field)
            tap(option)
            check("2 条匹配")
            captureEditor(key, app: app)
            tap("返回")
            check("4 条匹配")
        }
        for (field, operation, key) in [("标签", "包含全部项", "query-multi"), ("评分", "大于或等于", "query-incomplete")] {
            tap("添加条件")
            check("选择筛选字段")
            tapPrefix(field)
            tap("筛选运算符")
            tap(operation)
            if field == "标签" {
                tap("独立出版")
                tap("咖啡")
                check("0 条匹配")
            } else {
                check("请先填写评分，原条件仍然有效。")
                XCTAssertFalse(elements.matching(identifier: "确认条件").firstMatch.isEnabled)
            }
            captureEditor(key, app: app)
            tap("返回")
            check("4 条匹配")
        }
        tap("完成")
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    func testBookstoreSavedWeek() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_QUERY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        // Keep committed changes separate from the rolling date draft fixture.
        let file = app.buttons["Week.eidos"]
        for _ in 0..<4 {
            if file.waitForExistence(timeout: 1) && file.isHittable { break }
            app.swipeUp()
        }
        tapEditorElement(file)
        let elements = app.webViews.descendants(matching: .any)
        func tap(_ label: String) { tapEditorElement(elements.matching(identifier: label).firstMatch) }
        func check(_ label: String) {
            XCTAssertTrue(elements.matching(identifier: label).firstMatch.waitForExistence(timeout: 6), label)
        }
        func editDate() {
            tapEditorElement(elements.matching(NSPredicate(format: "label BEGINSWITH '走访日期'")).firstMatch)
        }
        check("先锋书店")
        tap("筛选 Eidos File 记录")
        tap("全部满足")
        check("4 条匹配")
        editDate()
        check("确认条件")
        if !elements.matching(identifier: "本周").firstMatch.exists {
            tap("筛选运算符")
            tap("自然周期")
            tap("周")
        }
        tap("本周")
        check("4 条匹配")
        tap("确认条件")
        check("添加条件")
        captureEditor("query-week", app: app)
        tap("任一满足")
        check("6 条匹配")
        captureEditor("filterany", app: app)
        tap("关闭")
        tap("筛选 Eidos File 记录")
        check("6 条匹配")
        editDate()
        check("本周")
        tap("返回")
        tap("完成")
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    private func withReadingPreview(_ check: (XCUIApplication, XCUIElementQuery) -> Void) throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_BOOKSTORE_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Reading.eidos"]
        XCTAssertTrue(app.buttons["切换空间"].waitForExistence(timeout: 10))
        for _ in 0..<4 {
            if file.exists && file.isHittable { break }
            app.swipeUp()
        }
        tapEditorElement(file)
        check(app, app.webViews.descendants(matching: .any))
    }

    func testBookstoreOptionDetails() throws {
        try withReadingPreview { app, elements in
            func item(_ name: String) -> XCUIElement { elements.matching(identifier: name).firstMatch }
            func tap(_ name: String) { tapEditorElement(item(name)) }
            tap("管理字段")
            tap("编辑状态属性")
            tap("新记录的默认选项")
            XCTAssertTrue(item("无默认值").waitForExistence(timeout: 5))
            captureEditor("option-default", app: app)
            tap("想去")
            tap("编辑选项「想去」")
            XCTAssertTrue(item("删除选项").waitForExistence(timeout: 5))
            captureEditor("option-edit", app: app)
            tap("删除选项")
            XCTAssertTrue(item("确认删除").waitForExistence(timeout: 5))
            captureEditor("option-delete", app: app)
            tap("取消")
            tap("取消")
            tap("添加选项")
            let input = app.webViews.textFields["选项名称"].firstMatch
            tapEditorElement(input)
            input.typeText("想去")
            XCTAssertTrue(item("选项值不能重复。").waitForExistence(timeout: 5))
            XCTAssertFalse(item("完成").isEnabled)
            captureEditor("option-duplicate", app: app)
            tap("取消")
            XCTAssertTrue(item("编辑选项「想去」").waitForExistence(timeout: 5))
        }
    }

    func testBookstoreRecordInputs() throws {
        try withReadingPreview { app, elements in
            func tapPrefix(_ name: String) {
                tapEditorElement(elements.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch)
            }
            tapEditorElement(app.webViews.buttons["先锋书店"].firstMatch)
            XCTAssertTrue(elements["下一条记录"].firstMatch.waitForExistence(timeout: 5))
            tapPrefix("走访日期")
            XCTAssertTrue(elements["今天"].firstMatch.waitForExistence(timeout: 5))
            captureEditor("date-sheet", app: app)
            tapPrefix("完成")
            tapPrefix("更多字段")
            tapPrefix("封面")
            captureEditor("attachment-sheet", app: app)
        }
    }

    func testBookstoreLayoutDetails() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_BOOKSTORE_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        func open(_ name: String) {
            let file = app.buttons[name]
            XCTAssertTrue(app.buttons["切换空间"].waitForExistence(timeout: 10))
            for _ in 0..<4 {
                if file.exists && file.isHittable { break }
                app.swipeUp()
            }
            tapEditorElement(file)
        }
        open("Board.eidos")
        let web = app.webViews
        let elements = web.descendants(matching: .any)
        func control(_ label: String) -> XCUIElement { elements.matching(identifier: label).firstMatch }
        func tap(_ label: String) { tapEditorElement(control(label)) }
        let switcher = elements.matching(NSPredicate(format: "label BEGINSWITH '切换视图：'")).firstMatch
        func choose(_ name: String) {
            tapEditorElement(switcher)
            tapEditorElement(web.switches[name].firstMatch)
            XCTAssertTrue(control("切换视图：" + name).waitForExistence(timeout: 6))
        }
        choose("看板")
        tap("先锋书店的更多操作")
        XCTAssertTrue(control("关闭").waitForExistence(timeout: 6))
        captureEditor("board-actions", app: app)
        tap("关闭")
        let visited = web.switches.matching(NSPredicate(format: "label BEGINSWITH '已走访'")).firstMatch
        tapEditorElement(visited)
        XCTAssertTrue(control("山外书店的更多操作").waitForExistence(timeout: 6))
        captureEditor("lane", app: app)
        tapEditorElement(app.buttons["返回"])
        open("Reading.eidos")
        choose("日历")
        if control("展开月").exists { tap("展开月") }
        XCTAssertTrue(control("收起为周视图").waitForExistence(timeout: 6))
        captureEditor("reading-month", app: app)
        tap("收起为周视图")
        XCTAssertTrue(control("展开月").waitForExistence(timeout: 6))
        captureEditor("week", app: app)
        tap("展开月")
        choose("图库")
        if control("双列").exists { tap("双列") }
        XCTAssertTrue(control("大图").waitForExistence(timeout: 6))
        captureEditor("gallery-compact", app: app)
        tap("大图")
        XCTAssertTrue(control("双列").waitForExistence(timeout: 6))
        captureEditor("layout-large", app: app)
        tap("双列")
        XCTAssertTrue(control("大图").waitForExistence(timeout: 6))
        captureEditor("gallery-return", app: app)
        tapEditorElement(switcher)
        tapEditorElement(web.switches["表格"].firstMatch)
        XCTAssertTrue(switcher.waitForExistence(timeout: 6))
        tapEditorElement(switcher)
        XCTAssertTrue(control("移动端浏览方式").waitForExistence(timeout: 6))
        captureEditor("layout-picker", app: app)
        let grid = web.switches.matching(identifier: "表格")
        tapEditorElement(grid.element(boundBy: 1))
        XCTAssertTrue(control("切换视图：表格").waitForExistence(timeout: 6))
        captureEditor("layout-grid", app: app)
        let rowY = switcher.frame.maxY + 70
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 240, dy: rowY)).tap()
        XCTAssertTrue(control("完成").waitForExistence(timeout: 6))
        let city = elements.matching(NSPredicate(format: "value == '南京 · 五台山'")).firstMatch
        XCTAssertTrue(city.waitForExistence(timeout: 6))
        captureEditor("layout-city", app: app)
        tap("完成")
        tapEditorElement(switcher)
        tapEditorElement(web.switches["列表"].firstMatch)
        XCTAssertTrue(control("切换视图：列表").waitForExistence(timeout: 6))
        tapEditorElement(app.buttons["返回"])
        XCTAssertTrue(app.buttons["切换空间"].waitForExistence(timeout: 8))
    }

    func testBookstoreViews() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_BOOKSTORE_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Atlas.eidos"]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()
        let table = app.buttons["mobile-table-switcher"]
        XCTAssertTrue(table.waitForExistence(timeout: 20))
        let web = app.webViews
        let switcher = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH '切换视图：'")).firstMatch
        func capture(_ key: String) {
            Thread.sleep(forTimeInterval: 0.65)
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "editor-" + key
            shot.lifetime = .keepAlways
            add(shot)
            XCTAssertFalse(web.staticTexts["Runtime 操作失败"].exists)
        }
        XCTAssertTrue(web.buttons["先锋书店"].firstMatch.waitForExistence(timeout: 15))
        XCTAssertTrue(table.label.contains("6 条"), table.label)
        let headerY = table.frame.minY
        let headerPoint = table.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).screenPoint
        capture("list")
        XCTAssertTrue(switcher.waitForExistence(timeout: 5))
        switcher.tap()
        capture("switcher")
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: headerPoint.x, dy: headerPoint.y)).tap()
        XCTAssertTrue(switcher.waitForExistence(timeout: 6))
        XCTAssertTrue(web.switches["图库"].firstMatch.waitForNonExistence(timeout: 4))
        switcher.tap()
        for (title, key) in [("表格", "grid"), ("图库", "gallery"), ("看板", "board"), ("日历", "calendar"), ("动态", "feed")] {
            let button = web.switches[title].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 6))
            button.tap()
            let selected = web.descendants(matching: .any)["切换视图：" + title].firstMatch
            XCTAssertTrue(selected.waitForExistence(timeout: 6))
            XCTAssertEqual(table.frame.minY, headerY, accuracy: 1)
            capture(key)
            if key == "grid" {
                func tapTool(_ label: String) {
                    let tool = web.descendants(matching: .any).matching(identifier: label).firstMatch
                    XCTAssertTrue(tool.waitForExistence(timeout: 6), label)
                    tool.tap()
                }
                tapTool("管理字段")
                XCTAssertTrue(web.buttons["编辑状态属性"].firstMatch.waitForExistence(timeout: 5))
                capture("fields")
                tapTool("编辑状态属性")
                capture("property-select")
                XCTAssertFalse(table.isHittable)
                tapTool("返回")
                tapTool("新建字段")
                capture("newfield")
                tapTool("关闭")
                XCTAssertTrue(selected.waitForExistence(timeout: 6))
            }
            if key != "feed" { switcher.tap() }
        }
        app.buttons["文件操作"].tap()
        app.buttons["移到回收站"].tap()
        XCTAssertTrue(app.buttons["确认删除"].waitForExistence(timeout: 5))
        app.buttons["取消"].tap()
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    // Fields.eidos is a copy of the Android withFieldRecord fixture, including its routes table.
    func testFieldDirectoryPreview() throws { try fieldPreview(.property) }
    func testBasicFieldInputPreview() throws { try fieldPreview(.field, matching: 0..<7) }
    func testLinkedFieldInputPreview() throws { try fieldPreview(.field, matching: 7..<12) }
    func testReadOnlyFieldInputPreview() throws { try fieldPreview(.field, matching: 12..<14) }
    func testSystemFieldInputPreview() throws { try fieldPreview(.field, matching: 14..<17) }

    func testFieldTypePickerPreview() throws { try fieldPreview(.directory) }

    private enum FieldPreview: String { case property, field, directory }
    private func fieldPreview(_ mode: FieldPreview, matching indices: Range<Int>? = nil) throws {
        let properties = mode != .field
        func present(_ element: XCUIElement, _ timeout: TimeInterval = 5) -> Bool {
            element.exists || element.waitForExistence(timeout: timeout)
        }
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_FIELD_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let file = app.buttons["Fields.eidos"]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()
        let web = app.webViews
        func tap(_ label: String) {
            let tool = web.descendants(matching: .any).matching(identifier: label).firstMatch
            XCTAssertTrue(present(tool, 12), label)
            tool.tap()
        }
        if properties {
            tap("管理字段")
        } else {
            tap("先锋书店")
            let field = web.buttons.matching(NSPredicate(format: "label BEGINSWITH '查看' AND label != '查看来源'")).firstMatch
            XCTAssertTrue(field.waitForExistence(timeout: 10))
            field.tap()
        }
        let fields = [
            ("走访笔记", "text"),
            ("阅读进度", "number"),
            ("藏书数量", "integer"),
            ("已预约", "checkbox"),
            ("状态", "select"),
            ("标签", "multi-select"),
            ("推荐星级", "rating"),
            ("走访日期", "date"),
            ("预约时间", "datetime"),
            ("官方网站", "url"),
            ("店内照片", "file"),
            ("关联路线", "relation"),
            ("加权得分", "formula"),
            ("路线总里程", "lookup"),
            ("创建时间", "created-time"),
            ("最后编辑时间", "last-edited-time"),
            ("记录 ID", "row-id"),
        ]
        func capture(_ key: String) {
            Thread.sleep(forTimeInterval: 0.4)
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "editor-" + key
            shot.lifetime = .keepAlways
            add(shot)
        }
        if mode == .directory {
            tap("字段目录")
            XCTAssertTrue(present(web.staticTexts["字段管理"].firstMatch))
            capture("directory-manage")
            tap("新建字段")
            XCTAssertTrue(present(web.staticTexts["选择字段类型"].firstMatch))
            capture("directory-choose")
            tap("返回")
            tap("关闭")
            return
        }
        for (name, kind) in fields[indices ?? fields.indices] {
            tap(properties ? "字段目录" : "全部字段")
            let item = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
            XCTAssertTrue(present(item), name)
            if kind == "text" { capture(properties ? "directory-manage" : "directory-record") }
            // WebKit reports clipped rows as accessible even behind the fixed footer.
            let top = app.frame.height * 0.24
            let bottom = app.frame.height * 0.84
            for _ in 0..<4 {
                let y = item.frame.midY
                if y >= top && y <= bottom { break }
                let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: y > bottom ? 0.72 : 0.30))
                let distance = min(320, abs(y - app.frame.midY))
                let to = from.withOffset(CGVector(dx: 0, dy: y > bottom ? -distance : distance))
                from.press(forDuration: 0.08, thenDragTo: to, withVelocity: .default, thenHoldForDuration: 0.2)
            }
            item.tap()
            XCTAssertTrue(present(web.staticTexts[properties ? "字段属性" : "记录详情"].firstMatch))
            XCTAssertFalse(app.buttons["mobile-table-switcher"].exists)
            let readOnly = ["formula", "lookup", "row-id", "created-time", "last-edited-time"].contains(kind)
            if mode == .field {
                capture("focus-" + kind)
                // The value card itself opens the editor; there is no floating
                // edit button. Its accessible label is the field name/value.
                let card = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
                XCTAssertTrue(card.waitForExistence(timeout: 10), name)
                card.tap()
                XCTAssertTrue(present(web.staticTexts[readOnly ? "字段详情" : "编辑字段值"].firstMatch), kind)
            }
            capture(mode.rawValue + "-" + kind)
            if mode == .field {
                tap(readOnly ? "返回" : "取消")
                XCTAssertTrue(present(web.staticTexts["记录详情"].firstMatch))
            }
        }
        tap("返回")
        tap(properties ? "关闭" : "关闭记录详情")
        XCTAssertTrue(app.buttons["mobile-table-switcher"].waitForExistence(timeout: 5))
        app.buttons["返回"].tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
    }

    func testMobileFieldsAndTableHeader() {
        let app = chineseApp()
        app.launch()
        app.buttons["添加文件"].coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["新建 .eidos 文件"].tap()
        confirmNewFile(app)
        XCTAssertTrue(app.buttons["mobile-table-switcher"].waitForExistence(timeout:30))
        let fields = app.webViews.descendants(matching: .any)["管理字段"].firstMatch
        XCTAssertTrue(fields.waitForExistence(timeout:10))
        fields.tap()
        XCTAssertTrue(app.webViews.buttons["编辑笔记属性"].waitForExistence(timeout:10))
        app.webViews.buttons["编辑笔记属性"].tap()
        XCTAssertTrue(app.webViews.staticTexts["字段属性"].waitForExistence(timeout:10))
        let capture = XCTAttachment(screenshot:app.screenshot())
        capture.name = "Mobile field properties and native table header"
        capture.lifetime = .keepAlways
        add(capture)
        app.webViews.buttons["返回"].tap()
        XCTAssertTrue(app.webViews.buttons["编辑笔记属性"].waitForExistence(timeout:5))
        app.webViews.buttons["关闭"].tap()
        app.buttons["mobile-table-switcher"].tap()
        XCTAssertTrue(app.webViews.buttons["新建数据表"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.webViews.staticTexts["Runtime 操作失败"].exists)
    }
    func testFileBrowserToolbarAndSortMenu() {
        let app = chineseApp()
        app.launch()
        let search = app.buttons["搜索资料与记录"]
        let create = app.buttons["添加文件"]
        XCTAssertTrue(search.waitForExistence(timeout:10))
        XCTAssertGreaterThan(create.frame.minY, search.frame.maxY)
        XCTAssertGreaterThan(create.frame.midX, search.frame.midX)
        search.tap()
        XCTAssertTrue(app.textFields["搜索文件、笔记与记录"].waitForExistence(timeout:5))
        app.buttons["完成"].tap()
        app.buttons["设置"].coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["排序"].tap()
        XCTAssertTrue(app.buttons["修改时间"].exists)
        XCTAssertTrue(app.buttons["类型"].exists)
        app.buttons["修改时间"].tap()
    }
    func testMarketplaceConnectionRecovery() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_MARKET_PREVIEW"] == "1", "Requires a local registry preview")
        continueAfterFailure = false
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:directory) }
        let target = directory.appendingPathComponent("plugins.mobile-v1.registry.json")
        let fixture = URL(fileURLWithPath:ProcessInfo.processInfo.environment["EIDOS_PLUGIN_FIXTURES"] ?? "/tmp/eidos-mobile-plugin-fixtures")
        let catalog = try Data(contentsOf:fixture.appendingPathComponent(target.lastPathComponent))
        let app = chineseApp()
        app.launchEnvironment["EIDOS_SIMULATOR_MARKET_FILE"] = target.path
        app.launch()
        func capture(_ key:String) {
            let shot = XCTAttachment(screenshot:app.screenshot())
            shot.name = "market-" + key
            shot.lifetime = .keepAlways
            add(shot)
        }
        app.buttons["设置"].coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["发现"].waitForExistence(timeout:8))
        app.buttons["发现"].tap()
        XCTAssertTrue(app.buttons["重新加载"].waitForExistence(timeout:8))
        capture("offline")
        try catalog.write(to:target,options:.atomic)
        app.buttons["重新加载"].tap()
        let canvas = app.buttons["mobile-market-install-eidos.canvas"]
        XCTAssertTrue(canvas.waitForExistence(timeout:8))
        try FileManager.default.removeItem(at:target)
        app.buttons["插件更多操作"].tap()
        app.buttons["检查更新"].tap()
        XCTAssertTrue(app.buttons["重试"].waitForExistence(timeout:8))
        XCTAssertTrue(canvas.exists)
        capture("stale")
        try catalog.write(to:target,options:.atomic)
        app.buttons["重试"].tap()
        let field = app.textFields["mobile-market-search"]
        field.tap()
        field.typeText("Canvas")
        XCTAssertTrue(canvas.waitForExistence(timeout:8))
        XCTAssertFalse(app.buttons["重试"].exists)
        XCTAssertFalse(app.buttons["mobile-market-install-eidos.chart"].exists)
        capture("search")
    }

    func testMarketplacePreviewSearchAndReset() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_MARKET_PREVIEW"] == "1", "Build with a mobile registry preview")
        let app = chineseApp()
        app.launch()
        app.buttons["设置"].coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["发现"].waitForExistence(timeout:10))
        app.buttons["发现"].tap()
        let canvas = app.buttons["mobile-market-install-eidos.canvas"]
        XCTAssertTrue(canvas.waitForExistence(timeout:15))
        func capture(_ name: String) {
            let shot = XCTAttachment(screenshot:app.screenshot())
            shot.name = name
            shot.lifetime = .keepAlways
            add(shot)
        }
        capture("Marketplace catalog")
        let field = app.textFields["mobile-market-search"]
        field.tap()
        field.typeText("no-match-xy")
        let reset = app.buttons["清除筛选"]
        XCTAssertTrue(reset.waitForExistence(timeout:5))
        capture("Marketplace empty search")
        reset.tap()
        XCTAssertTrue(canvas.waitForExistence(timeout:5))
        XCTAssertFalse(app.buttons["mobile-market-install-eidos.recent-history"].exists)
    }

    func testPluginManagerUsesNativeControls() {
        let app = chineseApp()
        app.launch()
        app.buttons["设置"].coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["已安装"].waitForExistence(timeout:10))
        XCTAssertTrue(app.buttons["发现"].exists)
        XCTAssertEqual(app.webViews.count,0)
        XCTAssertTrue(app.buttons["插件更多操作"].exists)
        let capture = XCTAttachment(screenshot:app.screenshot())
        capture.name = "Native plugin manager"
        capture.lifetime = .keepAlways
        add(capture)
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout:5))
    }
    func testPluginWorkbenchOpensOffline() {
        let app = chineseApp()
        app.launch()
        app.buttons["设置"].coordinate(withNormalizedOffset: CGVector(dx:0.5,dy:0.5)).tap()
        app.buttons["插件管理"].tap()
        let ready = app.webViews.buttons["浏览插件市场"].waitForExistence(timeout:20)
        if !ready { print(app.debugDescription) }
        XCTAssertTrue(ready)
        XCTAssertTrue(app.webViews.buttons["导入插件包"].exists)
        app.navigationBars.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout:5))
    }
    // Disposable simulator fixture: 城市漫游/独立书店.eidos and an empty 读书笔记 folder.
    func testSettingsPreview() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_LIBRARY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout: 10))
        captureEditor("home", app: app)
        tapEditorElement(app.buttons["设置"])
        let back = app.buttons["settings-back"]
        XCTAssertTrue(back.waitForExistence(timeout: 6))
        captureEditor("settings", app: app)
        tapEditorElement(app.buttons["语言"])
        XCTAssertTrue(app.buttons["中文"].waitForExistence(timeout: 6))
        captureEditor("settings-language", app: app)
        tapEditorElement(app.buttons["完成"])
        tapEditorElement(app.buttons["外观"])
        XCTAssertTrue(app.buttons["深色"].waitForExistence(timeout: 6))
        captureEditor("settings-appearance", app: app)
        tapEditorElement(app.buttons["深色"])
        tapEditorElement(app.buttons["完成"])
        captureEditor("dark-settings", app: app)
        tapEditorElement(app.buttons["外观"])
        tapEditorElement(app.buttons["系统默认"])
        tapEditorElement(app.buttons["完成"])
        tapEditorElement(app.buttons["settings-spaces"].firstMatch)
        XCTAssertTrue(app.buttons["新建本地空间"].waitForExistence(timeout: 6))
        captureEditor("settings-spaces", app: app)
        tapEditorElement(app.buttons["关闭"].firstMatch)
        tapEditorElement(app.buttons["设置"])
        tapEditorElement(app.scrollViews.buttons["同步"].firstMatch)
        XCTAssertTrue(app.buttons["扫描配对二维码"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["main-tab-sync"].isSelected)
        captureEditor("pair", app: app)
        tapEditorElement(app.buttons["使用配对码"])
        XCTAssertTrue(app.buttons["连接电脑"].waitForExistence(timeout: 5))
        let connect = app.buttons["连接电脑"]
        XCTAssertFalse(connect.isEnabled)
        captureEditor("pair-manual", app: app)
        let input = app.descendants(matching: .any)["peer-pairing-code"].firstMatch
        tapEditorElement(input)
        input.typeText("demo-code")
        XCTAssertTrue(connect.isEnabled)
        XCTAssertTrue(connect.isHittable)
        if app.keyboards.firstMatch.exists {
            XCTAssertLessThanOrEqual(connect.frame.maxY, app.keyboards.firstMatch.frame.minY)
        }
        captureEditor("pair-keyboard", app: app)
        tapEditorElement(app.buttons["返回"])
        tapEditorElement(app.buttons["main-tab-files"])
        tapEditorElement(app.buttons["设置"])
        tapEditorElement(app.buttons["插件管理"])
        XCTAssertTrue(app.buttons["浏览插件市场"].waitForExistence(timeout: 10))
        captureEditor("plugin-manager", app: app)
        tapEditorElement(app.buttons["返回"].firstMatch)
        tapEditorElement(app.buttons["设置"])
        tapEditorElement(back)
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout: 6))
    }

    func testSpacePreview() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_LIBRARY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let picker = app.buttons["切换空间"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        let original = try XCTUnwrap(picker.value as? String)
        tapEditorElement(app.buttons["城市漫游"])
        captureEditor("space-folder-before", app: app)
        let create = app.buttons["新建本地空间"]
        let sample = "Studio"
        tapEditorElement(picker)
        XCTAssertTrue(create.waitForExistence(timeout: 6))
        if !app.buttons[sample].exists {
            tapEditorElement(create)
            let input = app.textFields["空间名称"]
            tapEditorElement(input)
            input.typeText(sample)
            tapEditorElement(app.buttons["创建并打开"])
            XCTAssertTrue(input.waitForNonExistence(timeout: 6))
            tapEditorElement(picker)
            tapEditorElement(app.buttons[original])
            XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 6))
            tapEditorElement(picker)
        }
        XCTAssertTrue(create.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons[original].isSelected)
        captureEditor("spaces", app: app)
        tapEditorElement(create)
        XCTAssertTrue(app.textFields["空间名称"].waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["创建并打开"].isEnabled)
        captureEditor("newspace", app: app)
        let field = app.textFields["空间名称"]
        field.tap()
        field.typeText("a/b")
        tapEditorElement(app.buttons["创建并打开"])
        XCTAssertTrue(app.staticTexts["请输入有效名称（不含路径分隔符，且不以点开头）"].waitForExistence(timeout: 6))
        captureEditor("newspace-invalid", app: app)
        tapEditorElement(app.buttons["关闭"].firstMatch)
        tapEditorElement(picker)
        tapEditorElement(app.buttons[sample])
        XCTAssertTrue(app.buttons["添加文件"].waitForExistence(timeout: 6))
        tapEditorElement(picker)
        tapEditorElement(app.buttons[original])
        XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["独立书店.eidos"].waitForExistence(timeout: 6))
        captureEditor("space-restored", app: app)
        tapEditorElement(app.buttons["上一级"])
        XCTAssertTrue(app.buttons["城市漫游"].waitForExistence(timeout: 6))
    }

    func testEmptyLibraryAndSearch() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_LIBRARY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let picker = app.buttons["切换空间"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        if picker.value as? String != "Studio" {
            tapEditorElement(picker)
            tapEditorElement(app.buttons["Studio"])
        }
        XCTAssertTrue(app.buttons["新建资料"].waitForExistence(timeout: 6))
        captureEditor("empty", app: app)
        tapEditorElement(app.buttons["新建资料"])
        XCTAssertTrue(app.buttons["新建笔记"].waitForExistence(timeout: 6))
        XCTAssertGreaterThanOrEqual(app.buttons["新建笔记"].frame.height, 44)
        captureEditor("empty-create", app: app)
        tapEditorElement(app.buttons["新建笔记"])
        XCTAssertTrue(app.textFields["名称"].waitForExistence(timeout: 5))
        tapEditorElement(app.buttons["取消"])
        tapEditorElement(app.buttons["搜索资料与记录"])
        let input = app.textFields["搜索文件、笔记与记录"]
        tapEditorElement(input)
        input.typeText("draft")
        let noResults = app.staticTexts["没有找到资料"]
        XCTAssertTrue(noResults.waitForExistence(timeout: 6))
        let reset = app.buttons["search-empty-clear"]
        XCTAssertTrue(reset.isHittable)
        input.typeText("\n")
        captureEditor("no-results", app: app)
        tapEditorElement(reset)
        XCTAssertTrue(noResults.waitForNonExistence(timeout: 4))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 4))
        captureEditor("search-cleared", app: app)
        input.typeText("   ")
        XCTAssertFalse(reset.exists)
        tapEditorElement(app.buttons["search-field-clear"])
        input.typeText("draft")
        tapEditorElement(app.buttons["search-field-clear"])
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(noResults.exists)
        tapEditorElement(app.buttons["完成"])
        tapEditorElement(picker)
        tapEditorElement(app.buttons["Local Space"])
        XCTAssertTrue(app.buttons["城市漫游"].waitForExistence(timeout: 6))
        captureEditor("home", app: app)
        tapEditorElement(app.buttons["城市漫游"])
        tapEditorElement(app.buttons["搜索"])
        tapEditorElement(input)
        input.typeText("Atla")
        XCTAssertTrue(app.staticTexts["搜索结果"].waitForExistence(timeout: 12))
        input.typeText("s")
        tapEditorElement(app.buttons["search-field-clear"])
        input.typeText("书店")
        XCTAssertTrue(app.staticTexts["搜索结果"].waitForExistence(timeout: 12))
        captureEditor("library-search", app: app)
        tapEditorElement(app.buttons["返回"].firstMatch)
        XCTAssertTrue(app.buttons["独立书店.eidos"].waitForExistence(timeout: 6))
        tapEditorElement(app.buttons["上一级"])
    }

    func testLibraryPreviewActions() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_LIBRARY_PREVIEW"] == "1")
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        func capture(_ name: String) {
            Thread.sleep(forTimeInterval: 0.55)
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "library-" + name
            shot.lifetime = .keepAlways
            add(shot)
        }
        func tap(_ label: String) {
            let button = app.buttons[label].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 6), label)
            button.tap()
        }
        XCTAssertTrue(app.buttons["城市漫游"].waitForExistence(timeout: 10))
        capture("home")
        tap("城市漫游")
        capture("dir")
        tap("添加文件")
        capture("create")
        tap("新建 .eidos 文件")
        XCTAssertTrue(app.textFields["名称"].waitForExistence(timeout: 6))
        capture("naming")
        tap("取消")
        tap("更多 独立书店.eidos")
        capture("actions")
        tap("移到回收站")
        capture("delete")
        tap("取消")
        tap("更多 独立书店.eidos")
        tap("制作副本")
        let copy = "独立书店 2.eidos"
        tap("更多 " + copy)
        tap("移动到…")
        capture("move")
        tap("move-读书笔记")
        tap("移动到此处")
        XCTAssertTrue(app.buttons[copy].waitForNonExistence(timeout: 6))
        tap("上一级")
        tap("读书笔记")
        XCTAssertTrue(app.buttons[copy].waitForExistence(timeout: 6))
        tap("更多 " + copy)
        tap("移到回收站")
        tap("确认删除")
        XCTAssertTrue(app.buttons[copy].waitForNonExistence(timeout: 6))
        tap("上一级")
        tap("搜索资料与记录")
        let query = app.textFields["搜索文件、笔记与记录"]
        query.tap()
        query.typeText("书店")
        XCTAssertTrue(app.staticTexts["搜索结果"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["独立书店"].firstMatch.exists)
        capture("search")
        tap("完成")
    }

    func testLibraryFolderNameAndBreadcrumb() {
        continueAfterFailure = false
        let app = chineseApp()
        app.launch()
        let create = app.buttons["添加文件"]
        XCTAssertTrue(create.waitForExistence(timeout: 10))
        func capture(_ label: String) {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = label
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        capture("Library")
        create.tap()
        app.buttons["新建文件夹"].tap()
        XCTAssertTrue(app.textFields["名称"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["保存"].isEnabled)
        app.buttons["取消"].tap()
        XCTAssertFalse(app.buttons["Untitled"].exists)
        create.tap()
        app.buttons["新建文件夹"].tap()
        let input = app.textFields["名称"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        let name = "Books-" + String(UUID().uuidString.prefix(5))
        input.tap()
        input.typeText(name)
        capture("Naming")
        app.buttons["保存"].tap()
        XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 10))
        app.buttons[name].tap()
        XCTAssertTrue(app.staticTexts["0 个项目"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts[name].exists)
        capture("Folder")
        app.buttons["排序"].tap()
        XCTAssertTrue(app.buttons["修改时间"].waitForExistence(timeout: 5))
        app.buttons["名称"].tap()
        app.buttons["资料库"].tap()
        XCTAssertTrue(app.buttons["搜索资料与记录"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons[name].exists)
        capture("Library return")
    }
    func testFolderNavigationAndLocalVersion() {
        let app = chineseApp()
        app.launch()
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["新建文件夹"].tap()
        let name = "Folder-" + String(UUID().uuidString.prefix(6))
        let input = app.textFields["名称"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap(); input.typeText(name)
        app.buttons["保存"].tap()
        XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 10))
        app.buttons[name].tap()
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["新建笔记"].tap()
        confirmNewFile(app)
        XCTAssertTrue(app.webViews.buttons["源码"].waitForExistence(timeout: 20))
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["上一级"].waitForExistence(timeout: 10))
        app.buttons["上一级"].tap()
        app.buttons[name].press(forDuration: 1.2)
        app.buttons["移到回收站"].tap()
        app.buttons["确认删除"].tap()
        XCTAssertFalse(app.buttons[name].exists)
        app.buttons["设置"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["回收站"].tap()
        XCTAssertTrue(app.staticTexts[name].waitForExistence(timeout: 10))
        app.buttons["恢复"].firstMatch.tap()
        app.buttons["完成"].tap()
        XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 10))
        app.buttons["设置"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["本地版本"].tap()
        let save = app.buttons["保存本机版本"]
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        let enabled = NSPredicate(format: "enabled == true")
        expectation(for: enabled, evaluatedWith: save)
        waitForExpectations(timeout: 10)
        save.tap()
        XCTAssertTrue(app.staticTexts["本机版本已保存"].waitForExistence(timeout: 30))
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "iOS local versions"
        capture.lifetime = .keepAlways
        add(capture)
    }
    func testMarkdownSaveAndReopen() {
        let app = chineseApp()
        app.launch()
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["新建笔记"].tap()
        confirmNewFile(app)
        let editor = app.webViews.descendants(matching: .any)["Markdown editor"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 30))
        let filename = app.navigationBars.firstMatch.identifier
        XCTAssertTrue(filename.hasSuffix(".md"))
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        editor.tap()
        editor.typeText("Offline iOS persisted")
        XCTAssertTrue(app.staticTexts["本机版本已保存"].waitForExistence(timeout: 10),
                      "The quiet top bar should show the subtle saved state")
        XCTAssertFalse(app.buttons["mobile-table-switcher"].exists,
                       "Markdown keeps the single-line file identity, not the table switcher")
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["添加文件"].waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        app.buttons[filename].tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        XCTAssertTrue((editor.value as? String ?? "").contains("Offline iOS persisted"))
    }
    func testDatabaseEditSurvivesRelaunch() {
        let app = chineseApp()
        app.launch()
        app.buttons["添加文件"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["新建 .eidos 文件"].tap()
        confirmNewFile(app)
        XCTAssertTrue(app.webViews.buttons["新增"].waitForExistence(timeout: 30))
        let filename = app.navigationBars.firstMatch.identifier
        XCTAssertTrue(filename.hasSuffix(".eidos"))
        XCTAssertFalse(app.webViews.staticTexts["Runtime 操作失败"].exists)
        app.webViews.buttons["新增"].tap()
        XCTAssertTrue(app.webViews.staticTexts["标题"].firstMatch.waitForExistence(timeout: 15))
        let title = app.webViews.textViews["标题"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("iOS record saved")
        app.buttons["返回"].tap()
        XCTAssertTrue(app.buttons["添加文件"].waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        app.buttons[filename].tap()
        XCTAssertTrue(app.webViews.buttons["新增"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.webViews.staticTexts["iOS record saved"].firstMatch.waitForExistence(timeout: 10))
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "Eidos File record editor"
        capture.lifetime = .keepAlways
        add(capture)
    }
}
