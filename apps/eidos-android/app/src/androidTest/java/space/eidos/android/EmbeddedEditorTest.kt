package space.eidos.android

import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test

class EmbeddedEditorTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private var previousHardwareKeyboardIme: String? = null

    @Test
    fun webEditorsFollowTheSelectedLanguage() {
        val app = compose.activity.application
        val original = AppLanguage.selected()
        val id = "locale-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        var model: EidosModel? = null
        try {
            compose.runOnUiThread { AppLanguage.set(app, "pt-BR") }
            val path = runBlocking { repository.create("", "Arquivo de teste", "eidos") }
            val note = runBlocking { repository.create("", "Markdown", "markdown") }
            val activeModel = EidosModel(app, repository)
            model = activeModel
            compose.runOnUiThread {
                compose.activity.setContent { EidosApp(activeModel) }
            }
            compose.waitUntil(15000) { !activeModel.state.value.busy }
            compose.runOnUiThread { activeModel.open(runBlocking { repository.file(path) }) }
            waitJs("document.documentElement.lang === 'pt-BR' && typeof window.eidosFlush === 'function'")
            waitJs("document.querySelector('button[aria-label=\"Novo registro\"]') !== null")
            for ((locale, record) in listOf("ja" to "新しいレコード", "ko" to "새 레코드")) {
                compose.runOnUiThread { AppLanguage.set(app, locale) }
                waitJs("document.documentElement.lang === '$locale'")
                waitJs("document.querySelector('button[aria-label=\"$record\"]') !== null")
            }
            compose.runOnUiThread { activeModel.open(runBlocking { repository.file(note) }) }
            waitJs("document.querySelector('[aria-label=\"Markdown 편집기\"]') !== null")
            compose.runOnUiThread { AppLanguage.set(app, "ja") }
            waitJs("document.querySelector('[aria-label=\"Markdown エディタ\"]') !== null")
        } finally {
            compose.runOnUiThread {
                model?.viewModelScope?.cancel()
                AppLanguage.set(app, original)
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Before
    fun enableSoftwareKeyboardForViewportChecks() {
        val instrumentation =
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        previousHardwareKeyboardIme =
            android.provider.Settings.Secure.getString(
                instrumentation.targetContext.contentResolver,
                "show_ime_with_hard_keyboard",
            )
        instrumentation.uiAutomation
            .executeShellCommand("settings put secure show_ime_with_hard_keyboard 1")
            .use { android.os.ParcelFileDescriptor.AutoCloseInputStream(it).readBytes() }
    }

    @After
    fun restoreSoftwareKeyboardPreference() {
        val command =
            previousHardwareKeyboardIme?.let {
                "settings put secure show_ime_with_hard_keyboard $it"
            } ?: "settings delete secure show_ime_with_hard_keyboard"
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
            .uiAutomation
            .executeShellCommand(command)
            .use { android.os.ParcelFileDescriptor.AutoCloseInputStream(it).readBytes() }
    }

    @Test
    fun fileRoutesKeepActionsAndNewViewOutsideScrollingTabs() {
        val app = compose.activity.application
        val id = "file-actions-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        lateinit var model: EidosModel
        try {
            val paths = runBlocking { listOf(repository.create("", "Menu note", "markdown"), repository.create("", "Menu data", "eidos")) }
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            for (path in paths) {
                compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
                waitJs("typeof window.eidosFlush === 'function'")
                compose.waitUntil(15000) {
                    compose.onAllNodes(hasContentDescription("文件操作") and isEnabled()).fetchSemanticsNodes().isNotEmpty()
                }
                compose.onNodeWithContentDescription("文件操作").assertIsEnabled().performClick()
                compose.onNodeWithText("打开方式").assertExists()
                compose.onNodeWithText("发布").assertDoesNotExist()
                compose.onNodeWithText("导出").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("历史版本").performClick()
                compose.waitUntil(15000) { compose.onAllNodesWithText("版本历史").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithContentDescription("关闭历史版本").performClick()
                assertEquals(path, model.state.value.webFile?.path)
                compose.onNodeWithContentDescription("文件操作").performClick()
                compose.onNodeWithText("收藏").performClick()
                compose.waitUntil(15000) { model.state.value.favorites.any { it.path == path } }
                compose.onNodeWithContentDescription("文件操作").performClick()
                compose.onNodeWithText("取消收藏").performClick()
                compose.waitUntil(15000) { model.state.value.favorites.none { it.path == path } }
                if (path.endsWith(".eidos")) {
                    createMobileView("gallery")
                    waitJs("document.querySelector('.mobile-view-switcher')?.textContent.includes('画廊') === true")
                }
                compose.onNodeWithContentDescription("返回文件").performClick()
                compose.waitUntil(15000) { model.state.value.webFile == null }
                compose.waitUntil(15000) { model.state.value.recent.firstOrNull()?.path == path }
            }
            assertEquals(paths.reversed(), model.state.value.recent.map { it.path })
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun feedImagesUseDocumentPathsAndResourceErrorsDoNotDisableEditor() {
        val app = compose.activity.application
        val id = "feed-images-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = runBlocking { repository.create("", "Feed images", "eidos") }
        val imageFile = File(root, "assets/photo.png")
        imageFile.parentFile!!.mkdirs()
        val bitmap =
            android.graphics.Bitmap.createBitmap(2, 2, android.graphics.Bitmap.Config.ARGB_8888)
        imageFile.outputStream().use {
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
        runBlocking {
            val page = repository.loadEidos(path)
            val table = checkNotNull(page.table)
            val content = page.fields.single { it.name == "笔记" }.id
            repository.mutate(
                page,
                null,
                mapOf(
                    table.labelFieldId to "Image article",
                    content to "![Local](assets/photo.png)\n\n![Missing](assets/missing.png)",
                ),
            )
            val revision = repository.loadEidos(path).revision
            val plan =
                NativeRuntime.call(
                    File(root, path).path,
                    "web:preflightSchema",
                    org.json
                        .JSONObject()
                        .put("expectedRevision", revision)
                        .put(
                            "change",
                            org.json
                                .JSONObject()
                                .put("kind", "set-table-settings")
                                .put("tableId", table.id)
                                .put(
                                    "settings",
                                    org.json.JSONObject().put("contentFieldId", content),
                                ),
                        ),
                )
            NativeRuntime.call(
                File(root, path).path,
                "web:mutateSchema",
                org.json
                    .JSONObject()
                    .put("expectedRevision", revision)
                    .put("planToken", plan.getString("planToken"))
                    .put("actionsHash", plan.getString("actionsHash")),
            )
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            createMobileView("feed")
            waitJs(
                "document.querySelector('[data-eidos-file-feed-row] img[alt=Local]')?.naturalWidth === 2"
            )
            assertEquals(
                "true",
                js("document.querySelector('img[alt=Local]').src.includes('/document/')"),
            )
            assertEquals(
                "false",
                js(
                    "performance.getEntriesByType('resource').some(r=>r.name.endsWith('/editor/assets/photo.png'))"
                ),
            )
            waitJs("document.querySelector('img[alt=Missing]')?.complete === true")
            compose.onNodeWithText("编辑器加载失败，请返回文件后重新打开。").assertDoesNotExist()
            // A failed image under the shell namespace must also remain a local error.
            js(
                "(()=>{const i=new Image();i.onerror=()=>window.testImageFailed=true;i.src='/editor/assets/missing-image.png';document.body.append(i)})()"
            )
            waitJs("window.testImageFailed === true")
            compose.onNodeWithText("编辑器加载失败，请返回文件后重新打开。").assertDoesNotExist()
            // Missing application code remains fatal; do not hide genuine startup failures.
            js(
                "(()=>{const s=document.createElement('script');s.src='/editor/assets/missing-module.js';document.head.append(s)})()"
            )
            compose.waitUntil(15000) {
                compose.onAllNodesWithText("编辑器加载失败，请返回文件后重新打开。").fetchSemanticsNodes().isNotEmpty()
            }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
            app.deleteSharedPreferences("space-$id")
        }
    }

    @Test
    fun shareDraftsFavoritesAndLocalLinksUseSharedEditor() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", false).commit()
        val id = "shared-entry-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = runBlocking { repository.create("", "Share", "eidos") }
        val page = runBlocking { repository.loadEidos(path) }
        val table = checkNotNull(page.table)
        val note = runBlocking { repository.create("", "Source", "markdown") }
        File(root, note).writeText("[Open data](Share.eidos)")
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.receiveShare(emptyList(), "Shared original") }
            compose.waitUntil(15000) {
                !model.state.value.busy && model.state.value.pendingShares.isNotEmpty()
            }
            compose.runOnUiThread { model.openShareTable(path, table.id) }
            waitJs("document.querySelector('textarea[aria-label=标题]')?.value === 'Shared original'")
            compose.runOnUiThread { findWeb(compose.activity.window.decorView)!!.requestFocus() }
            js(
                "(()=>{const t=document.querySelector('textarea[aria-label=标题]');t.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Shared edited');t.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            waitJs("document.querySelector('textarea[aria-label=标题]')?.title === 'Shared edited'")
            js("document.activeElement.blur()")
            compose.waitUntil(15000) {
                runBlocking {
                    ShareInbox(app, id)
                        .form(model.state.value.pendingShares.first().inboxId, path, table.id)
                        ?.changes
                        ?.contains("Shared edited") == true
                }
            }
            val firstShareSession = js("document.documentElement.dataset.editorSession")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) {
                !model.state.value.busy && model.state.value.shareRecord == null
            }
            assertTrue(runBlocking { repository.loadEidos(path).rows.isEmpty() })
            compose.runOnUiThread { model.openShareTable(path, table.id) }
            waitJs(
                "document.documentElement.dataset.editorSession !== $firstShareSession && document.querySelector('textarea[aria-label=标题]')?.value === 'Shared edited'"
            )
            js(
                "Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='保存记录').click()"
            )
            try {
                compose.waitUntil(15000) {
                    model.state.value.pendingShares.isEmpty() &&
                        model.state.value.webFile?.path == path
                }
            } catch (error: Throwable) {
                throw AssertionError(
                    "state=" + model.state.value + "\\nDOM=" + js("document.body.innerText"),
                    error,
                )
            }
            waitJs("document.querySelector('button.mobile-new-record') !== null")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) { model.state.value.webFile == null }
            assertEquals(
                "Shared edited",
                runBlocking { repository.loadEidos(path).rows.single().values[table.labelFieldId] },
            )
            compose.runOnUiThread {
                model.openFavorite(Favorite(path, table.name, table.id), addRecord = true)
            }
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.webAddRecord }
            waitJs("document.querySelector('textarea[aria-label=标题]') !== null")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('textarea[aria-label=标题]') === null")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) { model.state.value.webFile == null }
            assertEquals(1, runBlocking { repository.loadEidos(path).rows.size })
            compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
            waitJs("document.querySelector('[contenteditable=true]') !== null")
            js(
                "document.querySelector('a[href]').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))"
            )
            waitJs("document.querySelector('button.mobile-new-record') !== null")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) {
                !model.state.value.busy && model.state.value.webFile?.path == note
            }
            waitJs("document.querySelector('[contenteditable=true]') !== null")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) { model.state.value.webFile == null }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
            app.deleteSharedPreferences("space-$id")
        }
    }

    @Test
    fun gridHeaderActionsUseMobileSheets() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "grid-header-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Mobile.eidos"
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Mobile","fields":[{"clientKey":"title","name":"标题","kind":"text","position":"0"},{"clientKey":"due","name":"日期","kind":"date","position":"1"}]}"""
            ),
        )
        runBlocking {
            val page = repository.loadEidos(path)
            repository.mutate(
                page,
                null,
                mapOf(
                    page.table!!.labelFieldId to "Touch record",
                    page.fields.first { it.name == "日期" }.id to "2026-10-04",
                ),
            )
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            showSpreadsheet()
            waitJs(
                "document.querySelector('canvas')?.textContent.includes('Touch record') === true"
            )
            createMobileView("grid")
            waitJs("document.querySelector('.mobile-view-switcher')?.textContent === '表格'")
            waitJs("!!document.querySelector('.data-content canvas')?.textContent.includes('Touch record') && !document.querySelector('.mobile-view-picker')")
            // The trailing area of the 108dp column must open the same menu.
            touchCanvas(100f, 22f)
            waitJs("document.querySelector('[data-mobile-menu=true] [role=menuitem]') !== null")
            assertEquals(
                "true",
                js(
                    "Array.from(document.querySelectorAll('[data-mobile-menu=true] [role=menuitem]')).every(b=>b.getBoundingClientRect().height>=48)"
                ),
            )
            screenshot("grid-header-mobile-menu.png")
            js(
                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='优先按此列降序').click()"
            )
            // Applying the first sort inserts the summary above the canvas.
            waitJs("!document.querySelector('[data-mobile-menu=true]') && document.querySelector('.mobile-query-summary')?.textContent.includes('1 / 1')===true && document.querySelector('canvas')?.textContent.includes('Touch record')===true")
            touchCanvas(56f, 22f)
            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
            js("document.querySelector('[data-column-more]').click()")
            js(
                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent.startsWith('计算')).click()"
            )
            waitJs("document.querySelector('[role=menuitemradio]') !== null")
            screenshot("grid-column-calculation.png")
            js("document.querySelectorAll('[role=menuitemradio]')[1].click()")
            waitJs("document.querySelector('[data-mobile-menu=true]') === null")
            android.os.SystemClock.sleep(500)
            touchCanvas(56f, 123f)
            touchCanvas(56f, 123f)
            android.os.SystemClock.sleep(500)
            assertEquals(1, runBlocking { repository.loadEidos(path) }.rows.size)
            assertEquals("true", js("document.querySelector('[role=dialog], .gdg-input') === null"))
            screenshot("grid-mobile-statistics.png")
            // Header (44), one data row (53), and statistics (53), without
            // reserving the system scrollbar size above the sticky footer.
            waitJs(
                "Math.abs(document.querySelector('canvas').getBoundingClientRect().height - 150) <= 1"
            )
            touchCanvas(56f, 22f)
            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
            js("document.querySelector('[data-column-more]').click()")
            js(
                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='在左侧插入字段').click()"
            )
            val textType = ".eidos-mobile-fields-create button[data-eidos-file-field-type=text]"
            waitJs("document.querySelector('$textType svg.lucide-type') !== null")
            assertEquals("true", js("!!document.querySelector('.eidos-mobile-fields-create [data-eidos-file-field-type=select] svg.lucide-circle-dot')"))
            assertEquals(
                "true",
                js(
                    "(()=>{const item=document.querySelector('$textType');const r=item.getBoundingClientRect();return r.height>=48 && item.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                ),
            )
            screenshot("grid-field-type-picker.png")
            js("document.querySelector('$textType').click()")
            waitJs("document.querySelector('.eidos-mobile-field-create-form input')?.value==='文本'")
            js(
                "(()=>{const input=document.querySelector('.eidos-mobile-fields-create input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'临时字段');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            screenshot("grid-insert-field.png")
            js("document.querySelector('.eidos-mobile-field-create-form button[type=submit]').click()")
            waitJs("document.querySelector('button[aria-label=编辑临时字段属性]') !== null")
            js(
                "document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]').click()"
            )
            waitJs(
                "document.querySelector('.eidos-mobile-fields-sheet') === null && document.querySelector('canvas').textContent.includes('临时字段')"
            )
            touchCanvas(56f, 22f)
            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
            assertEquals(
                "true",
                js("document.querySelector('[data-mobile-menu=true]').textContent.includes('临时字段')"),
            )
            js(
                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='字段属性').click()"
            )
            waitJs("document.querySelector('[data-eidos-file-detail-panel=field]') !== null")
            screenshot("grid-field-properties.png")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]')")
            js(
                "document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]').click()"
            )
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') === null")
            touchCanvas(56f, 22f)
            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
            js("document.querySelector('[data-column-more]').click()")
            js(
                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='删除字段').click()"
            )
            waitJs("document.querySelector('[role=alertdialog]') !== null")
            screenshot("grid-delete-field.png")
            js(
                "Array.from(document.querySelectorAll('[role=alertdialog] button')).find(b=>b.textContent==='删除字段').click()"
            )
            waitJs(
                "document.querySelector('[role=alertdialog]') === null && !document.querySelector('canvas').textContent.includes('临时字段')"
            )
            assertFalse(runBlocking { repository.loadEidos(path) }.fields.any { it.name == "临时字段" })
            touchCanvas(56f, 70f, 700L)
            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
            screenshot("grid-record-actions.png")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            screenshot("grid-without-bottom-new.png")
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun gridCustomFieldEditorsPersistOnMobile() {
        for (kind in listOf("select", "multi-select", "date", "datetime", "rating")) {
            val app = compose.activity.application
            app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
            val id = "grid-cell-${UUID.randomUUID()}"
            val repository = SpaceRepository(app, id)
            val root = File(app.filesDir, "spaces/$id")
            val path = "Mobile.eidos"
            val settings =
                when (kind) {
                    "rating" -> org.json.JSONObject("""{"display":{"kind":"rating","max":5}}""")
                    "select",
                    "multi-select" ->
                        org.json.JSONObject(
                            """{"options":[{"name":"Open","color":"blue"},{"name":"Done","color":"green"}]}"""
                        )
                    else -> org.json.JSONObject()
                }
            val field =
                org.json
                    .JSONObject()
                    .put("clientKey", "value")
                    .put("name", kind)
                    .put("kind", if (kind == "rating") "integer" else kind)
                    .put("position", "0")
                    .put("settings", settings)
            val title =
                org.json.JSONObject(
                    """{"clientKey":"title","name":"标题","kind":"text","position":"1"}"""
                )
            NativeRuntime.call(
                File(root, path).path,
                "create",
                org.json
                    .JSONObject()
                    .put("title", "Mobile")
                    .put("fields", org.json.JSONArray().put(field).put(title)),
            )
            runBlocking {
                val page = repository.loadEidos(path)
                repository.mutate(page, null, mapOf(page.table!!.labelFieldId to "Touch record"))
            }
            lateinit var model: EidosModel
            try {
                compose.runOnUiThread {
                    model = EidosModel(app, repository)
                    compose.activity.setContent { EidosApp(model) }
                }
                compose.waitUntil(15000) { !model.state.value.busy }
                compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
                showSpreadsheet()
                waitJs(
                    "document.querySelector('canvas')?.textContent.includes('Touch record') === true && document.querySelector('canvas').textContent.includes('$kind')"
                )
                touchCanvas(56f, 70f)
                waitJs(
                    "document.querySelector('.eidos-mobile-cell-sheet h2')?.textContent === '$kind'"
                )
                waitJs(
                    "(()=>{const b=document.querySelector('.eidos-mobile-cell-sheet button[aria-label=完成]');const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                )
                android.os.SystemClock.sleep(500)
                screenshot("grid-cell-$kind.png")
                if (kind == "select" || kind == "multi-select") {
                    js(
                        "Array.from(document.querySelectorAll('.eidos-mobile-option-list button')).find(b=>b.textContent.includes('Done')).click()"
                    )
                    waitJs(
                        "document.querySelector('.eidos-mobile-option-list button[aria-pressed=true]') !== null"
                    )
                    js(
                        "(()=>{const input=document.querySelector('.eidos-mobile-option-search');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Mobile new');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
                    )
                    waitJs(
                        "Array.from(document.querySelectorAll('.eidos-mobile-option-list button')).some(b=>b.textContent.includes('创建'))"
                    )
                    js(
                        "Array.from(document.querySelectorAll('.eidos-mobile-option-list button')).find(b=>b.textContent.includes('创建')).click()"
                    )
                    waitJs(
                        "Array.from(document.querySelectorAll('.eidos-mobile-option-list button[aria-pressed=true]')).some(b=>b.textContent.includes('Mobile new')) === true"
                    )
                    screenshot("grid-created-$kind-option.png")
                } else if (kind == "rating") {
                    val fourthStar = ".eidos-mobile-cell-body [role=group] button:nth-child(4)"
                    touchCanvas(24f, 22f, target = fourthStar)
                    waitJs("document.querySelector('$fourthStar')?.getAttribute('aria-pressed') === 'true'")
                    screenshot("grid-rated.png")
                } else {
                    val value = "2026-12-31"
                    js(
                        "(()=>{const input=document.querySelector('.eidos-mobile-cell-body input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()"
                    )
                    waitJs(
                        "document.querySelector('.eidos-mobile-cell-body input').value === '$value'"
                    )
                    if (kind == "datetime") {
                        js("(()=>{const input=document.querySelectorAll('.eidos-mobile-date-editor input')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'09:30:00');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
                        waitJs("document.querySelectorAll('.eidos-mobile-date-editor input')[1].value === '09:30:00'")
                    }
                }
                js(
                    "document.querySelector('.eidos-mobile-cell-sheet button[aria-label=完成]').click()"
                )
                waitJs("document.querySelector('.eidos-mobile-cell-sheet') === null")
                val saved = runBlocking { repository.loadEidos(path) }
                val fieldId = saved.fields.first { it.name == kind }.id
                val value = saved.rows.first().values[fieldId].toString()
                when (kind) {
                    "date",
                    "datetime" ->
                        assertTrue("$kind persisted: $value", value.contains("2026-12-31"))
                    "rating" -> assertEquals("4", value)
                    else -> assertTrue("$kind persisted: $value", value.contains("Mobile new"))
                }
                if (kind == "select") {
                    waitJs("document.querySelector('.data-content canvas')?.textContent.includes('Mobile new') === true && !!document.querySelector('.mobile-view-switcher:enabled')")
                    touchCanvas(56f, 22f)
                    waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
                    js(
                        "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='字段属性').click()"
                    )
                    waitJs(
                        "document.querySelector('[data-eidos-file-detail-panel=field]') !== null"
                    )
                    waitJs(
                        "Array.from(document.querySelectorAll('.mobile-option-edit')).some(b=>b.textContent.includes('Done') && !b.disabled)"
                    )
                    screenshot("grid-select-properties.png")
                    js(
                        "Array.from(document.querySelectorAll('.mobile-option-edit')).find(b=>b.textContent.includes('Done')).click()"
                    )
                    val colorPage = "[data-mobile-page]:not([hidden])"
                    waitJs("document.querySelector('$colorPage .mobile-option-page input')?.value === 'Done'")
                    assertEquals(
                        "true",
                        js(
                            "(()=>{const b=document.querySelector('$colorPage .mobile-property-colors button');const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                        ),
                    )
                    screenshot("grid-select-colors.png")
                    js("window.eidosLeave('back')")
                    waitJs("!document.querySelector('$colorPage') && !!document.querySelector('[data-eidos-file-detail-panel=field]')")
                    js("window.eidosLeave('back')")
                    waitJs(
                        "document.querySelector('[data-eidos-file-detail-panel=field]') === null"
                    )
                    js("window.eidosLeave('back')")
                    waitJs("document.querySelector('[role=dialog]') === null")
                    for (origin in listOf("grid", "gallery")) {
                        if (origin == "grid") {
                            touchCanvas(56f, 70f, 700L)
                            waitJs("document.querySelector('[data-mobile-menu=true]') !== null")
                            js(
                                "Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='打开记录').click()"
                            )
                        } else {
                            createMobileView("gallery")
                            waitJs(
                                "document.querySelector('[data-eidos-file-card-actions]') !== null"
                            )
                            js(
                                "document.querySelector('[data-eidos-file-card-actions]').closest('article').click()"
                            )
                        }
                        waitJs(
                            "document.querySelector('[data-mobile-record=true] button[aria-label=select]') !== null"
                        )
                        js(
                            "document.querySelector('[data-mobile-record=true] button[aria-label=select]').click()"
                        )
                        waitJs("document.querySelector('.eidos-mobile-option-search') !== null")
                        screenshot("record-choice-$origin.png")
                        js(
                            "(()=>{const input=document.querySelector('.eidos-mobile-option-search');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'From $origin');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
                        )
                        waitJs(
                            "Array.from(document.querySelectorAll('.eidos-mobile-option-list button')).some(b=>b.textContent.includes('创建'))"
                        )
                        js(
                            "Array.from(document.querySelectorAll('.eidos-mobile-option-list button')).find(b=>b.textContent.includes('创建')).click()"
                        )
                        waitJs(
                            "Array.from(document.querySelectorAll('.eidos-mobile-option-list button[aria-pressed=true]')).some(b=>b.textContent.includes('From $origin')) === true"
                        )
                        js(
                            "document.querySelector('.eidos-mobile-cell-sheet button[aria-label=完成]').click()"
                        )
                        waitJs("document.querySelector('.eidos-mobile-cell-sheet') === null")
                        assertTrue(
                            runBlocking { repository.loadEidos(path) }
                                .rows
                                .first()
                                .values[fieldId]
                                .toString()
                                .contains("From $origin")
                        )
                        screenshot("record-$origin-option-created.png")
                        js("window.eidosLeave('back')")
                        waitJs("document.querySelector('[data-mobile-record=true]') === null")
                    }
                    createMobileView("kanban")
                    waitJs(
                        "document.querySelector('.mobile-view-switcher')?.textContent.includes('看板') === true && document.querySelector('[data-eidos-file-kanban-scroll]') !== null"
                    )
                    js(
                        "(()=>{const board=document.querySelector('[data-eidos-file-kanban-scroll]');board.scrollLeft=board.scrollWidth;board.dispatchEvent(new Event('scroll'));})()"
                    )
                    waitJs(
                        "document.querySelector('[data-eidos-file-card-actions] button') !== null"
                    )
                    js("document.querySelector('[data-eidos-file-card-actions] button').click()")
                    waitJs(
                        "document.querySelector('.eidos-mobile-calendar-menu')?.textContent.includes('移动到') === true"
                    )
                    screenshot("mobile-kanban-move-menu.png")
                    js(
                        "Array.from(document.querySelectorAll('.eidos-mobile-calendar-menu > button')).find(b=>b.textContent==='Open').click()"
                    )
                    waitJs("document.querySelector('.eidos-mobile-calendar-menu') === null")
                    compose.waitUntil(15000) {
                        runBlocking { repository.loadEidos(path) }
                            .rows
                            .first()
                            .values[fieldId]
                            .toString()
                            .contains("Open")
                    }
                    screenshot("mobile-kanban-moved.png")
                }
            } finally {
                compose.runOnUiThread {
                    compose.activity.setContent {}
                    model.viewModelScope.cancel()
                }
                runBlocking { repository.close() }
                root.deleteRecursively()
            }
        }
    }

    @Test
    fun inlineRecordValuesStayAlignedDuringEdits() = withFieldRecord { repository, path, tableId ->
        val number = ".mobile-inline-number input[aria-label=阅读进度]"
        val flag = ".eidos-field-checkbox[aria-label=已预约]"
        val rating = "[data-field-type=rating] [role=group]"
        waitJs("document.querySelector('$number + output')?.textContent==='68%' && getComputedStyle(document.querySelector('$number')).opacity==='0'")
        js("document.querySelector('$number').scrollIntoView({block:'center'})")
        screenshot("record-progress.png")
        js("document.querySelector('$number').focus()")
        waitJs("document.activeElement.value==='0.68' && getComputedStyle(document.querySelector('$number + output')).display==='none'")
        js("document.activeElement.blur()")
        waitJs("getComputedStyle(document.querySelector('$number + output')).display==='flex'")
        js("document.querySelector('$flag').scrollIntoView({block:'center'})")
        waitJs("document.querySelector('$flag')?.getAttribute('aria-checked')==='false'")
        val x = "Math.round(document.querySelector('$flag').getBoundingClientRect().left)"
        val original = js(x)
        js("document.querySelector('$flag + .eidos-field-clear').click()")
        waitJs("document.querySelector('$flag')?.getAttribute('aria-checked')==='mixed' && $x===$original && !document.querySelector('$flag').disabled")
        js("document.querySelector('$flag').click()")
        waitJs("document.querySelector('$flag')?.getAttribute('aria-checked')==='true' && $x===$original && !document.querySelector('$flag').disabled")
        js("document.querySelector('$rating').scrollIntoView({block:'center'})")
        waitJs("(()=>{const buttons=[...document.querySelectorAll('$rating button')];return buttons.length===7 && buttons.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44 && b.offsetTop===buttons[0].offsetTop)})()")
        val url = ".eidos-mobile-record-property input[type=url]"
        assertEquals("\"ellipsis\"", js("getComputedStyle(document.querySelector('$url')).textOverflow"))
        assertEquals("\"0px\"", js("getComputedStyle(document.querySelector('$url')).paddingRight"))
        assertEquals("true", js("(()=>{const input=document.querySelector('$url'),button=input.nextElementSibling;return !button || (button.offsetWidth>=44 && input.getBoundingClientRect().right<=button.getBoundingClientRect().left+1)})()"))
        screenshot("record-inline.png")
        touchCanvas(20f, 22f, target="$rating button:nth-child(3)")
        waitJs("document.querySelector('$rating button:nth-child(3)').getAttribute('aria-pressed')==='true'")
        compose.waitUntil(10000) {
            val page = runBlocking { repository.loadEidos(path, tableId) }
            page.rows.single().values[page.fields.single { it.name == "推荐星级" }.id].toString() == "3"
        }
    }

    @Test
    fun recordFieldFocusShowsValuesAndReturnsToRecord() = withFieldRecord { _, _, _ ->
        val fields = listOf(
            "text" to "二楼", "number" to "68%", "integer" to "12860", "checkbox" to "未勾选",
            "select" to "想去", "multi-select" to "独立出版", "rating" to "推荐星级",
            "date" to "2026/12/18", "datetime" to "14:30", "url" to "https://example.org/books",
            "file" to "选书清单.pdf", "relation" to "南京散步路线", "formula" to "68",
            "lookup" to "4.8", "created-time" to "创建时间", "last-edited-time" to "最后编辑时间", "row-id" to "记录 ID"
        )
        for ((kind, expected) in fields) {
            val trigger = if (kind == "number") "button[aria-label=查看阅读进度]" else "button[data-focus-field=$kind]"
            waitJs("!!document.querySelector('$trigger')")
            js("document.querySelector('$trigger').click()")
            waitJs("document.querySelector('.mobile-focus-body')?.textContent.includes('$expected')===true")
            waitJs("!!document.querySelector('.mobile-focus-body .mobile-record-cover canvas[width], .mobile-focus-body .mobile-record-cover img')")
            waitJs("!document.querySelector('[data-record-focus] .mobile-cell-confirm')")
            captureFieldPage(kind, "focus")
            if (kind == "text" || kind == "created-time" || kind == "formula") {
                js("document.querySelector('.mobile-focus-line:last-child').click()")
                waitJs("!!document.querySelector('[data-record-focus] .mobile-property-page')")
                js("window.eidosLeave('back')")
                waitJs("!!document.querySelector('.mobile-focus-value')")
            }
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-record-focus]')")
        }
    }

    @Test
    fun propertyDirectoryVisitsAllTypesWithoutWriting() = withFieldRecord { repository, path, tableId ->
        val before = runBlocking { repository.loadEidos(path, tableId) }.revision
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('[data-mobile-record=true]')")
        js("document.querySelector('button[aria-label=管理字段]').click()")
        val kinds = listOf(
            "text", "number", "integer", "checkbox", "select", "multi-select", "rating",
            "date", "datetime", "url", "file", "relation", "formula", "lookup",
            "created-time", "last-edited-time", "row-id",
        )
        for (kind in kinds) {
            waitJs("!!document.querySelector('button[aria-label=字段目录]')")
            js("document.querySelector('button[aria-label=字段目录]').click()")
            val row = "[data-directory-row=$kind]"
            waitJs("!!document.querySelector('$row')")
            js("document.querySelector('$row').click()")
            waitJs("!document.querySelector('.mobile-directory') && !!document.querySelector('.mobile-property-page .mobile-property-preview')")
            waitJs("!document.querySelector('[data-field-dirty]')")
            screenshot("switch-$kind.png")
        }
        assertEquals(before, runBlocking { repository.loadEidos(path, tableId) }.revision)
    }

    @Test
    fun propertyDirectoryKeepsDraftAndSwitchesFields() = withFieldRecord { repository, path, tableId ->
        val before = runBlocking { repository.loadEidos(path, tableId) }.revision
        fun input(selector: String, value: String) = js("(()=>{const input=document.querySelector('$selector');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
        fun directory() {
            js("document.querySelector('button[aria-label=字段目录]').click()")
            waitJs("!!document.querySelector('[data-directory=manage]')")
        }
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('[data-mobile-record=true]')")
        js("document.querySelector('button[aria-label=管理字段]').click()")
        waitJs("!!document.querySelector('button[aria-label=字段目录]')")
        directory()
        js("document.querySelector('[data-directory-row=text]').click()")
        val name = ".mobile-property-page input"
        waitJs("document.querySelector('$name')?.value==='走访笔记'")
        input(name, "临时名称")
        directory()
        waitJs("!!document.querySelector('[data-directory-row=text][aria-current=true]')")
        screenshot("property-switcher.png")
        js("document.querySelector('[data-directory-row=number]').click()")
        waitJs("!!document.querySelector('.mobile-switch-warning')")
        screenshot("property-switch-draft.png")
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('.mobile-directory') && document.querySelector('$name')?.value==='临时名称'")
        input(name, "走访笔记")
        directory()
        js("document.querySelector('.directory-scroll').scrollTop=80")
        waitJs("document.querySelector('.directory-scroll').scrollTop===80")
        js("document.querySelector('[aria-current=true][data-directory-row]').click()")
        waitJs("!document.querySelector('.mobile-directory')")
        directory()
        waitJs("document.querySelector('.directory-scroll').scrollTop===80")
        input(".mobile-directory input", "阅读")
        waitJs("document.querySelectorAll('[data-directory-row]').length===1")
        js("document.querySelector('[data-directory-row=number]').click()")
        waitJs("document.querySelector('$name')?.value==='阅读进度'")
        screenshot("property-after-switch.png")
        js("window.eidosLeave('back')")
        waitJs("document.querySelector('.mobile-directory input')?.value==='阅读'")
        assertEquals(before, runBlocking { repository.loadEidos(path, tableId) }.revision)
    }

    @Test
    fun fieldDirectorySearchesAndCreates() = withFieldRecord { repository, path, tableId ->
        js("document.querySelector('button[data-focus-field=text]').click()")
        waitJs("!!document.querySelector('[data-record-focus] button[aria-label=全部字段]')")
        js("document.querySelector('[data-record-focus] button[aria-label=全部字段]').click()")
        waitJs("document.querySelectorAll('[data-directory=record] [data-directory-row]').length === 17")
        waitJs("document.querySelector('[data-directory-row=datetime] .directory-value')?.textContent==='2026/12/18 14:30'")
        captureFieldPage("record","directory")
        waitJs("Math.abs(document.querySelector('[data-directory-row=text] .directory-caption').getBoundingClientRect().left-48)<1")
        waitJs("!!document.querySelector('[data-directory=record] .mobile-cell-confirm')")
        js("document.querySelector('[data-directory=record] .mobile-cell-confirm').click()")
        waitJs("!!document.querySelector('[data-directory=manage]')")
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('[data-directory=manage]') && !!document.querySelector('[data-directory=record]')")
        fun searchDirectory(query: String) = js("(()=>{const input=document.querySelector('.mobile-directory input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$query');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
        searchDirectory("藏书")
        waitJs("document.querySelectorAll('[data-directory-row]').length===1 && document.querySelector('.directory-value').textContent.includes('12860')")
        js("document.querySelector('[data-directory-row=integer]').click()")
        waitJs("document.querySelector('.mobile-focus-body')?.textContent.includes('12860')===true")
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('[data-record-focus]')")
        js("window.eidosLeave('back')")
        waitJs("!document.querySelector('[data-mobile-record=true]')")
        val fieldButton = "button[aria-label=管理字段]"
        compose.waitForIdle()
        waitJs("(()=>{const b=document.querySelector('$fieldButton');if(!b||b.disabled)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+12,r.y+12))})()")
        touchCanvas(12f,12f,target=fieldButton)
        waitJs("!!document.querySelector('button[aria-label=字段目录]')")
        screenshot("directory-entry.png")
        js("document.querySelector('button[aria-label=字段目录]').click()")
        waitJs("!!document.querySelector('[data-directory=manage]')")
        captureFieldPage("manage","directory")
        waitJs("Math.abs(document.querySelector('[data-directory-row=number]').getBoundingClientRect().top-document.querySelector('[data-directory-row=text]').getBoundingClientRect().top-53)<1")
        js("document.querySelector('[data-directory-row=number]').click()")
        waitJs("!!document.querySelector('.mobile-property-page')")
        js("window.eidosLeave('back')")
        waitJs("!!document.querySelector('[data-directory=manage]')")
        js("document.querySelector('.mobile-directory .mobile-cell-confirm').click()")
        waitJs("document.querySelectorAll('[data-directory=choose] [data-directory-row]').length===14")
        captureFieldPage("choose","directory")
        searchDirectory("整数")
        waitJs("document.querySelectorAll('[data-directory-row]').length===1")
        js("document.querySelector('[data-directory-row=integer]').click()")
        waitJs("!!document.querySelector('.eidos-mobile-field-create-form input')")
        js("(()=>{const input=document.querySelector('.eidos-mobile-field-create-form input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'在售数量');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
        waitJs("document.querySelector('.eidos-mobile-field-create-form button[type=submit]')?.disabled===false")
        captureFieldPage("name","directory")
        waitJs("document.querySelector('.eidos-mobile-field-create-form button[type=submit]').getBoundingClientRect().bottom > innerHeight - 18")
        js("document.querySelector('.eidos-mobile-field-create-form button[type=submit]').click()")
        waitJs("document.querySelector('[data-directory=manage]')?.textContent.includes('在售数量')===true")
        assertTrue(runBlocking { repository.loadEidos(path, tableId) }.fields.any { it.name=="在售数量" })
    }

    @Test
    fun mobileNewRecordOnlyWritesOnSave() = newRecordJourney(false)

    @Test
    fun mobileNewRecordUsesSelectedDayAndLane() = newRecordJourney(true)

    private fun newRecordJourney(contextual: Boolean) {
        val app = compose.activity.application
        val id = "record-create-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val db = File(root, path).path
        val model = EidosModel(app, repository)
        try {
            NativeRuntime.call(db, "create", org.json.JSONObject("""{"title":"独立书店","fields":[
              {"clientKey":"title","name":"书店名称","kind":"text","position":"0"},
              {"clientKey":"city","name":"城市","kind":"text","position":"1"},
              {"clientKey":"status","name":"状态","kind":"select","position":"2","settings":{"options":[{"name":"想去","color":"orange"},{"name":"已走访","color":"green"}]}},
              {"clientKey":"date","name":"走访日期","kind":"date","position":"3"},
              {"clientKey":"note","name":"随手记","kind":"text","position":"4"}
            ],"rows":[]}"""))
            val page = runBlocking { repository.loadEidos(path) }
            val tableId = page.table!!.id
            val content = page.fields.first { it.name == "随手记" }.id
            for (change in listOf(
                """{"kind":"rename-table","name":"独立书店","tableId":"$tableId"}""",
                """{"kind":"set-table-settings","tableId":"$tableId","settings":{"contentFieldId":"$content"}}"""
            )) {
                val revision = NativeRuntime.call(db, "web:getSnapshot").getString("revision")
                val plan = NativeRuntime.call(db,"web:preflightSchema",org.json.JSONObject("""{"expectedRevision":"$revision","change":$change}"""))
                NativeRuntime.call(db,"web:mutateSchema",org.json.JSONObject().put("expectedRevision",revision)
                    .put("planToken",plan.getString("planToken")).put("actionsHash",plan.getString("actionsHash")))
            }
            val status = page.fields.single { it.name == "状态" }.id
            val date = page.fields.single { it.name == "走访日期" }.id
            if (contextual) {
                val revision = NativeRuntime.call(db, "web:getSnapshot").getString("revision")
                NativeRuntime.call(db, "web:mutateView", org.json.JSONObject("""{
                  "expectedRevision":"$revision","changes":[
                    {"kind":"create-view","tableId":"$tableId","clientKey":"board","query":{},"type":"kanban","name":"看板","position":"0","layout":{"groupField":"$status"}},
                    {"kind":"create-view","tableId":"$tableId","clientKey":"calendar","query":{},"type":"calendar","name":"日历","position":"1","layout":{"dateField":"$date"}}
                  ]}"""))
            }
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            fun openDraft() {
                waitJs("!!document.querySelector('.mobile-new-record:enabled')")
                js("document.querySelector('.mobile-new-record').click()")
                waitJs("!!document.querySelector('.mobile-create-record textarea[aria-label=书店名称]')")
                compose.waitUntil(10000) { compose.onAllNodesWithText(path).fetchSemanticsNodes().isEmpty() }
                compose.waitForIdle()
            }
            fun type(field: String, value: String) {
                js("(()=>{const t=document.querySelector('.mobile-create-record textarea[aria-label=$field]'); t.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'$value');t.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitJs("document.querySelector('textarea[aria-label=$field]')?.value==='$value'")
            }
            if (contextual) {
                val visited = "Array.from(document.querySelectorAll('.mobile-board-lanes button')).find(b=>b.textContent.includes('已走访'))"
                waitJs("!!$visited")
                js("$visited.click()")
                waitJs("$visited.getAttribute('aria-pressed')==='true'")
                openDraft()
                waitJs("document.querySelector('.mobile-create-property')?.textContent.includes('已走访')===true")
                screenshot("draft-board.png")
                js("document.querySelector('.mobile-create-record header button').click()")
                waitJs("!document.querySelector('.mobile-create-record')")
                assertEquals(0, runBlocking { repository.loadEidos(path) }.rows.size)
                val addInLane = "Array.from(document.querySelectorAll('.mobile-board button')).find(b=>b.textContent.includes('添加到「已走访」'))"
                waitJs("!!$addInLane")
                js("$addInLane.click()")
                waitJs("document.querySelector('.mobile-create-property')?.textContent.includes('已走访')===true")
                type("书店名称", "山外书店")
                js("document.querySelector('.mobile-create-record header button:last-child').click()")
                compose.waitUntil(10000) { runBlocking { repository.loadEidos(path) }.rows.size == 1 }
                assertEquals("已走访", runBlocking { repository.loadEidos(path) }.rows.single().values[status])
                waitJs("!document.querySelector('.mobile-create-record')")
                waitJs("document.querySelector('.mobile-board')?.textContent.includes('山外书店')===true")
                js("document.querySelector('.mobile-view-switcher').click()")
                val calendar = "Array.from(document.querySelectorAll('.mobile-choice-select')).find(b=>b.textContent.includes('日历'))"
                waitJs("!!$calendar")
                js("$calendar.click()")
                val today = java.time.LocalDate.now()
                val selectedDay = if (today.dayOfMonth == today.lengthOfMonth()) today.minusDays(1) else today.plusDays(1)
                val day = "[data-eidos-file-calendar-day=\"$selectedDay\"]"
                waitJs("!!document.querySelector('$day')")
                js("document.querySelector('$day').click()")
                waitJs("document.querySelector('$day').getAttribute('aria-pressed')==='true'")
                openDraft()
                waitJs("document.querySelectorAll('.mobile-create-property')[1]?.textContent.includes('${selectedDay.dayOfMonth}')===true")
                screenshot("draft-calendar.png")
                type("书店名称", "大隐书局")
                js("document.querySelector('.mobile-create-record header button:last-child').click()")
                compose.waitUntil(10000) { runBlocking { repository.loadEidos(path) }.rows.size == 2 }
                val created = runBlocking { repository.loadEidos(path) }.rows.single { it.values[date] == selectedDay.toString() }
                assertEquals("大隐书局", created.values[page.table!!.labelFieldId])
                assertEquals(org.json.JSONObject.NULL, created.values[status])
                return
            }
            openDraft()
            waitJs("!!document.querySelector('.mobile-create-content [contenteditable=true]')")
            // One shared strip before focus: the toolbar and its legacy
            // shortcuts alias are the same element, already visible with
            // the direct draft actions at touch-target size.
            waitJs("document.querySelector('.mobile-create-content .eme-mobile-toolbar')?.offsetHeight>0")
            waitJs("document.querySelector('.mobile-create-content .eme-mobile-toolbar.eme-mobile-shortcuts')!==null")
            waitJs("document.querySelectorAll('.mobile-create-content .eme-mobile-toolbar.eme-mobile-shortcuts .eme-mobile-tools > button').length===11")
            waitJs("Array.from(document.querySelectorAll('.mobile-create-content .eme-mobile-toolbar.eme-mobile-shortcuts button')).every(button=>button.offsetHeight>=44)")
            screenshot("new-record.png")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('.mobile-create-record')")
            openDraft()
            type("书店名称", "临时草稿")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.mobile-create-discard')")
            screenshot("discard-record.png")
            js("document.querySelector('.mobile-create-discard button:first-of-type').click()")
            waitJs("!document.querySelector('.mobile-create-discard') && document.querySelector('textarea[aria-label=书店名称]')?.value==='临时草稿'")
            js("document.querySelector('.mobile-create-record header button').click()")
            waitJs("!!document.querySelector('.mobile-create-discard')")
            js("document.querySelector('.mobile-create-discard button:last-child').click()")
            waitJs("!document.querySelector('.mobile-create-record')")
            openDraft()
            type("书店名称", "先锋书店")
            js("document.querySelector('.mobile-create-property').click()")
            waitJs("!!document.querySelector('.eidos-mobile-option-list button')")
            js("document.querySelector('.eidos-mobile-option-list button').click()")
            waitJs("!document.querySelector('.eidos-mobile-cell-sheet') && document.querySelector('.mobile-create-property').textContent.includes('想去')")
            compose.runOnUiThread { findWeb(compose.activity.window.decorView)!!.requestFocus() }
            waitJs("document.hasFocus()")
            touchCanvas(24f,12f,target=".mobile-create-content .eme-content-editable")
            // Same single strip after focus: no swap to a second strip and
            // no hidden shortcuts element; only the editable focus changes.
            waitJs("document.querySelector('.mobile-create-content .eme-mobile-toolbar')?.offsetHeight>0")
            waitJs("document.querySelector('.mobile-create-content .eme-mobile-toolbar.eme-mobile-shortcuts')?.offsetHeight>0")
            waitJs("document.querySelectorAll('.mobile-create-content .eme-mobile-toolbar.eme-mobile-shortcuts .eme-mobile-tools > button').length===11")
            waitJs("document.activeElement?.classList.contains('eme-content-editable')===true")
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().sendStringSync("bookshop")
            waitJs("document.querySelector('.mobile-create-content [contenteditable=true]')?.textContent.includes('bookshop')===true")
            type("城市", "南京")
            js("document.querySelector('.mobile-create-record header button:last-child').click()")
            waitJs("!document.querySelector('.mobile-create-record') && document.body.innerText.includes('先锋书店')")
            js("window.eidosLeave('back')")
            compose.waitUntil(15000) { model.state.value.webFile == null }
            val saved = runBlocking { repository.loadEidos(path) }.rows.single()
            assertEquals("先锋书店", saved.values[page.table!!.labelFieldId])
            assertTrue(saved.values[content].toString().contains("bookshop"))
            assertEquals("南京", saved.values[page.fields.first { it.name == "城市" }.id])
            assertEquals("想去", saved.values[page.fields.first { it.name == "状态" }.id])
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun querySummaryKeepsNestedConditionsAndSortsIndependent() = exerciseBookstore(query = true)

    @Test
    fun mobileViewPickerRevealsCurrentViewOnReopen() = exerciseBookstore(query = false, longPicker = true)

    @Test
    fun mobileViewsKeepGridAndGalleryLayoutsSeparate() = exerciseBookstore(query = false)

    @Test
    fun mobileBoardMovesBookstoreAndSwitchesLane() = exerciseBookstore(query=false, board=true)

    @Test
    fun mobileCalendarAndFeedPreserveReadingPosition() =
        exerciseBookstore(query = false, reading = true)

    @Test
    fun feedWithoutContentKeepsCoverAndSummary() =
        exerciseBookstore(query = false, feedOnly = true)

    @Test
    fun columnFilterKeepsExistingGroupAndSorts() = exerciseBookstore(query = true, column = true)

    @Test
    fun failedSortRetainsDraftAndRecovers() = exerciseBookstore(query = true, failure = true)

    private fun exerciseBookstore(query: Boolean, board: Boolean = false, reading: Boolean = false, column: Boolean = false, failure: Boolean = false, longPicker: Boolean = false, feedOnly: Boolean = false) {
        val app = compose.activity.application
        val withNotes = reading || !(query || board || longPicker || feedOnly)
        val id = "bookstore-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val db = File(root,path).path
        val assets = File(app.cacheDir,"test-share/$id").apply { mkdirs() }
        val model = EidosModel(app,repository)
        try {
            NativeRuntime.call(db, "create", org.json.JSONObject("""{"title":"独立书店","fields":[
              {"clientKey":"title","name":"书店名称","kind":"text","position":"0"},
              {"clientKey":"status","name":"状态","kind":"select","position":"1","settings":{"options":[{"name":"想去","color":"orange"},{"name":"已走访","color":"green"},{"name":"暂缓","color":"purple"}]}},
              {"clientKey":"score","name":"评分","kind":"number","position":"${if (query && !column) 2 else 4}"},
              {"clientKey":"date","name":"走访日期","kind":"date","position":"3"},
              {"clientKey":"city","name":"城市","kind":"text","position":"${if (query && !column) 4 else 2}"},
              {"clientKey":"cover","name":"封面","kind":"file","position":"5"},
              {"clientKey":"tags","name":"标签","kind":"multi-select","position":"6","settings":{"options":[{"name":"建筑","color":"orange"},{"name":"独立出版","color":"green"},{"name":"咖啡","color":"purple"},{"name":"夜读","color":"orange"},{"name":"艺术","color":"green"},{"name":"旧书","color":"purple"}]}},
              {"clientKey":"booked","name":"已预约","kind":"checkbox","position":"7","nullable":true}
              ${if (withNotes) """,{"clientKey":"note","name":"随手记","kind":"text","position":"8"}""" else ""}
            ],"rows":[]}"""))
            val original = runBlocking { repository.loadEidos(path) }.table!!
            val before = NativeRuntime.call(db,"web:getSnapshot").getString("revision")
            val plan = NativeRuntime.call(db,"web:preflightSchema",org.json.JSONObject("""{"expectedRevision":"$before","change":{"kind":"rename-table","name":"独立书店","tableId":"${original.id}"}}"""))
            NativeRuntime.call(db,"web:mutateSchema",org.json.JSONObject().put("expectedRevision",before)
                .put("planToken",plan.getString("planToken")).put("actionsHash",plan.getString("actionsHash")))
            val page = runBlocking { repository.loadEidos(path) }
            val book = page.table!!
            fun key(name:String) = page.fields.first { it.name == name }.id
            val today = java.time.LocalDate.now()
            val names = listOf("先锋书店","山外书店","单向空间","万象书坊","方所书店","大隐书局")
            if (withNotes) {
                val rev = NativeRuntime.call(db,"web:getSnapshot").getString("revision")
                val settings = org.json.JSONObject("""{"expectedRevision":"$rev","change":{"kind":"set-table-settings","tableId":"${book.id}","settings":{"contentFieldId":"${key("随手记")}"}}}""")
                val change = NativeRuntime.call(db,"web:preflightSchema",settings)
                NativeRuntime.call(db,"web:mutateSchema",org.json.JSONObject().put("expectedRevision",rev)
                    .put("planToken",change.getString("planToken")).put("actionsHash",change.getString("actionsHash")))
            }
            runBlocking {
                names.forEachIndexed { index, name ->
                    val values = mapOf(
                        book.labelFieldId to name,
                        key("城市") to if (query && !column) listOf("南京","南京","杭州","杭州","广州","上海")[index]
                            else listOf("南京 · 五台山","南京 · 上海路","杭州 · 运河边","杭州 · 西湖","杭州 · 天目里","上海 · 徐汇")[index],
                        key("评分") to listOf(4.9,4.5,4.8,4.1,4.7,4.9)[index],
                        key("已预约") to listOf(org.json.JSONObject.NULL, true, false, false, true, true)[index],
                        key("走访日期") to (if (reading) today.plusDays(listOf(0L,0L,1L,3L,-2L,0L)[index]) else today).toString(),
                        key("状态") to listOf("想去","已走访","已走访","想去","暂缓","想去")[index],
                    ).let { row ->
                        if (!withNotes) row else row + (key("随手记") to listOf(
                            "旧车库里有一整面诗集，走到尽头才看见那条白色斑马线。",
                            "沿着上海路上坡，进去翻了几本画册。",
                            "在运河边等朋友，恰好遇见一场读书会。",
                            "临窗那排座位能看到湖面。",
                            "把下午留给艺术书区。下次记得带上速写本。",
                            "在梧桐树下等雨停，意外遇到一家开到深夜的书店。"
                        )[index])
                    }
                    val sample = File(app.cacheDir, "query-art-$index.png")
                    val current = repository.loadEidos(path)
                    if (sample.isFile) {
                        val cover = sample.copyTo(File(assets,"$index.png"))
                        val uri = androidx.core.content.FileProvider.getUriForFile(app,"${app.packageName}.testshare",cover)
                        repository.mutateWithAttachments(current,null,values,key("封面"),listOf(uri))
                    } else repository.mutate(current,null,values)
                }
            }
            val revision = NativeRuntime.call(db,"web:getSnapshot").getString("revision")
            if (!query) {
                val layouts = listOf(
                    Triple("grid","表格","{}"),
                    Triple("gallery","图库","""{"coverField":"${key("封面")}","cardFields":["${key("城市")}","${key("状态")}"]}"""),
                    Triple("kanban","看板",if(board) """{"groupField":"${key("状态")}","coverField":"${key("封面")}","cardFields":["${key("城市")}","${key("走访日期")}"]}""" else """{"groupField":"${key("状态")}"}"""),
                    Triple("calendar","日历","""{"dateField":"${key("走访日期")}"}"""),
                    Triple("feed","动态流","{}"),
                )
                val changes = org.json.JSONArray()
                layouts.forEachIndexed { i, (type, name, layout) ->
                    changes.put(org.json.JSONObject("""{"kind":"create-view","tableId":"${book.id}","clientKey":"$type","type":"$type","name":"$name","position":"$i","layout":$layout,"query":{}}"""))
                }
                if (longPicker) {
                    for (year in 2008..2026) {
                        val position = changes.length()
                        changes.put(org.json.JSONObject("""{"kind":"create-view","tableId":"${book.id}","clientKey":"year$year","type":"grid","name":"$year 年走访","position":"$position","layout":{},"query":{}}"""))
                    }
                }
                NativeRuntime.call(db,"web:mutateView",org.json.JSONObject().put("expectedRevision", revision).put("changes",changes))
            } else if (column) NativeRuntime.call(db,"web:mutateView",org.json.JSONObject("""{
              "expectedRevision":"$revision","changes":[{"kind":"create-view","tableId":"${book.id}","clientKey":"query","type":"grid","name":"表格","position":"0","layout":{},
                "query":{"filter":{"op":"or","args":[{"op":"contains","fieldId":"${key("城市")}","value":"南京"},{"op":"gte","fieldId":"${key("评分")}","value":4.8}]},
                "sort":[{"fieldId":"${key("评分")}","direction":"desc"},{"fieldId":"${key("走访日期")}","direction":"asc"},{"fieldId":"${book.labelFieldId}","direction":"asc"}]}
              }]
            }"""))
            else NativeRuntime.call(db,"web:mutateView",org.json.JSONObject("""{
              "expectedRevision":"$revision","calendarQueryVersion":2,"calendarWindowVersion":1,
              "changes":[{"kind":"create-view","tableId":"${book.id}","clientKey":"query","type":"grid","name":"Grid","position":"0","layout":{},
                "query":{"filter":{"op":"and","args":[
                   {"op":"ne","fieldId":"${key("状态")}","value":"暂缓"},
                   {"op":"or","args":[{"op":"contains","fieldId":"${key("城市")}","value":"南京"},{"op":"gte","fieldId":"${key("评分")}","value":4.8}]},
                   {"op":"calendar-window","fieldId":"${key("走访日期")}","unit":"day","direction":"next","count":7}
                ]},"sort":[{"fieldId":"${key("评分")}","direction":"desc"},{"fieldId":"${key("走访日期")}","direction":"asc"},{"fieldId":"${book.labelFieldId}","direction":"asc"}]}
              }]
            }"""))
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            fun capture(name: String) {
                compose.waitForIdle()
                screenshot(name)
            }
            if (longPicker) {
                val group = ".mobile-view-picker > [role=group]"
                val active = "$group .mobile-choice-select[aria-pressed=true]"
                waitJs("!!document.querySelector('.mobile-view-switcher')")
                touchCanvas(20f,22f,target=".mobile-view-switcher")
                waitJs("document.querySelectorAll('$group .mobile-choice-select').length===24")
                js("Array.from(document.querySelectorAll('$group .mobile-choice-select')).find(b=>b.textContent.includes('2026 年走访')).click()")
                waitJs("document.querySelector('.mobile-view-switcher')?.textContent.includes('2026 年走访')===true")
                touchCanvas(20f,22f,target=".mobile-view-switcher")
                waitJs("document.querySelector('$active')?.textContent.includes('2026 年走访')===true")
                waitJs("(()=>{const list=document.querySelector('$group'),rect=list.getBoundingClientRect(),row=document.querySelector('$active').getBoundingClientRect();return list.scrollTop>0 && row.top>=rect.top-1 && row.bottom<=rect.bottom+1})()")
                capture("layout-many-views.png")
                touchCanvas(28f,22f,target="[data-presentation=grid]")
                waitJs("!document.querySelector('.mobile-view-picker') && !!document.querySelector('canvas')")
                return
            }
            if (reading || board || feedOnly) {
                fun selectView(label: String) {
                    waitJs("!!document.querySelector('.mobile-view-switcher')")
                    js("document.querySelector('.mobile-view-switcher').click()")
                    val choice = "Array.from(document.querySelectorAll('.mobile-choice-select')).find(b=>b.textContent.includes('$label'))"
                    waitJs("!!$choice")
                    js("$choice.click()")
                }
                if (feedOnly) {
                    selectView("动态流")
                    waitJs("document.querySelectorAll('[data-eidos-file-feed-row]').length===6 && document.querySelectorAll('.mobile-feed-detail').length===6")
                    waitJs("document.querySelectorAll('.mobile-feed-time time').length===6 && !document.querySelector('[data-eidos-file-feed-content]')")
                    waitJs("Array.from(document.querySelectorAll('.mobile-feed-summary')).every(el=>el.scrollWidth<=el.clientWidth && el.querySelector('.mobile-record-status'))")
                    if (File(app.cacheDir, "query-art-0.png").isFile) {
                        waitJs("!!document.querySelector('[data-eidos-file-feed-row] [data-eidos-file-card-cover] :is(canvas[width], img)')")
                    }
                    capture("feed.png")
                    return
                }
                if (board) {
                    selectView("看板")
                    val card = "[data-mobile-board-card]"
                    val lane = ".mobile-board-lanes button"
                    val target = ".mobile-board-target"
                    waitJs("document.querySelector('$card')?.textContent.includes('先锋书店')===true && Array.from(document.images).every(i=>i.complete)")
                    capture("book-board.png")
                    touchCanvas(20f,22f,target="$card [data-eidos-file-card-actions] button")
                    waitJs("document.querySelector('$target[aria-current=true]')?.textContent==='想去'")
                    capture("book-board-actions.png")
                    js("window.eidosLeave('back')")
                    waitJs("!document.querySelector('$target')")
                    touchCanvas(26f,20f,target="$lane:nth-child(2)")
                    waitJs("document.querySelector('$lane[aria-pressed=true]')?.textContent.includes('已走访')===true")
                    capture("book-lane.png")
                    val pick = "Array.from(document.querySelectorAll('$card')).find(c=>c.textContent.includes('山外书店'))"
                    js("$pick.querySelector('[data-eidos-file-card-actions] button').click()")
                    waitJs("document.querySelector('$target[aria-current=true]')?.textContent==='已走访'")
                    js("Array.from(document.querySelectorAll('$target')).find(b=>b.textContent==='想去').click()")
                    waitJs("document.querySelector('$lane small')?.textContent==='4'")
                    // Board counts are optimistic. Also verify the persisted field and target lane.
                    compose.waitUntil(15000) {
                        runBlocking { repository.loadEidos(path) }.rows.any {
                            it.values[book.labelFieldId]=="山外书店" && it.values[key("状态")]=="想去"
                        }
                    }
                    val updated = runBlocking { repository.loadEidos(path) }.rows
                    assertEquals(4,updated.count { it.values[key("状态")]=="想去" })
                    touchCanvas(26f,20f,target="$lane:first-child")
                    waitJs("document.querySelector('$lane[aria-pressed=true]')?.textContent.includes('想去')===true")
                    capture("book-moved.png")
                    return
                }
                selectView("日历")
                waitJs("document.querySelectorAll('.eidos-mobile-calendar-record').length===3")
                waitJs("Array.from(document.images).every(i=>i.complete)")
                waitJs("document.querySelectorAll('[data-eidos-file-calendar-day=\"$today\"] .eidos-mobile-calendar-marker i').length===3")
                capture("reading-month.png")
                val monthButton = ".mobile-month-trigger"
                val monthPicker = ".mobile-month-picker"
                val todayCell = "[data-eidos-file-calendar-day=\"$today\"][aria-pressed=true]"
                touchCanvas(30f, 20f, target=monthButton)
                waitJs("document.querySelectorAll('$monthPicker [data-month]').length===12")
                waitJs("document.querySelector('$monthPicker [aria-pressed=true]')?.dataset.month==='${today.monthValue}'")
                capture("calendar-month-picker.png")
                js("document.querySelector('$monthPicker header button:last-child').click()")
                waitJs("document.querySelector('$monthPicker h2').textContent.includes('${today.year+1}')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('$monthPicker') && !!document.querySelector('$todayCell')")
                touchCanvas(24f,25f,duration=720L,target=".eidos-mobile-calendar-record > button:first-child")
                waitJs("document.querySelector('.eidos-mobile-calendar-menu')?.textContent.includes('先锋书店')===true")
                capture("calendar-hold.png")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('.eidos-mobile-calendar-menu') && !document.querySelector('[data-mobile-record-page]')")
                js("document.querySelector('.mobile-calendar-switch').click()")
                waitJs("document.querySelectorAll('[data-eidos-file-calendar-day]').length===7 && document.querySelectorAll('.eidos-mobile-calendar-record').length===3")
                capture("reading-week.png")
                touchCanvas(30f,20f,target=monthButton)
                waitJs("!!document.querySelector('$monthPicker')")
                js("document.querySelector('$monthPicker header button:last-child').click()")
                val february = today.plusYears(1).withMonth(2)
                js("document.querySelector('$monthPicker [data-month=\"2\"]').click()")
                waitJs("!!document.querySelector('[data-eidos-file-calendar-day=\"$february\"][aria-pressed=true]') && document.querySelectorAll('[data-eidos-file-calendar-day]').length===7")
                capture("calendar-jumped.png")
                js("document.querySelector('.eidos-mobile-calendar header button:not([aria-label])').click()")
                waitJs("!!document.querySelector('$todayCell') && document.querySelectorAll('.eidos-mobile-calendar-record').length===3")
                js("document.querySelector('.mobile-calendar-switch').click()")
                waitJs("document.querySelectorAll('[data-eidos-file-calendar-day]').length>=28")
                js("document.querySelector('[data-eidos-file-calendar-day=\"${today.plusDays(1)}\"]').click()")
                waitJs("document.querySelector('.eidos-mobile-calendar-agenda')?.textContent.includes('单向空间')===true")
                js("document.querySelector('.eidos-mobile-calendar-record > button').click()")
                waitJs("!!document.querySelector('[data-mobile-record-page]')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-mobile-record-page]') && document.querySelector('.eidos-mobile-calendar-agenda')?.textContent.includes('单向空间')===true")
                selectView("动态流")
                val feed = "document.querySelector('[data-eidos-file-feed-scroll]')"
                waitJs("document.querySelectorAll('[data-eidos-file-feed-row]').length===6 && Array.from(document.images).every(i=>i.complete)")
                waitJs("""
                    (() => {
                        const row = document.querySelector('[data-eidos-file-feed-row]')
                        const body = row?.querySelector('[data-eidos-file-feed-content] p')
                        return body?.textContent.includes('梧桐树') &&
                            getComputedStyle(body).fontSize === '14px' &&
                            getComputedStyle(body).lineHeight === '23px'
                    })()
                """.trimIndent())
                if (File(app.cacheDir, "query-art-0.png").isFile) {
                    waitJs("""
                        (() => {
                            const cover = document.querySelector('[data-eidos-file-feed-row] [data-eidos-file-card-cover]')
                            const art = cover?.querySelector('img,canvas')
                            return cover && getComputedStyle(cover).borderRadius === '14px' &&
                                art && art.getBoundingClientRect().height > 0 &&
                                (art instanceof HTMLImageElement ? art.complete && art.naturalWidth > 0 : art.width > 0)
                        })()
                    """.trimIndent())
                }
                capture("reading-feed.png")
                val menu = ".eidos-mobile-calendar-menu[data-record-operations]"
                fun feedAction(index: Int) {
                    js("document.querySelector('[data-eidos-file-feed-row] .mobile-record-actions').click()")
                    waitJs("document.querySelectorAll('$menu > button').length===3")
                    if (index == 0) capture("feed-actions.png")
                    js("document.querySelectorAll('$menu > button')[$index].click()")
                }
                feedAction(0)
                waitJs("!!document.querySelector('[data-mobile-record-page]')")
                val position = "document.querySelector('.mobile-record-footer span')?.textContent"
                waitJs("$position==='1 / 6'")
                waitJs("document.querySelector('.mobile-record-footer button').disabled")
                val nextVisible = "(()=>{const b=document.querySelector('.mobile-record-footer button:last-child');if(!b)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                waitJs(nextVisible)
                capture("feed-record.png")
                waitJs("!document.querySelector('.mobile-content-label button') && !document.querySelector('[aria-label=编辑标题]') && !document.querySelector('.mobile-record-header .lucide-pencil')")
                js("document.querySelector('[data-eidos-file-record-content] .eme-content-editable')?.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1,clientX:40,clientY:40})); document.querySelector('[data-eidos-file-record-content] .eme-content-editable')?.focus()")
                waitJs("document.querySelector('[data-eidos-file-record-content] .eme-mobile-dock')?.offsetHeight>0 && document.querySelector('.mobile-record-footer').offsetHeight===0")
                js("document.querySelector('[data-eidos-file-record-content] .eme-mobile-dismiss').click()")
                waitJs(nextVisible)
                js("document.querySelector('.mobile-record-footer button:last-child').click()")
                waitJs("$position==='2 / 6' && document.querySelector('.eidos-mobile-record-heading textarea')?.value==='方所书店'")
                js("document.querySelector('.mobile-record-footer button').click()")
                waitJs("$position==='1 / 6' && document.querySelector('.eidos-mobile-record-heading textarea')?.value==='大隐书局'")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-mobile-record-page]') && !!$feed")
                feedAction(1)
                waitJs("document.querySelector('.mobile-create-record textarea[aria-label=书店名称]')?.value==='大隐书局'")
                js("document.querySelector('.mobile-create-record header button').click()")
                waitJs("!document.querySelector('.mobile-create-record')")
                feedAction(2)
                waitJs("!!document.querySelector('[role=alertdialog] button')")
                js("document.querySelector('[role=alertdialog] button').click()")
                waitJs("!document.querySelector('[role=alertdialog]')")
                val existing = runBlocking { repository.loadEidos(path) }.rows
                assertEquals(6, existing.size)
                js("$feed.scrollTop=360")
                waitJs("$feed.scrollTop>=350")
                js("document.querySelectorAll('[data-eidos-file-feed-row] h2')[1].click()")
                waitJs("!!document.querySelector('[data-mobile-record-page]')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-mobile-record-page]') && $feed?.scrollTop>=350")
                js("$feed.scrollTop=0")
                waitJs("$feed.scrollTop===0")
                feedAction(1)
                waitJs("!!document.querySelector('.mobile-create-record header button:last-child')")
                js("document.querySelector('.mobile-create-record header button:last-child').click()")
                waitJs("!document.querySelector('.mobile-create-record')")
                compose.waitUntil(10000) { runBlocking { repository.loadEidos(path) }.rows.size == 7 }
                val saved = runBlocking { repository.loadEidos(path) }.rows
                val copy = saved.single { row -> existing.none { it.id == row.id } }
                val source = existing.single { it.values[book.labelFieldId] == "大隐书局" }
                for (field in page.fields) {
                    assertEquals(field.name, source.values[field.id]?.toString(), copy.values[field.id]?.toString())
                }
                return
            }
            if (!query) {
                waitJs("document.querySelectorAll('.mobile-row-title').length===6 && Array.from(document.images).every(i=>i.complete)")
                capture("layout-list.png")
                val firstStatus = ".mobile-list-row .mobile-record-status"
                val picks = "[data-quick-select] .eidos-mobile-option-list button"
                fun openStatus(expected: String) {
                    waitJs("document.querySelector('$firstStatus')?.textContent==='$expected'")
                    awaitWebFrame()
                    touchCanvas(15f, 22f, target = firstStatus)
                    waitJs("document.querySelectorAll('$picks').length===3 && document.querySelector('$picks[aria-pressed=true]')?.textContent==='$expected'")
                    waitJs("Array.from(document.querySelectorAll('$picks')).every(option=>option.getBoundingClientRect().height===51)")
                }
                fun chooseStatus(index: Int) {
                    touchCanvas(40f, 22f, target = "$picks:nth-child($index)")
                    waitJs("!document.querySelector('[data-quick-select]')")
                }
                openStatus("想去")
                capture("layout-quick.png")
                chooseStatus(2)
                openStatus("已走访")
                chooseStatus(1)
                waitJs("document.querySelector('$firstStatus')?.textContent==='想去'")
                touchCanvas(20f,22f,target=".mobile-view-switcher")
                waitJs("!!document.querySelector('[data-presentation=grid]')")
                capture("layout-picker.png")
                js("document.querySelector('[data-presentation=grid]').click()")
                waitJs("document.querySelector('canvas')?.textContent.includes('五台山')===true")
                capture("layout-grid.png")
                touchCanvas(240f, 70f)
                waitJs("document.querySelector('.eidos-mobile-cell-sheet h2')?.textContent === '城市'")
                waitJs("document.querySelector('.eidos-mobile-cell-body :is(textarea,input)')?.value==='南京 · 五台山'")
                capture("layout-typing.png")
                compose.runOnUiThread {
                    val web = findWeb(compose.activity.window.decorView)!!
                    val keyboard = app.getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                    keyboard.hideSoftInputFromWindow(web.windowToken, 0)
                }
                compose.waitUntil(5000) {
                    compose.runOnUiThread {
                        val web = findWeb(compose.activity.window.decorView)!!
                        androidx.core.view.ViewCompat.getRootWindowInsets(web)
                            ?.isVisible(androidx.core.view.WindowInsetsCompat.Type.ime()) == false
                    }
                }
                waitJs("document.querySelector('.mobile-cell-confirm')?.getBoundingClientRect().bottom > 670")
                capture("layout-city.png")
                js("document.querySelector('.eidos-mobile-cell-sheet button[aria-label=完成]').click()")
                waitJs("!document.querySelector('.eidos-mobile-cell-sheet')")
                js("document.querySelector('.mobile-view-switcher').click()")
                waitJs("!!document.querySelector('.mobile-view-picker')")
                js("Array.from(document.querySelectorAll('.mobile-view-picker button')).find(b=>b.textContent.includes('图库')).click()")
                waitJs("document.querySelectorAll('[data-mobile-gallery-card]').length===6 && Array.from(document.images).every(i=>i.complete)")
                capture("layout-gallery-initial.png")
                // Compare the composited cover edge, since WebView's fractional CSS bounds
                // can differ by a device pixel even when the rasterized edge hasn't moved.
                fun coverTop(name: String): Int {
                    val webY = compose.runOnUiThread {
                        val location = IntArray(2)
                        findWeb(compose.activity.window.decorView)!!.getLocationOnScreen(location)
                        location[1]
                    }
                    val approximate = webY + js("Math.round(document.querySelector('[data-mobile-gallery-card] [data-eidos-file-card-cover]').getBoundingClientRect().top*devicePixelRatio)").toInt()
                    val image = android.graphics.BitmapFactory.decodeFile(File(compose.activity.getExternalFilesDir(null), name).path)
                    try {
                        val x = image.width / 4
                        val background = image.getPixel(x, approximate - 5)
                        return (approximate - 4..approximate + 8).first { y -> image.getPixel(x, y) != background }
                    } finally { image.recycle() }
                }
                val initialTop = coverTop("layout-gallery-initial.png")
                val galleryScroll = "document.querySelector('[data-mobile-gallery]')"
                fun checkCoverResolution() {
                    if (!File(app.cacheDir, "query-art-0.png").isFile) return
                    waitJs("""(() => {
                        const canvas = $galleryScroll.querySelector('[data-eidos-file-card-cover] canvas')
                        if (!canvas) return false
                        const {width, height} = canvas.getBoundingClientRect()
                        const scale = Math.min(devicePixelRatio, 4, 1024 / Math.max(width, height))
                        return width > 0 && height > 0 &&
                            canvas.width >= Math.round(width * scale) &&
                            canvas.height >= Math.round(height * scale)
                    })()""")
                }
                checkCoverResolution()
                val galleryCard = "[data-mobile-gallery-card]"
                val galleryMenu = ".eidos-mobile-calendar-menu"
                // Repeat after a real drag so the second layout also exercises a warm scroll layer.
                repeat(2) { pass ->
                    touchCanvas(20f,20f,target=".mobile-gallery-size")
                    waitJs("document.querySelector('[data-mobile-gallery]').dataset.eidosFileColumnCount==='1' && Array.from(document.images).every(i=>i.complete)")
                    checkCoverResolution()
                    capture("layout-large.png")
                    waitJs("getComputedStyle(document.querySelector('$galleryCard [data-eidos-file-card-actions]')).pointerEvents==='none'")
                    touchCanvas(38f, 44f, duration=720L, target=galleryCard)
                    waitJs("document.querySelector('$galleryMenu')?.textContent.includes('先锋书店')===true")
                    capture("gallery-hold.png")
                    js("window.eidosLeave('back')")
                    waitJs("!document.querySelector('$galleryMenu') && !document.querySelector('[data-mobile-record=true]')")
                    swipeWeb("const r=document.querySelector('$galleryCard').getBoundingClientRect();return {x:r.left+48,y:r.top+142,distance:110,width:innerWidth}")
                    waitJs("$galleryScroll.scrollTop>30")
                    android.os.SystemClock.sleep(550)
                    assertEquals("true",js("!document.querySelector('$galleryMenu') && !document.querySelector('[data-mobile-record=true]')"))
                    js("$galleryScroll.scrollTop=0")
                    waitJs("$galleryScroll.scrollTop===0")
                    touchCanvas(20f,20f,target=".mobile-gallery-size")
                    waitJs("$galleryScroll.dataset.eidosFileColumnCount==='2'")
                    waitJs("Array.from(document.images).every(i=>i.complete)")
                    checkCoverResolution()
                    val compact = if (pass == 0) "layout-compact.png" else "layout-compact-repeat.png"
                    capture(compact)
                    // WebView may report one physical pixel of fractional scroll after reflow.
                    assertEquals("true", js("Math.abs($galleryScroll.scrollTop*devicePixelRatio)<=1.001"))
                    assertEquals("Cover moved after switch ${pass + 1}", initialTop, coverTop(compact))
                }
                touchCanvas(36f, 28f, target=galleryCard)
                val recordTitle = "document.querySelector('.eidos-mobile-record-heading textarea')?.value"
                val footer = ".mobile-record-footer"
                waitJs("$recordTitle==='先锋书店' && document.querySelector('$footer button:first-child')?.disabled")
                waitJs("document.querySelector('$footer [aria-label=下一条记录]')?.textContent.trim()==='下一条'")
                val note = "document.querySelector('[data-eidos-file-record-content] .eme-content-editable')?.textContent"
                waitJs("$note?.includes('旧车库里')===true")
                capture("layout-record.png")
                val more = ".mobile-record-disclosures > button"
                val hidden = ".mobile-record-disclosures [data-eidos-file-record-hidden-properties-toggle]"
                val propertyCount = "document.querySelectorAll('.eidos-mobile-record-property').length"
                waitJs("$propertyCount===3 && document.querySelector('.mobile-more-count')?.textContent==='4'")
                js("document.querySelector('$more').click()")
                waitJs("$propertyCount===7 && document.querySelector('$hidden').getAttribute('aria-expanded')==='false'")
                capture("record-more.png")
                js("document.querySelector('$hidden').click()")
                waitJs("$propertyCount===10 && document.querySelector('$more').getAttribute('aria-expanded')==='true'")
                js("document.querySelector('$more').click()")
                waitJs("$propertyCount===6 && document.querySelector('$hidden').getAttribute('aria-expanded')==='true'")
                js("document.querySelector('$more').click()")
                waitJs("$propertyCount===10")
                touchCanvas(30f, 22f, target="$footer button:last-child")
                waitJs("$recordTitle==='山外书店' && document.querySelector('$footer span')?.textContent.includes('2')")
                waitJs("$propertyCount===3 && document.querySelectorAll('.mobile-record-disclosures [aria-expanded=false]').length===2")
                waitJs("(()=>{const r=document.querySelector('$footer span').getBoundingClientRect();return Math.abs(r.x+r.width/2-innerWidth/2)<1})()")
                waitJs("$note?.includes('沿着上海路')===true && !$note.includes('旧车库里')")
                capture("layout-record-next.png")
                touchCanvas(30f, 22f, target="$footer button:first-child")
                waitJs("$recordTitle==='先锋书店' && $note?.includes('旧车库里')===true")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-mobile-record=true]') && !!document.querySelector('$galleryCard')")
                touchCanvas(20f, 22f, target=".mobile-view-switcher")
                waitJs("!!document.querySelector('.mobile-view-picker')")
                js("Array.from(document.querySelectorAll('.mobile-choice-select')).find(b=>b.textContent.includes('表格')).click()")
                waitJs("document.querySelector('canvas')?.textContent.includes('五台山')===true")
                touchCanvas(240f,70f)
                waitJs("!!document.querySelector('[data-compact-input] .mobile-cell-confirm')")
                js("(()=>{const t=document.querySelector('[data-compact-input] :is(input,textarea)');Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t),'value').set.call(t,'南京 · 鼓楼');t.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitForKeyboardViewport()
                val confirm = "[data-compact-input] .mobile-cell-confirm"
                waitJs("(()=>{const b=document.querySelector('$confirm');if(!b||b.disabled)return false;const r=b.getBoundingClientRect();return r.bottom<=innerHeight+1 && b.contains(document.elementFromPoint(r.x+90,r.y+22))})()")
                capture("layout-confirm.png")
                touchCanvas(90f,22f,target=confirm)
                waitJs("!document.querySelector('.eidos-mobile-cell-sheet') && document.querySelector('canvas')?.textContent.includes('鼓楼')===true")
                touchCanvas(240f,70f)
                waitJs("document.querySelector('[data-compact-input] :is(input,textarea)')?.value==='南京 · 鼓楼'")
                js("document.querySelector('[data-compact-input] button[aria-label=取消]').click()")
                waitJs("!document.querySelector('.eidos-mobile-cell-sheet') && innerHeight>670")
                val manage = "button[aria-label=管理字段]"
                val rows = ".eidos-mobile-fields-list [data-eidos-file-sortable-field]"
                val fieldRows = "document.querySelectorAll('$rows')"
                val tools = ".eidos-field-list-tools"
                val fieldScroll = "document.querySelector('.eidos-mobile-fields-list')"
                val nameAt = "$fieldRows[1]?.querySelector('[data-eidos-file-field-properties] span')?.textContent"
                touchCanvas(20f, 20f, target=manage)
                waitJs("$nameAt==='状态' && $fieldRows.length>=9")
                waitJs("Array.from($fieldRows).every(row=>['button','label'].every(sel=>{const r=row.querySelector(sel).getBoundingClientRect();return r.width>=44 && r.height>=44}))")
                capture("fields.png")
                touchCanvas(85f, 20f, target="[data-mobile-field-add] button")
                val types = ".eidos-mobile-fields-create [data-type-only] [role=group]"
                val typeMenu = "document.querySelector('$types')"
                waitJs("!!$typeMenu && !document.querySelector('.eidos-field-create-name-input')")
                capture("newfield.png")
                js("$typeMenu.scrollTop=260")
                waitJs("$typeMenu.scrollTop>100")
                capture("tailfield.png")
                js("$typeMenu.scrollTop=$typeMenu.scrollHeight")
                capture("endfield.png")
                js("$typeMenu.scrollTop=0")
                val selectType = "$types button[data-eidos-file-field-type=select]"
                waitJs("""(() => {
                    const b = document.querySelector('$selectType')
                    const r = b.getBoundingClientRect()
                    return $typeMenu.scrollTop === 0 && b.contains(document.elementFromPoint(r.left + 50, r.top + 22))
                })()""")
                awaitWebFrame()
                touchCanvas(50f, 22f, target=selectType)
                val addChoice = ".eidos-mobile-field-create-form .mobile-option-add"
                val choicePage = ".mobile-option-page"
                val choiceDone = "$choicePage .mobile-cell-confirm"
                val optionRow = ".eidos-mobile-field-create-form .mobile-option-edit"
                waitJs("!!document.querySelector('$addChoice')")
                capture("newfield-select.png")
                touchCanvas(24f, 22f, target=addChoice)
                waitJs("!!document.querySelector('$choicePage input') && !!document.querySelector('body > [data-mobile-property-route]')")
                val color = "$choicePage .mobile-property-colors button:nth-child(6)"
                fun enterChoice(name: String) {
                    js("(()=>{const input=document.querySelector('$choicePage input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$name');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                }
                enterChoice("想去")
                js("document.querySelector('$color').click()")
                waitJs("!document.querySelector('$choiceDone').disabled")
                capture("newfield-option.png")
                touchCanvas(50f, 20f, target=choiceDone)
                waitJs("document.querySelector('$optionRow span')?.textContent==='想去' && !document.querySelector('body > [data-mobile-property-route]')")
                capture("newfield-choices.png")
                js("document.querySelector('$addChoice').click()")
                waitJs("document.querySelector('$choicePage input')?.value===''")
                touchCanvas(50f, 22f, target="$choicePage input")
                waitForKeyboardViewport()
                enterChoice("想去")
                waitJs("document.querySelector('$choiceDone').disabled && !!document.querySelector('$choicePage [role=alert]')")
                waitJs("(()=>{const r=document.querySelector('$choiceDone').getBoundingClientRect(),a=document.querySelector('$choicePage [role=alert]').getBoundingClientRect();return a.height>0 && a.bottom<=r.top && r.bottom<=innerHeight+1})()")
                capture("newfield-duplicate.png")
                enterChoice("已走访")
                waitJs("!document.querySelector('$choiceDone').disabled && !document.querySelector('$choicePage [role=alert]')")
                touchCanvas(52f, 22f, target=choiceDone)
                waitJs("document.querySelectorAll('$optionRow').length===2 && innerHeight>670")
                waitJs("(()=>{const name=document.querySelector('[data-eidos-file-field-create-row=name]');return name.querySelector('input').getBoundingClientRect().bottom<=name.nextElementSibling.getBoundingClientRect().top})()")
                capture("newfield-two.png")
                js("document.querySelector('$optionRow').click()")
                waitJs("document.querySelector('$choicePage input')?.value==='想去'")
                js("document.querySelector('$choicePage .mobile-option-delete').click()")
                waitJs("!!document.querySelector('$choiceDone[data-delete]') && document.querySelector('$choicePage p').textContent==='删除“想去”？'")
                capture("newfield-delete.png")
                js("document.querySelector('$choiceDone').click()")
                waitJs("document.querySelectorAll('$optionRow').length===1 && document.querySelector('$optionRow span')?.textContent==='已走访'")
                js("window.eidosLeave('back')")
                waitJs("!!$typeMenu")
                touchCanvas(50f, 22f, target="$types button[data-eidos-file-field-type=text]")
                val createForm = ".eidos-mobile-field-create-form"
                val nameInput = "$createForm [data-eidos-file-field-create-row=name] input"
                val createSubmit = "$createForm button[type=submit]"
                waitJs("document.querySelector('$nameInput')?.value==='文本'")
                capture("newfield-name.png")
                touchCanvas(60f, 22f, target=nameInput)
                waitForKeyboardViewport()
                fun enterName(value: String) {
                    js("(()=>{const input=document.querySelector('$nameInput');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                }
                enterName("城市")
                waitJs("document.querySelector('$createSubmit').disabled && !!document.querySelector('$createForm [role=alert]')")
                capture("newfield-conflict.png")
                enterName("营业时间")
                waitJs("(()=>{const b=document.querySelector('$createSubmit'),r=b.getBoundingClientRect();return !b.disabled && r.bottom<=innerHeight && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+20))})()")
                capture("newfield-keyboard.png")
                js("document.querySelector('$nameInput').blur()")
                waitJs("innerHeight>670")
                js("window.eidosLeave('back')")
                waitJs("!!$typeMenu")
                js("window.eidosLeave('back')")
                waitJs("$fieldScroll?.hidden===false && $nameAt==='状态' && !document.querySelector('button[aria-label=编辑营业时间属性]')")
                waitJs("(()=>{const b=$fieldRows[2].querySelector('button'),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()")
                swipeWeb("const rows=$fieldRows,r=rows[2].querySelector('button').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,distance:r.top-rows[1].querySelector('button').getBoundingClientRect().top,width:innerWidth}") {
                    waitJs("!!document.querySelector('$rows[data-dragging=true]')")
                    screenshot("fields-drag.png")
                }
                waitJs("$nameAt==='城市' && !$fieldRows[1].querySelector('button').disabled")
                val cityVisible = "$fieldRows[1].querySelector('input[type=checkbox]')"
                js("$fieldRows[1].querySelector('label').click()")
                waitJs("!$cityVisible.checked && !$cityVisible.disabled")
                js("window.eidosLeave('back')")
                waitJs("!$fieldScroll")
                touchCanvas(20f, 20f, target=manage)
                waitJs("$nameAt==='城市' && !$cityVisible.checked")
                capture("fields-reordered.png")
                js("$fieldScroll.scrollTop=$fieldScroll.scrollHeight")
                waitJs("$fieldScroll.scrollTop>100 && document.querySelector('$tools button').getBoundingClientRect().top>=$fieldScroll.getBoundingClientRect().top-1")
                touchCanvas(21f, 21f, target="$tools button")
                val search = "document.querySelector('$tools input')"
                waitJs("document.activeElement===$search && $fieldScroll.scrollTop===0")
                waitForKeyboardViewport()
                capture("fields-search.png")
                js("(()=>{const input=$search;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'城市');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitJs("$fieldRows.length===1 && $fieldRows[0].querySelector('button').disabled && !$fieldRows[0].querySelector('input').checked")
                capture("fields-city.png")
                touchCanvas(21f, 21f, target="$tools button")
                waitJs("$nameAt==='城市' && innerHeight>670")
                js("window.eidosLeave('back')")
                waitJs("!$fieldScroll")
                return
            }
            val filter = ".mobile-query-summary button:first-child"
            val sort = ".mobile-query-summary button:last-of-type"
            waitJs("document.querySelector('.mobile-query-summary')?.textContent.includes('4 / 6')===true")
            if (column) {
                touchCanvas(20f,22f,target=".mobile-view-switcher")
                waitJs("!!document.querySelector('[data-presentation=grid]')")
                js("document.querySelector('[data-presentation=grid]').click()")
                waitJs("document.querySelector('canvas')?.textContent.includes('先锋书店')===true && !document.querySelector('.mobile-view-picker')")
                capture("query-grid-group.png")
                touchCanvas(158f,22f)
                waitJs("document.querySelector('.mobile-column-header h2')?.textContent==='状态'")
                capture("query-column.png")
                touchCanvas(20f,22f,target="[data-field-filter-trigger]")
                val choice = ".mobile-column-condition .mobile-filter-options button"
                waitJs("!!document.querySelector('$choice')")
                js("Array.from(document.querySelectorAll('$choice')).find(b=>b.textContent==='想去').click()")
                waitJs("document.querySelector('.mobile-column-condition .mobile-query-count')?.textContent==='2 条匹配'")
                assertEquals("true",js("document.querySelector('.mobile-query-summary').textContent.includes('4 / 6')"))
                capture("query-column-rule.png")
                js("document.querySelector('.mobile-query-header > button:first-child').click()")
                waitJs("!!document.querySelector('[data-field-filter-trigger]') && !document.querySelector('.mobile-column-condition')")
                assertEquals("true",js("document.querySelector('.mobile-query-summary').textContent.includes('4 / 6')"))
                touchCanvas(20f,22f,target="[data-field-filter-trigger]")
                waitJs("!!document.querySelector('$choice')")
                js("Array.from(document.querySelectorAll('$choice')).find(b=>b.textContent==='想去').click()")
                waitJs("document.querySelector('.mobile-column-condition .mobile-query-count')?.textContent==='2 条匹配'")
                touchCanvas(50f,22f,target=".mobile-column-condition .mobile-query-done")
                waitJs("document.querySelector('.mobile-query-summary')?.textContent.includes('2 / 6')===true && !document.querySelector('.mobile-column-condition')")
                waitJs("document.querySelector('.mobile-query-summary button:last-of-type')?.textContent.includes('3')===true")
                touchCanvas(22f,22f,target=filter)
                waitJs("document.querySelectorAll('.mobile-condition').length===2")
                capture("query-column-group.png")
                return
            }
            assertEquals("4",js("document.querySelectorAll('.mobile-row-title').length"))
            compose.waitUntil(10000) { compose.onAllNodesWithText("6 条").fetchSemanticsNodes().isNotEmpty() }
            waitJs("Array.from(document.images).every(i=>i.complete)")
            if (failure) {
                touchCanvas(22f,22f,target=sort)
                val rows = "[data-eidos-file-sortable-sort]"
                waitJs("document.querySelectorAll('$rows').length===3")
                // Reject just the next view mutation in this test WebView. Retry uses the real bridge.
                fun failOnce() {
                    js("""(()=>{const bridge=window.EidosAndroid;window.EidosAndroid={postMessage(raw){
                        const m=JSON.parse(raw);
                        if(m.method==='runtime' && m.params.method==='mutateView'){
                          window.EidosAndroid=bridge;
                          queueMicrotask(()=>window.eidosReply(m.id,{ok:false,error:'Test view save failed'}))
                        }else bridge.postMessage(raw)
                    }}})()""")
                }
                fun moveTitleFirst() {
                    swipeWeb("const rows=document.querySelectorAll('$rows');const r=rows[2].querySelector('button').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,distance:r.top-rows[0].querySelector('button').getBoundingClientRect().top,width:innerWidth}")
                }
                failOnce()
                moveTitleFirst()
                waitJs("!!document.querySelector('.mobile-sort-error') && document.querySelector('$rows').textContent.includes('书店名称')")
                capture("query-sort-error.png")
                js("document.querySelector('.mobile-sort-error button').click()")
                waitJs("!document.querySelector('.mobile-sort-error') && document.querySelector('$rows').textContent.includes('评分')")
                failOnce()
                moveTitleFirst()
                waitJs("!!document.querySelector('.mobile-sort-error')")
                touchCanvas(44f,22f,target=".mobile-query-done")
                waitJs("!document.querySelector('.mobile-query-done')")
                touchCanvas(22f,22f,target=sort)
                waitJs("document.querySelector('$rows')?.textContent.includes('书店名称')===true")
                return
            }
            capture("query-results.png")
            touchCanvas(20f,22f,target=".mobile-view-switcher")
            waitJs("!!document.querySelector('[data-presentation=grid]')")
            js("document.querySelector('[data-presentation=grid]').click()")
            waitJs("document.querySelector('canvas')?.textContent.includes('先锋书店')===true && !document.querySelector('.mobile-view-picker')")
            capture("query-grid.png")
            touchCanvas(20f,22f,target=".mobile-view-switcher")
            waitJs("!!document.querySelector('[data-presentation=list]')")
            js("document.querySelector('[data-presentation=list]').click()")
            waitJs("document.querySelectorAll('.mobile-row-title').length===4 && !document.querySelector('.mobile-view-picker')")
            touchCanvas(22f,22f,target=filter)
            waitJs("document.querySelectorAll('.mobile-condition').length===3")
            capture("query-filter.png")
            fun draftField(label: String) {
                waitJs("!!document.querySelector('.mobile-condition-add button')")
                js("document.querySelector('.mobile-condition-add button').click()")
                val choice = "Array.from(document.querySelectorAll('.mobile-condition-page [cmdk-item]')).find(b=>b.querySelector('span')?.textContent==='$label')"
                waitJs("!!$choice")
                js("$choice.click()")
                waitJs("!!document.querySelector('.mobile-condition-page .eidos-filter-rule')")
            }
            fun cancelDraft() {
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('.mobile-condition-page') && document.querySelectorAll('.mobile-condition').length===3")
            }
            fun operator(label: String) {
                val button = ".mobile-condition-page .eidos-filter-rule > [role=combobox]:not([data-eidos-file-filter-field])"
                waitJs("!!document.querySelector('$button')")
                waitJs("document.querySelector('$button')?.getAttribute('aria-expanded')==='false' && !document.querySelector('[role=listbox]')")
                // Let the field picker finish returning focus before opening the next menu.
                compose.waitForIdle()
                android.os.SystemClock.sleep(350)
                js("document.querySelector('$button').click()")
                val option = "Array.from(document.querySelectorAll('[role=option]')).find(b=>b.textContent==='$label')"
                waitJs("!!$option")
                waitJs("$option.getBoundingClientRect().height > 0")
                js("$option.click()")
                waitJs("document.querySelector('$button')?.textContent==='$label'")
            }
            js("document.querySelector('.mobile-condition-add button').click()")
            val fieldPicker = ".mobile-condition-page .mobile-query-field-picker"
            val searchInput = "$fieldPicker [cmdk-input]"
            val fieldList = "document.querySelector('$fieldPicker [cmdk-list]')"
            waitJs("document.querySelector('$fieldPicker [cmdk-group-heading]')?.textContent==='数据字段'")
            waitJs("document.activeElement!==document.querySelector('$searchInput')")
            capture("filterpick.png")
            touchCanvas(32f, 20f, target=searchInput)
            waitForKeyboardViewport()
            js("(()=>{const input=document.querySelector('$searchInput');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'评分');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
            waitJs("document.querySelectorAll('$fieldPicker [cmdk-item]').length===1 && document.querySelector('$fieldPicker [cmdk-item]').textContent.includes('评分')")
            waitJs("$fieldList.getBoundingClientRect().bottom<=innerHeight+1")
            waitJs("getComputedStyle(document.querySelector('$searchInput')).outlineStyle==='none' && getComputedStyle(document.querySelector('$fieldPicker [cmdk-input-wrapper]')).outlineStyle==='solid'")
            capture("filterpick-search.png")
            touchCanvas(22f, 22f, target="$fieldPicker button[aria-label=清除搜索]")
            waitJs("document.activeElement===document.querySelector('$searchInput') && !document.activeElement.value && $fieldList.scrollHeight>$fieldList.clientHeight")
            val searchTop = js("document.querySelector('$searchInput').getBoundingClientRect().top")
            js("$fieldList.scrollTop=$fieldList.scrollHeight")
            waitJs("(()=>{const r=Array.from(document.querySelectorAll('$fieldPicker [cmdk-item]')).at(-1).getBoundingClientRect();return r.bottom<=innerHeight && r.top>$searchTop && $fieldList.scrollTop>0})()")
            waitJs("document.querySelector('$searchInput').getBoundingClientRect().top===$searchTop")
            capture("filterpick-tail.png")
            js("document.querySelector('$searchInput').blur()")
            waitJs("innerHeight>670")
            cancelDraft()
            draftField("状态")
            val planned = "Array.from(document.querySelectorAll('.mobile-filter-options button')).find(b=>b.textContent==='想去')"
            waitJs("!!$planned")
            js("$planned.click()")
            waitJs("$planned.getAttribute('aria-pressed')==='true' && document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='2 条匹配'")
            capture("filterselect.png")
            cancelDraft()
            draftField("标签")
            operator("包含全部项")
            waitJs("document.querySelectorAll('.mobile-filter-multiple button').length===6")
            for (i in listOf(1,2)) js("document.querySelectorAll('.mobile-filter-multiple button')[$i].click()")
            waitJs("document.querySelectorAll('.mobile-filter-multiple button[aria-pressed=true]').length===2")
            waitJs("document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='0 条匹配'")
            capture("query-multi.png")
            cancelDraft()
            draftField("评分")
            operator("大于或等于")
            waitJs("document.querySelector('.mobile-condition-page .mobile-query-done')?.disabled===true")
            capture("query-incomplete.png")
            cancelDraft()
            draftField("已预约")
            val unchecked = "Array.from(document.querySelectorAll('.mobile-filter-options button')).find(b=>b.textContent==='未勾选或为空')"
            waitJs("document.querySelectorAll('.mobile-filter-options button').length===6 && !!$unchecked")
            js("$unchecked.click()")
            waitJs("$unchecked.getAttribute('aria-pressed')==='true' && document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='2 条匹配'")
            waitJs("window.innerHeight<680 || document.querySelector('.mobile-filter-options button:last-child').getBoundingClientRect().bottom <= document.querySelector('.mobile-condition-page .mobile-query-done').getBoundingClientRect().top")
            capture("query-checkbox.png")
            cancelDraft()
            draftField("创建时间")
            operator("晚于")
            val dateInput = ".mobile-condition-page input[type=datetime-local]"
            waitJs("!!document.querySelector('$dateInput')")
            js("(()=>{const input=document.querySelector('$dateInput');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'${today.minusDays(1)}T09:00');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
            waitJs("document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='4 条匹配' && document.querySelector('.mobile-condition-page .mobile-query-done')?.disabled===false")
            capture("query-timestamp.png")
            cancelDraft()
            js("document.querySelectorAll('.mobile-condition')[2].querySelector('button').click()")
            waitJs("!!document.querySelector('.mobile-date-preview')")
            capture("query-window.png")
            operator("介于")
            val dates = "document.querySelectorAll('.mobile-condition-page input[type=date]')"
            waitJs("$dates.length===2")
            fun enterDate(index: Int, day: java.time.LocalDate) {
                js("(()=>{const input=$dates[$index];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$day');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitJs("$dates[$index].value==='$day'")
            }
            val start = today.minusDays(1)
            val end = today.plusDays(6)
            enterDate(0, start)
            enterDate(1, end)
            val count = "document.querySelector('.mobile-condition-page .mobile-query-count')"
            val rangeLabel = "document.querySelectorAll('.mobile-condition-page .mobile-local-time > span')"
            waitJs("$rangeLabel.length===2 && $rangeLabel[0].textContent==='${start.toString().replace('-', '/')}' && $rangeLabel[1].textContent==='${end.toString().replace('-', '/')}'")
            waitJs("$count.textContent==='4 条匹配' && getComputedStyle($count).visibility==='visible'")
            capture("filterrange.png")
            enterDate(1, start.minusDays(1))
            val applyDate = "document.querySelector('.mobile-condition-page .mobile-query-done')"
            waitJs("!!document.querySelector('.mobile-condition-page .eidos-date-filter-error') && $count.textContent==='' && $applyDate.disabled")
            capture("filterrange-error.png")
            js("document.querySelector('.mobile-condition-page .mobile-query-done').click()")
            waitJs("$dates.length===2 && !$dates[1].validity.valid")
            enterDate(1, end)
            waitJs("$dates[1].validity.valid && $count.textContent==='4 条匹配' && !$applyDate.disabled")
            cancelDraft()
            js("document.querySelectorAll('.mobile-condition')[2].querySelector('button').click()")
            waitJs("!!document.querySelector('.mobile-date-preview')")
            operator("自然周期")
            waitJs("!document.querySelector('.mobile-period-stepper')")
            js("document.querySelector('.mobile-relative-date [role=group]:last-child button:nth-child(2)').click()")
            waitJs("document.querySelector('.mobile-relative-date [role=group]:last-child button:nth-child(2)').getAttribute('aria-pressed')==='true'")
            js("document.querySelector('.mobile-relative-date [role=group] button:last-child').click()")
            waitJs("document.querySelector('.mobile-relative-date [role=group] button:last-child').getAttribute('aria-pressed')==='true' && !document.querySelector('.mobile-period-stepper')")
            val monday = today.with(java.time.temporal.TemporalAdjusters.next(java.time.DayOfWeek.MONDAY))
            waitJs("document.querySelector('.mobile-date-preview')?.textContent.includes('$monday')===true")
            waitJs("document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='0 条匹配'")
            capture("query-natural.png")
            js("document.querySelector('.mobile-relative-date [role=group] button:nth-child(2)').click()")
            js("document.querySelector('.mobile-condition-page .mobile-query-done').click()")
            waitJs("!document.querySelector('.mobile-date-preview') && document.querySelector('.mobile-conditions')?.textContent.includes('本周')===true && document.querySelector('.mobile-query-count')?.textContent.includes('4')===true")
            capture("query-week.png")
            js("document.querySelectorAll('.mobile-condition')[1].querySelector('button').click()")
            waitJs("document.querySelectorAll('.mobile-condition-page .mobile-condition').length===2")
            val activeGroup = "[data-mobile-page]:not([hidden]) .mobile-condition-page"
            val draftCount = "document.querySelector('$activeGroup .mobile-query-count')?.textContent"
            val trail = "Array.from(document.querySelectorAll('$activeGroup .mobile-condition-path span')).map(s=>s.textContent).join('/')"
            waitJs("$trail==='全部条件/组 2' && $draftCount==='4 条匹配'")
            capture("filtergroup.png")
            js("document.querySelector('$activeGroup .mobile-query-match button').click()")
            waitJs("$draftCount==='1 条匹配'")
            js("document.querySelector('$activeGroup .mobile-condition-add button:last-child').click()")
            waitJs("$trail==='全部条件/组 2/组 3'")
            js("document.querySelector('$activeGroup .mobile-condition-add button').click()")
            val booked = "Array.from(document.querySelectorAll('$activeGroup [cmdk-item]')).find(b=>b.querySelector('span')?.textContent==='已预约')"
            waitJs("!!$booked")
            js("$booked.click()")
            val checked = "Array.from(document.querySelectorAll('$activeGroup .mobile-filter-options button')).find(b=>b.textContent==='已勾选')"
            waitJs("!!$checked")
            js("$checked.click()")
            waitJs("$draftCount==='0 条匹配'")
            js("document.querySelector('$activeGroup .mobile-query-done').click()")
            waitJs("$trail==='全部条件/组 2/组 3' && $draftCount==='0 条匹配'")
            waitJs("document.querySelector('$activeGroup .mobile-condition-add button').getBoundingClientRect().bottom <= document.querySelector('$activeGroup .mobile-query-done').getBoundingClientRect().top")
            capture("filtergroup-nested.png")
            js("window.eidosLeave('back')")
            waitJs("$trail==='全部条件/组 2' && $draftCount==='1 条匹配' && document.querySelectorAll('$activeGroup .mobile-condition').length===2")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('.mobile-condition-page') && !!document.querySelector('.mobile-condition')")
            js("document.querySelector('.mobile-query-done').click()")
            waitJs("!document.querySelector('.mobile-query-done')")
            touchCanvas(22f,22f,target=sort)
            waitJs("!!document.querySelector('.mobile-add-sort')")
            capture("query-sort.png")
            js("document.querySelector('.mobile-add-sort button').click()")
            val picker = ".mobile-sort-picker"
            waitJs("document.querySelectorAll('$picker [cmdk-item][aria-disabled=true]').length===3")
            waitJs("document.querySelector('$picker')?.textContent.includes('已使用')===true")
            capture("query-sort-picker.png")
            js("document.querySelector('$picker [cmdk-item][aria-disabled=true]').click()")
            waitJs("!!document.querySelector('$picker')")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('$picker') && !!document.querySelector('.mobile-add-sort')")
            val sortRows = "[data-eidos-file-sortable-sort]"
            waitJs("document.querySelectorAll('$sortRows').length===3")
            swipeWeb("const rows=document.querySelectorAll('$sortRows');const r=rows[1].querySelector('button').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,distance:r.top-rows[0].querySelector('button').getBoundingClientRect().top,width:innerWidth}") {
                waitJs("!!document.querySelector('$sortRows[data-dragging=true]')")
                screenshot("query-dragging.png")
            }
            waitJs("document.querySelector('$sortRows')?.textContent.includes('走访日期')===true")
            capture("query-date-first.png")
            js("document.querySelector('.mobile-query-header div button').click()")
            waitJs("document.querySelectorAll('.mobile-query-summary button').length===1")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('.mobile-query-done')")
            js("document.querySelector('$filter').click()")
            waitJs("document.querySelectorAll('.mobile-condition').length===3")
            js("document.querySelector('.mobile-query-header div button').click()")
            waitJs("!document.querySelector('.mobile-query-summary') && document.querySelectorAll('.mobile-row-title').length===6")
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            assets.deleteRecursively()
            root.deleteRecursively()
        }
    }

    private fun withFieldRecord(check: (SpaceRepository, String, String) -> Unit) {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "focused-record-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val database = File(root, path).path
        val assets = File(app.cacheDir, "test-share/$id").apply { mkdirs() }
        val model = EidosModel(app, repository)
        fun schema(change: String) {
            val revision = NativeRuntime.call(database, "web:getSnapshot").getString("revision")
            val plan = NativeRuntime.call(
                database, "web:preflightSchema",
                org.json.JSONObject().put("expectedRevision", revision).put("change", org.json.JSONObject(change)),
            )
            NativeRuntime.call(
                database, "web:mutateSchema",
                org.json.JSONObject().put("expectedRevision", revision)
                    .put("planToken", plan.getString("planToken")).put("actionsHash", plan.getString("actionsHash")),
            )
        }
        try {
            NativeRuntime.call(database, "create", org.json.JSONObject(
                """{"title":"独立书店","fields":[
                  {"clientKey":"title","name":"书店","kind":"text","position":"0"},
                  {"clientKey":"count","name":"藏书数量","kind":"integer","position":"3"},
                  {"clientKey":"notes","name":"走访笔记","kind":"text","position":"6"},
                  {"clientKey":"progress","name":"阅读进度","kind":"number","position":"7","settings":{"format":"percent","showAs":"bar","divideBy":1,"color":"blue"}},
                  {"clientKey":"reserved","name":"已预约","kind":"checkbox","position":"8","nullable":true},
                  {"clientKey":"status","name":"状态","kind":"select","position":"9","settings":{"options":[{"name":"想去","color":"orange"}]}},
                  {"clientKey":"tags","name":"标签","kind":"multi-select","position":"10","settings":{"options":[{"name":"独立出版","color":"orange"},{"name":"建筑","color":"green"}]}},
                  {"clientKey":"stars","name":"推荐星级","kind":"integer","position":"11","settings":{"display":{"kind":"rating","max":5}}},
                  {"clientKey":"date","name":"走访日期","kind":"date","position":"12"},
                  {"clientKey":"instant","name":"预约时间","kind":"datetime","position":"13"},
                  {"clientKey":"url","name":"官方网站","kind":"url","position":"14"},
                  {"clientKey":"photo","name":"店内照片","kind":"file","position":"15"}]}"""
            ))
            val books = runBlocking { repository.loadEidos(path) }.table!!
            schema("""{"kind":"create-table","clientKey":"routes","name":"路线","position":"1","labelFieldClientKey":"name","fields":[
              {"clientKey":"name","kind":"text","name":"路线名称","position":"0"},
              {"clientKey":"length","kind":"number","name":"里程（公里）","position":"1"}]}""")
            val routes = runBlocking { repository.loadEidos(path) }.tables.first { it.name == "路线" }
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"links","name":"关联路线","kind":"relation","position":"1",
              "definition":{"direction":"forward","targetTableId":"${routes.id}","cardinality":"many","onDelete":"preserve"}}}""")
            val names = listOf("南京散步路线", "广州路慢行", "五台山周末", "书店巡礼")
            val ids = runBlocking {
                for ((index, name) in names.withIndex()) {
                    val page = repository.loadEidos(path, routes.id)
                    val distance = page.fields.first { it.name == "里程（公里）" }.id
                    repository.mutate(page, null, mapOf(routes.labelFieldId to name, distance to listOf(3.2,1.6,2.5,4.1)[index]))
                }
                val rows = repository.loadEidos(path, routes.id).rows
                names.map { name -> rows.first { it.values[routes.labelFieldId] == name }.id }
            }
            val page = runBlocking { repository.loadEidos(path, books.id) }
            val links = page.fields.first { it.name == "关联路线" }.id
            val count = page.fields.first { it.name == "藏书数量" }.id
            val distance = runBlocking { repository.loadEidos(path, routes.id) }.fields.first { it.name == "里程（公里）" }.id
            fun key(name: String) = page.fields.first { it.name == name }.id
            val picture = File(assets, "书店门面.png")
            val sample = File(app.cacheDir, "focus-review.png")
            if (sample.isFile) sample.copyTo(picture) else {
                val bitmap = android.graphics.Bitmap.createBitmap(320, 154, android.graphics.Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(android.graphics.Color.rgb(0, 110, 120))
                picture.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
                bitmap.recycle()
            }
            val document = File(assets, "选书清单.pdf").apply { writeText("%PDF-1.4") }
            val sources = listOf(picture, document).map {
                androidx.core.content.FileProvider.getUriForFile(app, "${app.packageName}.testshare", it)
            }
            runBlocking {
                repository.mutateWithAttachments(page, null, mapOf(
                    books.labelFieldId to "先锋书店", links to ids.take(2),
                    count to "12860",
                    key("走访笔记") to "在窗边读完一本诗集。\n二楼有一整排独立杂志。",
                    key("阅读进度") to 0.68, key("已预约") to false,
                    key("状态") to "想去", key("标签") to listOf("独立出版", "建筑"),
                    key("推荐星级") to "4", key("走访日期") to "2026-12-18",
                    key("预约时间") to "2026-12-18T06:30:00.000Z", key("官方网站") to "https://example.org/books",
                ), key("店内照片"), sources)
            }
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"weighted","name":"加权得分","kind":"formula","position":"4","definition":{"sourceText":"\"阅读进度\" * 100","resultType":"number"}}}""")
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"total","name":"路线总里程","kind":"lookup","position":"5","definition":{"relationFieldId":"$links","targetFieldId":"$distance","aggregate":"sum","distinctValues":false}}}""")
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            js("document.querySelector('.mobile-row-title').click()")
            waitJs("!!document.querySelector('[data-mobile-record=true]:not([aria-busy=true]) .eidos-mobile-record-disclosure')")
            js("document.querySelector('.eidos-mobile-record-disclosure[aria-expanded=false]')?.click()")
            waitJs("!!document.querySelector('.eidos-mobile-record-disclosure[aria-expanded=true]')")
            js("document.querySelector('[data-eidos-file-record-hidden-properties-toggle][aria-expanded=false]')?.click()")
            waitJs("!!document.querySelector('button[data-focus-field=text]')")
            check(repository, path, books.id)
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            assets.deleteRecursively()
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileDerivedFieldPropertiesAndSources() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "derived-fields-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val database = File(root, path).path
        val model = EidosModel(app, repository)
        fun schema(change: String) {
            val revision = NativeRuntime.call(database, "web:getSnapshot").getString("revision")
            val plan = NativeRuntime.call(
                database, "web:preflightSchema",
                org.json.JSONObject().put("expectedRevision", revision).put("change", org.json.JSONObject(change)),
            )
            NativeRuntime.call(
                database, "web:mutateSchema",
                org.json.JSONObject().put("expectedRevision", revision)
                    .put("planToken", plan.getString("planToken")).put("actionsHash", plan.getString("actionsHash")),
            )
        }
        try {
            NativeRuntime.call(database, "create", org.json.JSONObject(
                """{"title":"独立书店","fields":[
                  {"clientKey":"title","name":"书店","kind":"text","position":"0"},
                  {"clientKey":"rating","name":"评分","kind":"number","position":"2"},
                  {"clientKey":"count","name":"藏书数量","kind":"integer","position":"3"}]}"""
            ))
            val books = runBlocking { repository.loadEidos(path) }.table!!
            schema("""{"kind":"create-table","clientKey":"routes","name":"路线","position":"1","labelFieldClientKey":"name","fields":[
              {"clientKey":"name","kind":"text","name":"路线名称","position":"0"},
              {"clientKey":"length","kind":"number","name":"里程（公里）","position":"1"}]}""")
            val routes = runBlocking { repository.loadEidos(path) }.tables.first { it.name == "路线" }
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"links","name":"关联路线","kind":"relation","position":"1",
              "definition":{"direction":"forward","targetTableId":"${routes.id}","cardinality":"many","onDelete":"preserve"}}}""")
            val names = listOf("南京散步路线", "广州路慢行", "五台山周末", "书店巡礼")
            val ids = runBlocking {
                for ((index, name) in names.withIndex()) {
                    val page = repository.loadEidos(path, routes.id)
                    val distance = page.fields.first { it.name == "里程（公里）" }.id
                    repository.mutate(page, null, mapOf(routes.labelFieldId to name, distance to listOf(3.2,1.6,2.5,4.1)[index]))
                }
                val rows = repository.loadEidos(path, routes.id).rows
                names.map { name -> rows.first { it.values[routes.labelFieldId] == name }.id }
            }
            val page = runBlocking { repository.loadEidos(path, books.id) }
            val links = page.fields.first { it.name == "关联路线" }.id
            val rating = page.fields.first { it.name == "评分" }.id
            val count = page.fields.first { it.name == "藏书数量" }.id
            val distance = runBlocking { repository.loadEidos(path, routes.id) }.fields.first { it.name == "里程（公里）" }.id
            runBlocking {
                repository.mutate(page, null, mapOf(
                    books.labelFieldId to "先锋书店", links to ids.take(2),
                    rating to 4.9, count to "12860",
                ))
            }
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"weighted","name":"加权得分","kind":"formula","position":"4","definition":{"sourceText":"\"评分\" * 20","resultType":"number"}}}""")
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"total","name":"路线总里程","kind":"lookup","position":"5","definition":{"relationFieldId":"$links","targetFieldId":"$distance","aggregate":"sum","distinctValues":false}}}""")
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            js("document.querySelector('.mobile-row-title').click()")
            waitJs("!!document.querySelector('[data-mobile-record=true]')")
            js("document.querySelector('.eidos-mobile-record-disclosure')?.click()")
            for ((kind, label) in listOf("formula" to "加权得分", "lookup" to "路线总里程")) {
                val button = "[data-mobile-record=true] button[aria-label=$label]"
                waitJs("!!document.querySelector('$button')")
                js("document.querySelector('$button').click()")
                val expected = if (kind == "formula") 1 else 2
                waitJs("document.querySelectorAll('.mobile-derived-input').length===$expected")
                captureFieldPage(kind)
                if (kind == "lookup") {
                    js("document.querySelector('button.mobile-derived-input').click()")
                    waitJs("document.querySelector('.mobile-relation-preview')?.textContent.includes('3.2')===true")
                    screenshot("lookup-source.png")
                    js("window.eidosLeave('back')")
                    waitJs("!document.querySelector('.mobile-relation-preview') && !!document.querySelector('[data-system-detail]')")
                }
                js("document.querySelector('[data-system-detail] .mobile-cell-confirm').click()")
                waitJs("!!document.querySelector('.mobile-property-page .mobile-property-preview')")
                if (kind == "formula") {
                    waitJs("document.querySelector('[data-eidos-file-formula-status=valid] div')?.textContent==='98'")
                    waitJs("(() => {const keys=document.querySelector('.mobile-formula-keys');return keys?.children.length===5 && keys.scrollWidth<=keys.clientWidth})()")
                } else {
                    waitJs("(() => {const el=document.querySelector('.mobile-lookup-calculation');return el?.querySelector('span').textContent==='求和' && getComputedStyle(el).opacity==='1' && !el.querySelector('select').disabled})()")
                }
                screenshot("property-$kind.png")
                if (kind == "formula") {
                    fun expression(text: String) = js("(()=>{const input=document.querySelector('.mobile-inline-formula textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'$text');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
                    expression("\"评分\" *")
                    waitJs("!!document.querySelector('[data-eidos-file-formula-status=error]') && document.querySelector('.mobile-property-page .mobile-cell-confirm').disabled")
                    waitJs("document.querySelector('.mobile-formula-warning')?.getBoundingClientRect().height >= 36")
                    captureFieldPage("formula", "invalid")
                    expression("\"评分\" * 10")
                    waitJs("document.querySelector('[data-eidos-file-formula-status=valid] div')?.textContent==='49'")
                } else {
                    js("(()=>{const select=document.querySelector('.mobile-inline-lookup > label:last-child select');select.value='average';select.dispatchEvent(new Event('change',{bubbles:true}))})()")
                    waitJs("(() => {const el=document.querySelector('.mobile-lookup-calculation');return el.querySelector('span').textContent===el.querySelector('select').selectedOptions[0].textContent})()")
                    waitJs("document.querySelector('.mobile-property-hint')?.textContent.includes('保存后')===true")
                }
                js("document.querySelector('.mobile-property-page .mobile-cell-confirm').click()")
                waitJs("!document.querySelector('.mobile-property-page')")
                val result = if (kind == "formula") "49" else "2.4"
                waitJs("document.querySelector('[data-system-detail] .mobile-property-preview div')?.textContent.startsWith('$result')===true")
                waitJs("!!document.querySelector('button.mobile-derived-input')")
                if (kind == "formula") {
                    js("document.querySelector('button.mobile-derived-input').click()")
                    waitJs("!!document.querySelector('[data-cell-kind=number] input')")
                } else {
                    js("document.querySelector('[data-system-detail] .mobile-system-copy').click()")
                    waitJs("!!document.querySelector('.mobile-relation')")
                }
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-choice-page]')")
            }
            val saved = runBlocking { repository.loadEidos(path, books.id) }
            for ((name, value) in listOf("加权得分" to 49.0, "路线总里程" to 2.4)) {
                val key = saved.fields.first { it.name == name }.id
                assertEquals(value, saved.rows.single().values[key].toString().toDouble(), 0.00001)
            }
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun relationPickerRetainsDraftAcrossSearchAndPreview() = exerciseRelationPicker(single = false)

    @Test
    fun singleRelationAppliesOneSelectionAndCloses() = exerciseRelationPicker(single = true)

    @Test
    fun relationFilterKeepsSelectionWhenSearching() = exerciseRelationPicker(single = false, filtering = true)

    private fun exerciseRelationPicker(single: Boolean, filtering:Boolean=false) {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "record-links-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val database = File(root, path).path
        val model = EidosModel(app, repository)
        fun schema(change: String) {
            val revision = NativeRuntime.call(database, "web:getSnapshot").getString("revision")
            val plan = NativeRuntime.call(
                database, "web:preflightSchema",
                org.json.JSONObject().put("expectedRevision", revision).put("change", org.json.JSONObject(change)),
            )
            NativeRuntime.call(
                database, "web:mutateSchema",
                org.json.JSONObject().put("expectedRevision", revision)
                    .put("planToken", plan.getString("planToken")).put("actionsHash", plan.getString("actionsHash")),
            )
        }
        try {
            NativeRuntime.call(database, "create", org.json.JSONObject(
                """{"title":"独立书店","fields":[
                  {"clientKey":"title","name":"书店","kind":"text","position":"0"},
                  {"clientKey":"date","name":"走访日期","kind":"date","position":"2"},
                  {"clientKey":"datetime","name":"预约时间","kind":"datetime","position":"3"}]}"""
            ))
            val books = runBlocking { repository.loadEidos(path) }.table!!
            schema("""{"kind":"rename-table","name":"独立书店","tableId":"${books.id}"}""")
            if (single || filtering) {
                schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"cover","name":"封面","kind":"file","position":"4"}}""")
            }
            schema("""{"kind":"create-table","clientKey":"routes","name":"路线","position":"1","labelFieldClientKey":"name","fields":[
              {"clientKey":"name","kind":"text","name":"路线名称","position":"0"},
              {"clientKey":"length","kind":"number","name":"里程（公里）","position":"1"}]}""")
            val routes = runBlocking { repository.loadEidos(path) }.tables.first { it.name == "路线" }
            schema("""{"kind":"create-field","tableId":"${books.id}","field":{"clientKey":"links","name":"关联路线","kind":"relation","position":"1",
              "definition":{"direction":"forward","targetTableId":"${routes.id}","cardinality":"${if (single) "one" else "many"}","onDelete":"preserve"}}}""")
            val names = if (filtering) listOf("城市漫游","南京散步路线","上海街区散步","杭州运河","广州路慢行","五台山周末") else if (single) listOf("城市漫游","读书笔记","设计参考","生活清单") else listOf("南京散步路线", "广州路慢行", "五台山周末", "书店巡礼")
            val ids = runBlocking {
                for ((index, name) in names.withIndex()) {
                    val page = repository.loadEidos(path, routes.id)
                    val distance = page.fields.first { it.name == "里程（公里）" }.id
                    repository.mutate(page, null, mapOf(routes.labelFieldId to name, distance to listOf(3.2,1.6,2.5,4.1,3.7,5.0)[index]))
                }
                val rows = repository.loadEidos(path, routes.id).rows
                names.map { name -> rows.first { it.values[routes.labelFieldId] == name }.id }
            }
            val page = runBlocking { repository.loadEidos(path, books.id) }
            val links = page.fields.first { it.name == "关联路线" }.id
            val date = page.fields.first { it.name == "走访日期" }.id
            val datetime = page.fields.first { it.name == "预约时间" }.id
            runBlocking {
                val values = mapOf(
                    books.labelFieldId to "先锋书店", links to ids.take(if (single) 1 else 2),
                    date to "2026-12-18", datetime to "2026-12-18T06:30:00.000Z",
                )
                val sample = File(app.cacheDir, "query-art-0.png")
                if (single && sample.isFile) {
                    val copy = sample.copyTo(File(app.cacheDir, "test-share/$id.png"))
                    try {
                        val uri = androidx.core.content.FileProvider.getUriForFile(app,"${app.packageName}.testshare",copy)
                        repository.mutateWithAttachments(page,null,values,page.fields.first { it.name == "封面" }.id,listOf(uri))
                    } finally {
                        copy.delete()
                    }
                } else repository.mutate(page, null, values)
                if(filtering) {
                    listOf("大隐书局","山外书店","万象书坊","方所书店","单向空间").forEachIndexed { i,name ->
                        repository.mutate(repository.loadEidos(path,books.id),null,mapOf(books.labelFieldId to name,links to listOf(ids[i+1])))
                    }
                }
            }
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            if (filtering) {
                touchCanvas(22f,22f,target="[data-eidos-file-query-filter-trigger]")
                val entry="Array.from(document.querySelectorAll('.mobile-initial-filter [cmdk-item]')).find(b=>b.textContent.includes('关联路线'))"
                waitJs("!!$entry")
                js("$entry.click()")
                val options=".mobile-relation-filter [role=option]"
                waitJs("document.querySelectorAll('$options').length===6")
                fun choose(name:String) {
                    js("Array.from(document.querySelectorAll('$options')).find(b=>b.textContent.includes('$name')).click()")
                }
                fun search(value:String) {
                    js("(()=>{const input=document.querySelector('.mobile-relation-filter input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                }
                choose("南京散步路线")
                search("上海")
                waitJs("document.querySelectorAll('$options').length===1 && document.querySelector('$options').textContent.includes('上海')")
                choose("上海街区散步")
                js("document.querySelector('.mobile-relation-search button').click()")
                waitJs("document.querySelectorAll('$options').length===6 && document.querySelectorAll('$options[aria-selected=true]').length===2")
                waitJs("document.querySelector('.mobile-condition-page .mobile-query-count')?.textContent==='3 条匹配'")
                waitJs("(()=>{const rows=document.querySelectorAll('$options');return rows[5].getBoundingClientRect().bottom<=document.querySelector('.mobile-condition-page .eidos-query-footer').getBoundingClientRect().top && document.querySelector('.mobile-condition-body').scrollTop===0})()")
                screenshot("query-relation.png")
                touchCanvas(46f,20f,target=".mobile-condition-page .mobile-query-done")
                waitJs("!document.querySelector('.mobile-condition-page') && document.querySelector('.mobile-query-summary')?.textContent.includes('3 / 6')===true")
                return
            }
            if (single) {
                val beforeTrial = runBlocking { repository.loadEidos(path, books.id) }.revision
                captureProperties("relation-single" to "关联路线")
                assertEquals(beforeTrial, runBlocking { repository.loadEidos(path, books.id) }.revision)
                js("document.querySelector('.mobile-row-title').click()")
                val selector = "[data-mobile-record=true] button[aria-label=关联路线]"
                waitJs("!!document.querySelector('$selector')")
                js("document.querySelector('$selector').click()")
                val options = "[data-quick-select] .mobile-link-row [role=option]"
                waitJs("document.querySelectorAll('$options').length===4")
                waitJs("document.querySelector('$options[aria-selected=true]')?.textContent.includes('城市漫游')===true")
                compose.waitForIdle()
                screenshot("single-relation.png")
                js("Array.from(document.querySelectorAll('$options')).find(b=>b.textContent.includes('生活清单')).click()")
                waitJs("!document.querySelector('.mobile-relation') && document.querySelector('$selector')?.textContent.includes('生活清单')===true")
                val saved = runBlocking { repository.loadEidos(path, books.id) }.rows.first().values[links].toString()
                assertTrue(saved, ids.first() !in saved && ids.last() in saved)
                return
            }
            val beforeTrial = runBlocking { repository.loadEidos(path, books.id) }.revision
            captureProperties("date" to "走访日期", "datetime" to "预约时间", "relation" to "关联路线")
            assertEquals(beforeTrial, runBlocking { repository.loadEidos(path, books.id) }.revision)
            js("document.querySelector('.mobile-row-title').click()")
            for ((kind, label) in listOf("date" to "走访日期", "datetime" to "预约时间")) {
                val edit = "[data-mobile-record=true] button[aria-label=查看$label]"
                waitJs("!!document.querySelector('$edit')")
                js("document.querySelector('$edit').click()")
                waitJs("!!document.querySelector('[data-record-focus] .mobile-focus-value')")
                js("document.querySelector('[data-record-focus] .mobile-focus-value').click()")
                waitJs("document.querySelector('[data-choice-page] .eidos-mobile-date-editor input')?.value === '2026/12/18'")
                captureFieldPage(kind)
                if (kind == "date") {
                    js("[...document.querySelectorAll('.mobile-date-calendar button[name=day]')].find(b=>b.textContent==='19').click()")
                    waitJs("document.querySelector('.eidos-mobile-date-editor input').value === '2026/12/19'")
                } else {
                    js("document.querySelector('.mobile-choice-actions button').click()")
                    waitJs("document.querySelector('.eidos-mobile-date-editor input').value === ''")
                }
                val action = if (kind == "date") "完成" else "取消"
                js("document.querySelector('[data-choice-page] button[aria-label=$action]').click()")
                waitJs("!!document.querySelector('[data-record-focus]')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-choice-page]')")
            }
            val dates = runBlocking { repository.loadEidos(path, books.id) }.rows.first().values
            assertEquals("2026-12-19", dates[date])
            assertTrue(dates[datetime].toString().startsWith("2026-12-18T06:30"))
            val trigger = "[data-mobile-record=true] button[aria-label=关联路线]"
            val picker = ".mobile-relation"
            val chips = "$picker .eidos-mobile-selected-options"
            fun openPicker() {
                waitJs("!!document.querySelector('$trigger')")
                js("document.querySelector('$trigger').click()")
                waitJs("document.querySelectorAll('$picker [role=option]').length === 4")
            }
            fun search(query: String) {
                js("(()=>{const input=document.querySelector('$picker input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$query');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitJs("document.querySelector('$picker input')?.getAttribute('aria-busy') === 'false' && document.querySelectorAll('$picker [role=option]').length === 1 && document.querySelector('$picker [role=option]').textContent.includes('$query')")
            }
            openPicker()
            waitJs("Array.from(document.querySelectorAll('$chips button span')).every(label=>label.scrollWidth<=label.clientWidth+1)")
            captureFieldPage("relation")
            search("五台山")
            js("document.querySelector('$picker [role=option]').click()")
            waitJs("document.querySelector('$chips').textContent.includes('五台山周末')")
            search("巡礼")
            waitJs("document.querySelector('$chips').textContent.includes('五台山周末')")
            captureFieldPage("relation-search")
            js("document.querySelector('.mobile-link-row button:last-child').click()")
            waitJs("document.querySelector('.mobile-relation-preview')?.textContent.includes('4.1') === true")
            screenshot("field-relation-preview.png")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('.mobile-relation-preview') && document.querySelector('$picker input')?.value === '巡礼'")
            js("document.querySelector('[data-choice-page] button[aria-label=取消]').click()")
            waitJs("!document.querySelector('$picker')")
            fun persisted() = runBlocking { repository.loadEidos(path, books.id) }.rows.first().values[links].toString()
            assertFalse(persisted().contains(ids[2]))
            openPicker()
            js("document.querySelector('$chips button').click()")
            waitJs("document.querySelectorAll('$chips button').length === 1")
            search("五台山")
            js("document.querySelector('$picker [role=option]').click()")
            waitJs("document.querySelectorAll('$chips button').length === 2")
            js("document.querySelector('[data-choice-page] button[aria-label=完成]').click()")
            waitJs("!document.querySelector('$picker')")
            val saved = persisted()
            assertTrue(saved, ids[0] !in saved && ids[1] in saved && ids[2] in saved)
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun recordScalarPagesShowFormattedDraftAndKeepKeyboardActionsVisible() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "record-scalar-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val model = EidosModel(app, repository)
        try {
            NativeRuntime.call(
                File(root, path).path,
                "create",
                org.json.JSONObject(
                    """{"title":"独立书店","fields":[
                      {"clientKey":"title","name":"书店","kind":"text","position":"0"},
                      {"clientKey":"notes","name":"走访笔记","kind":"text","position":"1"},
                      {"clientKey":"progress","name":"阅读进度","kind":"number","position":"2","settings":{"format":"percent","showAs":"bar","divideBy":1,"color":"blue"}},
                      {"clientKey":"books","name":"藏书数量","kind":"integer","position":"3"},
                      {"clientKey":"link","name":"官方网站","kind":"url","position":"4"}
                    ]}"""
                ),
            )
            val page = runBlocking { repository.loadEidos(path) }
            fun field(name: String) = page.fields.first { it.name == name }.id
            runBlocking {
                repository.mutate(page, null, mapOf(
                    page.table!!.labelFieldId to "先锋书店",
                    field("走访笔记") to "在窗边读完一本诗集。\n二楼有一整排独立杂志。",
                    field("阅读进度") to 0.68,
                    field("藏书数量") to "12860",
                    field("官方网站") to "https://example.org/books",
                ))
            }
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            captureProperties("text" to "走访笔记", "number" to "阅读进度", "integer" to "藏书数量", "url" to "官方网站")
            js("document.querySelector('.mobile-row-title').click()")
            val sheet = "[data-choice-page=true]"
            for ((kind, name) in listOf("number" to "阅读进度", "integer" to "藏书数量", "url" to "官方网站", "text" to "走访笔记")) {
                val trigger = "[data-mobile-record=true] button[aria-label=查看$name]"
                waitJs("!!document.querySelector('$trigger')")
                js("document.querySelector('$trigger').click()")
                waitJs("!!document.querySelector('[data-record-focus] .mobile-focus-value')")
                js("document.querySelector('[data-record-focus] .mobile-focus-value').click()")
                waitJs("!!document.querySelector('$sheet[data-cell-kind=$kind]')")
                if (kind == "text") {
                    waitJs("document.querySelector('$sheet textarea').getBoundingClientRect().height >= 204")
                }
                captureFieldPage(kind)
                when (kind) {
                    "number" -> waitJs("document.querySelector('$sheet output')?.textContent.includes('68%') === true")
                    "integer" -> {
                        fun enterInteger(value: String) = js("(()=>{const input=document.querySelector('$sheet input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
                        enterInteger("12.8")
                        waitJs("document.querySelector('$sheet input[aria-invalid=true]')?.value === '12.8'")
                        js("document.querySelector('$sheet .mobile-cell-confirm').click()")
                        waitJs("document.querySelector('$sheet .mobile-validation')?.getBoundingClientRect().height >= 36")
                        captureFieldPage("integer", "invalid")
                        enterInteger("12860")
                        waitJs("!document.querySelector('$sheet .mobile-validation')")
                        js("document.querySelector('.mobile-number-actions button:last-child').click()")
                        waitJs("document.querySelector('$sheet input').value === '12861'")
                    }
                    "text" -> {
                        touchCanvas(48f, 25f, target = "$sheet textarea")
                        waitJs("document.activeElement?.tagName === 'TEXTAREA'")
                        waitForKeyboardViewport()
                        waitJs("document.querySelector('$sheet .mobile-cell-confirm').getBoundingClientRect().bottom <= innerHeight + 1")
                        screenshot("field-text-keyboard.png")
                        js("document.querySelector('$sheet .mobile-choice-actions button').click()")
                        waitJs("document.querySelector('$sheet textarea').value === ''")
                    }
                }
                val action = if (kind == "integer") "完成" else "取消"
                js("document.querySelector('$sheet button[aria-label=$action]').click()")
                waitJs("!!document.querySelector('[data-record-focus]')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('$sheet')")
            }
            val saved = runBlocking { repository.loadEidos(path) }.rows.first().values
            assertEquals("12861", saved[field("藏书数量")].toString())
            assertTrue(saved[field("走访笔记")].toString().contains("二楼"))
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-mobile-record=true]')")
            val fieldsButton = "button[aria-label=管理字段]"
            compose.waitForIdle()
            waitJs("(()=>{const b=document.querySelector('$fieldsButton');if(!b||b.disabled)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+12,r.y+12))})()")
            touchCanvas(12f, 12f, target = fieldsButton)
            waitJs("!!document.querySelector('button[aria-label=编辑阅读进度属性]')")
            js("document.querySelector('button[aria-label=编辑阅读进度属性]').click()")
            fun previewConversion() {
                val type = ".mobile-property-page .eidos-field-property-select-trigger"
                waitJs("document.querySelector('$type')?.textContent.includes('数字')===true")
                touchCanvas(15f, 12f, target = type)
                val option = "[role=option][data-eidos-file-field-type=integer]"
                waitJs("!!document.querySelector('$option')")
                touchCanvas(15f, 12f, target = option)
                waitJs("document.querySelector('.mobile-conversion output')?.textContent.includes('68%')===true")
                waitJs("document.querySelector('.mobile-conversion section:last-of-type strong')?.textContent==='1'")
            }
            previewConversion()
            captureFieldPage("conversion", "review")
            js("document.querySelector('.mobile-conversion .mobile-choice-actions button').click()")
            waitJs("!document.querySelector('.mobile-conversion')")
            assertEquals("0.68", runBlocking { repository.loadEidos(path) }.rows.first().values[field("阅读进度")].toString())
            previewConversion()
            js("document.querySelector('.mobile-conversion .mobile-cell-confirm').click()")
            waitJs("!document.querySelector('.mobile-conversion')")
            assertEquals("1", runBlocking { repository.loadEidos(path) }.rows.first().values[field("阅读进度")].toString())
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileSystemFieldVisibilityAndDetails() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "system-fields-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val model = EidosModel(app, repository)
        try {
            NativeRuntime.call(File(root, path).path, "create", org.json.JSONObject(
                """{"title":"独立书店","fields":[{"clientKey":"title","name":"书店","kind":"text","position":"0"}]}"""
            ))
            val page = runBlocking { repository.loadEidos(path) }
            runBlocking { repository.mutate(page, null, mapOf(page.table!!.labelFieldId to "先锋书店")) }
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            js("document.querySelector('button[aria-label=管理字段]').click()")
            val fields = listOf("created-time" to "创建时间", "last-edited-time" to "最后编辑时间", "row-id" to "记录 ID")
            for ((kind, label) in fields) {
                val button = "button[aria-label=\"编辑${label}属性\"]"
                waitJs("!!document.querySelector('$button')")
                js("document.querySelector('$button').click()")
                waitJs("!!document.querySelector('[data-system-properties] .mobile-property-preview')")
                screenshot("property-$kind.png")
                js("document.querySelector('.mobile-system-switch[aria-checked=false]').click()")
                waitJs("!!document.querySelector('.mobile-system-switch[aria-checked=true]')")
                js("document.querySelector('.mobile-property-page .mobile-cell-confirm').click()")
                waitJs("!document.querySelector('.mobile-property-page')")
                js("document.querySelector('$button').click()")
                waitJs("!!document.querySelector('.mobile-system-switch[aria-checked=true]')")
                js("document.querySelector('.mobile-system-switch').click()")
                js("document.querySelector('.mobile-property-page .mobile-choice-actions button').click()")
                waitJs("!document.querySelector('.mobile-property-page')")
            }
            js("document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]').click()")
            waitJs("!document.querySelector('.eidos-mobile-fields-sheet')")
            js("document.querySelector('.mobile-row-title').click()")
            waitJs("!!document.querySelector('.eidos-mobile-record-disclosure')")
            js("document.querySelector('.eidos-mobile-record-disclosure').click()")
            fun openDetail(label: String) {
                val button = "[data-mobile-record=true] button[aria-label=\"$label\"]"
                waitJs("!!document.querySelector('$button')")
                js("document.querySelector('$button').click()")
                waitJs("!!document.querySelector('[data-system-detail] .mobile-system-copy:enabled')")
            }
            // Capture before copying so Android's clipboard overlay never covers the next screen.
            for ((kind, label) in fields) {
                openDetail(label)
                captureFieldPage(kind)
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-system-detail]')")
            }
            for ((_, label) in fields) {
                openDetail(label)
                val expected = org.json.JSONTokener(js("document.querySelector('[data-system-detail] code')?.textContent ?? document.querySelector('[data-system-detail] .mobile-property-preview div').textContent")).nextValue() as String
                touchCanvas(28f, 24f, target = ".mobile-system-copy")
                waitJs("document.querySelector('.mobile-system-copy')?.textContent==='已复制'")
                compose.runOnUiThread {
                    val clipboard = app.getSystemService(android.content.ClipboardManager::class.java)
                    assertEquals(expected, clipboard.primaryClip?.getItemAt(0)?.text?.toString())
                }
                js("document.querySelector('[data-system-detail] .mobile-cell-confirm').click()")
                waitJs("!!document.querySelector('[data-system-properties]')")
                js("window.eidosLeave('back')")
                waitJs("!!document.querySelector('.mobile-system-copy')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-system-detail]')")
            }
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun recordChoicePagesKeepDraftUntilDone() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "record-choice-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val model = EidosModel(app, repository)
        try {
            NativeRuntime.call(
                File(root, path).path,
                "create",
                org.json.JSONObject(
                    """{"title":"独立书店","fields":[
                      {"clientKey":"title","name":"书店","kind":"text","position":"0"},
                      {"clientKey":"status","name":"状态","kind":"select","position":"1","settings":{"defaultOption":"想去","options":[
                        {"name":"想去","color":"orange"},{"name":"已走访","color":"green"},{"name":"暂缓","color":"purple"}]}},
                      {"clientKey":"tags","name":"标签","kind":"multi-select","position":"2","settings":{"options":[
                        {"name":"独立出版","color":"orange"},{"name":"建筑","color":"green"},{"name":"夜读","color":"purple"},
                        {"name":"艺术","color":"blue"},{"name":"咖啡","color":"pink"}]}},
                      {"clientKey":"reserved","name":"已预约","kind":"checkbox","position":"3","nullable":true},
                      {"clientKey":"rating","name":"推荐星级","kind":"integer","position":"4","settings":{"display":{"kind":"rating","max":5}}}
                    ]}"""
                ),
            )
            val page = runBlocking { repository.loadEidos(path) }
            val status = page.fields.first { it.name == "状态" }.id
            val tags = page.fields.first { it.name == "标签" }.id
            runBlocking {
                repository.mutate(page, null, mapOf(
                    page.table!!.labelFieldId to "先锋书店",
                    status to "想去",
                    tags to listOf("独立出版", "建筑"),
                    page.fields.first { it.name == "已预约" }.id to false,
                    page.fields.first { it.name == "推荐星级" }.id to "4",
                ))
            }
            compose.runOnUiThread { compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('先锋书店') === true")
            captureProperties("checkbox" to "已预约", "select" to "状态", "multi-select" to "标签", "rating" to "推荐星级")
            js("document.querySelector('.mobile-row-title').click()")
            for ((label, kind) in listOf("已预约" to "checkbox", "推荐星级" to "rating")) {
                val trigger = "[data-mobile-record=true] button[aria-label=查看$label]"
                waitJs("!!document.querySelector('$trigger')")
                js("document.querySelector('$trigger').click()")
                waitJs("!!document.querySelector('[data-record-focus] .mobile-focus-value')")
                js("document.querySelector('[data-record-focus] .mobile-focus-value').click()")
                waitJs("!!document.querySelector('[data-choice-page=true] [aria-pressed=true]')")
                captureFieldPage(kind)
                js("window.eidosLeave('back')")
                waitJs("!!document.querySelector('[data-record-focus]')")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('[data-choice-page=true]')")
            }
            for ((label, kind) in listOf("状态" to "select", "标签" to "multi-select")) {
                val button = "[data-mobile-record=true] button[aria-label=$label]"
                waitJs("!!document.querySelector('$button')")
                js("document.querySelector('$button').click()")
                waitJs("!!document.querySelector('[data-choice-page=true] .eidos-mobile-option-list [aria-pressed=true]')")
                waitJs("document.querySelector('[data-choice-page=true]').getBoundingClientRect().height >= innerHeight - 1")
                captureFieldPage(kind)
                js("document.querySelector('.eidos-mobile-option-list button:nth-child(2)').click()")
                val action = if (kind == "select") "取消" else "完成"
                js("document.querySelector('[data-choice-page=true] button[aria-label=$action]').click()")
                waitJs("!document.querySelector('[data-choice-page=true]')")
            }
            val saved = runBlocking { repository.loadEidos(path) }.rows.first().values
            assertEquals("想去", saved[status])
            assertTrue(saved[tags].toString().contains("独立出版"))
            assertFalse(saved[tags].toString().contains("建筑"))
            js("document.querySelector('[data-mobile-record=true] button[aria-label=标签]').click()")
            waitJs("!!document.querySelector('[data-choice-page=true] .mobile-choice-actions button:enabled')")
            js("document.querySelector('.mobile-choice-actions button').click()")
            waitJs("!document.querySelector('.eidos-mobile-option-list [aria-pressed=true]')")
            js("document.querySelector('.mobile-choice-actions button[aria-label=完成]').click()")
            waitJs("!document.querySelector('[data-choice-page=true]')")
            val cleared = runBlocking { repository.loadEidos(path) }.rows.first().values[tags]
            assertFalse(cleared.toString().contains("独立出版"))
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-mobile-record=true]') && !!document.querySelector('button[aria-label=管理字段]')")
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs("!!document.querySelector('button[aria-label=编辑状态属性]')")
            js("document.querySelector('button[aria-label=编辑状态属性]').click()")
            waitJs("document.querySelector('.mobile-option-default span')?.textContent==='想去'")
            assertEquals("3", js("document.querySelectorAll('.mobile-option-edit').length"))
            waitJs("document.querySelector('.mobile-option-edit span')?.dataset.eidosFileOptionColor==='orange'")
            js("document.querySelector('.mobile-option-edit').click()")
            waitJs("document.querySelector('.mobile-option-page input')?.value==='想去'")
            js("(()=>{const input=document.querySelector('.mobile-option-page input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'准备走访');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
            js("document.querySelector('.mobile-option-page .mobile-property-colors button:nth-child(10)').click()")
            js("document.querySelector('.mobile-option-page .mobile-cell-confirm').click()")
            waitJs("document.querySelector('.mobile-option-default span')?.textContent==='准备走访' && document.querySelector('.mobile-property-preview')?.textContent.includes('准备走访')")
            assertEquals("想去", runBlocking { repository.loadEidos(path) }.rows.first().values[status])
            js("document.querySelector('.mobile-property-page .mobile-cell-confirm').click()")
            waitJs("document.querySelector('.mobile-option-impact')?.textContent.includes('准备走访') === true")
            screenshot("option-impact.png")
            js("document.querySelector('.mobile-option-impact .mobile-choice-actions button').click()")
            waitJs("!document.querySelector('.mobile-option-impact')")
            assertEquals("想去", runBlocking { repository.loadEidos(path) }.rows.first().values[status])
            js("document.querySelector('.mobile-property-page .mobile-cell-confirm').click()")
            waitJs("!!document.querySelector('.mobile-option-impact .mobile-cell-confirm:enabled')")
            js("document.querySelector('.mobile-option-impact .mobile-cell-confirm').click()")
            waitJs("!document.querySelector('.mobile-property-page')")
            val updated = runBlocking { repository.loadEidos(path) }
            assertEquals("准备走访", updated.rows.first().values[status])
            val settings = updated.fields.first { it.id == status }.settings
            assertEquals("准备走访", settings.getString("defaultOption"))
            assertEquals("blue", settings.getJSONArray("options").getJSONObject(0).getString("color"))
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileToolbarVisualReview() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "mobile-visual-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Mobile.eidos"
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Mobile","fields":[{"clientKey":"title","name":"标题","kind":"text","position":"0"},{"clientKey":"due","name":"日期","kind":"date","position":"1"}]}"""
            ),
        )
        runBlocking {
            val page = repository.loadEidos(path)
            repository.mutate(
                page,
                null,
                mapOf(
                    page.table!!.labelFieldId to "Touch record",
                    page.fields.first { it.name == "日期" }.id to "2026-10-04",
                ),
            )
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-row-title')?.textContent.includes('Touch record') === true")
            screenshot("qa-record-list.png")
            js("document.querySelector('.mobile-row-title').click()")
            waitJs("!!document.querySelector('[data-mobile-record-page] h1 textarea')")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-mobile-record-page]') && !!document.querySelector('.mobile-row-title')")
            showSpreadsheet()
            waitJs("document.querySelector('canvas')?.textContent.includes('Touch record') === true")
            js("document.querySelector('.mobile-view-switcher').click()")
            waitJs("!!document.querySelector('[data-presentation=list]')")
            js("document.querySelector('[data-presentation=list]').click()")
            waitJs("!!document.querySelector('.mobile-row-title')")
            showSpreadsheet()
            for (kind in listOf("grid", "gallery", "feed", "grid", "gallery", "grid")) {
                createMobileView(kind)
                waitJs(
                    "document.querySelector('[role=dialog]') === null"
                )
                waitJs(
                    "document.querySelector('.mobile-view-switcher')?.textContent.startsWith('${if (kind == "grid") "表格" else if (kind == "gallery") "画廊" else "动态"}') === true"
                )
            }
            assertEquals(
                "true",
                js(
                    "(()=>{const tools=document.querySelector('.view-tools');return tools.scrollWidth <= tools.clientWidth})()"
                ),
            )
            screenshot("qa-toolbar-multiple.png")
            js("document.querySelector('.mobile-view-switcher').click()")
            waitJs("!!document.querySelector('button[aria-label=视图设置]')")
            js("document.querySelector('button[aria-label=视图设置]').click()")
            waitJs("document.querySelector('.mobile-view-settings') !== null")
            assertEquals(
                "true",
                js(
                    "(()=>{const title=document.querySelector('[role=dialog] h2');return title.scrollWidth <= title.clientWidth})()"
                ),
            )
            screenshot("qa-view-settings.png")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) .mobile-view-picker')")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') !== null")
            screenshot("qa-fields.png")
            assertEquals(
                "true",
                js(
                    "(()=>{const sheet=document.querySelector('.eidos-mobile-fields-sheet').closest('.eidos-mobile-settings-page');const button=sheet.querySelector('button[aria-label=关闭]');const r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                ),
            )
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') === null")
            waitJs("document.querySelector('[role=dialog]') === null")
            js("document.querySelector('button[aria-label=搜索记录]').click()")
            waitJs("document.querySelector('input[aria-label=搜索记录]') !== null")
            js("document.querySelector('input[aria-label=搜索记录]').focus()")
            touchCanvas(30f, 22f, target = "input[aria-label=搜索记录]")
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                web.requestFocus()
                val keyboard =
                    app.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                        as android.view.inputmethod.InputMethodManager
                keyboard.showSoftInput(
                    web,
                    android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT,
                )
            }
            compose.waitUntil(15000) {
                var shown = false
                compose.runOnUiThread {
                    shown =
                        androidx.core.view.ViewCompat.getRootWindowInsets(
                                compose.activity.window.decorView
                            )!!
                            .isVisible(androidx.core.view.WindowInsetsCompat.Type.ime())
                }
                shown
            }
            waitJs(
                "(()=>{const sheet=document.querySelector('.mobile-live-search').getBoundingClientRect();return sheet.top >= 0 && sheet.bottom <= innerHeight+1})()"
            )
            // The IME reports visible at the start of its animation. Capture only
            // after the native viewport has settled against the keyboard edge.
            android.os.SystemClock.sleep(500)
            waitForKeyboardViewport()
            waitJs(
                "(()=>{const input=document.querySelector('input[aria-label=搜索记录]').getBoundingClientRect();return input.top >= 0 && input.bottom <= innerHeight+1 && input.height >= 44})()"
            )
            screenshot("qa-search-keyboard.png")
            js(
                "(()=>{const input=document.querySelector('input[aria-label=搜索记录]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Touch');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            waitJs("document.querySelector('input[aria-label=搜索记录]').value === 'Touch'")
            js("document.querySelector('.mobile-live-search').requestSubmit()")
            waitJs(
                "document.querySelector('.mobile-live-search') === null && document.querySelector('button[aria-label=搜索记录]').dataset.active === 'true'"
            )
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                val keyboard =
                    app.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                        as android.view.inputmethod.InputMethodManager
                keyboard.hideSoftInputFromWindow(web.windowToken, 0)
                web.settings.textZoom = 130
            }
            js("document.querySelector('.database-page').style.width='320px'")
            compose.waitUntil(15000) {
                var hidden = false
                compose.runOnUiThread {
                    hidden =
                        !androidx.core.view.ViewCompat.getRootWindowInsets(
                                compose.activity.window.decorView
                            )!!
                            .isVisible(androidx.core.view.WindowInsetsCompat.Type.ime())
                }
                hidden
            }
            waitJs("document.querySelector('.view-tools').getBoundingClientRect().width === 320")
            android.os.SystemClock.sleep(500)
            assertEquals(
                "true",
                js(
                    "(()=>{const bar=document.querySelector('.view-tools');return bar.scrollWidth <= 320 && Array.from(bar.querySelectorAll('button')).filter(b=>b.getClientRects().length).every(b=>b.getBoundingClientRect().width>=44)})()"
                ),
            )
            screenshot("qa-toolbar-narrow.png")
            compose.runOnUiThread {
                findWeb(compose.activity.window.decorView)!!.settings.textZoom = 100
            }
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileNavigationMenusAndViewSettings() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "mobile-navigation-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Mobile.eidos"
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Mobile","fields":[{"clientKey":"title","name":"标题","kind":"text","position":"0"},{"clientKey":"due","name":"日期","kind":"date","position":"1"},{"clientKey":"description","name":"描述","kind":"text","position":"2"}]}"""
            ),
        )
        runBlocking {
            val page = repository.loadEidos(path)
            repository.mutate(
                page,
                null,
                mapOf(
                    page.table!!.labelFieldId to "Touch record",
                    page.fields.first { it.name == "日期" }.id to "2026-10-04",
                    page.fields.first { it.name == "描述" }.id to
                        "Long text stays in its original value column. ".repeat(8),
                ),
            )
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            assertEquals(
                "true",
                js(
                    "document.querySelector('.database-page > .tools') === null && document.querySelector('.view-tools input') === null && document.querySelectorAll('.mobile-query-bar > button').length === 4 && Array.from(document.querySelectorAll('.mobile-query-bar > button')).every(b => b.getBoundingClientRect().height >= 48)"
                ),
            )
            js("document.querySelector('button[aria-label=搜索记录]').click()")
            waitJs("document.querySelector('input[aria-label=搜索记录]') !== null")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            screenshot("mobile-compact-toolbar.png")
            createMobileView("gallery")
            waitJs("document.querySelector('[data-eidos-file-card-actions] button') !== null")
            waitJs("Number(document.querySelector('[data-eidos-file-gallery-scroll]')?.dataset.eidosFileColumnCount) >= 2")
            screenshot("mobile-gallery-columns.png")
            js("document.querySelector('.mobile-gallery-size').click()")
            waitJs("document.querySelector('[data-eidos-file-gallery-scroll]').dataset.eidosFileColumnCount === '1'")
            js("document.querySelector('.mobile-gallery-size').click()")
            waitJs("Number(document.querySelector('[data-eidos-file-gallery-scroll]').dataset.eidosFileColumnCount) >= 2")
            js("document.querySelector('[data-eidos-file-card-actions] button').click()")
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') !== null")
            assertEquals(
                "true",
                js(
                    "(()=>{const menu=document.querySelector('.eidos-mobile-calendar-menu');const overlay=document.querySelector('.eidos-mobile-cell-backdrop');const b=menu.querySelector('button');const r=b.getBoundingClientRect();return Number(getComputedStyle(menu).zIndex)>Number(getComputedStyle(overlay).zIndex) && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                ),
            )
            screenshot("mobile-gallery-actions.png")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') === null")
            assertNotNull(model.state.value.webFile)
            js("window.retainedRecordTable = document.querySelector('.eidos-file-detail-layout')")
            js(
                "document.querySelector('[data-eidos-file-card-actions]').closest('article').click()"
            )
            waitJs(
                "document.querySelector('[data-eidos-file-detail-panel=record] button[aria-label=日期]') !== null"
            )
            assertEquals(
                "true",
                js(
                    "document.querySelector('[data-eidos-file-record-layout=page]') !== null && document.querySelector('[aria-label=在侧边栏打开], [aria-label=以完整页面打开]') === null"
                ),
            )
            assertEquals(
                "true",
                js(
                    "(()=>{const panel=document.querySelector('[data-eidos-file-detail-panel=record]');return panel.scrollWidth<=panel.clientWidth})()"
                ),
            )
            compose.waitUntil(5000) {
                compose.onAllNodesWithText("Mobile.eidos").fetchSemanticsNodes().isEmpty()
            }
            screenshot("mobile-record-full-page.png")
            assertEquals(
                "true",
                js(
                    "document.querySelector('[data-full-width=true]') === null && document.querySelector('textarea[aria-label=描述]').getAttribute('wrap') === 'soft'"
                ),
            )
            js(
                "(()=>{const input=document.querySelector('textarea[aria-label=描述]');input.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Edited in place');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            js("document.querySelector('textarea[aria-label=描述]').blur()")
            waitJs(
                "document.querySelector('textarea[aria-label=描述]')?.value === 'Edited in place' && document.querySelector('.eidos-mobile-cell-sheet') === null"
            )
            assertEquals(
                "true",
                js(
                    "location.hash.startsWith('#/records/') && document.querySelector('[data-mobile-record-page]').parentElement === document.body && getComputedStyle(document.querySelector('.database-page')).visibility === 'hidden'"
                ),
            )
            compose.waitUntil(5000) {
                compose.onAllNodesWithText("Mobile.eidos").fetchSemanticsNodes().isEmpty()
            }
            js(
                "document.querySelector('[data-eidos-file-detail-panel=record] button[aria-label=日期]').click()"
            )
            waitJs("document.querySelector('.eidos-mobile-date-editor button[name=day]') !== null")
            assertEquals(
                "true",
                js(
                    "document.querySelectorAll('[role=dialog]').length === 1 && document.querySelector('input[type=date]') === null"
                ),
            )
            screenshot("mobile-direct-date-editor.png")
            js(
                "window.dateEditorReady=false;requestAnimationFrame(()=>requestAnimationFrame(()=>window.dateEditorReady=true))"
            )
            waitJs("window.dateEditorReady === true")
            js(
                "[...document.querySelectorAll('.eidos-mobile-date-editor button[name=day]')].find(button=>button.textContent==='5').click()"
            )
            waitJs(
                "document.querySelector('.eidos-mobile-date-editor input')?.value === '2026-10-05'"
            )
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('.eidos-mobile-cell-sheet') === null")
            waitJs(
                "document.querySelector('[data-eidos-file-detail-panel=record] button[aria-label=日期]')?.textContent.includes('10月5日') === true"
            )
            js("document.querySelector('[data-eidos-file-detail-panel=record] button[aria-label=日期]').click()")
            waitJs("document.querySelector('.eidos-mobile-date-editor input')?.value === '2026-10-05'")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('.eidos-mobile-cell-sheet') === null")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[data-eidos-file-detail-panel=record]') === null")
            // The record portal can unmount before the WebView finishes history.back().
            waitJs("!location.hash.startsWith('#/records/') && getComputedStyle(document.querySelector('.database-page')).visibility === 'visible'")
            assertEquals(
                "true",
                js("!!window.retainedRecordTable && window.retainedRecordTable === document.querySelector('.eidos-file-detail-layout')"),
            )
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') !== null")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            for (action in listOf("filter", "sort")) {
                js("document.querySelector('.mobile-query-bar [data-eidos-file-query-$action-trigger]').click()")
                waitJs("document.querySelectorAll('[role=dialog]').length === 1")
                js("window.eidosLeave('back')")
                waitJs("document.querySelector('[role=dialog]') === null")
            }
            js("document.querySelector('.mobile-view-switcher').click()")
            waitJs("!!document.querySelector('button[aria-label=视图设置]')")
            js("document.querySelector('button[aria-label=视图设置]').click()")
            waitJs("document.querySelector('.mobile-view-settings') !== null")
            screenshot("mobile-view-settings.png")
            val layout = ".eidos-mobile-settings-page:not([hidden]) button[aria-label=卡片大小]"
            js("document.querySelector('button[aria-label=布局设置]').click()")
            waitJs("!!document.querySelector('$layout')")
            screenshot("mobile-gallery-layout.png")
            js("document.querySelector('$layout').click()")
            val small = "Array.from(document.querySelectorAll('.eidos-mobile-settings-page:not([hidden]) .mobile-setting-list button')).find(b=>b.textContent==='小')"
            waitJs("!!$small")
            assertEquals("1", js("document.querySelectorAll('[role=dialog]').length"))
            js("$small.click()")
            waitJs("document.querySelector('$layout')?.textContent.includes('小') === true")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) button[aria-label=布局设置]')")
            js("document.querySelector('button[aria-label=布局设置]').click()")
            waitJs("document.querySelector('$layout')?.textContent.includes('小') === true")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) button[aria-label=布局设置]')")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) .mobile-view-picker')")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            assertNotNull(model.state.value.webFile)
            js("document.querySelector('[data-eidos-file-card-actions] button').click()")
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') !== null")
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-calendar-menu button')).find(b=>b.textContent==='删除记录').click()"
            )
            waitJs("document.querySelector('[role=alertdialog]') !== null")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=alertdialog]') === null")
            js("document.querySelector('[data-eidos-file-card-actions] button').click()")
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') !== null")
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-calendar-menu button')).find(b=>b.textContent==='删除记录').click()"
            )
            waitJs("document.querySelector('[role=alertdialog]') !== null")
            js(
                "Array.from(document.querySelectorAll('[role=alertdialog] button')).find(b=>b.textContent==='删除记录').click()"
            )
            waitJs(
                "document.querySelector('[role=alertdialog]') === null && document.querySelector('[data-eidos-file-card-actions]') === null"
            )
            assertEquals(0, runBlocking { repository.loadEidos(path) }.rows.size)
            js("document.querySelector('.mobile-view-switcher').click()")
            waitJs("!!document.querySelector('button[aria-label=新建视图]')")
            js("document.querySelector('button[aria-label=新建视图]').click()")
            waitJs("!!document.querySelector('[data-create-view=grid]')")
            assertEquals("true", js("!document.querySelector('[data-create-view=form]')"))
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileCalendarFitsAndKeepsSelectedDayWhenChangingLayout() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "mobile-calendar-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Calendar.eidos"
        val today = java.time.LocalDate.now()
        val tomorrow = today.plusDays(1).toString()
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Calendar","fields":[{"clientKey":"title","name":"标题","kind":"text","position":"0"},{"clientKey":"due","name":"日期","kind":"date","position":"1"}]}"""
            ),
        )
        runBlocking {
            for ((date, title) in listOf(today.toString() to "今天的日程", tomorrow to "明天的日程")) {
                val page = repository.loadEidos(path)
                repository.mutate(
                    page,
                    null,
                    mapOf(
                        page.table!!.labelFieldId to title,
                        page.fields.first { it.name == "日期" }.id to date,
                    ),
                )
            }
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            createMobileView("calendar")
            js("document.querySelector('.mobile-view-switcher').click()")
            waitJs("!!document.querySelector('button[aria-label=视图设置]')")
            js("document.querySelector('button[aria-label=视图设置]').click()")
            waitJs("document.querySelector('button[aria-label=布局设置]') !== null")
            js("document.querySelector('button[aria-label=布局设置]').click()")
            waitJs("document.querySelector('button[aria-label=日期字段]') !== null")
            js("document.querySelector('button[aria-label=日期字段]').click()")
            val visiblePage = ".eidos-mobile-settings-page:not([hidden])"
            val dateChoice = "Array.from(document.querySelectorAll('$visiblePage button')).find(b=>b.textContent==='日期')"
            waitJs("!!($dateChoice)")
            assertEquals("1", js("document.querySelectorAll('[role=dialog]').length"))
            js("($dateChoice).click()")
            waitJs("!!document.querySelector('$visiblePage button[aria-label=日期字段]')")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('$visiblePage button[aria-label=布局设置]')")
            js("window.eidosLeave('back')")
            waitJs("!!document.querySelector('.eidos-mobile-settings-page:not([hidden]) .mobile-view-picker')")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('[role=dialog]') === null")
            waitJs(
                "document.querySelector('.eidos-mobile-calendar-agenda')?.textContent.includes('今天的日程') === true"
            )
            assertEquals("true", js("document.querySelector('button[aria-label=日历日期字段]') === null"))
            assertEquals(
                "true",
                js(
                    "(()=>{const calendar=document.querySelector('.eidos-mobile-calendar');return calendar.scrollWidth <= calendar.clientWidth + 1})()"
                ),
            )
            screenshot("mobile-calendar-month.png")
            js("document.querySelector('.eidos-mobile-calendar').style.width='320px'")
            assertEquals(
                "true",
                js(
                    "(()=>{const calendar=document.querySelector('.eidos-mobile-calendar');return calendar.scrollWidth <= 321 && Array.from(calendar.querySelectorAll('[data-eidos-file-calendar-day]')).every(day=>day.getBoundingClientRect().width>=44)})()"
                ),
            )
            screenshot("mobile-calendar-narrow.png")
            assertEquals(
                "true",
                js(
                    "(()=>{const h=document.querySelector('.eidos-mobile-calendar > div > header');const rows=Array.from(h.children).map(e=>e.getBoundingClientRect());return Math.max(...rows.map(r=>r.top)) < Math.min(...rows.map(r=>r.bottom)) && h.scrollWidth<=h.clientWidth})()"
                ),
            )
            js("document.querySelector('.eidos-mobile-calendar').style.width=''")
            js("document.querySelector('[data-eidos-file-calendar-day=\"$tomorrow\"]').click()")
            waitJs(
                "document.querySelector('.eidos-mobile-calendar-agenda')?.textContent.includes('明天的日程') === true"
            )
            js(
                "document.querySelector('.mobile-calendar-switch').click()"
            )
            waitJs(
                "document.querySelectorAll('[data-eidos-file-calendar-day]').length === 7 && document.querySelector('.eidos-mobile-calendar-agenda')?.textContent.includes('明天的日程') === true"
            )
            assertEquals(
                "true",
                js(
                    "document.querySelector('[data-eidos-file-calendar-day=\"$tomorrow\"]').getAttribute('aria-pressed') === 'true'"
                ),
            )
            screenshot("mobile-calendar-week.png")
            js(
                "document.querySelector('.eidos-mobile-calendar-record button[aria-haspopup=dialog]').click()"
            )
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') !== null")
            screenshot("mobile-calendar-actions.png")
            js(
                "document.querySelector('.eidos-mobile-calendar-menu button[aria-label=关闭]').click()"
            )
            waitJs("document.querySelector('.eidos-mobile-calendar-menu') === null")
            js("document.querySelector('.eidos-mobile-calendar-agenda header button').click()")
            waitJs("!!document.querySelector('.mobile-create-record')")
            assertEquals(2, runBlocking { repository.loadEidos(path) }.rows.size)
            js("document.querySelector('.mobile-create-record header button').click()")
            waitJs("!document.querySelector('.mobile-create-record')")
            assertEquals(2, runBlocking { repository.loadEidos(path) }.rows.size)
            js("document.querySelector('.eidos-mobile-calendar-agenda header button').click()")
            waitJs("!!document.querySelector('.mobile-create-record')")
            js("document.querySelector('.mobile-create-record header button:last-child').click()")
            compose.waitUntil(10000) { runBlocking { repository.loadEidos(path) }.rows.size == 3 }
            val page = runBlocking { repository.loadEidos(path) }
            val dateField = page.fields.first { it.name == "日期" }.id
            assertEquals(2, page.rows.count { it.values[dateField] == tomorrow })
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun fieldSheetEditsSchemaAndNativeHeaderSwitchesTables() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "mobile-fields-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = runBlocking { repository.create("", "Field controls", "eidos") }
        val file = File(root, path)
        val schema = NativeRuntime.call(file.path, "schema")
        val revision = schema.getJSONObject("snapshot").getString("revision")
        val plan =
            NativeRuntime.call(
                file.path,
                "web:preflightSchema",
                org.json
                    .JSONObject()
                    .put("expectedRevision", revision)
                    .put(
                        "change",
                        org.json.JSONObject(
                            """{"kind":"create-table","clientKey":"other","name":"Other table","position":"10","fields":[{"clientKey":"title","name":"Name","kind":"text","position":"0"},${(1..30).joinToString(",") { """{"clientKey":"extra$it","name":"Field $it","kind":"text","position":"$it"}""" }}],"labelFieldClientKey":"title"}"""
                        ),
                    ),
            )
        NativeRuntime.call(
            file.path,
            "web:mutateSchema",
            org.json
                .JSONObject()
                .put("expectedRevision", revision)
                .put("planToken", plan.getString("planToken"))
                .put("actionsHash", plan.getString("actionsHash")),
        )
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            waitJs("document.querySelector('button[aria-label=管理字段]') !== null")
            assertEquals("true", js("document.querySelector('select[aria-label=数据表]') === null"))
            compose.waitUntil(10_000) {
                compose.onAllNodesWithContentDescription("选择数据表").fetchSemanticsNodes().size == 1
            }
            val tablePosition = compose.onNodeWithContentDescription("选择数据表")
                .fetchSemanticsNode().boundsInRoot.center
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') !== null")
            compose.waitUntil(5_000) {
                compose.onAllNodesWithContentDescription("选择数据表").fetchSemanticsNodes().isEmpty()
            }
            compose.onNodeWithContentDescription("返回文件").assertDoesNotExist()
            compose.onRoot().performTouchInput { click(tablePosition) }
            waitJs("!document.querySelector('[role=dialog]')")
            compose.waitUntil(5_000) {
                compose.onAllNodesWithContentDescription("选择数据表").fetchSemanticsNodes().size == 1
            }
            assertNotNull(model.state.value.webFile)
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') !== null")
            waitJs("document.querySelector('button[aria-label=编辑笔记属性]')?.disabled === false")
            js("document.querySelector('button[aria-label=编辑笔记属性]').click()")
            waitJs("document.querySelector('[data-eidos-file-detail-panel=field]') !== null")
            waitJs("!!document.querySelector('.mobile-property-page')")
            screenshot("mobile-field-properties.png")
            compose.runOnUiThread { findWeb(compose.activity.window.decorView)!!.requestFocus() }
            js(
                "(()=>{const input=document.querySelector('[data-eidos-file-detail-panel=field] input');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'说明');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            waitJs(
                "document.querySelector('[data-eidos-file-detail-panel=field] input')?.getAttribute('value') === '说明'"
            )
            js(
                "document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=返回]').click()"
            )
            waitJs("document.querySelector('[data-eidos-file-detail-panel=field]') === null")
            waitJs("document.querySelector('button[aria-label=编辑笔记属性]') !== null")
            js("document.querySelector('button[aria-label=编辑笔记属性]').click()")
            waitJs("document.querySelector('.mobile-property-page input')?.value === '笔记'")
            js("(()=>{const input=document.querySelector('.mobile-property-page input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'说明');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
            waitJs("document.querySelector('.mobile-property-page input')?.getAttribute('value') === '说明'")
            js("document.querySelector('.mobile-property-page .mobile-cell-confirm').click()")
            waitJs("document.querySelector('button[aria-label=编辑说明属性]') !== null")
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-fields-list button')).find(b=>b.textContent.includes('新建字段')).click()"
            )
            waitJs("document.querySelector('.eidos-mobile-fields-create button[data-eidos-file-field-type=text]') !== null")
            js("document.querySelector('.eidos-mobile-fields-create button[data-eidos-file-field-type=text]').click()")
            waitJs("!!document.querySelector('.eidos-mobile-field-create-form input')")
            js(
                "(()=>{const input=document.querySelector('.eidos-mobile-fields-create input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Mobile field');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            js("document.querySelector('.eidos-mobile-field-create-form button[type=submit]').click()")
            waitJs("document.querySelector('button[aria-label=\"编辑Mobile field属性\"]') !== null")
            js(
                "document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]').click()"
            )
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') === null")
            compose.onNodeWithContentDescription("选择数据表").performClick()
            chooseTableAction("Other table")
            compose.waitUntil(10000) {
                compose.onAllNodesWithText("Other table").fetchSemanticsNodes().isNotEmpty()
            }
            showSpreadsheet()
            waitJs("document.querySelector('canvas')?.textContent.includes('Name') === true")
            assertEquals("null", js("document.querySelector('[role=alert]')?.textContent ?? null"))
            screenshot("mobile-table-header.png")
            createMobileView("grid")
            waitJs("document.querySelector('button[aria-label=管理字段]') !== null")
            js("document.querySelector('button[aria-label=管理字段]').click()")
            waitJs(
                "document.querySelector('.eidos-mobile-fields-list')?.scrollHeight > document.querySelector('.eidos-mobile-fields-list')?.clientHeight"
            )
            swipeFieldList()
            waitJs("document.querySelector('.eidos-mobile-fields-list').scrollTop > 40")
            assertEquals(
                "true",
                js("document.querySelector('[data-eidos-file-detail-panel=field]') === null"),
            )
            screenshot("mobile-fields-touch-scroll.png")
            js("window.eidosLeave('back')")
            waitJs("document.querySelector('.eidos-mobile-fields-sheet') === null")
            waitJs("document.querySelector('[role=dialog]') === null")
            compose.onNodeWithContentDescription("选择数据表").performClick()
            chooseTableAction("新建数据表")
            waitJs("document.querySelector('input[aria-label=数据表名称]') !== null")
            js(
                "(()=>{const input=document.querySelector('input[aria-label=数据表名称]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Mobile projects');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            screenshot("mobile-create-table.png")
            js("document.querySelector('.mobile-table-settings').requestSubmit()")
            waitJs("document.querySelector('.mobile-table-settings') === null")
            compose.waitUntil(10000) {
                compose.onAllNodesWithText("Mobile projects").fetchSemanticsNodes().isNotEmpty()
            }
            showSpreadsheet()
            waitJs("document.querySelector('canvas')?.textContent.includes('标题') === true")
            compose.onNodeWithContentDescription("选择数据表").performClick()
            chooseTableAction("数据表设置")
            waitJs("document.querySelector('input[aria-label=数据表名称]')?.value === 'Mobile projects'")
            js(
                "(()=>{const input=document.querySelector('input[aria-label=数据表名称]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Projects renamed');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            js("document.querySelector('button[aria-label=内容字段]').click()")
            waitJs(
                "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).some(b=>b.textContent.includes('标题'))"
            )
            js(
                "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).find(b=>b.textContent.includes('标题')).click()"
            )
            js("document.querySelector('.mobile-table-picker-confirm').click()")
            waitJs(
                "document.querySelector('.mobile-table-picker') === null"
            )
            screenshot("mobile-table-settings.png")
            js("document.querySelector('.mobile-table-settings').requestSubmit()")
            waitJs("document.querySelector('.mobile-table-settings') === null")
            compose.waitUntil(10000) {
                compose.onAllNodesWithText("Projects renamed").fetchSemanticsNodes().isNotEmpty()
            }
            js("window.eidosManageTables('edit')")
            waitJs(
                "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('标题') === true"
            )
            js("document.querySelector('button[aria-label=内容字段]').click()")
            waitJs(
                "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).some(b=>b.textContent.includes('不设置内容字段'))"
            )
            js(
                "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).find(b=>b.textContent.includes('不设置内容字段')).click()"
            )
            js("document.querySelector('.mobile-table-picker-confirm').click()")
            waitJs(
                "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('不设置内容字段') === true"
            )
            js("document.querySelector('.mobile-table-settings').requestSubmit()")
            waitJs("document.querySelector('.mobile-table-settings') === null")
            js("window.eidosManageTables('edit')")
            waitJs(
                "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('不设置内容字段') === true"
            )
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun mobileTableSettingsSheetMatchesMs12To14() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "mobile-table-settings-" + UUID.randomUUID()
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "独立书店.eidos"
        val file = File(root, path)
        var fixtureModel: EidosModel? = null
        try {
            val initial = androidx.lifecycle.ViewModelProvider(compose.activity)[EidosModel::class.java]
            compose.waitUntil(15000) { !initial.state.value.busy }
            compose.waitForIdle()
            // Isolated fixture: title label + two text fields, content = 随手记.
            NativeRuntime.call(
                file.path,
                "create",
                org.json.JSONObject(
                    """{"title":"独立书店","fields":[{"clientKey":"title","name":"名称","kind":"text","position":"0"},{"clientKey":"notes","name":"随手记","kind":"text","position":"1"},{"clientKey":"remark","name":"备注","kind":"text","position":"2"}]}"""
                ),
            )
            runBlocking {
                val page = repository.loadEidos(path)
                val table = checkNotNull(page.table)
                val notes = page.fields.single { it.name == "随手记" }.id
                val revision = NativeRuntime.call(file.path, "web:getSnapshot").getString("revision")
                val plan =
                    NativeRuntime.call(
                        file.path,
                        "web:preflightSchema",
                        org.json
                            .JSONObject()
                            .put("expectedRevision", revision)
                            .put(
                                "change",
                                org.json
                                    .JSONObject()
                                    .put("kind", "set-table-settings")
                                    .put("tableId", table.id)
                                    .put(
                                        "settings",
                                        org.json.JSONObject().put("contentFieldId", notes),
                                    ),
                            ),
                    )
                NativeRuntime.call(
                    file.path,
                    "web:mutateSchema",
                    org.json
                        .JSONObject()
                        .put("expectedRevision", revision)
                        .put("planToken", plan.getString("planToken"))
                        .put("actionsHash", plan.getString("actionsHash")),
                )
            }
            val model = EidosModel(app, repository)
            fixtureModel = model
            compose.runOnUiThread {
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            js("window.eidosManageTables('edit')")
            waitJs("document.querySelector('.mobile-table-settings') !== null")
            // ms-12: stacked labels above controls, 20px sheet gutter, save pinned.
            assertEquals(
                "true",
                js(
                    "(()=>{const f=document.querySelector('.mobile-table-settings');const s=document.querySelector('.eidos-mobile-settings-sheet');const input=document.querySelector('input[aria-label=数据表名称]');const bar=document.querySelector('.mobile-table-save-bar');const scroll=document.querySelector('.mobile-table-settings-scroll');if(!f||!s||!input||!bar||!scroll)return false;const fr=f.getBoundingClientRect();const ir=input.getBoundingClientRect();const br=bar.getBoundingClientRect();const sr=s.getBoundingClientRect();const cs=getComputedStyle(scroll);return Math.abs(ir.left-fr.left-20)<2 && input.getBoundingClientRect().top>fr.top && br.bottom<=sr.bottom+1 && br.top>=sr.top && cs.overflowY==='auto'})()"
                ),
            )
            assertEquals(
                "true",
                js(
                    "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('随手记') === true && document.querySelector('button[aria-label=记录标题字段]')?.textContent.includes('名称') === true"
                ),
            )
            assertEquals(
                "true",
                js(
                    "document.querySelector('.mobile-table-settings')?.textContent.includes('随手记') === true"
                ),
            )
            screenshot("mobile-table-settings-ms12.png")
            // ms-13: focus name input, keyboard opens, save stays above keyboard.
            val fullHeight = js("innerHeight").toInt()
            touchCanvas(38f, 16f, target = "input[aria-label=数据表名称]")
            waitForKeyboardViewport()
            screenshot("mobile-table-settings-ms13-keyboard.png")
            waitJs("innerHeight < $fullHeight || document.querySelector('.eidos-mobile-settings-sheet')?.dataset.mobileTableKeyboard === 'true'")
            assertEquals(
                "true",
                js(
                    "(()=>{const bar=document.querySelector('.mobile-table-save-bar');if(!bar)return false;const r=bar.getBoundingClientRect();const kb=window.visualViewport?window.innerHeight-window.visualViewport.height-window.visualViewport.offsetTop:0;return r.bottom<=window.innerHeight-kb+2 && r.bottom>window.innerHeight-kb-80})()"
                ),
            )
            js("document.activeElement?.blur()")
            waitJs("innerHeight >= $fullHeight - 2")
            // ms-14: picker is radio list + Confirm; draft does not apply until Confirm.
            js("document.querySelector('button[aria-label=内容字段]').click()")
            waitJs("document.querySelector('.mobile-table-picker') !== null")
            assertEquals(
                "true",
                js(
                    "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).some(r=>r.textContent.includes('不设置内容字段')) && document.querySelector('.mobile-table-picker-confirm') !== null"
                ),
            )
            screenshot("mobile-table-settings-ms14-picker.png")
            js(
                "Array.from(document.querySelectorAll('.mobile-table-picker [role=radio]')).find(r=>r.textContent.includes('备注')).click()"
            )
            assertEquals(
                "true",
                js(
                    "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('随手记') === true"
                ),
            )
            js("document.querySelector('.mobile-table-picker-confirm').click()")
            waitJs(
                "document.querySelector('button[aria-label=内容字段]')?.textContent.includes('备注') === true"
            )
            waitJs("document.querySelector('.mobile-table-picker') === null")
            // Persist through the real save button, then verify on disk.
            js("document.querySelector('.mobile-table-save').click()")
            waitJs("document.querySelector('.mobile-table-settings') === null")
            val saved = runBlocking { repository.loadEidos(path) }
            val remark = saved.fields.single { it.name == "备注" }.id
            val savedRevision = NativeRuntime.call(file.path, "web:getSnapshot").getString("revision")
            val objects = NativeRuntime.call(
                file.path,
                "web:getSchemaPage",
                org.json.JSONObject().put("revision", savedRevision).put("limit", 200),
            ).getJSONArray("objects")
            val tableObject = (0 until objects.length()).map(objects::getJSONObject).single {
                it.optString("object") == "table" && it.optString("id") == saved.table?.id
            }
            assertEquals(remark, tableObject.getJSONObject("settings").getString("contentFieldId"))
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                fixtureModel?.viewModelScope?.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun gridAttachmentSheetImportsAndPersistsFile() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "grid-import-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Attachments.eidos"
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Attachments","fields":[{"clientKey":"file","name":"店内照片","kind":"file","position":"0"},{"clientKey":"title","name":"标题","kind":"text","position":"1"}]}"""
            ),
        )
        val page = runBlocking { repository.loadEidos(path) }
        runBlocking {
            repository.mutate(page, null, mapOf(page.table!!.labelFieldId to "先锋书店"))
        }
        val fixture = File(app.cacheDir, "test-share/$id").apply { mkdirs() }
        val attachment = File(fixture, "书店门面.png")
        val bitmap =
            android.graphics.Bitmap.createBitmap(320, 480, android.graphics.Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(android.graphics.Color.rgb(0, 110, 120))
        android.graphics
            .Canvas(bitmap)
            .drawText(
                "Preview",
                32f,
                240f,
                android.graphics.Paint().apply {
                    color = android.graphics.Color.WHITE
                    textSize = 48f
                },
            )
        attachment.outputStream().use {
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
        val instrumentation =
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        val result =
            android.content
                .Intent()
                .setData(
                    androidx.core.content.FileProvider.getUriForFile(
                        app,
                        "${app.packageName}.testshare",
                        attachment,
                    )
                )
        val filter =
            android.content.IntentFilter(android.content.Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(android.content.Intent.CATEGORY_OPENABLE)
                addDataType("*/*")
            }
        var monitoringImage = true
        val monitor =
            instrumentation.addMonitor(
                filter,
                android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_OK, result),
                true,
            )
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            showSpreadsheet()
            waitJs(
                "document.querySelector('canvas')?.textContent.includes('先锋书店') === true"
            )
            val point =
                org.json.JSONObject(
                    org.json
                        .JSONTokener(
                            js(
                                "JSON.stringify((()=>{const r=document.querySelector('canvas').getBoundingClientRect();return {x:r.left+100,y:r.top+60,width:innerWidth}})())"
                            )
                        )
                        .nextValue() as String
                )
            val origin = IntArray(2)
            var scale = 1f
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                web.getLocationOnScreen(origin)
                scale = web.width / point.getDouble("width").toFloat()
            }
            val now = android.os.SystemClock.uptimeMillis()
            for (action in
                listOf(android.view.MotionEvent.ACTION_DOWN, android.view.MotionEvent.ACTION_UP)) {
                val event =
                    android.view.MotionEvent.obtain(
                        now,
                        android.os.SystemClock.uptimeMillis(),
                        action,
                        origin[0] + point.getDouble("x").toFloat() * scale,
                        origin[1] + point.getDouble("y").toFloat() * scale,
                        0,
                    )
                event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
                instrumentation.sendPointerSync(event)
                event.recycle()
            }
            waitJs("document.querySelector('.eidos-mobile-cell-sheet') !== null")
            screenshot("attachment-import-choices.png")
            val photoIntent =
                androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia()
                    .createIntent(
                        app,
                        androidx.activity.result.PickVisualMediaRequest(
                            androidx.activity.result.contract.ActivityResultContracts
                                .PickVisualMedia
                                .ImageOnly
                        ),
                    )
            val photoMonitor =
                instrumentation.addMonitor(
                    android.content.IntentFilter(photoIntent.action).apply {
                        addDataType("image/*")
                    },
                    android.app.Instrumentation.ActivityResult(
                        android.app.Activity.RESULT_CANCELED,
                        null,
                    ),
                    true,
                )
            try {
                js(
                    "Array.from(document.querySelectorAll('.eidos-mobile-cell-sheet button')).find(b=>/Add from photos|从相册添加/.test(b.textContent)).click()"
                )
                compose.waitUntil(15000) { photoMonitor.hits > 0 }
                waitJs(
                    "Array.from(document.querySelectorAll('.eidos-mobile-cell-sheet button')).some(b=>/Add files|添加文件/.test(b.textContent) && !b.disabled)"
                )
            } finally {
                instrumentation.removeMonitor(photoMonitor)
            }
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-cell-sheet button')).find(b=>/Add files|添加文件/.test(b.textContent)).click()"
            )
            compose.waitUntil(15_000) { monitor.hits > 0 }
            waitJs(
                "document.querySelector('.eidos-mobile-cell-sheet').textContent.includes('书店门面.png')"
            )
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-cell-sheet button')).find(b=>b.getAttribute('aria-label')?.includes('书店门面.png') && /Preview|预览/.test(b.getAttribute('aria-label'))).click()"
            )
            waitJs("document.querySelector('[data-eidos-file-attachment-preview]') !== null")
            waitJs(
                "Array.from(document.querySelectorAll('[data-eidos-file-attachment-preview] img')).some(img=>img.complete && img.naturalWidth === 320)"
            )
            assertEquals(
                "true",
                js(
                    "(()=>{const preview=document.querySelector('[data-eidos-file-attachment-preview]');const sheet=document.querySelector('.eidos-mobile-cell-sheet');const button=preview.querySelector('button');const r=button.getBoundingClientRect();return Number(getComputedStyle(preview).zIndex)>Number(getComputedStyle(sheet).zIndex) && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"
                ),
            )
            screenshot("mobile-attachment-preview-layer.png")
            assertEquals(
                "true",
                js(
                    "(()=>{const preview=document.querySelector('[data-eidos-file-attachment-preview]');const r=preview.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight && Array.from(preview.querySelectorAll('button')).every(b=>{const p=b.getBoundingClientRect();return p.top>=0 && p.bottom<=innerHeight})})()"
                ),
            )
            js("document.querySelector('[data-eidos-file-attachment-preview] button').click()")
            waitJs("document.querySelector('[data-eidos-file-attachment-preview]') === null")
            js(
                "Array.from(document.querySelectorAll('.eidos-mobile-cell-sheet button')).find(b=>/^(Done|完成)$/.test(b.getAttribute('aria-label') || '')).click()"
            )
            val field = page.fields.single { it.name == "店内照片" }
            compose.waitUntil(15_000) {
                runBlocking { repository.loadEidos(path) }
                    .rows
                    .single()
                    .values[field.id]
                    .toString()
                    .contains("书店门面.png")
            }
            assertEquals(1, File(root, "assets").walkTopDown().count { it.isFile })
            instrumentation.removeMonitor(monitor)
            monitoringImage = false
            waitJs("!document.querySelector('.eidos-mobile-cell-sheet')")
            fun openRecord() {
                touchCanvas(56f, 70f, 700L)
                waitJs("!!document.querySelector('[data-mobile-menu=true]')")
                js("Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent==='打开记录').click()")
                waitJs("!!document.querySelector('[data-mobile-record=true] button[aria-label=店内照片]')")
            }
            fun openFiles() {
                js("document.querySelector('[data-mobile-record=true] button[aria-label=店内照片]').click()")
                waitJs("!!document.querySelector('[data-choice-page] [data-attachment-page]')")
            }
            fun fileValue() = runBlocking { repository.loadEidos(path) }.rows.single().values[field.id].toString()
            fun saveFiles() {
                js("document.querySelector('[data-choice-page] .mobile-cell-confirm').click()")
                waitJs("!document.querySelector('[data-choice-page]')")
            }
            openRecord()
            openFiles()
            val pdf = File(fixture, "选书清单.pdf")
            val doc = android.graphics.pdf.PdfDocument()
            try {
                val sheet = doc.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(300, 420, 1).create())
                sheet.canvas.drawText("Book list", 24f, 40f, android.graphics.Paint())
                doc.finishPage(sheet)
                pdf.outputStream().use { doc.writeTo(it) }
            } finally {
                doc.close()
            }
            val picked = android.content.Intent().setData(
                androidx.core.content.FileProvider.getUriForFile(app, "${app.packageName}.testshare", pdf)
            )
            val pdfMonitor = instrumentation.addMonitor(
                filter, android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_OK, picked), true
            )
            try {
                js("Array.from(document.querySelectorAll('[data-mobile-attachment-actions] button')).find(b=>b.textContent==='选择文件').click()")
                compose.waitUntil(15_000) { pdfMonitor.hits > 0 }
                waitJs("document.querySelectorAll('[data-attachment-row]').length===2")
                assertFalse(fileValue().contains("选书清单.pdf"))
                saveFiles()
                compose.waitUntil(15000) { fileValue().contains("选书清单.pdf") }
            } finally {
                instrumentation.removeMonitor(pdfMonitor)
            }
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-mobile-record=true]')")
            captureProperties("file" to "店内照片")
            openRecord()
            openFiles()
            // The portrait thumbnail fills its landscape frame. The viewer keeps the full image.
            waitJs(
                """(() => {
                    const c = document.querySelector('[data-attachment-row=image] canvas[width]')
                    if (!c || document.querySelectorAll('[data-attachment-row]').length !== 2) return false
                    const ctx = c.getContext('2d')
                    return [1, c.width - 2].every(x =>
                        ctx.getImageData(x, Math.floor(c.height / 4), 1, 1).data[3] === 255)
                })()"""
            )
            screenshot("field-file.png")
            js("document.querySelector('[data-attachment-row=image] button').click()")
            waitJs("(() => {const img=document.querySelector('[data-eidos-file-attachment-preview] img');return img?.naturalWidth===320 && img.naturalHeight===480})()")
            screenshot("file-page-preview.png")
            js("document.querySelector('[data-eidos-file-attachment-preview] button').click()")
            waitJs("!document.querySelector('[data-eidos-file-attachment-preview]')")
            js("document.querySelector('[data-choice-page] .mobile-choice-actions button').click()")
            waitJs("!document.querySelector('[data-attachment-row]')")
            screenshot("file-page-clear.png")
            js("window.eidosLeave('back')")
            waitJs("!document.querySelector('[data-choice-page]')")
            assertTrue(fileValue().contains("书店门面.png") && fileValue().contains("选书清单.pdf"))
            openFiles()
            waitJs("document.querySelectorAll('[data-attachment-row]').length===2")
            js("document.querySelector('[data-attachment-row=file] > button').click()")
            waitJs("document.querySelectorAll('[data-attachment-row]').length===1")
            saveFiles()
            compose.waitUntil(15000) { !fileValue().contains("选书清单.pdf") }
            assertTrue(fileValue().contains("书店门面.png"))
            assertEquals(2, File(root, "assets").walkTopDown().count { it.isFile })
        } finally {
            if (monitoringImage) instrumentation.removeMonitor(monitor)
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
            fixture.deleteRecursively()
        }
    }

    @Test
    fun markdownImageShortTapHasTouchExitPaths() {
        val app = compose.activity.application
        val id = "image-short-tap-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val note = runBlocking { repository.create("", "Touch image", "markdown") }
        val original = "Before image\n\n![Cover](assets/cover.png)\n\nAfter image\n"
        File(root, note).writeText(original)
        File(root, "assets/cover.png").apply {
            parentFile!!.mkdirs()
            android.graphics.Bitmap.createBitmap(120, 80, android.graphics.Bitmap.Config.ARGB_8888).let { bitmap ->
                bitmap.eraseColor(android.graphics.Color.BLUE)
                outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
                bitmap.recycle()
            }
        }
        lateinit var model: EidosModel
        val instrumentation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        try {
            compose.runOnUiThread { model = EidosModel(app, repository); compose.activity.setContent { EidosApp(model) } }
            compose.waitUntil(15_000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
            waitJs("Array.from(document.images).some(i=>i.naturalWidth===120)")
            // Loaded DOM dimensions can precede WebView's first submitted frame.
            screenshot("image-before-short-tap.png")
            touchCanvas(60f, 40f, 80L, "[data-efm-image-block] img")
            waitJs("document.querySelector('.eme-mobile-image-sheet')?.open === true")
            assertEquals("false", js("document.querySelector('[data-source-range-editor]') !== null"))
            screenshot("image-short-tap-settings.png")
            // Cancel an actual input draft through native Back; it must preserve the file.
            js("(()=>{const i=document.querySelectorAll('.eme-mobile-image-sheet input')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Discard me');i.dispatchEvent(new Event('input',{bubbles:true}));})()")
            instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
            waitJs("document.querySelector('.eme-mobile-image-sheet') === null")
            assertEquals(original, File(root, note).readText())
            touchCanvas(60f, 40f, 80L, "[data-efm-image-block] img")
            waitJs("document.querySelector('.eme-mobile-image-sheet')?.open === true")
            js("(()=>{const i=document.querySelectorAll('.eme-mobile-image-sheet input')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Updated cover');i.dispatchEvent(new Event('input',{bubbles:true}));})()")
            screenshot("image-draft-before-save.png")
            waitJs("(()=>{const b=document.querySelector('.eme-mobile-image-sheet button[type=submit]');const r=b.getBoundingClientRect();return document.elementFromPoint(r.x+28,r.y+24)===b})()")
            touchCanvas(28f, 24f, 80L, ".eme-mobile-image-sheet button[type=submit]")
            waitJs("document.querySelector('.eme-mobile-image-sheet') === null")
            compose.waitUntil(10_000) { File(root, note).readText().contains("![Updated cover]") }
            touchCanvas(60f, 40f, 700L, "[data-efm-image-block] img")
            waitJs("document.querySelector('.eme-mobile-image-sheet')?.open === true")
            screenshot("image-hold-before-close.png")
            touchCanvas(22f, 24f, 80L, ".eme-mobile-image-sheet header button")
            waitJs("document.querySelector('.eme-mobile-image-sheet') === null")
            js("(()=>{const p=Array.from(document.querySelectorAll('.eme-content-editable p')).find(p=>p.textContent==='After image');const r=document.createRange();r.selectNodeContents(p);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);p.closest('[contenteditable=true]').focus();document.execCommand('insertText',false,' continued');})()")
            compose.waitUntil(10_000) { File(root, note).readText().contains("After image continued") }
            screenshot("image-settings-return-to-editing.png")
            js("window.eidosLeave('back')")
            compose.waitUntil(15_000) { model.state.value.webFile == null }
            compose.onNodeWithText(note.substringBeforeLast('.')).performClick()
            waitJs("Array.from(document.images).some(i=>i.naturalWidth===120 && i.alt==='Updated cover')")
            assertTrue(File(root, note).readText().contains("After image continued"))
            assertEquals("false", js("document.querySelector('[data-source-range-editor]') !== null"))
            screenshot("image-saved-reopened.png")
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun markdownImportsImageAndFileThroughSystemPicker() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "picker-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val note = runBlocking { repository.create("", "Attachments", "markdown") }
        File(root, note).writeText("# Attachments\n\nExisting text\n")
        val fixture = File(app.cacheDir, "test-share/$id").apply { mkdirs() }
        val image = File(fixture, "picture.png")
        android.graphics.Bitmap.createBitmap(120, 80, android.graphics.Bitmap.Config.ARGB_8888)
            .let { bitmap ->
                bitmap.eraseColor(android.graphics.Color.BLUE)
                image.outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
                bitmap.recycle()
            }
        val attachment = File(fixture, "report.txt").apply { writeText("Local attachment") }
        val instrumentation =
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        lateinit var model: EidosModel
        fun pick(file: File, label: String) {
            val result =
                android.content
                    .Intent()
                    .setData(
                        androidx.core.content.FileProvider.getUriForFile(
                            app,
                            "${app.packageName}.testshare",
                            file,
                        )
                    )
            val filter =
                if (label == "图片") {
                    val intent =
                        androidx.activity.result.contract.ActivityResultContracts
                            .PickMultipleVisualMedia()
                            .createIntent(
                                app,
                                androidx.activity.result.PickVisualMediaRequest(
                                    androidx.activity.result.contract.ActivityResultContracts
                                        .PickVisualMedia
                                        .ImageOnly
                                ),
                            )
                    assertTrue(intent.action != android.content.Intent.ACTION_OPEN_DOCUMENT)
                    android.content.IntentFilter(intent.action).apply { addDataType("image/*") }
                } else {
                    android.content
                        .IntentFilter(android.content.Intent.ACTION_OPEN_DOCUMENT)
                        .apply {
                            addCategory(android.content.Intent.CATEGORY_OPENABLE)
                            addDataType("*/*")
                        }
                }
            val monitor =
                instrumentation.addMonitor(
                    filter,
                    android.app.Instrumentation.ActivityResult(
                        android.app.Activity.RESULT_OK,
                        result,
                    ),
                    true,
                )
            try {
                js("document.querySelector('button[aria-label=插入内容]').click()")
                waitJs("document.querySelector('button[aria-label=$label]') !== null")
                js("document.querySelector('button[aria-label=$label]').click()")
                compose.waitUntil(15_000) { monitor.hits > 0 }
                compose.waitUntil(15_000) { File(root, note).readText().contains(file.name) }
            } finally {
                instrumentation.removeMonitor(monitor)
            }
        }
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
            waitJs("document.querySelector('[contenteditable=true]') !== null")
            pick(image, "图片")
            waitJs("Array.from(document.images).some(i=>i.naturalWidth===120)")
            pick(attachment, "文件")
            val saved = File(root, note).readText()
            assertTrue(saved.contains("![picture.png]"))
            assertTrue(saved.contains("[report.txt](assets/import-"))
            assertTrue(saved.contains("Existing text"))
            assertEquals(2, File(root, "assets").walkTopDown().count { it.isFile })
            assertEquals(
                "true",
                js(
                    "document.querySelector('[contenteditable=true]').getBoundingClientRect().width > 200"
                ),
            )
            js("document.activeElement.blur()")
            instrumentation.waitForIdleSync()
            android.os.SystemClock.sleep(1000)
            screenshot("editor-imported-attachments.png")
            js("document.querySelector('[data-efm-image-block]').scrollIntoView({block:'center'})")
            touchCanvas(20f, 20f, 700L, "[data-efm-image-block]")
            waitJs("document.querySelector('.eme-mobile-image-sheet')?.open === true")
            screenshot("markdown-image-actions.png")
            js(
                "(()=>{const input=document.querySelectorAll('.eme-mobile-image-sheet input')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Updated cover');input.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            js("document.querySelector('.eme-mobile-image-sheet form').requestSubmit()")
            waitJs("document.querySelector('.eme-mobile-image-sheet') === null")
            compose.waitUntil(10000) { File(root, note).readText().contains("![Updated cover]") }
            touchCanvas(20f, 20f, 700L, "[data-efm-image-block]")
            waitJs("document.querySelector('.eme-mobile-image-sheet')?.open === true")
            js(
                "Array.from(document.querySelectorAll('.eme-mobile-image-sheet button')).find(b=>b.textContent==='删除图片').click()"
            )
            waitJs("document.querySelector('[data-efm-image-block]') === null")
            compose.waitUntil(10000) { !File(root, note).readText().contains("![Updated cover]") }
            assertTrue(File(root, note).readText().contains("Existing text"))
            assertEquals(
                "true",
                js("document.activeElement?.getAttribute('contenteditable') === 'true'"),
            )
            js(
                "Array.from(document.querySelectorAll('.eme-mobile-tools button')).find(b=>/^(Undo|撤销)$/.test(b.getAttribute('aria-label') || '')).click()"
            )
            waitJs("document.querySelector('[data-efm-image-block]') !== null")
            compose.waitUntil(10000) { File(root, note).readText().contains("![Updated cover]") }
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
            fixture.deleteRecursively()
        }
    }

    @Test
    fun gridDragDoesNotOpenDateEditorButTapDoes() {
        val app = compose.activity.application
        val preferences = app.getSharedPreferences("editor", 0)
        val previousWeb = preferences.getBoolean("web", true)
        preferences.edit().putBoolean("web", true).commit()
        val id = "grid-touch-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = "Touch.eidos"
        NativeRuntime.call(
            File(root, path).path,
            "create",
            org.json.JSONObject(
                """{"title":"Touch","fields":[
                  {"clientKey":"date","name":"日期","kind":"date","position":"0"},
                  {"clientKey":"title","name":"标题","kind":"text","position":"1"}
                ]}"""
            ),
        )
        val page = runBlocking { repository.loadEidos(path) }
        runBlocking {
            repository.mutate(page, null, mapOf(page.table!!.labelFieldId to "Touch test"))
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(30_000) {
                model.state.value.files.isNotEmpty() && !model.state.value.busy
            }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            showSpreadsheet()
            waitJs("document.querySelector('canvas')?.getBoundingClientRect().height > 60")
            // Wait for the first data row, not just the canvas shell.
            waitJs("document.querySelector('canvas')?.textContent.includes('Touch test') === true")
            val point =
                org.json.JSONObject(
                    org.json
                        .JSONTokener(
                            js(
                                "JSON.stringify((()=>{const r=document.querySelector('canvas').getBoundingClientRect();return {x:r.left+100,y:r.top+60,width:innerWidth}})())"
                            )
                        )
                        .nextValue() as String
                )
            val origin = IntArray(2)
            var scale = 1f
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                web.getLocationOnScreen(origin)
                scale = web.width / point.getDouble("width").toFloat()
            }
            val x = origin[0] + point.getDouble("x").toFloat() * scale
            val y = origin[1] + point.getDouble("y").toFloat() * scale
            val instrumentation =
                androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
            fun gesture(distance: Float) {
                val start = android.os.SystemClock.uptimeMillis()
                fun send(action: Int, offset: Float) {
                    val event =
                        android.view.MotionEvent.obtain(
                            start,
                            android.os.SystemClock.uptimeMillis(),
                            action,
                            x,
                            y + offset,
                            0,
                        )
                    event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
                    instrumentation.sendPointerSync(event)
                    event.recycle()
                }
                send(android.view.MotionEvent.ACTION_DOWN, 0f)
                for (step in 1..4) {
                    android.os.SystemClock.sleep(16)
                    send(android.view.MotionEvent.ACTION_MOVE, distance * step / 4)
                }
                send(android.view.MotionEvent.ACTION_UP, distance)
                instrumentation.waitForIdleSync()
            }
            gesture(12 * scale)
            assertEquals("true", js("document.querySelector('.eidos-mobile-cell-sheet') === null"))
            screenshot("grid-touch-after-drag.png")
            gesture(0f)
            waitJs("document.querySelector('.eidos-mobile-date-editor button[name=day]') !== null")
            assertEquals(
                "true",
                js(
                    "(()=>{const r=document.querySelector('.eidos-mobile-cell-sheet').getBoundingClientRect();return r.height>120 && Math.abs(r.bottom-innerHeight)<2})()"
                ),
            )
            // DOM layout can finish before WebView submits its next visible frame.
            val rendered = CountDownLatch(1)
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                web.postVisualStateCallback(
                    1,
                    object : WebView.VisualStateCallback() {
                        override fun onComplete(requestId: Long) {
                            web.postOnAnimation { web.postOnAnimation { rendered.countDown() } }
                        }
                    },
                )
            }
            assertTrue(rendered.await(30, TimeUnit.SECONDS))
            waitJs(
                "Boolean(document.elementFromPoint(innerWidth/2, innerHeight-100)?.closest('.eidos-mobile-cell-sheet'))"
            )
            instrumentation.waitForIdleSync()
            // Allow the emulator display compositor to present the submitted WebView frame.
            android.os.SystemClock.sleep(1000)
            screenshot("grid-touch-date-sheet.png")
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            preferences.edit().putBoolean("web", previousWeb).commit()
            root.deleteRecursively()
        }
    }

    @Test
    fun markdownViewportEndsAtKeyboardAndHasNoBlockControls() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "viewport-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val note = runBlocking { repository.create("", "Viewport", "markdown") }
        File(app.filesDir, "spaces/$id/$note").writeText("# Title\n\nEditable paragraph\n")
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
            waitJs("document.querySelector('[contenteditable=true]') !== null")
            js("document.querySelector('[contenteditable=true]').focus()")
            touchCanvas(35f, 35f, target = "[contenteditable=true]")
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)!!
                web.requestFocus()
                val keyboard =
                    app.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                        as android.view.inputmethod.InputMethodManager
                keyboard.showSoftInput(
                    web,
                    android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT,
                )
            }
            val measured = waitForKeyboardViewport()
            assertEquals(
                "true",
                js("document.querySelector('.eme-insert-trigger, .eme-block-drag-handle') === null"),
            )
            assertEquals(
                "true",
                js(
                    "Math.abs(document.querySelector('.eme-mobile-dock').getBoundingClientRect().bottom - innerHeight) <= 2"
                ),
            )
            assertTrue(measured.isNotEmpty())
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            runBlocking { repository.close() }
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun returningToFilesIsImmediateAndDoesNotBlockTheNextNavigation() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        val id = "return-test-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val note = runBlocking { repository.create("", "Note", "markdown") }
        val folder = runBlocking { repository.create("", "Folder", "folder") }
        val noteFile = runBlocking { repository.file(note) }
        val folderFile = runBlocking { repository.file(folder) }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread { model = EidosModel(app, repository) }
            compose.waitUntil(15_000) {
                model.state.value.files.isNotEmpty() && !model.state.value.busy
            }
            compose.runOnUiThread { model.open(noteFile) }
            compose.waitUntil(15_000) {
                model.state.value.webFile != null && !model.state.value.busy
            }
            compose.runOnUiThread {
                val cached = model.state.value.files
                model.leaveWebEditor()
                assertNull(model.state.value.webFile)
                assertFalse(model.state.value.busy)
                assertSame(cached, model.state.value.files)
                // A tap during metadata refresh must be accepted, and its new folder
                // must not be replaced by the old directory's late refresh result.
                model.open(folderFile)
            }
            compose.waitUntil(15_000) {
                model.state.value.folder == folder && !model.state.value.busy
            }
            compose.runOnIdle {
                assertTrue(model.state.value.files.isEmpty())
                assertNull(model.state.value.error)
            }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    private fun chooseTableAction(label: String) {
        val button = "Array.from(document.querySelectorAll('.mobile-view-picker button')).find(b=>b.textContent.trim()==='$label')"
        waitJs("!!$button")
        js("$button.click()")
        waitJs("!document.querySelector('.mobile-view-picker')")
    }

    private fun showSpreadsheet() {
        waitJs("!!document.querySelector('.mobile-view-switcher:enabled') && !!document.querySelector('.mobile-record-list')")
        js("document.querySelector('.mobile-view-switcher').click()")
        waitJs("!!document.querySelector('[data-presentation=grid]')")
        js("document.querySelector('[data-presentation=grid]').click()")
        waitJs("!document.querySelector('.mobile-view-picker') && !!document.querySelector('.data-content canvas')")
    }

    private fun createMobileView(type: String) {
        js("document.querySelector('.mobile-view-switcher').click()")
        waitJs("document.querySelector('.mobile-view-picker-header button[aria-label=新建视图]') !== null")
        assertEquals("true", js("document.querySelector('button[aria-label=新建视图]').closest('.mobile-view-tabs') === null"))
        js("document.querySelector('button[aria-label=新建视图]').click()")
        waitJs("document.querySelector('[data-create-view=\"$type\"]') !== null")
        js("window.eidosLeave('back')")
        waitJs("document.querySelector('[data-create-view]') === null")
        js("document.querySelector('button[aria-label=新建视图]').click()")
        waitJs("document.querySelector('[data-create-view=\"$type\"]') !== null")
        screenshot("mobile-new-view.png")
        js("document.querySelector('[data-create-view=\"$type\"]').click()")
        waitJs("document.querySelector('[data-create-view]') === null")
    }

    private fun swipeFieldList() {
        waitJs("(()=>{const list=document.querySelector('.eidos-mobile-fields-list'); const r=list.getBoundingClientRect(); return r.height>160 && r.bottom<=innerHeight+1 && list.contains(document.elementFromPoint(r.left+r.width*.6,r.bottom-60))})()")
        swipeWeb("const r=document.querySelector('.eidos-mobile-fields-list').getBoundingClientRect();return {x:r.left+r.width*0.6,y:r.bottom-60,distance:Math.min(250,r.height-120),width:innerWidth}")
    }

    private fun swipeWeb(geometry: String, duringDrag: (() -> Unit)? = null) {
        val point =
            org.json.JSONObject(
                org.json
                    .JSONTokener(
                        js(
                            "JSON.stringify((()=>{$geometry})())"
                        )
                    )
                    .nextValue() as String
            )
        val origin = IntArray(2)
        var scale = 1f
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)!!
            web.getLocationOnScreen(origin)
            scale = web.width / point.getDouble("width").toFloat()
        }
        val instrumentation =
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        val start = android.os.SystemClock.uptimeMillis()
        for (step in 0..12) {
            val action =
                if (step == 0) android.view.MotionEvent.ACTION_DOWN
                else if (step == 12) android.view.MotionEvent.ACTION_UP
                else android.view.MotionEvent.ACTION_MOVE
            val event =
                android.view.MotionEvent.obtain(
                    start,
                    android.os.SystemClock.uptimeMillis(),
                    action,
                    origin[0] + point.getDouble("x").toFloat() * scale,
                    origin[1] +
                        (point.getDouble("y") - point.getDouble("distance") * step / 12).toFloat() *
                            scale,
                    0,
                )
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            instrumentation.sendPointerSync(event)
            event.recycle()
            if (step == 5) duringDrag?.invoke()
            android.os.SystemClock.sleep(20)
        }
    }

    private fun waitForKeyboardViewport(): String {
        var measured = ""
        try {
            compose.waitUntil(15000) {
                var fits = false
                compose.runOnUiThread {
                    val decor = compose.activity.window.decorView
                    val web = findWeb(decor)!!
                    val insets = androidx.core.view.ViewCompat.getRootWindowInsets(decor)!!
                    val ime = androidx.core.view.WindowInsetsCompat.Type.ime()
                    val navigation = androidx.core.view.WindowInsetsCompat.Type.navigationBars()
                    val keyboard = insets.getInsets(ime).bottom
                    // Floating IMEs are visible with zero occlusion; the navigation bar
                    // remains the viewport edge. Docked IMEs replace that edge.
                    val bottomInset = maxOf(keyboard, insets.getInsets(navigation).bottom)
                    val location = IntArray(2)
                    web.getLocationOnScreen(location)
                    val origin = IntArray(2)
                    decor.getLocationOnScreen(origin)
                    val gap = origin[1] + decor.height - bottomInset - location[1] - web.height
                    measured = "keyboard=$keyboard, gap=$gap, height=${web.height}"
                    fits = insets.isVisible(ime) && kotlin.math.abs(gap) <= 2 && web.height > 0
                }
                fits
            }
        } catch (failure: androidx.compose.ui.test.ComposeTimeoutException) {
            throw AssertionError("Keyboard viewport: $measured", failure)
        }
        return measured
    }

    private fun findWeb(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup)
            for (i in 0 until view.childCount) findWeb(view.getChildAt(i))?.let {
                return it
            }
        return null
    }

    private fun touchCanvas(dx: Float, dy: Float, duration: Long = 60L, target: String = "canvas") {
        val point =
            org.json.JSONObject(
                org.json
                    .JSONTokener(
                        js(
                            "JSON.stringify((()=>{const r=document.querySelector('$target').getBoundingClientRect();return {x:r.left+$dx,y:r.top+$dy,width:innerWidth}})())"
                        )
                    )
                    .nextValue() as String
            )
        val origin = IntArray(2)
        var scale = 1f
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)!!
            web.getLocationOnScreen(origin)
            scale = web.width / point.getDouble("width").toFloat()
        }
        val instrumentation =
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        val start = android.os.SystemClock.uptimeMillis()
        for (action in
            listOf(android.view.MotionEvent.ACTION_DOWN, android.view.MotionEvent.ACTION_UP)) {
            val pointer =
                android.view.MotionEvent.PointerProperties().apply {
                    id = 0
                    toolType = android.view.MotionEvent.TOOL_TYPE_FINGER
                }
            val coordinates =
                android.view.MotionEvent.PointerCoords().apply {
                    x = origin[0] + point.getDouble("x").toFloat() * scale
                    y = origin[1] + point.getDouble("y").toFloat() * scale
                    pressure = 1f
                    size = 1f
                }
            val event =
                android.view.MotionEvent.obtain(
                    start,
                    android.os.SystemClock.uptimeMillis(),
                    action,
                    1,
                    arrayOf(pointer),
                    arrayOf(coordinates),
                    0,
                    0,
                    1f,
                    1f,
                    0,
                    0,
                    android.view.InputDevice.SOURCE_TOUCHSCREEN,
                    0,
                )
            instrumentation.sendPointerSync(event)
            event.recycle()
            if (action == android.view.MotionEvent.ACTION_DOWN)
                android.os.SystemClock.sleep(duration)
        }
        instrumentation.waitForIdleSync()
    }

    private fun js(script: String): String {
        val latch = CountDownLatch(1)
        var result = ""
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)
            // WebView can drop evaluation callbacks while navigating to the initial document.
            if (web == null || web.progress < 100) {
                result = "false"
                latch.countDown()
            } else
                web.evaluateJavascript(script) {
                    result = it
                    latch.countDown()
                }
        }
        assertTrue(latch.await(10, TimeUnit.SECONDS))
        return result
    }

    private fun waitJs(expression: String) {
        try {
            compose.waitUntil(30_000) { js(expression) == "true" }
        } catch (error: androidx.compose.ui.test.ComposeTimeoutException) {
            throw AssertionError(
                "$expression\n" +
                    js(
                        "document.body.innerText + '\\n' + JSON.stringify(Array.from(document.querySelectorAll('input')).map(i=>({value:i.value,disabled:i.disabled,readOnly:i.readOnly})))"
                    ),
                error,
            )
        }
    }

    private fun captureProperties(vararg fields: Pair<String, String>) {
        waitJs("!!document.querySelector('button[aria-label=管理字段]')")
        js("document.querySelector('button[aria-label=管理字段]').click()")
        for ((kind, label) in fields) {
            val button = "button[aria-label=编辑${label}属性]"
            waitJs("document.querySelector('$button')?.disabled === false")
            js("document.querySelector('$button').click()")
            waitJs("!!document.querySelector('.mobile-property-page .mobile-property-preview')")
            waitJs("(()=>{const b=document.querySelector('.mobile-property-page .mobile-cell-confirm');if(!b)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()")
            if (kind == "checkbox") {
                waitJs("!!document.querySelector('.mobile-checkbox-preview .lucide-square') && document.querySelector('.mobile-checkbox-preview').textContent==='未勾选'")
            }
            if (kind == "rating") {
                waitJs("document.querySelectorAll('.mobile-property-stars svg[fill=currentColor]').length===4 && document.querySelector('.mobile-property-stars').getAttribute('aria-label')==='4 / 5'")
            }
            if (kind == "date" || kind == "datetime") {
                val expected = if (kind == "date") "2026/12/18" else "2026/12/18 14:30"
                val segment = ".mobile-property-page .eidos-settings-segments"
                waitJs("document.querySelector('.mobile-property-preview > div')?.textContent==='$expected'")
                waitJs("document.querySelector('.mobile-property-hint')?.textContent.includes('没有默认值')===true")
                screenshot("property-$kind-none.png")
                js("document.querySelector('$segment button:last-child').click()")
                waitJs("document.querySelector('$segment button:last-child')?.getAttribute('aria-pressed')==='true' && document.querySelector('.mobile-property-hint').textContent.includes('创建记录时填写')")
                waitJs("document.querySelector('.mobile-property-preview > div')?.textContent==='$expected'")
            }
            screenshot("property-$kind.png")
            if (kind == "relation" || kind == "relation-single") {
                val expected = if (kind == "relation") 2 else 1
                val trial = "[data-relation-preview]"
                val selected = "$trial .eidos-mobile-selected-options button"
                waitJs("document.querySelectorAll('.mobile-link-samples span').length===$expected")
                js("document.querySelector('.mobile-try-relation').click()")
                waitJs("document.querySelectorAll('$trial [role=option]').length===4")
                waitJs("document.querySelectorAll('$selected').length===$expected")
                val lastTitle = if (expected == 1) "生活清单" else "书店巡礼"
                val option = "[...document.querySelectorAll('$trial [role=option]')].find(b=>b.textContent.includes('$lastTitle'))"
                waitJs("(()=>{const b=$option;if(!b)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()")
                js("($option).click()")
                val updated = if (expected == 1) 1 else 3
                waitJs("document.querySelectorAll('$selected').length===$updated && ($option).getAttribute('aria-selected')==='true'")
                screenshot("try-$kind.png")
                js("document.querySelector('$selected').click()")
                waitJs("document.querySelectorAll('$selected').length===${updated-1}")
                js("(()=>{const input=document.querySelector('$trial input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$lastTitle');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
                waitJs("document.querySelectorAll('$trial [role=option]').length===1 && !!($option)")
                js("document.querySelector('$trial .mobile-cell-confirm').click()")
                waitJs("!document.querySelector('$trial') && document.querySelectorAll('.mobile-link-samples span').length===$expected")
                js("document.querySelector('.mobile-try-relation').click()")
                waitJs("document.querySelectorAll('$selected').length===$expected")
                js("window.eidosLeave('back')")
                waitJs("!document.querySelector('$trial') && !!document.querySelector('.mobile-try-relation')")
            }
            if (kind == "multi-select") assertEquals("true", js("!document.querySelector('.mobile-option-default')"))
            if (kind == "select") {
                waitJs("document.querySelector('.mobile-option-default span')?.textContent==='想去'")
                js("document.querySelector('.mobile-option-default').click()")
                waitJs("!!document.querySelector('.mobile-option-defaults [aria-pressed=true]')")
                screenshot("option-default.png")
                js("document.querySelector('.mobile-option-defaults button:nth-child(3)').click()")
                waitJs("document.querySelector('.mobile-option-default span')?.textContent==='已走访'")
                js("document.querySelector('.mobile-option-edit').click()")
                waitJs("document.querySelector('.mobile-option-page input')?.value==='想去'")
                screenshot("option-edit.png")
                val directory = ".mobile-option-header button:last-child"
                val row = "[data-directory=options] [data-directory-row=option]"
                fun typeOption(selector:String, value:String) = js("(()=>{const input=document.querySelector('$selector');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
                js("document.querySelector('$directory').click()")
                waitJs("document.querySelectorAll('$row').length===3 && document.querySelector('$row[aria-current=true]')?.textContent==='想去'")
                screenshot("option-directory.png")
                typeOption("[data-directory=options] input", "走访")
                waitJs("document.querySelectorAll('$row').length===1")
                js("document.querySelector('$row').click()")
                waitJs("document.querySelector('.mobile-option-page input')?.value==='已走访'")
                typeOption(".mobile-option-page input", " ")
                waitJs("!!document.querySelector('.mobile-option-page [role=alert]') && document.querySelector('.mobile-option-page .mobile-cell-confirm').disabled")
                typeOption(".mobile-option-page input", "已去过")
                js("document.querySelector('$directory').click()")
                waitJs("document.querySelector('[data-directory=options] input')?.value==='走访'")
                typeOption("[data-directory=options] input", "")
                waitJs("document.querySelectorAll('$row').length===3")
                js("document.querySelector('$row').click()")
                waitJs("!!document.querySelector('[data-directory=options] [role=alert]')")
                screenshot("option-unsaved.png")
                js("window.eidosLeave('back')")
                waitJs("document.querySelector('.mobile-option-page input')?.value==='已去过'")
                js("document.querySelector('.mobile-option-page .mobile-cell-confirm').click()")
                waitJs("document.querySelector('.mobile-option-default span')?.textContent==='已去过' && document.querySelector('.mobile-option-edit span')?.textContent==='想去'")
                js("document.querySelector('.mobile-option-edit').click()")
                waitJs("document.querySelector('.mobile-option-page input')?.value==='想去'")
                js("document.querySelector('.mobile-option-delete').click()")
                waitJs("!!document.querySelector('.mobile-option-page [data-delete]')")
                screenshot("option-delete.png")
                js("window.eidosLeave('back')")
                waitJs("document.querySelector('.mobile-option-page input')?.value==='想去'")
                js("document.querySelector('.mobile-option-page .mobile-property-colors button:nth-child(10)').click()")
                js("document.querySelector('.mobile-option-page .mobile-cell-confirm').click()")
                waitJs("document.querySelector('.mobile-option-edit span')?.dataset.eidosFileOptionColor==='blue'")
                js("document.querySelector('.mobile-option-add').click()")
                waitJs("document.querySelector('.mobile-option-page input')?.value===''")
                fun name(value:String) = js("(()=>{const input=document.querySelector('.mobile-option-page input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'$value');input.dispatchEvent(new Event('input',{bubbles:true}));})()")
                name("想去")
                waitJs("document.querySelector('.mobile-option-page .mobile-cell-confirm')?.disabled===true && !!document.querySelector('.mobile-option-page [role=alert]')")
                screenshot("option-duplicate.png")
                name("计划中")
                waitJs("document.querySelector('.mobile-option-page .mobile-cell-confirm')?.disabled===false")
                js("document.querySelector('.mobile-option-page .mobile-cell-confirm').click()")
                waitJs("document.querySelectorAll('.mobile-option-edit').length===4")
            }
            js("document.querySelector('.mobile-property-page .mobile-choice-actions button').click()")
            waitJs("!document.querySelector('.mobile-property-page')")
        }
        js("document.querySelector('.eidos-mobile-settings-page:not([hidden]) > header button[aria-label=关闭]').click()")
        waitJs("!document.querySelector('.eidos-mobile-fields-sheet')")
    }

    private fun captureFieldPage(kind: String, prefix: String = "field") {
        // WebView callbacks run outside the Compose test clock. Wait for both layers.
        compose.waitForIdle()
        compose.waitUntil(5000) {
            var aligned = false
            compose.runOnUiThread {
                val decor = compose.activity.window.decorView
                val web = findWeb(decor)!!
                val status = androidx.core.view.ViewCompat.getRootWindowInsets(decor)!!
                    .getInsets(androidx.core.view.WindowInsetsCompat.Type.statusBars()).top
                val origin = IntArray(2)
                web.getLocationInWindow(origin)
                aligned = kotlin.math.abs(origin[1] - status) <= 2
            }
            aligned
        }
        screenshot("$prefix-$kind.png")
    }

    private fun awaitWebFrame() {
        val frame = CountDownLatch(1)
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)
            if (web == null) frame.countDown()
            else
                web.postVisualStateCallback(
                    0,
                    object : WebView.VisualStateCallback() {
                        override fun onComplete(requestId: Long) {
                            web.postOnAnimation { web.postOnAnimation { frame.countDown() } }
                        }
                    },
                )
        }
        assertTrue(frame.await(10, TimeUnit.SECONDS))
    }

    private fun screenshot(name: String) {
        awaitWebFrame()
        // Wait for the submitted WebView frame to reach the emulator compositor.
        android.os.SystemClock.sleep(500)
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
            .uiAutomation
            .takeScreenshot()
            .let { bitmap ->
                File(compose.activity.getExternalFilesDir(null), name).outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
                bitmap.recycle()
            }
    }

    @Test
    fun emptyMarkdownTasksSurviveSaveAndReopen() {
        val app = compose.activity.application
        val id = "task-roundtrip-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val note = runBlocking { repository.create("", "Tasks", "markdown") }
        File(root, note).writeText("# Tasks\n\n- [x] Done\n- [ ] Pending\n  - [x] Nested\n- [x]\n- [ ]\n")
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) { model.state.value.files.isNotEmpty() && !model.state.value.busy }
            repeat(3) { round ->
                compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
                compose.waitUntil(15_000) { model.state.value.webFile != null }
                waitJs("document.querySelectorAll('[contenteditable=true] [role=checkbox]').length === 5")
                assertEquals("3", js("document.querySelectorAll('[contenteditable=true] [role=checkbox][aria-checked=true]').length"))
                assertEquals("2", js("Array.from(document.querySelectorAll('[contenteditable=true] [role=checkbox]')).filter(item=>item.textContent.trim()==='').length"))
                if (round == 0) {
                    js("(()=>{const editor=document.querySelector('[contenteditable=true]');editor.focus();const r=document.createRange();r.selectNodeContents(editor.querySelector('h1'));r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);document.execCommand('insertText',false,' saved');})()")
                    compose.waitUntil(15_000) { File(root, note).readText().contains("Tasks saved") }
                }
                js("window.eidosLeave('back')")
                compose.waitUntil(15_000) { model.state.value.webFile == null }
                val saved = File(root, note).readText()
                assertTrue(Regex("(?m)^- \\[ \\][ \\t]*$").containsMatchIn(saved))
                assertTrue(Regex("(?m)^- \\[x\\][ \\t]*$").containsMatchIn(saved))
                assertTrue(saved.contains("Nested"))
            }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun sharedEditorsPersistToLocalFilesAndIgnoreRetiredNativePreference() {
        val app = compose.activity.application
        app.getSharedPreferences("editor", 0).edit().putBoolean("web", false).commit()
        val id = "web-test-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val note = runBlocking { repository.create("", "Web note", "markdown") }
        File(root, note).writeText("# Shared Markdown\n\nOriginal text\n")
        val data = runBlocking { repository.create("", "Web data", "eidos") }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) {
                model.state.value.files.isNotEmpty() && !model.state.value.busy
            }
            compose.runOnUiThread { model.open(runBlocking { repository.file(note) }) }
            compose.waitUntil(15_000) { model.state.value.webFile != null }
            waitJs(
                "document.querySelector('[contenteditable=true]') !== null && document.querySelector('.eme-mobile-toolbar') !== null"
            )
            assertTrue(js("document.body.innerText").contains("Shared Markdown"))
            var firstWeb: WebView? = null
            compose.runOnUiThread { firstWeb = findWeb(compose.activity.window.decorView) }
            js("window.editorShellMarker = 'retained'")
            assertEquals("true", js("document.querySelector('.markdown-page > .tools') === null"))
            compose.runOnUiThread { findWeb(compose.activity.window.decorView)!!.requestFocus() }
            js(
                "(()=>{const t=document.querySelector('[contenteditable=true] p').firstChild;const r=document.createRange();r.selectNodeContents(t);getSelection().removeAllRanges();getSelection().addRange(r);document.dispatchEvent(new Event('selectionchange'));})()"
            )
            js("document.querySelector('button[aria-label=文字格式]').click()")
            waitJs("document.querySelector('.eme-mobile-panel') !== null")
            js("document.querySelector('button[aria-label=加粗]').click()")
            compose.waitUntil(15_000) { File(root, note).readText().contains("**Original text**") }
            js(
                """
                (() => {
                  const native = window.EidosAndroid;
                  window.markdownSaveCount = 0;
                  window.EidosAndroid = { postMessage(raw) {
                    const message = JSON.parse(raw);
                    window.lastSession = message.session;
                    if (message.method === 'markdown.save') window.markdownSaveCount++;
                    native.postMessage(raw);
                  }};
                  const editor = document.querySelector('[contenteditable=true]');
                  editor.focus();
                  const range = document.createRange(); range.selectNodeContents(editor); range.collapse(false);
                  getSelection().removeAllRanges(); getSelection().addRange(range);
                  let count = 0;
                  const type = () => {
                    document.execCommand('insertText', false, 'z');
                    if (++count < 12) setTimeout(type, 10); else window.typingDone = true;
                  };
                  type();
                })()
            """
                    .trimIndent()
            )
            waitJs("window.typingDone === true")
            compose.waitUntil(15_000) { File(root, note).readText().contains("zzzzzzzzzzzz") }
            assertEquals("1", js("window.markdownSaveCount"))
            js("document.execCommand('insertText', false, 'background-flushed')")
            compose.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
            runBlocking {
                kotlinx.coroutines.withTimeout(15_000) {
                    while (!File(root, note).readText().contains("background-flushed")) kotlinx
                        .coroutines
                        .delay(20)
                }
            }
            compose.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
            compose.runOnUiThread {
                assertSame(firstWeb, findWeb(compose.activity.window.decorView))
            }
            js(
                "document.querySelector('[contenteditable=true]').focus(); const r = document.createRange(); r.selectNodeContents(document.querySelector('[contenteditable=true]')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r)"
            )
            assertEquals(
                "true",
                js("document.querySelector('main').getBoundingClientRect().height > 100"),
            )
            screenshot("embedded-markdown.png")
            assertEquals(
                "true",
                js(
                    "document.querySelector('.eme-mobile-toolbar').getBoundingClientRect().bottom <= innerHeight + 1"
                ),
            )
            js(
                "window.retiredSession = window.lastSession; document.execCommand('insertText', false, 'exit-flushed'); window.eidosLeave('back')"
            )
            compose.waitUntil(15_000) { model.state.value.webFile == null }
            assertTrue(File(root, note).readText().contains("Original text"))
            assertTrue(File(root, note).readText().contains("**"))
            assertTrue(File(root, note).readText().contains("exit-flushed"))
            compose.runOnUiThread { model.open(runBlocking { repository.file(data) }) }
            compose.waitUntil(15_000) {
                model.state.value.webFile?.path == data && !model.state.value.busy
            }
            waitJs("document.querySelector('.mobile-view-switcher') !== null")
            compose.runOnUiThread {
                assertSame(firstWeb, findWeb(compose.activity.window.decorView))
            }
            assertEquals("\"retained\"", js("window.editorShellMarker"))
            js(
                """
                (() => {
                  const reply = window.eidosReply;
                  const activeSession = window.lastSession;
                  window.eidosReply = (id, result) => {
                    if (id === 'session-check') window.sessionChecked = true;
                    else reply(id, result);
                  };
                  window.EidosAndroid.postMessage(JSON.stringify({id:'stale-leave',session:window.retiredSession,method:'leave',params:{mode:'back'}}));
                  window.EidosAndroid.postMessage(JSON.stringify({id:'session-check',session:activeSession,method:'editor.ready'}));
                })()
            """
                    .trimIndent()
            )
            waitJs("window.sessionChecked === true")
            assertEquals(data, model.state.value.webFile?.path)
            createMobileView("gallery")
            waitJs(
                "document.querySelector('.mobile-view-switcher')?.textContent.includes('画廊') === true"
            )
            assertEquals("null", js("document.querySelector('[role=alert]')?.textContent ?? null"))
            waitJs("document.querySelector('button.mobile-new-record')?.disabled === false")
            js("document.querySelector('button.mobile-new-record').click()")
            waitJs("document.querySelector('textarea[aria-label=标题]')?.disabled === false")
            assertEquals(
                "true",
                js("document.querySelector('main').getBoundingClientRect().height > 100"),
            )
            compose.runOnUiThread { findWeb(compose.activity.window.decorView)!!.requestFocus() }
            js(
                "(()=>{const t=document.querySelector('textarea[aria-label=标题]');t.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'WebView record');t.dispatchEvent(new Event('input',{bubbles:true}));})()"
            )
            waitJs("document.querySelector('textarea[aria-label=标题]')?.title === 'WebView record'")
            assertEquals(
                "true",
                js("document.activeElement === document.querySelector('textarea[aria-label=标题]')"),
            )
            js("document.activeElement.blur()")
            waitJs("document.querySelector('textarea[aria-label=标题]')?.value === 'WebView record'")
            waitJs("document.querySelector('[role=alert]') === null")
            screenshot("embedded-record.png")
            // Read through the same serialized canonical Runtime transport, without ending its
            // session.
            val snapshot = runBlocking {
                repository.embeddedRuntime(data, "getSnapshot", org.json.JSONObject())
            }
            assertNotNull(snapshot)
            js("document.querySelector('.mobile-create-record header button:last-child').click()")
            waitJs("document.querySelector('textarea[aria-label=标题]') === null")
            js("window.eidosLeave('back')")
            compose.waitUntil(15_000) { model.state.value.webFile == null }
            val saved = runBlocking { repository.loadEidos(data) }
            assertEquals(1, saved.rows.size)
            assertTrue(saved.views.any { it.name == "画廊" })
            assertTrue(saved.rows.toString().contains("WebView record"))
            File(root, "broken.eidos").writeText("not a SQLite database")
            compose.runOnUiThread { model.open(runBlocking { repository.file("broken.eidos") }) }
            compose.waitUntil(15_000) { model.state.value.webFile?.path == "broken.eidos" }
            waitJs("Boolean(document.querySelector('[role=alert]')?.textContent)")
            compose.waitUntil(15_000) {
                compose
                    .onAllNodes(
                        SemanticsMatcher.keyIsDefined(
                            androidx.compose.ui.semantics.SemanticsProperties.ProgressBarRangeInfo
                        )
                    )
                    .fetchSemanticsNodes()
                    .isEmpty()
            }
            compose.onNodeWithContentDescription("返回文件").performClick()
            compose.waitUntil(15_000) { model.state.value.webFile == null }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
            app.getSharedPreferences("editor", 0).edit().putBoolean("web", true).commit()
        }
    }
}
