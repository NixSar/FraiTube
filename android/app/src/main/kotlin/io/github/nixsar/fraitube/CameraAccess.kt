package io.github.nixsar.fraitube

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.net.Uri
import android.webkit.PermissionRequest

/**
 * Lets the app's own page, and nothing else, see the camera's picture to scan a sync code. Android's
 * question comes up when the page first asks. Everything else a page may ask for is refused.
 */
internal class CameraAccess(private val activity: Activity, private val ownOrigin: String) {
    private var pending: PermissionRequest? = null

    /** The page's wish. Called on the main thread. */
    fun onRequest(request: PermissionRequest) {
        if (!allows(request.origin, request.resources) || pending != null) {
            request.deny()
            return
        }
        if (isGranted()) {
            request.grant(CAMERA_ONLY)
            return
        }
        pending = request
        activity.requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_CODE)
    }

    fun onCanceled(request: PermissionRequest) {
        if (pending == request) {
            pending = null
        }
    }

    /** Takes the answer to Android's question. True when the question was this one. */
    fun onResult(requestCode: Int): Boolean {
        if (requestCode != CAMERA_CODE) {
            return false
        }
        val request = pending ?: return true
        pending = null
        if (isGranted()) request.grant(CAMERA_ONLY) else request.deny()
        return true
    }

    private fun isGranted(): Boolean =
        activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    /** True for the app's own page asking for the picture alone, without the microphone. */
    fun allows(origin: Uri, resources: Array<String>): Boolean =
        origin.toString().trimEnd('/') == ownOrigin && resources.contentEquals(CAMERA_ONLY)

    private companion object {
        const val CAMERA_CODE = 4104
        val CAMERA_ONLY = arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
    }
}
