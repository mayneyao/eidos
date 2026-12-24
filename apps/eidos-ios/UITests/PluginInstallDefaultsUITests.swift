import XCTest

final class PluginInstallDefaultsUITests: XCTestCase {
    func testLocalImportRetry() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_MARKET_IMPORT"] == "1", "Requires an isolated simulator with Invalid-Sample and Canvas archives")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-app-language", "zh"]
        app.launch()
        func capture(_ name:String) {
            // Wait for the presentation animation to settle before comparing pixels.
            Thread.sleep(forTimeInterval:0.5)
            let shot = XCTAttachment(screenshot:app.screenshot())
            shot.name = "market-" + name
            shot.lifetime = .keepAlways
            add(shot)
        }
        func pick(_ prefix: String) {
            let item = app.descendants(matching:.any).matching(NSPredicate(format:"label BEGINSWITH %@",prefix)).firstMatch
            if !item.waitForExistence(timeout:2) {
                let browse = app.buttons["Browse"].firstMatch
                if browse.exists { browse.tap() }
                let local = app.descendants(matching:.any)["On My iPhone"].firstMatch
                if local.waitForExistence(timeout:2) { local.tap() }
                let folder = app.descendants(matching:.any)["Eidos"].firstMatch
                if folder.waitForExistence(timeout:2) { folder.tap() }
            }
            XCTAssertTrue(item.waitForExistence(timeout:6),app.debugDescription)
            item.tap()
        }
        app.buttons["设置"].tap()
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["插件更多操作"].waitForExistence(timeout:5))
        app.buttons["插件更多操作"].tap()
        XCTAssertTrue(app.buttons["mobile-import-menu"].waitForExistence(timeout:5))
        capture("more")
        app.buttons["mobile-import-menu"].tap()
        pick("Invalid-Sample")
        XCTAssertTrue(app.buttons["重新选择文件"].waitForExistence(timeout:10))
        capture("invalid")
        app.buttons["重新选择文件"].tap()
        pick("eidos.canvas-0.5.7")
        XCTAssertTrue(app.navigationBars["导入插件包"].waitForExistence(timeout:20))
        XCTAssertTrue(app.staticTexts["本地文件（未通过市场校验）"].exists)
        capture("local")
        app.navigationBars["导入插件包"].buttons["取消"].tap()
        XCTAssertTrue(app.staticTexts["还没有安装插件"].waitForExistence(timeout:5))
        guard ProcessInfo.processInfo.environment["EIDOS_MARKET_UPDATE"] == "1" else { return }
        app.buttons["mobile-import-local"].tap()
        pick("eidos.canvas-0.5.6")
        XCTAssertTrue(app.staticTexts["0.5.6"].waitForExistence(timeout:20))
        app.buttons["安装并启用"].tap()
        let completed = app.navigationBars["安装完成"]
        XCTAssertTrue(completed.waitForExistence(timeout:10))
        completed.buttons["关闭"].tap()
        let manage = app.buttons["mobile-manage-eidos.canvas"]
        XCTAssertTrue(manage.waitForExistence(timeout:5))
        app.buttons["mobile-import-local"].tap()
        pick("eidos.canvas-0.5.7")
        XCTAssertTrue(app.staticTexts["0.5.6 → 0.5.7"].waitForExistence(timeout:20))
        XCTAssertFalse(app.switches["plugin-install-file-defaults"].exists)
        XCTAssertTrue(app.navigationBars["确认更新"].exists)
        capture("update")
        app.buttons["更新并启用"].tap()
        XCTAssertTrue(completed.waitForExistence(timeout:10))
        XCTAssertTrue(app.staticTexts["0.5.7"].exists)
        capture("success")
        let toggle = app.switches["mobile-detail-enable"]
        XCTAssertTrue(toggle.exists)
        toggle.tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout:5))
        alert.buttons["停用"].tap()
        expectation(for:NSPredicate(format:"value == '0'"),evaluatedWith:toggle)
        waitForExpectations(timeout:10)
        XCTAssertFalse(app.buttons["查看打开方式"].exists)
        app.navigationBars["管理插件"].buttons["关闭"].tap()
        XCTAssertTrue(manage.waitForExistence(timeout:5))
        manage.tap()
        XCTAssertTrue(app.navigationBars["管理插件"].waitForExistence(timeout:5))
        app.buttons["卸载插件"].tap()
        XCTAssertTrue(app.alerts["卸载插件"].waitForExistence(timeout:5))
        app.alerts["卸载插件"].buttons["卸载"].tap()
        XCTAssertTrue(app.staticTexts["还没有安装插件"].waitForExistence(timeout:10))
    }

    func testCanvasMarketplaceLifecycle() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_MARKET_LIFECYCLE"] == "1", "Requires an isolated simulator and marketplace access")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-app-language", "zh"]
        app.launch()
        func capture(_ name:String) {
            // Wait for the presentation animation to settle before comparing pixels.
            Thread.sleep(forTimeInterval:0.5)
            let shot = XCTAttachment(screenshot:app.screenshot())
            shot.name = "market-" + name
            shot.lifetime = .keepAlways
            add(shot)
        }
        func tap(_ element:XCUIElement) {
            XCTAssertTrue(element.waitForExistence(timeout:10))
            element.tap()
        }
        tap(app.buttons["设置"])
        tap(app.buttons["插件管理"])
        let manage = app.buttons["mobile-manage-eidos.canvas"]
        try XCTSkipUnless(app.staticTexts["还没有安装插件"].waitForExistence(timeout:5), "Requires an empty plugin list")
        tap(app.buttons["浏览插件市场"])
        tap(app.buttons["mobile-market-details-eidos.canvas"])
        XCTAssertTrue(app.navigationBars["插件详情"].waitForExistence(timeout:5))
        XCTAssertTrue(app.staticTexts["eidos.canvas"].exists)
        capture("detail")
        tap(app.buttons["mobile-market-detail-install"])
        XCTAssertTrue(app.navigationBars["确认安装"].waitForExistence(timeout:40))
        XCTAssertTrue(app.staticTexts["读写所选资料"].exists)
        XCTAssertTrue(app.staticTexts["读取空间文件"].exists)
        XCTAssertTrue(app.staticTexts["不允许联网"].exists)
        let toggle = app.switches["plugin-install-file-defaults"]
        XCTAssertEqual(toggle.value as? String, "0")
        capture("canvas-review")
        tap(app.buttons["安装并启用"])
        let success = app.navigationBars["安装完成"]
        XCTAssertTrue(success.waitForExistence(timeout:10))
        XCTAssertFalse(app.buttons["打开插件"].exists)
        capture("success")
        tap(app.buttons["查看打开方式"])
        XCTAssertTrue(app.staticTexts[".canvas"].waitForExistence(timeout:5))
        capture("open-with")
        tap(app.navigationBars["打开方式"].buttons.firstMatch)
        tap(success.buttons["关闭"])
        let enabled = app.switches["mobile-enable-eidos.canvas"]
        XCTAssertTrue(enabled.waitForExistence(timeout:5))
        XCTAssertEqual(enabled.value as? String, "1")
        capture("installed")
        tap(enabled)
        XCTAssertTrue(app.alerts["停用"].waitForExistence(timeout:5))
        capture("disable")
        tap(app.alerts["停用"].buttons["停用"])
        expectation(for:NSPredicate(format:"value == '0'"),evaluatedWith:enabled)
        waitForExpectations(timeout:10)
        tap(enabled)
        XCTAssertTrue(app.alerts["启用插件"].waitForExistence(timeout:5))
        capture("enable")
        tap(app.alerts["启用插件"].buttons["启用"])
        expectation(for:NSPredicate(format:"value == '1'"),evaluatedWith:enabled)
        waitForExpectations(timeout:10)
        tap(manage)
        XCTAssertTrue(app.navigationBars["管理插件"].waitForExistence(timeout:5))
        capture("manage")
        tap(app.buttons["卸载插件"])
        XCTAssertTrue(app.alerts["卸载插件"].waitForExistence(timeout:5))
        capture("remove")
        tap(app.alerts["卸载插件"].buttons["卸载"])
        XCTAssertTrue(app.staticTexts["还没有安装插件"].waitForExistence(timeout:10))
    }

    func testMarketplaceHidesUnsupportedReleaseAndOffersCanvasReview() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["EIDOS_MARKET_LIVE"] == "1", "Requires GitHub marketplace access")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-app-language", "zh"]
        app.launch()
        let menu = app.buttons["设置"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10))
        menu.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        app.buttons["插件管理"].tap()
        let browse = app.buttons["浏览插件市场"]
        XCTAssertTrue(browse.waitForExistence(timeout: 10))
        browse.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let canvasInstall = app.buttons["mobile-market-install-eidos.canvas"]
        XCTAssertTrue(canvasInstall.waitForExistence(timeout: 75))
        let search = app.textFields["mobile-market-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10), app.debugDescription)
        search.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        search.typeText("Recent History")
        XCTAssertTrue(app.staticTexts["没有匹配的插件"].waitForExistence(timeout: 75))
        XCTAssertFalse(app.buttons["mobile-market-install-eidos.recent-history"].exists)
        let filtered = XCTAttachment(screenshot: app.screenshot())
        filtered.name = "Unsupported release is filtered from search"
        filtered.lifetime = .keepAlways
        add(filtered)
        app.buttons["清空插件搜索"].tap()
        search.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        search.typeText("Canvas")
        XCTAssertTrue(canvasInstall.waitForExistence(timeout: 10))
        canvasInstall.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.navigationBars["确认安装"].waitForExistence(timeout: 40))
        XCTAssertTrue(app.switches["plugin-install-file-defaults"].exists)
        XCTAssertTrue(app.staticTexts["0.5.7"].exists)
        let review = XCTAttachment(screenshot: app.screenshot())
        review.name = "Verified Canvas installation review"
        review.lifetime = .keepAlways
        add(review)
        app.navigationBars["确认安装"].buttons["取消"].tap()
        app.buttons["mobile-market-details-eidos.canvas"].tap()
        let installFromDetails = app.buttons["mobile-market-detail-install"]
        XCTAssertTrue(installFromDetails.waitForExistence(timeout: 10))
        installFromDetails.tap()
        XCTAssertTrue(app.navigationBars["确认安装"].waitForExistence(timeout: 40))
        XCTAssertTrue(app.staticTexts["0.5.7"].exists)
        XCTAssertTrue(app.switches["plugin-install-file-defaults"].exists)
    }

    /// Seed Default Handler.canvas in the selected Space and Canvas 0.5.7 in the app's Documents folder.
    func testCanvasInstallConfirmationAndDefaultFileOpening() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-app-language", "zh"]
        app.launch()
        let canvas = app.buttons["Default Handler.canvas"]
        try XCTSkipUnless(canvas.waitForExistence(timeout: 10), "Requires the isolated Canvas UI fixture")
        let checkbox = app.switches["plugin-install-file-defaults"]

        func capture(_ name: String) {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        func openMenu(_ name: String) {
            app.buttons[name].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
        func importCanvas(_ title: String = "导入插件包") {
            openMenu("插件更多操作")
            app.buttons["mobile-import-menu"].tap()
            let archive = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "eidos.canvas-0.5.7")).firstMatch
            if !archive.waitForExistence(timeout: 3) {
                let browse = app.buttons["Browse"]
                if browse.exists { browse.tap() }
                let local = app.descendants(matching: .any)["On My iPhone"].firstMatch
                if local.exists { local.tap() }
                let folder = app.descendants(matching: .any)["Eidos"].firstMatch
                if folder.exists { folder.tap() }
            }
            XCTAssertTrue(archive.waitForExistence(timeout: 10), app.debugDescription)
            archive.tap()
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 40), app.debugDescription)
        }

        openMenu("设置")
        app.buttons["插件管理"].tap()
        XCTAssertTrue(app.buttons["已安装"].waitForExistence(timeout: 8))
        importCanvas()
        XCTAssertTrue(checkbox.exists)
        XCTAssertEqual(checkbox.value as? String, "0")
        capture("Canvas install review unchecked")
        checkbox.tap()
        XCTAssertEqual(checkbox.value as? String, "1")
        app.navigationBars["导入插件包"].buttons["取消"].tap()

        importCanvas()
        XCTAssertEqual(checkbox.value as? String, "0")
        checkbox.tap()
        XCTAssertEqual(checkbox.value as? String, "1")
        capture("Canvas install review checked")
        app.buttons["安装并启用"].tap()
        XCTAssertTrue(app.navigationBars["安装完成"].waitForExistence(timeout: 10))
        app.navigationBars["安装完成"].buttons["关闭"].tap()
        XCTAssertTrue(app.navigationBars["插件"].buttons["返回"].waitForExistence(timeout: 10))

        importCanvas("确认更新")
        XCTAssertFalse(checkbox.exists)
        app.navigationBars["确认更新"].buttons["取消"].tap()
        app.navigationBars["插件"].buttons["返回"].tap()

        canvas.tap()
        let canvasSave = app.webViews.buttons["保存"]
        XCTAssertTrue(canvasSave.waitForExistence(timeout: 15))
        capture("File row opens Canvas automatically")
        app.navigationBars.buttons["返回"].tap()

        let actions = app.buttons["更多 Default Handler.canvas"].firstMatch
        XCTAssertTrue(actions.waitForExistence(timeout: 10))
        actions.tap()
        openMenu("打开方式")
        XCTAssertTrue(app.buttons["内置打开方式"].exists)
        let restore = app.buttons["为 .canvas 文件恢复内置打开方式"]
        XCTAssertTrue(restore.exists)
        capture("Canvas restore built-in option")
        restore.tap()
        XCTAssertTrue(canvas.waitForExistence(timeout: 10))
        canvas.tap()
        XCTAssertFalse(canvasSave.waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Save to Files"].waitForExistence(timeout: 5), app.debugDescription)
        capture("File row uses built-in after reset")
    }
}
