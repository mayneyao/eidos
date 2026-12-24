package space.eidos.android

import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class MarkdownTextEditingTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun urlSupportsNativeLongPressAndSingleCharacterBackspace() {
        withMarkdown("https://example.com/page") { file ->
            touch("(()=>{const t=document.querySelector('.eme-content-editable a span').firstChild;const r=document.createRange();r.setStart(t,8);r.setEnd(t,15);return r.getBoundingClientRect()})()", 700)
            waitJs("!!getSelection()?.toString()")
            assertEquals("true", js("document.querySelector('.eme-content-editable a').closest('[contenteditable=false]')===null"))
            js("(()=>{const root=document.querySelector('.eme-content-editable');root.focus();const t=root.querySelector('a span').firstChild;const r=document.createRange();r.setStart(t,t.length);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r)})()")
            js("requestAnimationFrame(()=>requestAnimationFrame(()=>window.testCaretReady=true))")
            waitJs("window.testCaretReady===true && getSelection().isCollapsed")
            InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DEL)
            waitJs("document.querySelector('.eme-content-editable').textContent==='https://example.com/pag'")
            waitJs("document.querySelector('.eme-content-editable a').getAttribute('href')==='https://example.com/pag'")
            js("window.eidosFlush().then(()=>window.testFlushed=true)")
            waitJs("window.testFlushed===true")
            assertEquals("https://example.com/pag", file.readText())
        }
    }

    @Test
    fun touchAfterCalloutAcceptsNativeKeyboardInput() {
        withMarkdown("> [!note] Tail\n> Keep") { file ->
            touch("(()=>{const root=document.querySelector('.eme-content-editable');const r=root.querySelector('[data-lexical-decorator]').getBoundingClientRect();return {left:r.left+40,top:r.bottom+24,width:4,height:4}})()")
            waitJs("document.querySelector('.eme-content-editable').lastElementChild.tagName==='P'")
            typeIntoFocusedEditor("New paragraph")
            waitJs("document.querySelector('.eme-content-editable').textContent.includes('New paragraph')")
            js("window.eidosFlush().then(()=>window.testFlushed=true)")
            waitJs("window.testFlushed===true")
            assertTrue(file.readText().contains("New paragraph"))
        }
    }

    @Test
    fun richEditingAutosavesWithoutSourceMode() {
        val body = "从五台山出发，沿广州路向西走。\n\n## 下午的书店\n\n- 先锋书店 · 广州路 173 号\n- 山外书店 · 上海路\n\n晚一点去街角喝杯咖啡。"
        withMarkdown(body, true) { file ->
            // Rich-only: no native source action and no source bridge are reachable.
            compose.waitUntil(5000) { compose.onAllNodesWithContentDescription("编辑 Markdown 源码").fetchSemanticsNodes().isEmpty() }
            waitJs("typeof window.eidosEditSource==='undefined' && !document.querySelector('.note-source textarea') && !!document.querySelector('.eme-content-editable')")
            // Native bar identifies the file by name; body keeps the 17px/1.65
            // reading scale inside ~20px gutters.
            compose.onNodeWithText("南京散步路线").assertIsDisplayed()
            compose.onNodeWithContentDescription("本地版本已保存").assertIsDisplayed()
            waitJs("(()=>{const e=document.querySelector('.eme-content-editable');if(!e)return false;const s=getComputedStyle(e);const r=e.getBoundingClientRect();return s.fontSize==='17px'&&Math.abs(parseFloat(s.lineHeight)/parseFloat(s.fontSize)-1.65)<0.02&&r.left>=18&&r.left<=24})()")
            touch("document.querySelector('.eme-content-editable p span').getBoundingClientRect()")
            js("(()=>{const root=document.querySelector('.eme-content-editable');root.focus();const t=root.querySelector('p span').firstChild;const r=document.createRange();r.setStart(t,t.length);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r)})()")
            js("requestAnimationFrame(()=>requestAnimationFrame(()=>window.richCaretReady=true))")
            waitJs("window.richCaretReady===true && getSelection().isCollapsed")
            typeIntoFocusedEditor("draft")
            waitJs("document.querySelector('.eme-content-editable').textContent.includes('draft')")
            js("window.eidosFlush().then(()=>window.richFlushed=true)")
            waitJs("window.richFlushed===true")
            assertTrue(file.readText().contains("draft"))
            assertTrue(file.readText().contains("从五台山出发"))
        }
    }

    @Test
    fun recoveredDraftOpensInRichEditorAndFlushes() {
        withMarkdown("原文", draft = "草稿正文") { file ->
            // A prior draft (including one written by the removed source mode)
            // recovers into the rich editor, never a source textarea.
            waitJs("document.querySelector('.eme-content-editable')?.textContent.includes('草稿正文') && !document.querySelector('.note-source textarea') && typeof window.eidosEditSource==='undefined'")
            assertEquals("原文", file.readText())
            js("window.eidosFlush().then(()=>window.draftSaved=true)")
            waitJs("window.draftSaved===true")
            assertEquals("草稿正文", file.readText())
        }
    }

    private fun withMarkdown(markdown: String, sample: Boolean = false, draft: String? = null, check: (File) -> Unit) {
        val app = compose.activity.application
        val id = "markdown-selection-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        val path = runBlocking {
            if (sample) repository.create(repository.create("", "城市漫游", "folder"), "南京散步路线", "markdown")
            else repository.create("", "Selection", "markdown")
        }
        val file = root.resolve(path)
        file.writeText(markdown)
        if (draft != null) runBlocking {
            repository.saveDraft(repository.readText(path).copy(text = draft))
        }
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) { !model.state.value.busy }
            compose.runOnUiThread { model.open(runBlocking { repository.file(path) }) }
            waitJs("!!document.querySelector('.eme-content-editable') && typeof window.eidosFlush==='function'")
            check(file)
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    private fun typeIntoFocusedEditor(text: String) {
        waitJs("document.hasFocus() && document.activeElement?.isContentEditable && getSelection()?.isCollapsed")
        compose.waitUntil(5000) {
            var ready = false
            compose.runOnUiThread {
                val web = findWeb(compose.activity.window.decorView)
                ready = web != null && web.hasFocus() && web.hasWindowFocus() &&
                    web.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java).isActive(web)
            }
            ready
        }
        // Deliver committed text via WebView's native IME connection. Injected
        // hardware keys may remain uncommitted in the active IME's candidate bar.
        lateinit var connection: android.view.inputmethod.InputConnection
        compose.runOnUiThread {
            val web = requireNotNull(findWeb(compose.activity.window.decorView))
            connection = requireNotNull(web.onCreateInputConnection(android.view.inputmethod.EditorInfo()))
        }
        val committed = CountDownLatch(1)
        val handler = connection.handler ?: android.os.Handler(android.os.Looper.getMainLooper())
        handler.post {
            if (connection.commitText(text, 1)) committed.countDown()
        }
        assertTrue("WebView did not accept text", committed.await(5, TimeUnit.SECONDS))
    }

    private fun touch(rectangle: String, duration: Long = 60) {
        val point = JSONObject(JSONTokener(js("JSON.stringify((()=>{const r=$rectangle;return {x:r.left+r.width/2,y:r.top+r.height/2,width:innerWidth}})())")).nextValue() as String)
        val origin = IntArray(2)
        var scale = 1f
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)!!
            web.getLocationOnScreen(origin)
            scale = web.width / point.getDouble("width").toFloat()
        }
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val start = android.os.SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val pointer = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_FINGER }
            val coordinates = MotionEvent.PointerCoords().apply {
                x = origin[0] + point.getDouble("x").toFloat() * scale
                y = origin[1] + point.getDouble("y").toFloat() * scale
                pressure = 1f; size = 1f
            }
            val event = MotionEvent.obtain(start, android.os.SystemClock.uptimeMillis(), action, 1,
                arrayOf(pointer), arrayOf(coordinates), 0, 0, 1f, 1f, 0, 0,
                android.view.InputDevice.SOURCE_TOUCHSCREEN, 0)
            instrumentation.sendPointerSync(event)
            event.recycle()
            if (action == MotionEvent.ACTION_DOWN) android.os.SystemClock.sleep(duration)
        }
        instrumentation.waitForIdleSync()
    }

    private fun findWeb(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (index in 0 until view.childCount) findWeb(view.getChildAt(index))?.let { return it }
        return null
    }

    private fun js(script: String): String {
        val latch = CountDownLatch(1)
        var result = "false"
        compose.runOnUiThread {
            val web = findWeb(compose.activity.window.decorView)
            if (web == null || web.progress < 100) latch.countDown()
            else web.evaluateJavascript(script) { result = it; latch.countDown() }
        }
        assertTrue(latch.await(10, TimeUnit.SECONDS))
        return result
    }

    private fun waitJs(expression: String) {
        try {
            compose.waitUntil(30_000) { js(expression) == "true" }
        } catch (failure: androidx.compose.ui.test.ComposeTimeoutException) {
            throw AssertionError(expression + "\n" + js("JSON.stringify({html:document.querySelector('.eme-content-editable')?.innerHTML,focus:document.activeElement?.outerHTML,selection:getSelection()?.toString(),anchor:getSelection()?.anchorOffset})"), failure)
        }
    }
}
