package space.eidos.android

import android.app.Activity
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.annotation.Keep
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayInputStream
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Isolated on-device editor benchmark: a bare [WebView] on a throwaway empty
 * activity, serving the INSTALLED target APK's editor assets, backed by a synthetic
 * in-memory `EidosAndroid` bridge. No app activity, no spaces, no real files.
 *
 * Built to run unchanged against an old installed APK and a new one: test code only
 * uses framework/test APIs present in both (no compile-time reference to production
 * classes), and the bridge speaks the public `bridge.ts` protocol
 * (`init`/`markdown.save`/`editor.ready`/`leave`/`keyboard.hide`).
 *
 * Run (device/emulator must be booted; APK of interest already installed):
 *   adb install -r app-debug.apk
 *   adb install -r app-debug-androidTest.apk
 *   adb shell am instrument -w -r \
 *     -e class space.eidos.android.EditorWebViewBenchmarkTest#benchmark100BlockEditor \
 *     -e benchmarkBlocks 100 \
 *     space.eidos.android.dev.test/space.eidos.android.EidosTestRunner
 *   adb shell am instrument -w -r \
 *     -e class space.eidos.android.EditorWebViewBenchmarkTest#benchmark1000BlockEditor \
 *     -e benchmarkBlocks 1000 \
 *     space.eidos.android.dev.test/space.eidos.android.EidosTestRunner
 *
 * Results are logged under tag `EditorWebViewBench` (adb logcat -s EditorWebViewBench)
 * as WebView timing samples. Timings are reported, not asserted: no pass/fail budget,
 * so old-vs-new runs compare like-for-like numbers. Structural checks (editor ready,
 * flush lost no text, fold UI absent) DO fail the test.
 */
class EditorWebViewBenchmarkTest {

    private var scenario: ActivityScenario<*>? = null
    private var webView: WebView? = null
    private lateinit var bridge: MockBridge

    @After
    fun tearDown() {
        val view = webView
        if (view != null) {
            runOnMain { (view.parent as? ViewGroup)?.removeView(view); view.destroy() }
            webView = null
        }
        scenario?.close()
        scenario = null
    }

    @Test
    fun benchmark100BlockEditor() = benchmark(100)

    @Test
    fun benchmark1000BlockEditor() = benchmark(1000)

    private fun benchmark(blocksArg: Int) {
        val blocks =
            InstrumentationRegistry.getArguments().getString("benchmarkBlocks")
                ?.toIntOrNull() ?: blocksArg
        require(blocks in 1..10000) { "benchmarkBlocks out of range: $blocks" }
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        Log.i(TAG, "start blocks=$blocks package=${context.packageName}")

        val session = UUID.randomUUID().toString()
        bridge = MockBridge(session, syntheticMarkdown(blocks))
        val pageFinished = CountDownLatch(1)

        val launchStart = SystemClock.elapsedRealtime()
        val launched = ActivityScenario.launch(androidx.activity.ComponentActivity::class.java)
        scenario = launched
        lateinit var activity: Activity
        val activityLatch = CountDownLatch(1)
        launched.onActivity {
            activity = it
            activityLatch.countDown()
        }
        assertTrue("empty host activity did not start", activityLatch.await(15, TimeUnit.SECONDS))

        var openMs = -1L
        runOnMain {
            val view = WebView(activity)
            webView = view
            view.layoutParams =
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                )
            activity.setContentView(view)
            view.measure(
                android.view.View.MeasureSpec.makeMeasureSpec(1080, android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(2400, android.view.View.MeasureSpec.EXACTLY),
            )
            view.layout(0, 0, 1080, 2400)
            view.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                setSupportMultipleWindows(false)
                javaScriptCanOpenWindowsAutomatically = false
                mediaPlaybackRequiresUserGesture = true
            }
            view.webChromeClient = WebChromeClient()
            view.addJavascriptInterface(bridge, "EidosAndroid")
            bridge.attach(view)
            view.webViewClient =
                object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        view.evaluateJavascript("window.eidosOpen(${JSONObject.quote(session)})", null)
                        pageFinished.countDown()
                    }

                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: WebResourceRequest,
                    ): WebResourceResponse? = intercept(context.assets, request)

                    override fun onReceivedError(
                        view: WebView,
                        request: WebResourceRequest,
                        error: android.webkit.WebResourceError,
                    ) {
                        if (request.isForMainFrame) {
                            Log.e(TAG, "main-frame error ${error.errorCode} ${error.description}")
                        }
                    }
                }
            view.loadUrl(EDITOR_URL)
        }
        assertTrue("page load timed out", pageFinished.await(60, TimeUnit.SECONDS))
        waitForJs(
            "document.documentElement.dataset.editorSession !== undefined && " +
                "!!document.querySelector('.eme-content-editable') && typeof window.eidosFlush === 'function'",
            60_000,
        )
        waitForJs(
            "(()=>{const e=document.querySelector('.eme-content-editable');return !!e && e.children.length>0})()",
            10_000,
        )
        openMs = SystemClock.elapsedRealtime() - launchStart

        val readyState = evalJson(FOLD_JS)
        Log.i(TAG, "openMs=$openMs ready(active=$blocks blocks) fold=$readyState")
        // Each synthetic block is a heading + a paragraph, so Lexical children are
        // between blocks and 2*blocks; the last marker proves the tail loaded.
        assertTrue(
            "editor blocks not loaded: children=${readyState.optInt("blocks")}",
            readyState.optInt("blocks") in blocks..(2 * blocks),
        )
        assertEquals(
            "true",
            evalJs(
                "document.querySelector('.eme-content-editable')?.textContent.includes(" +
                    "${JSONObject.quote("Block ${blocks - 1} paragraph")})"
            ),
        )

        // Focused typing at the end of the document: one token per rAF, timed
        // inside WebView, from input dispatch to the second animation frame.
        focusEndOfDocument()
        val tokenMs = ArrayList<Double>(TYPING_TOKENS)
        val inputMs = ArrayList<Double>(TYPING_TOKENS)
        for (i in 0 until TYPING_TOKENS) {
            val token = " bench$i"
            evalJs(insertTextJs(token, i))
            waitForJs("window.__benchRender === $i", 30_000)
            tokenMs += evalJs("window.__benchLastRenderMs").toDouble()
            inputMs += evalJs("window.__benchInputMs").toDouble()
        }
        val sorted = tokenMs.sorted()
        val median = sorted[sorted.size / 2]
        val p95 = sorted[kotlin.math.ceil(sorted.size * 0.95).toInt() - 1]
        Log.i(
            TAG,
            "blocks=$blocks insertText n=$TYPING_TOKENS medianMs=%.2f p95Ms=%.2f maxMs=%.2f inputMs=%.2f".format(
                median,
                p95,
                sorted.last(),
                inputMs.sorted()[inputMs.size / 2],
            ),
        )

        // Programmatic scroll of the editor's own scroll container, rAF interval
        // sampled inside JS over ~60 frames.
        evalJs(SCROLL_SETUP_JS)
        val scrollStart = SystemClock.elapsedRealtime()
        waitForJs("window.__benchScrollDone === true", 30_000)
        val scrollWallMs = SystemClock.elapsedRealtime() - scrollStart
        val scroll = evalJson("JSON.stringify(window.__benchScroll)")
        val intervals = scroll.optJSONArray("intervals") ?: throw AssertionError("no scroll intervals: $scroll")
        val gaps = (0 until intervals.length()).map { intervals.getDouble(it) }
        val longGaps = gaps.count { it > LONG_FRAME_MS }
        Log.i(
            TAG,
            "blocks=$blocks scroll frames=${gaps.size} durationMs=${scroll.optDouble("durationMs")} " +
                "wallMs=$scrollWallMs meanMs=%.2f maxMs=%.2f framesOver${LONG_FRAME_MS}ms=$longGaps".format(
                    gaps.average(),
                    gaps.maxOrNull() ?: 0.0,
                ),
        )

        // Flush must deliver every typed token to the (mock) save before leaving:
        // the final saved text contains all original blocks and all tokens.
        evalJs("window.__benchFlush=null;window.eidosFlush().then(()=>window.__benchFlush='ok',e=>window.__benchFlush=String(e))")
        waitForJs("window.__benchFlush === 'ok'", 60_000)
        waitForJs("window.__benchSaved === true", 10_000)
        val saved = bridge.savedText ?: throw AssertionError("eidosFlush completed but nothing was saved")
        val missingBlocks = (0 until blocks).filter { saved.indexOf("Block $it paragraph") < 0 }
        val missingTokens = (0 until TYPING_TOKENS).filter { !saved.contains("bench$it") }
        Log.i(
            TAG,
            "blocks=$blocks flush savedChars=${saved.length} saveCalls=${bridge.saveCalls} " +
                "missingBlocks=${missingBlocks.size} missingTokens=${missingTokens.size} fold=$readyState",
        )
        assertTrue("flush lost blocks: ${missingBlocks.take(5)}", missingBlocks.isEmpty())
        assertTrue("flush lost tokens: ${missingTokens.take(5)}", missingTokens.isEmpty())

        // Heading folding is disabled in shared mobile options: no fold UI, nothing folded.
        assertEquals("fold trigger present (folding enabled?)", 0, readyState.optInt("foldTriggers"))
        assertEquals("heading marked folded", 0, readyState.optInt("foldedHeadings"))

        Log.i(
            TAG,
            ("RESULT blocks=$blocks openMs=$openMs medianMs=%.2f p95Ms=%.2f scrollMaxMs=%.2f " +
                "scrollFramesOver$LONG_FRAME_MS=$longGaps savedChars=${saved.length} " +
                "foldTriggers=${readyState.optInt("foldTriggers")} foldedHeadings=${readyState.optInt("foldedHeadings")}").format(
                    median,
                    p95,
                    gaps.maxOrNull() ?: 0.0,
                ),
        )
    }

    /** Same asset serving as production `EmbeddedEditorScreen`, minus document images. */
    private fun intercept(assets: android.content.res.AssetManager, request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        if (uri.scheme != "https" || uri.host != EDITOR_HOST || request.method != "GET") return blocked()
        val path = uri.path.orEmpty()
        if (!path.startsWith("/editor/") || path.split('/').any { it == ".." }) return blocked()
        val name = path.removePrefix("/")
        return try {
            if (name == "editor/index.html") {
                val html =
                    assets.open(name).bufferedReader().use { it.readText() }
                        .replace("__EIDOS_PLUGIN_NONCE__", "bench")
                        .replace("__EIDOS_LOCALE__", "en")
                        .replace(
                            "<html lang=\"en\">",
                            "<html lang=\"en\" class=\"light\" style=\"background:#ffffff;color-scheme:light\">",
                        )
                WebResourceResponse("text/html", "UTF-8", ByteArrayInputStream(html.toByteArray(Charsets.UTF_8)))
            } else {
                val mime =
                    when (name.substringAfterLast('.')) {
                        "html" -> "text/html"
                        "js" -> "text/javascript"
                        "css" -> "text/css"
                        "woff2" -> "font/woff2"
                        "woff" -> "font/woff"
                        "ttf" -> "font/ttf"
                        else -> "application/octet-stream"
                    }
                WebResourceResponse(mime, "UTF-8", assets.open(name))
            }
        } catch (e: Exception) {
            Log.e(TAG, "asset miss $name: ${e.message}")
            blocked()
        }
    }

    private fun blocked() =
        WebResourceResponse(
            "text/plain",
            "UTF-8",
            403,
            "Forbidden",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0)),
        )

    private fun focusEndOfDocument() {
        evalJs(
            """
            (() => {
              const editor = document.querySelector('.eme-content-editable');
              editor.focus({preventScroll:true});
              const last = editor.lastElementChild;
              const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
              let node = walker.nextNode(); let tail = node;
              while (node) { tail = node; node = walker.nextNode(); }
              const range = document.createRange();
              if (tail) range.setStart(tail, tail.length); else range.setStart(last, 0);
              range.collapse(true);
              const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
              return true;
            })()
            """.trimIndent()
        )
        waitForJs("getSelection()?.isCollapsed === true && document.activeElement === document.querySelector('.eme-content-editable')", 10_000)
    }

    private fun insertTextJs(token: String, index: Int): String {
        val editor = "document.querySelector('.eme-content-editable')"
        return """
            (() => {
              requestAnimationFrame(() => {
              const start = performance.now();
              const common = {
                bubbles: true, cancelable: true, composed: true,
                inputType: 'insertText', data: ${JSONObject.quote(token)}
              };
              const before = new InputEvent('beforeinput', common);
              $editor.dispatchEvent(before);
              if (!before.defaultPrevented) {
                document.execCommand('insertText', false, ${JSONObject.quote(token)});
              }
              queueMicrotask(() => { window.__benchInputMs = performance.now() - start; });
              requestAnimationFrame(() => requestAnimationFrame(() => {
                window.__benchRender = $index;
                window.__benchLastRenderMs = performance.now() - start;
              }));
              });
              return true;
            })()
            """.trimIndent()
    }

    private fun evalJs(script: String): String {
        val latch = CountDownLatch(1)
        var result: String? = null
        var error: Throwable? = null
        runOnMain {
            try {
                webView!!.evaluateJavascript(script) {
                    result = it
                    latch.countDown()
                }
            } catch (t: Throwable) {
                error = t
                latch.countDown()
            }
        }
        if (!latch.await(30, TimeUnit.SECONDS)) throw TimeoutException("evaluateJavascript timed out")
        error?.let { throw it }
        return result ?: "null"
    }

    private fun evalJson(script: String): JSONObject {
        val raw = evalJs(script)
        val text =
            if (raw.startsWith("\"")) org.json.JSONTokener(raw).nextValue() as String else raw
        return JSONObject(text)
    }

    private fun waitForJs(expression: String, timeoutMs: Long) {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        var lastError: Throwable? = null
        while (SystemClock.elapsedRealtime() < deadline) {
            try {
                if (evalJs(expression) == "true") return
            } catch (t: Throwable) {
                lastError = t
            }
            Thread.sleep(8)
        }
        val dump =
            runCatching {
                evalJs(
                    "JSON.stringify({url:location.href,ready:window.__benchReady,session:document.documentElement.dataset.editorSession,editor:!!document.querySelector('.eme-content-editable'),root:document.querySelector('#root')?.innerHTML?.slice(0,300)})"
                )
            }.getOrElse { "<dump failed: ${it.message}>" }
        throw AssertionError("Timed out (${timeoutMs}ms) waiting for: $expression\nDOM=$dump", lastError)
    }

    private fun runOnMain(block: () -> Unit) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) block()
        else instrumentation.runOnMainSync(block)
    }

    /** Synthetic in-memory bridge speaking the `bridge.ts` protocol. No disk, no repo. */
    @Keep
    private class MockBridge(private val session: String, initialText: String) {
        @Volatile var savedText: String? = null
        @Volatile var saveCalls = 0
        private var currentText = initialText

        @Volatile private var web: WebView? = null

        fun attach(view: WebView) {
            web = view
        }

        @JavascriptInterface
        fun postMessage(raw: String) {
            val message = runCatching { JSONObject(raw) }.getOrNull() ?: return
            if (message.optString("session") != session) return
            val id = message.optString("id")
            val method = message.optString("method")
            val params = message.optJSONObject("params") ?: JSONObject()
            val result =
                runCatching {
                    when (method) {
                        "init" ->
                            JSONObject()
                                .put("path", "bench.md")
                                .put("kind", "markdown")
                                .put("dark", false)
                                .put("text", currentText)
                                .put("digest", "bench-0")
                                .put("recovered", false)
                        "markdown.save" -> {
                            val text = params.getString("text")
                            synchronized(this) {
                                currentText = text
                                savedText = text
                                saveCalls++
                            }
                            JSONObject().put("digest", "bench-$saveCalls").put("path", "bench.md").put("text", text)
                        }
                        "plugin.catalog" -> org.json.JSONArray()
                        // editor.ready / markdown.saveState / leave / keyboard.hide …
                        else -> JSONObject.NULL
                    }
                }
            val reply =
                result.fold(
                    { value -> JSONObject().put("ok", true).put("value", value) },
                    { error -> JSONObject().put("ok", false).put("error", error.message ?: "mock error") },
                )
            val view = web ?: return
            view.post {
                view.evaluateJavascript(
                    "window.eidosReply(${JSONObject.quote(id)},$reply);window.__benchSaved=${savedText != null}",
                    null,
                )
            }
        }
    }

    private companion object {
        const val TAG = "EditorWebViewBench"
        const val EDITOR_HOST = "appassets.androidplatform.net"
        const val EDITOR_URL = "https://$EDITOR_HOST/editor/index.html"
        const val TYPING_TOKENS = 20
        const val LONG_FRAME_MS = 50.0

        // Runs once just before focus: counts blocks, fold UI, announces readiness.
        // evalJson below re-runs this (cheap reads) each time it is referenced.
        val FOLD_JS =
            """
            (() => {
              const editor = document.querySelector('.eme-content-editable');
              const blocks = editor ? editor.children.length : 0;
              const result = {
                blocks,
                foldTriggers: document.querySelectorAll('.eme-fold-trigger').length,
                foldedHeadings: document.querySelectorAll('.eme-heading-folded').length,
                foldedBlocks: document.querySelectorAll('.eme-block-folded').length
              };
              window.__benchReady = blocks > 0;
              return JSON.stringify(result);
            })()
            """.trimIndent()

        val SCROLL_SETUP_JS =
            """
            (() => {
              const editor = document.querySelector('.eme-content-editable');
              let scroller = editor;
              while (scroller && scroller !== document.body) {
                const s = getComputedStyle(scroller);
                if (/(auto|scroll)/.test(s.overflowY)) break;
                scroller = scroller.parentElement;
              }
              if (!scroller || scroller === document.body) scroller = document.scrollingElement;
              const max = scroller.scrollHeight - scroller.clientHeight;
              window.__benchScrollDone = false;
              window.__benchScroll = null;
              const intervals = [];
              let last = performance.now(); const t0 = last; let frames = 0;
              const step = () => {
                const now = performance.now();
                intervals.push(now - last); last = now; frames++;
                scroller.scrollTop = Math.min(max, (frames / 60) * max);
                if (frames < 60) requestAnimationFrame(step);
                else {
                  window.__benchScroll = {durationMs: performance.now() - t0, intervals};
                  window.__benchScrollDone = true;
                }
              };
              requestAnimationFrame(step);
              return true;
            })()
            """.trimIndent()

        fun syntheticMarkdown(blocks: Int): String = buildString {
            for (i in 0 until blocks) {
                append("## Heading ").append(i).append("\n\n")
                append("Block ").append(i)
                    .append(" paragraph. Lorem ipsum dolor sit amet, consectetur adipiscing elit ")
                    .append("sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.\n\n")
            }
        }
    }
}
