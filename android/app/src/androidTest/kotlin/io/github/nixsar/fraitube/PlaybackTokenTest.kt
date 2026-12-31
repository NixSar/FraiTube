package io.github.nixsar.fraitube

import android.media.AudioManager
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The video played first: a night walk through a busy city, in 4K. */
private const val FIRST_VIDEO = "SiryvrStb8E"

/**
 * Plays five videos from YouTube, muted, and counts the playback tokens YouTube rejects. It needs
 * the internet, and it passes only when every video plays and no token is rejected. The argument way
 * picks the way of reaching YouTube, "vision", "mobile" or "desktop", which every video must come through.
 * Without it that is the way the app starts with, "vision".
 */
@RunWith(AndroidJUnit4::class)
class PlaybackTokenTest {
    @Test
    fun youtubeAcceptsThePlaybackTokens() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        // Granted here, so Android's question about notifications does not cover the app.
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, "android.permission.POST_NOTIFICATIONS")
        context.getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)

        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            lateinit var page: WebView
            scenario.onActivity { activity ->
                val field = MainActivity::class.java.getDeclaredField("webView")
                field.isAccessible = true
                page = field.get(activity) as WebView
            }
            val answers = LinkedBlockingQueue<String>()

            /** Runs an expression that returns text in the app's page. */
            fun run(expression: String): String {
                scenario.onActivity { page.evaluateJavascript(expression) { answers.add(it ?: "null") } }
                val answer = answers.poll(15, TimeUnit.SECONDS) ?: error("The page did not answer")
                return JSONTokener(answer).nextValue() as? String ?: ""
            }

            fun waitFor(what: String, seconds: Int, expression: String): String {
                repeat(seconds) {
                    val answer = run(expression)
                    if (answer.isNotEmpty()) return answer
                    Thread.sleep(1000)
                }
                error("Waited $seconds seconds for $what")
            }

            waitFor("the app's page", 60, "(() => window.fraitube && typeof window.fraitube.search === 'function' ? 'ready' : '')()")

            val way = InstrumentationRegistry.getArguments().getString("way") ?: "vision"
            run("(() => { window.fraitube.setSetting('debug.youtubeWay', ${JSONObject.quote(way)}).then(() => { window.__way = 'set' }); return '' })()")
            waitFor("the way of reaching YouTube", 10, "(() => window.__way ?? '')()")

            // Every fresh token the player asks for after the first follows a rejection by YouTube.
            val wrapped = run(
                """(() => {
                  const api = window.fraitube
                  const original = api.refreshPoToken
                  window.__test = { rejected: 0, limited: 0, ids: '', error: '' }
                  try { api.refreshPoToken = (...args) => { window.__test.rejected += 1; return original.apply(api, args) } } catch (error) { /* reported below */ }
                  api.search({ query: '4K city walk', filter: 'videos' }).then(
                    (found) => {
                      const others = found.videos.map((video) => video.isLive ? '' : video.id).filter((id) => id && id !== '$FIRST_VIDEO')
                      window.__test.ids = ['$FIRST_VIDEO', ...others.slice(0, 4)].join(',')
                    },
                    (error) => { window.__test.error = String(error) }
                  )
                  return api.refreshPoToken !== original ? 'wrapped' : 'not wrapped'
                })()"""
            )
            assertEquals("wrapped", wrapped)

            val ids = waitFor("search results", 60, "(() => window.__test.error ? 'error ' + window.__test.error : window.__test.ids)()").split(',')
            assertEquals("Search found: $ids", 5, ids.size)

            val report = StringBuilder()
            var played = 0
            for (id in ids) {
                run("(() => { location.hash = '/watch/$id'; return 'ok' })()")
                // Seconds that really played; a video can start in its middle, where it was left before.
                var seconds = 0
                var position = -1.0
                var text = ""
                for (tick in 0 until 60) {
                    Thread.sleep(1000)
                    val state = JSONObject(
                        run(
                            """(() => {
                              const video = document.querySelector('.player video')
                              const message = document.querySelector('.player .message')
                              const text = message ? message.textContent.trim() : ''
                              if (/limiting/i.test(text)) window.__test.limited += 1
                              return JSON.stringify({ seconds: video ? video.currentTime : -1, text })
                            })()"""
                        )
                    )
                    val now = state.getDouble("seconds")
                    if (position >= 0 && now - position in 0.5..2.0) seconds += 1
                    position = now
                    text = state.getString("text")
                    if (seconds >= 10) break
                }
                // Asked only of a video that played: its playback is kept, so YouTube is not asked again.
                val came = if (seconds < 10) "nowhere" else {
                    run(
                        """(() => {
                          window.__test.came = ''
                          window.fraitube.getPlayback('$id').then(
                            ({ files, sabr }) => { window.__test.came = files ? 'vision' : ({ 1: 'desktop', 2: 'mobile' })[sabr?.clientInfo.clientName] ?? 'nowhere' },
                            () => { window.__test.came = 'nowhere' }
                          )
                          return ''
                        })()"""
                    )
                    waitFor("the way of $id", 15, "(() => window.__test.came)()")
                }
                if (seconds >= 10 && came == way) played += 1
                report.append("$id played $seconds s through $came, message \"$text\"; ")
                run("(() => { document.querySelector('.player video')?.pause(); return 'ok' })()")
            }

            val counts = JSONObject(run("(() => JSON.stringify(window.__test))()"))
            val summary = "way $way; played $played of ${ids.size}, rejected tokens ${counts.getInt("rejected")}, " +
                "seconds showing the limiting message ${counts.getInt("limited")}; $report"
            assertEquals(summary, ids.size, played)
            assertEquals(summary, 0, counts.getInt("rejected"))
            assertTrue(summary, counts.getInt("limited") == 0)
        }
    }
}
