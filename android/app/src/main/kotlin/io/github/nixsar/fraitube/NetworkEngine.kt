package io.github.nixsar.fraitube

import android.annotation.SuppressLint
import android.content.Context
import android.net.http.HttpEngine
import android.net.http.HttpException
import android.net.http.UploadDataProvider
import android.net.http.UploadDataSink
import android.net.http.UrlRequest
import android.net.http.UrlResponseInfo
import android.os.Build
import android.os.ext.SdkExtensions
import java.io.IOException
import java.io.InputStream
import java.net.URL
import java.nio.ByteBuffer
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** An answer whose body is read as it arrives. */
internal class EngineAnswer(val status: Int, val statusText: String, val headers: List<Pair<String, String>>, val body: InputStream)

/**
 * Chrome's network code as Android itself carries it, on phones with Android 14 or with Android 12
 * and 13 kept up to date by Google. It keeps no cookies and no cache.
 */
@SuppressLint("NewApi")
internal class NetworkEngine private constructor(context: Context) {
    private val threads = Executors.newCachedThreadPool()
    private val engine: HttpEngine =
        HttpEngine.Builder(context.applicationContext).setEnableBrotli(true).setEnableHttp2(true).setEnableQuic(true).build()

    /** Makes a request and returns its answer once the headers are here. Redirects go only where `allowed` accepts. */
    fun open(url: URL, method: String, headers: Map<String, String>, body: ByteArray?, allowed: (URL) -> Boolean): EngineAnswer {
        val exchange = Exchange(allowed)
        val builder = engine.newUrlRequestBuilder(url.toString(), threads, exchange).setHttpMethod(method)
        for ((name, value) in headers) {
            builder.addHeader(name, value)
        }
        if (body != null) {
            builder.setUploadDataProvider(BodyProvider(body), threads)
        }
        val request = builder.build()
        request.start()
        val info = try {
            exchange.started.get(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (error: ExecutionException) {
            throw IOException(error.cause?.message ?: "The request failed", error.cause)
        } catch (_: TimeoutException) {
            request.cancel()
            throw IOException("The server did not answer in time")
        }
        return EngineAnswer(info.httpStatusCode, info.httpStatusText, info.headers.asList.map { it.key to it.value }, Body(request, exchange))
    }

    private sealed interface Event {
        data object Data : Event
        data object End : Event
        class Failure(val error: IOException) : Event
    }

    private class Exchange(private val allowed: (URL) -> Boolean) : UrlRequest.Callback {
        val started = CompletableFuture<UrlResponseInfo>()
        val events = LinkedBlockingQueue<Event>()

        override fun onRedirectReceived(request: UrlRequest, info: UrlResponseInfo, next: String) {
            val accepted = try {
                URL(next).let { isPlainAddress(it) && allowed(it) }
            } catch (_: IOException) {
                false
            }
            if (accepted) {
                request.followRedirect()
            } else {
                fail(IOException("Redirect refused to ${next.substringBefore('?')}"))
                request.cancel()
            }
        }

        override fun onResponseStarted(request: UrlRequest, info: UrlResponseInfo) {
            started.complete(info)
        }

        override fun onReadCompleted(request: UrlRequest, info: UrlResponseInfo, buffer: ByteBuffer) {
            events.add(Event.Data)
        }

        override fun onSucceeded(request: UrlRequest, info: UrlResponseInfo) {
            events.add(Event.End)
        }

        override fun onFailed(request: UrlRequest, info: UrlResponseInfo?, error: HttpException) =
            fail(IOException(error.message ?: "The request failed", error))

        override fun onCanceled(request: UrlRequest, info: UrlResponseInfo?) = fail(IOException("The request was stopped"))

        private fun fail(error: IOException) {
            started.completeExceptionally(error)
            events.add(Event.Failure(error))
        }
    }

    /** Asks for the next piece only when the one before is used up, so a slow reader slows the download. */
    private class Body(private val request: UrlRequest, private val exchange: Exchange) : InputStream() {
        private val buffer: ByteBuffer = ByteBuffer.allocateDirect(BUFFER_BYTES).apply { limit(0) }
        private var ended = false

        @Volatile
        private var closed = false

        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(target: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) {
                return 0
            }
            while (!buffer.hasRemaining()) {
                if (ended) {
                    return -1
                }
                if (closed) {
                    throw IOException("The answer was closed")
                }
                buffer.clear()
                request.read(buffer)
                when (val event = exchange.events.poll(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                    Event.Data -> buffer.flip()
                    Event.End -> {
                        ended = true
                        buffer.limit(0)
                    }
                    is Event.Failure -> {
                        ended = true
                        buffer.limit(0)
                        throw event.error
                    }
                    null -> {
                        ended = true
                        buffer.limit(0)
                        request.cancel()
                        throw IOException("The server stopped sending")
                    }
                }
            }
            val size = minOf(length, buffer.remaining())
            buffer.get(target, offset, size)
            return size
        }

        override fun close() {
            closed = true
            if (!ended) {
                request.cancel()
            }
        }
    }

    private class BodyProvider(private val body: ByteArray) : UploadDataProvider() {
        private var position = 0

        override fun getLength(): Long = body.size.toLong()

        override fun read(sink: UploadDataSink, buffer: ByteBuffer) {
            val size = minOf(buffer.remaining(), body.size - position)
            buffer.put(body, position, size)
            position += size
            sink.onReadSucceeded(false)
        }

        override fun rewind(sink: UploadDataSink) {
            position = 0
            sink.onRewindSucceeded()
        }
    }

    companion object {
        private const val TIMEOUT_SECONDS = 60L
        private const val BUFFER_BYTES = 65_536

        /** Android 12's extension version that brought the network code to phones older than Android 14. */
        private const val FIRST_EXTENSION = 7

        private val available: Boolean
            get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) >= FIRST_EXTENSION

        @Volatile
        private var shared: NetworkEngine? = null

        /** The app's one engine, or null on a phone without it. */
        fun of(context: Context): NetworkEngine? = when {
            !available -> null
            else -> shared ?: synchronized(this) { shared ?: NetworkEngine(context).also { shared = it } }
        }
    }
}
