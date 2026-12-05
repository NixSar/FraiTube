package io.github.nixsar.fraitube

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/** The addresses the update check may reach, and the check of a downloaded file against its SHA-256. */
@RunWith(AndroidJUnit4::class)
class UpdatesTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val target = File(context.cacheDir, "updates-test.apk")

    @After
    fun clean() {
        target.delete()
        File(target.path + ".part").delete()
    }

    @Test
    fun theCheckReachesOnlyFraiTubesLatestRelease() {
        assertTrue(isReleaseCheckAddress(URL("https://api.github.com/repos/NixSar/FraiTube/releases/latest")))
        assertFalse(isReleaseCheckAddress(URL("https://api.github.com/repos/someone/else/releases/latest")))
        assertFalse(isReleaseCheckAddress(URL("https://api.github.com/user")))
        assertFalse(isReleaseCheckAddress(URL("http://api.github.com/repos/NixSar/FraiTube/releases/latest")))
        assertFalse(isReleaseCheckAddress(URL("https://www.youtube.com/")))
    }

    @Test
    fun theDownloadStartsAtFraiTubesReleaseFiles() {
        assertTrue(isReleaseFileAddress(URL("https://github.com/NixSar/FraiTube/releases/download/v1.1.0/FraiTube-1.1.0.apk")))
        assertFalse(isReleaseFileAddress(URL("https://github.com/someone/else/releases/download/v1/app.apk")))
        assertFalse(isReleaseFileAddress(URL("https://github.com:8443/NixSar/FraiTube/releases/download/v1.1.0/FraiTube-1.1.0.apk")))
        assertFalse(isReleaseFileAddress(URL("https://user@github.com/NixSar/FraiTube/releases/download/v1.1.0/FraiTube-1.1.0.apk")))
    }

    @Test
    fun theDownloadFollowsGithubOnlyToItsFileServers() {
        assertTrue(isReleaseRedirectAddress(URL("https://release-assets.githubusercontent.com/github-production-release-asset/1/2")))
        assertTrue(isReleaseRedirectAddress(URL("https://objects.githubusercontent.com/github-production-release-asset-2e65be/1")))
        assertFalse(isReleaseRedirectAddress(URL("https://example.com/FraiTube-1.1.0.apk")))
        assertFalse(isReleaseRedirectAddress(URL("http://objects.githubusercontent.com/1")))
    }

    @Test
    fun aFileMatchingItsSha256IsKept() {
        val bytes = ByteArray(5000) { (it % 251).toByte() }
        var reported = 0L
        saveChecked(ByteArrayInputStream(bytes), bytes.size.toLong(), sha256(bytes), target) { reported = it }
        assertTrue(target.readBytes().contentEquals(bytes))
        assertEquals(bytes.size.toLong(), reported)
    }

    @Test
    fun aFileWithAnotherSha256IsDeleted() {
        val bytes = ByteArray(100) { 1 }
        try {
            saveChecked(ByteArrayInputStream(bytes), bytes.size.toLong(), "0".repeat(64), target) {}
            fail("A file with another SHA-256 was kept")
        } catch (error: IOException) {
            assertEquals("The downloaded file does not match the checksum GitHub lists, so it was deleted", error.message)
        }
        assertFalse(target.exists())
        assertFalse(File(target.path + ".part").exists())
    }

    @Test
    fun aFileBiggerThanGithubSaidIsDeleted() {
        val bytes = ByteArray(100) { 1 }
        try {
            saveChecked(ByteArrayInputStream(bytes), 50, sha256(bytes), target) {}
            fail("A file bigger than GitHub said was kept")
        } catch (error: IOException) {
            assertEquals("The download is bigger than GitHub said", error.message)
        }
        assertFalse(target.exists())
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
