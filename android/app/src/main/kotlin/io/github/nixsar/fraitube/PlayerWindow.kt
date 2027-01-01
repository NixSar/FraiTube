package io.github.nixsar.fraitube

import android.Manifest
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout

/**
 * A web view that keeps its page running while it is not on screen, for as long as a video plays:
 * with the screen off, behind another app, or shrunk into picture-in-picture.
 */
internal class BackgroundWebView(context: Context) : WebView(context) {
    var keepRunning = false

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(if (keepRunning) View.VISIBLE else visibility)
    }

    /** Tells the page again whether it is on screen, after `keepRunning` changed. */
    fun applyVisibility() {
        onWindowVisibilityChanged(windowVisibility)
    }
}

/**
 * Holds the web view's full screen part, which Android tells on its own when the screen goes off:
 * like the web view, it counts as on screen for as long as the page keeps running.
 */
private class FullscreenFrame(context: Context, private val webView: BackgroundWebView) : FrameLayout(context) {
    override fun dispatchWindowVisibilityChanged(visibility: Int) {
        super.dispatchWindowVisibilityChanged(if (webView.keepRunning) View.VISIBLE else visibility)
    }

    fun applyVisibility() {
        dispatchWindowVisibilityChanged(windowVisibility)
    }
}

/**
 * What the phone does around a playing video: fullscreen with the fitting rotation, a screen that
 * stays awake, picture-in-picture, and the notification that keeps playback going out of sight.
 * The page reports the video's state; this class never plays anything itself.
 */
internal class PlayerWindow(
    private val activity: Activity,
    private val container: FrameLayout,
    private val webView: BackgroundWebView,
    private val cameraAccess: CameraAccess
) {
    private var hasVideo = false
    private var playing = false
    private var width = 16
    private var height = 9
    private var title = ""
    private var hasPrevious = false
    private var hasNext = false
    private var askedForNotifications = false

    private var fullscreenView: FullscreenFrame? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null

    /** True while the video fills the screen or the app is shrunk into picture-in-picture: the page then needs no room kept for the system bars. */
    val coversScreen: Boolean
        get() = fullscreenView != null || activity.isInPictureInPictureMode

    /** An empty picture: a video with no frame yet shows the player's own background through it. */
    private val blankPoster = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)

    /**
     * Handles the page's wish to show one of its parts fullscreen, keeps Android's own placeholder off a
     * video that has no picture yet, and passes on the page's wish to use the camera.
     */
    val chromeClient = object : WebChromeClient() {
        override fun getDefaultVideoPoster(): Bitmap = blankPoster

        override fun onPermissionRequest(request: PermissionRequest) = cameraAccess.onRequest(request)

        override fun onPermissionRequestCanceled(request: PermissionRequest) = cameraAccess.onCanceled(request)

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreenView != null) {
                callback.onCustomViewHidden()
                return
            }
            val frame = FullscreenFrame(activity, webView)
            frame.setBackgroundColor(Color.BLACK)
            frame.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            fullscreenView = frame
            fullscreenCallback = callback
            container.addView(frame, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            activity.window.insetsController?.let {
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                it.hide(WindowInsets.Type.systemBars())
            }
            applyRotation()
            container.requestApplyInsets()
        }

        override fun onHideCustomView() {
            val frame = fullscreenView ?: return
            container.removeView(frame)
            frame.removeAllViews()
            fullscreenView = null
            fullscreenCallback = null
            activity.window.insetsController?.show(WindowInsets.Type.systemBars())
            applyRotation()
            container.requestApplyInsets()
        }
    }

    /**
     * The page's report: whether it shows a video, whether that plays, its picture's shape, its title,
     * and whether Previous and Next lead to a video. Call on the main thread.
     */
    fun onPlayerState(hasVideo: Boolean, playing: Boolean, width: Int, height: Int, title: String, hasPrevious: Boolean, hasNext: Boolean) {
        this.hasVideo = hasVideo
        this.playing = hasVideo && playing
        if (width > 0 && height > 0) {
            this.width = width
            this.height = height
        }
        this.title = title
        this.hasPrevious = hasPrevious
        this.hasNext = hasNext

        webView.keepRunning = this.playing
        showInSession()
        if (this.playing) {
            main.removeCallbacks(restAgain)
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        applyRotation()
        activity.setPictureInPictureParams(pictureInPictureParams())

        main.removeCallbacks(stopService)
        if (!hasVideo) {
            // A video that reloads has no picture for a moment. Out of sight the service could not be
            // started again, so it ends only when no video has come back after a while.
            main.postDelayed(stopService, STOP_DELAY_MS)
        } else {
            if (this.playing) {
                askForNotificationsOnce()
            }
            showService()
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val stopService = Runnable {
        PlaybackService.stop(activity)
        session.isActive = false
    }

    /** A page woken to play that did not start rests again when the app is out of sight. */
    private val restAgain = Runnable {
        webView.keepRunning = playing
        applyVisibility()
    }

    /**
     * Tells Android about the video, so the media keys of headphones, the lock screen and the
     * notification's buttons reach it.
     */
    private val session = MediaSession(activity, "FraiTube").apply {
        setCallback(object : MediaSession.Callback() {
            override fun onPlay() = setPlaying(true)
            override fun onPause() = setPlaying(false)
            override fun onStop() = setPlaying(false)
            override fun onSkipToPrevious() = step(false)
            override fun onSkipToNext() = step(true)
        }, main)
    }

    private fun showInSession() {
        if (!hasVideo) {
            return
        }
        var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP
        if (hasPrevious) {
            actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
        }
        if (hasNext) {
            actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
        }
        val state = if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        session.setPlaybackState(
            PlaybackState.Builder().setActions(actions).setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (playing) 1f else 0f).build()
        )
        session.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title.ifEmpty { "FraiTube" }).build())
        session.isActive = true
    }

    private fun applyVisibility() {
        webView.applyVisibility()
        fullscreenView?.applyVisibility()
    }

    private fun showService() {
        try {
            PlaybackService.show(activity, title, playing, hasPrevious, hasNext, session.sessionToken)
        } catch (error: IllegalStateException) {
            // Android refuses to start the service while the app is out of sight; it starts when the app is back in front.
        }
    }

    /** The app is in front again: a video's service that Android refused out of sight starts now. */
    fun onResume() {
        if (hasVideo) {
            showService()
        }
    }

    /** Leaves fullscreen. True when the video was fullscreen. */
    fun leaveFullscreen(): Boolean {
        if (fullscreenView == null) {
            return false
        }
        webView.evaluateJavascript("document.exitFullscreen()", null)
        return true
    }

    /** Shrinks the app into a small floating video. True when it did. */
    fun enterPictureInPicture(): Boolean = hasVideo && activity.enterPictureInPictureMode(pictureInPictureParams())

    /**
     * The user leaves the app: a playing video carries on in picture-in-picture. Android 12 and newer do
     * this by themselves. Not when the app itself just opened a picker or a link, which is no leaving.
     */
    fun onUserLeaveHint(openedByApp: Boolean) {
        if (playing && !openedByApp && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            enterPictureInPicture()
        }
    }

    /** Tells the page whether only the video should show. */
    fun onPictureInPictureChanged(inPictureInPicture: Boolean) {
        webView.evaluateJavascript("window.fraitubeAndroid && window.fraitubeAndroid.setPictureInPicture($inPictureInPicture)", null)
        container.requestApplyInsets()
    }

    /**
     * The notification's button or a media key: asks the page to play or pause. Out of sight the page
     * of a paused video rests, and the web view plays nothing in a resting page, so it is woken first.
     */
    fun setPlaying(play: Boolean) {
        if (play) {
            wake()
        }
        webView.evaluateJavascript("window.fraitubeAndroid && window.fraitubeAndroid.setPlaying($play)", null)
    }

    private fun wake() {
        if (!hasVideo) {
            return
        }
        webView.keepRunning = true
        applyVisibility()
        main.removeCallbacks(restAgain)
        main.postDelayed(restAgain, WAKE_MS)
    }

    /** The notification's Previous or Next button, or a media key: asks the page to open that video, which then plays. */
    fun step(next: Boolean) {
        wake()
        webView.evaluateJavascript("window.fraitubeAndroid && window.fraitubeAndroid.step($next)", null)
    }

    fun release() {
        main.removeCallbacks(stopService)
        main.removeCallbacks(restAgain)
        session.release()
        PlaybackService.stop(activity)
    }

    /** A wide video turns the screen to landscape while fullscreen; a tall one, and everything else, follows how the phone is held. */
    private fun applyRotation() {
        activity.requestedOrientation = if (fullscreenView != null && width > height) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    private fun pictureInPictureParams(): PictureInPictureParams {
        // Android accepts shapes between about 1:2.39 and 2.39:1.
        val ratio = (width.toDouble() / height).coerceIn(0.42, 2.39)
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational((ratio * 1000).toInt(), 1000))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(playing)
        }
        return builder.build()
    }

    /** From Android 13 on, showing the notification needs the user's yes; playback goes on either way. */
    private fun askForNotificationsOnce() {
        if (askedForNotifications || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return
        }
        askedForNotifications = true
        if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATIONS_REQUEST)
        }
    }

    private companion object {
        const val STOP_DELAY_MS = 5_000L

        /** How long a page woken to play has to start, long enough for another video to load first. */
        const val WAKE_MS = 30_000L
        const val NOTIFICATIONS_REQUEST = 4201
    }
}
