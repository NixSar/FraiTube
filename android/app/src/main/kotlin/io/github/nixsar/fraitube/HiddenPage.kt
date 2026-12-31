package io.github.nixsar.fraitube

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.net.URL
import org.json.JSONObject

/**
 * The site a hidden page has the address of, the browser name the page and its requests carry, and its
 * size in pixels. With an `engine` its requests go through Chrome's own network code.
 */
internal class HiddenSite(val host: String, val userAgent: String, val width: Int, val height: Int, val engine: NetworkEngine?) {
    companion object {
        /** YouTube's mobile site, on this phone's screen held upright. */
        fun mobile(context: Context, engine: NetworkEngine?): HiddenSite {
            val screen = context.resources.displayMetrics
            val width = minOf(screen.widthPixels, screen.heightPixels)
            val height = maxOf(screen.widthPixels, screen.heightPixels)
            return HiddenSite("m.youtube.com", phoneUserAgent(context), width, height, engine)
        }

        /** YouTube's desktop site, on a desktop screen, under the web view's own name. */
        fun desktop(context: Context) = HiddenSite("www.youtube.com", WebSettings.getDefaultUserAgent(context), 1920, 1080, null)
    }
}

/**
 * A web view that is never shown. Its page has the address of one of YouTube's sites and holds nothing
 * of the app: YouTube's playback token is made there, and YouTube's player script runs there. The
 * page is loaded anew for every task, and every request the token needs goes through [NativeRequests].
 *
 * The page and its requests carry one browser name: YouTube compares the name with the browser the
 * token is made in, and rejects the token when the two differ.
 */
internal class HiddenPage(private val context: Context, private val site: HiddenSite) {

    private class Task(val kind: String, val payload: String, val done: (Boolean, String) -> Unit) {
        /** Handed to the page with the task, and expected back with its answer. */
        val id: String = java.util.UUID.randomUUID().toString()
        var taken = false
    }

    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<Task>()

    @Volatile
    private var current: Task? = null

    private val requests = NativeRequests(site.userAgent, ::isAllowed, engine = site.engine)

    private val html: String by lazy {
        context.assets.open("$WEB_ASSETS/hidden.html").bufferedReader().use { it.readText() }.replace("\"./", "\"$ASSET_PATH")
    }

    /** Made for the first task, so a page that is never used costs nothing. */
    private val madeView = lazy { createWebView() }
    private val webView: WebView by madeView

    /** Runs a task in a freshly loaded page, after the tasks already waiting. The answer arrives on the main thread. */
    fun run(kind: String, payload: String, done: (Boolean, String) -> Unit) {
        main.post {
            queue.addLast(Task(kind, payload, done))
            next()
        }
    }

    fun destroy() {
        main.removeCallbacksAndMessages(null)
        current = null
        queue.clear()
        if (madeView.isInitialized()) {
            webView.destroy()
        }
    }

    private fun next() {
        if (current != null) {
            return
        }
        val task = queue.removeFirstOrNull()
        if (task == null) {
            webView.loadUrl("about:blank")
            return
        }
        current = task
        webView.loadDataWithBaseURL("https://${site.host}/", html, "text/html", "utf-8", null)
        main.postDelayed({ finish(task, false, "The hidden page did not answer in time") }, TIMEOUT_MS)
    }

    private fun finish(task: Task, ok: Boolean, value: String) {
        if (current !== task) {
            return
        }
        current = null
        task.done(ok, value)
        next()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val view = WebView(context)
        view.settings.javaScriptEnabled = true
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.userAgentString = site.userAgent
        view.layout(0, 0, site.width, site.height)
        view.addJavascriptInterface(Bridge(), "FraiTubeHidden")
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val path = request.url.path ?: ""
                return when {
                    // The page itself, which is handed to the web view as text.
                    request.isForMainFrame && request.url.scheme != "https" && request.url.scheme != "http" -> null
                    request.url.host != site.host -> emptyResponse(403, "Blocked")
                    // On a phone without NetworkEngine these go out through the web view's own network code.
                    path == "/" || path == "/watch" || path == "/youtubei/v1/player" -> null
                    path.startsWith(NET_PATH) -> requests.answer(path.removePrefix(NET_PATH))
                    path.startsWith(ASSET_PATH) -> assetResponse(context, path.removePrefix(ASSET_PATH))
                    else -> emptyResponse(403, "Blocked")
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            // Android ended the process that runs the page. The task in hand fails; the app's screen
            // rebuilds everything. Left alone, Android would close the whole app.
            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                current?.let { task -> main.post { finish(task, false, "The hidden page was closed by Android") } }
                return true
            }
        }
        return view
    }

    private inner class Bridge {
        @JavascriptInterface
        fun takeTask(): String {
            val task = current ?: return ""
            synchronized(task) {
                if (task.taken) {
                    return ""
                }
                task.taken = true
            }
            return JSONObject().put("id", task.id).put("kind", task.kind).put("payload", task.payload).toString()
        }

        /** The answer of the task with this ID. An answer that arrives after its task ended is dropped. */
        @JavascriptInterface
        fun done(id: String, ok: Boolean, value: String) {
            val task = current ?: return
            if (task.id == id) {
                main.post { finish(task, ok, value) }
            }
        }

        @JavascriptInterface
        fun request(details: String, bodyBase64: String): String = requests.register(details, bodyBase64)
    }

    /** The site itself, the script of the token maker, and the service that signs the token. */
    private fun isAllowed(url: URL): Boolean =
        url.protocol == "https" && url.port == -1 && url.userInfo == null && (
            url.host == site.host ||
                url.host == "www.google.com" && url.path.startsWith("/js/") ||
                url.host == "jnn-pa.googleapis.com"
            )

    private companion object {
        const val ASSET_PATH = "/_fraitube/"
        const val NET_PATH = "/_fraitube/net/"
        const val TIMEOUT_MS = 60_000L
    }
}
