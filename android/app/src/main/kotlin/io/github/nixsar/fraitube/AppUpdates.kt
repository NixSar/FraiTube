package io.github.nixsar.fraitube

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

private fun isPlainHttps(url: URL): Boolean = url.protocol == "https" && url.port == -1 && url.userInfo == null

/** True for the one address the update check asks: FraiTube's latest release on GitHub. */
internal fun isReleaseCheckAddress(url: URL): Boolean =
    isPlainHttps(url) && url.host == "api.github.com" && url.path == "/repos/NixSar/FraiTube/releases/latest" && url.query == null

/** True for a file of a FraiTube release on GitHub, where an update download starts. */
internal fun isReleaseFileAddress(url: URL): Boolean =
    isPlainHttps(url) && url.host == "github.com" && url.path.startsWith("/NixSar/FraiTube/releases/download/")

/** True for the servers GitHub sends a release file's download on to. */
internal fun isReleaseRedirectAddress(url: URL): Boolean =
    isPlainHttps(url) && (url.host == "release-assets.githubusercontent.com" || url.host == "objects.githubusercontent.com")

private const val PROGRESS_INTERVAL_MS = 250L

/**
 * Saves a download into the target file only when it has the size and SHA-256 GitHub lists for it;
 * otherwise nothing is kept. Reports the bytes received now and then, and once more at the end.
 */
internal fun saveChecked(input: InputStream, size: Long, sha256: String, target: File, progress: (Long) -> Unit) {
    val partial = File(target.path + ".part")
    val digest = MessageDigest.getInstance("SHA-256")
    var received = 0L
    var lastSent = 0L
    try {
        partial.outputStream().use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) {
                    break
                }
                received += read
                if (received > size) {
                    throw IOException("The download is bigger than GitHub said")
                }
                digest.update(buffer, 0, read)
                output.write(buffer, 0, read)
                val now = SystemClock.uptimeMillis()
                if (now - lastSent >= PROGRESS_INTERVAL_MS) {
                    lastSent = now
                    progress(received)
                }
            }
        }
        val found = digest.digest().joinToString("") { "%02x".format(it) }
        if (received != size || found != sha256.lowercase()) {
            throw IOException("The downloaded file does not match the checksum GitHub lists, so it was deleted")
        }
        target.delete()
        if (!partial.renameTo(target)) {
            throw IOException("The download could not be saved")
        }
        progress(received)
    } catch (error: IOException) {
        partial.delete()
        throw error
    }
}

/**
 * Updates from GitHub: the check's requests, the download of the new APK into the app's own cache,
 * checked against its SHA-256, the hand-over to Android's installer, which asks the user to confirm,
 * and the notification that a newer version is out.
 */
internal class AppUpdates(
    private val activity: Activity,
    private val deliver: (callId: String, ok: Boolean, value: String) -> Unit,
    private val progress: (received: Long) -> Unit
) {
    /** The update check's requests, which reach only FraiTube's latest release. */
    val requests = NativeRequests("FraiTube", ::isReleaseCheckAddress, methods = setOf("GET"))

    private val file = File(activity.cacheDir, "FraiTube-update.apk")

    @Volatile
    private var downloaded = false

    /** True while a download runs. */
    private val downloading = AtomicBoolean(false)

    private val installStatus = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val callId = intent.getStringExtra(EXTRA_CALL_ID) ?: return
            when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    val confirm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(Intent.EXTRA_INTENT)
                    }
                    if (confirm == null) {
                        deliver(callId, false, "The update was not installed")
                    } else {
                        activity.startActivity(confirm)
                    }
                }
                PackageInstaller.STATUS_SUCCESS -> deliver(callId, true, "")
                PackageInstaller.STATUS_FAILURE_ABORTED -> deliver(callId, false, "The install was canceled")
                // Android updates an app only from a file signed with the same key.
                PackageInstaller.STATUS_FAILURE_CONFLICT -> deliver(callId, false, "Android refused the update, because this copy of FraiTube is signed with another key")
                else -> deliver(callId, false, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "The update was not installed")
            }
        }
    }

    init {
        val filter = IntentFilter(ACTION_INSTALL_STATUS)
        // Only FraiTube holds the permission, so other apps cannot send fake install answers.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.registerReceiver(installStatus, filter, activity.internalPermission(), null, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            activity.registerReceiver(installStatus, filter, activity.internalPermission(), null)
        }
    }

    fun release() {
        activity.unregisterReceiver(installStatus)
    }

    /** Downloads a release file of the given size and SHA-256; the answer is an empty text, or the error. */
    fun download(callId: String, address: String, size: String, sha256: String) {
        val url = try {
            URL(address)
        } catch (error: IOException) {
            null
        }
        val bytes = size.toLongOrNull()
        // One download at a time, since every download writes the same partial file.
        if (url == null || !isPlainAddress(url) || !isReleaseFileAddress(url) || bytes == null || bytes <= 0 || bytes > MAX_UPDATE_BYTES ||
            !SHA256.matches(sha256) ||
            !downloading.compareAndSet(false, true)
        ) {
            answer(callId, false, "Request refused")
            return
        }
        downloaded = false
        thread {
            try {
                open(url).use { input -> saveChecked(input, bytes, sha256, file, progress) }
                downloaded = true
                answer(callId, true, "")
            } catch (error: IOException) {
                answer(callId, false, error.message ?: "The download failed")
            } catch (error: IllegalArgumentException) {
                answer(callId, false, error.message ?: "The download failed")
            } finally {
                downloading.set(false)
            }
        }
    }

    /** Opens the download, following GitHub's redirects only to its file servers. */
    private fun open(start: URL): InputStream {
        val connection = connectFollowingRedirects(start, "GET", null, { isReleaseFileAddress(it) || isReleaseRedirectAddress(it) }) { connection, _ ->
            connection.setRequestProperty("User-Agent", "FraiTube")
        }
        val status = connection.responseCode
        if (status != 200) {
            connection.disconnect()
            throw IOException("GitHub answered $status")
        }
        return connection.inputStream
    }

    /** Hands the downloaded file to Android's installer, which asks the user to confirm. */
    fun install(callId: String) {
        if (!downloaded) {
            answer(callId, false, "Request refused")
            return
        }
        // Android may clear the app's cache while FraiTube is in the background.
        if (!file.isFile) {
            downloaded = false
            answer(callId, false, FILE_GONE)
            return
        }
        thread {
            val installer = activity.packageManager.packageInstaller
            var sessionId: Int? = null
            try {
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                params.setAppPackageName(activity.packageName)
                sessionId = installer.createSession(params)
                installer.openSession(sessionId).use { session ->
                    file.inputStream().use { input ->
                        session.openWrite("FraiTube.apk", 0, file.length()).use { output ->
                            input.copyTo(output)
                            session.fsync(output)
                        }
                    }
                    val status = Intent(ACTION_INSTALL_STATUS).setPackage(activity.packageName).putExtra(EXTRA_CALL_ID, callId)
                    // The installer adds its answer to the intent, so it has to stay changeable.
                    val pending = PendingIntent.getBroadcast(activity, sessionId, status, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    session.commit(pending.intentSender)
                }
            } catch (error: IOException) {
                abandon(installer, sessionId)
                answer(callId, false, error.message ?: "The update was not installed")
            } catch (error: SecurityException) {
                abandon(installer, sessionId)
                answer(callId, false, error.message ?: "The update was not installed")
            }
        }
    }

    /** Drops an install session that failed before it was handed over, so no copy of the APK stays behind. */
    private fun abandon(installer: PackageInstaller, sessionId: Int?) {
        if (sessionId == null) {
            return
        }
        try {
            installer.abandonSession(sessionId)
        } catch (error: SecurityException) {
            // The session is already gone.
        }
    }

    /** Shows that a newer version is out, when the app may show notifications. Tapping it opens the About page. */
    fun notify(version: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val manager = activity.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Updates", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(
            activity, 0,
            Intent(activity, MainActivity::class.java).setAction(ACTION_SHOW_UPDATES).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification = Notification.Builder(activity, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_update)
            .setContentTitle("FraiTube $version is out")
            .setContentText("Tap to see it under Updates on the About page")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        manager.notify(NOTIFICATION_ID, notification)
    }

    private fun answer(callId: String, ok: Boolean, value: String) {
        activity.runOnUiThread { deliver(callId, ok, value) }
    }

    companion object {
        /** The action of the notification's tap, which opens the About page. */
        const val ACTION_SHOW_UPDATES = "io.github.nixsar.fraitube.SHOW_UPDATES"

        private const val ACTION_INSTALL_STATUS = "io.github.nixsar.fraitube.INSTALL_STATUS"
        private const val EXTRA_CALL_ID = "callId"
        private const val CHANNEL_ID = "updates"
        private const val NOTIFICATION_ID = 2

        /**
         * The largest update download, so a wrong size in GitHub's reply cannot fill the phone. The release
         * steps compare each APK with it, since every installed copy keeps the limit it was built with.
         */
        private const val MAX_UPDATE_BYTES = 16L * 1024 * 1024

        /** The Android side's answer when the downloaded file was cleared; the page offers the download again. */
        private const val FILE_GONE = "The downloaded file is gone, download it again"
        private val SHA256 = Regex("^[0-9a-f]{64}$")
    }
}
