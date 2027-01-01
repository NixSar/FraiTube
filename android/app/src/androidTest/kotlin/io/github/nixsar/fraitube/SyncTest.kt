package io.github.nixsar.fraitube

import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The Android side of sync: the private sync folder's file calls, the copying in and out, the WebDAV
 * requests against a small WebDAV server run inside the test, and the saved password.
 */
@RunWith(AndroidJUnit4::class)
class SyncTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val local = File(context.cacheDir, "sync-test-local")
    private val far = File(context.cacheDir, "sync-test-far")
    private lateinit var server: MockWebServer
    private val dav = DavFiles()

    @Before
    fun start() {
        clean()
        local.mkdirs()
        far.mkdirs()
        server = MockWebServer()
        server.dispatcher = dav
        server.start()
    }

    @After
    fun stop() {
        server.shutdown()
        clean()
    }

    private fun clean() {
        local.deleteRecursively()
        far.deleteRecursively()
        File(context.filesDir, FILES_FOLDER).deleteRecursively()
        SecretStore(context, SECRET).set("")
    }

    private fun value(json: String): Any? = JSONObject(json).opt("value")

    private fun error(json: String): String = JSONObject(json).optString("error")

    @Test
    fun fileCallsWorkInsideTheSyncFolder() {
        val files = SyncFiles(context, FILES_FOLDER)
        assertEquals("", value(files.run("mkdir", "FraiTube/$OWN", "")))
        assertEquals("", value(files.run("writeFile", "FraiTube/$OWN/a.tmp", "AAEC/w==")))
        assertEquals("", value(files.run("rename", "FraiTube/$OWN/a.tmp", "FraiTube/$OWN/a")))
        assertEquals("AAEC/w==", value(files.run("readFile", "FraiTube/$OWN/a", "")))
        assertEquals("[{\"name\":\"a\",\"folder\":false}]", value(files.run("readdir", "FraiTube/$OWN", "")).toString())
        assertEquals("[{\"name\":\"$OWN\",\"folder\":true}]", value(files.run("readdir", "FraiTube", "")).toString())
        assertEquals("", value(files.run("rm", "FraiTube/$OWN/a", "")))
        assertEquals("[]", value(files.run("readdir", "FraiTube/$OWN", "")).toString())
        assertEquals("The folder does not exist", error(files.run("readdir", "FraiTube/missing", "")))
    }

    @Test
    fun fileCallsRefuseAPathOutsideTheSyncFolder() {
        val files = SyncFiles(context, FILES_FOLDER)
        val up = ".." + "/"
        assertEquals("The path leaves the sync folder", error(files.run("writeFile", "${up}outside", "AA==")))
        assertEquals("The path leaves the sync folder", error(files.run("readdir", "FraiTube/$up$up", "")))
        assertFalse(File(context.filesDir, "outside").exists())
    }

    /** Runs the same copy checks against any remote place. */
    private fun copiesInAndOut(remote: SyncRemote, put: (path: List<String>, text: String) -> Unit, has: (path: List<String>) -> Boolean) {
        val transfer = SyncTransfer(local, remote, OWN)

        // Another computer's folder with two sync files, one stray file, and a folder that is no computer's.
        remote.makeFolder(listOf("FraiTube"))
        remote.makeFolder(listOf("FraiTube", OTHER))
        remote.makeFolder(listOf("FraiTube", "notes"))
        put(listOf("FraiTube", OTHER, FILE_1), "one")
        put(listOf("FraiTube", OTHER, FILE_2), "two")
        put(listOf("FraiTube", OTHER, "readme.txt"), "stray")

        transfer.pull()
        assertEquals("one", unpack(File(local, "$OTHER/$FILE_1")))
        assertEquals("two", unpack(File(local, "$OTHER/$FILE_2")))
        assertEquals(listOf(FILE_1, FILE_2), File(local, OTHER).list()!!.sorted())
        assertFalse(File(local, "notes").exists())

        // The other computer replaces its files by one; the local copy follows.
        remote.delete(listOf("FraiTube", OTHER, FILE_1))
        remote.delete(listOf("FraiTube", OTHER, FILE_2))
        put(listOf("FraiTube", OTHER, FILE_3), "three")
        transfer.pull()
        assertEquals(listOf(FILE_3), File(local, OTHER).list()!!.sorted())

        // The phone's own files go out, and a file it no longer has is removed there.
        File(local, OWN).mkdirs()
        File(local, "$OWN/$FILE_1").writeBytes(pack("mine one"))
        File(local, "$OWN/$FILE_2").writeBytes(pack("mine two"))
        transfer.push()
        assertTrue(has(listOf("FraiTube", OWN, FILE_1)))
        assertTrue(has(listOf("FraiTube", OWN, FILE_2)))
        assertEquals(listOf(FILE_1, FILE_2), remote.list(listOf("FraiTube", OWN)).map { it.name }.sorted())

        File(local, "$OWN/$FILE_1").delete()
        transfer.push()
        assertEquals(listOf(FILE_2), remote.list(listOf("FraiTube", OWN)).map { it.name })

        // What came out reads back unchanged.
        val back = File(context.cacheDir, "sync-test-back")
        remote.read(listOf("FraiTube", OWN, FILE_2), back)
        assertEquals("mine two", unpack(back))
        back.delete()
    }

    @Test
    fun copiesThroughAFolder() {
        copiesInAndOut(
            DiskRemote(far),
            { path, text -> File(far, path.joinToString("/")).writeBytes(pack(text)) },
            { path -> File(far, path.joinToString("/")).isFile }
        )
    }

    @Test
    fun nothingIsSentToAFolderPickedDuringASync() {
        val preferences = context.getSharedPreferences("sync-test", Context.MODE_PRIVATE)
        preferences.edit().clear().commit()
        val folder = SyncFolder(preferences)
        folder.pick("content://a")
        assertNull(folder.use())
        assertEquals("content://a", folder.forStep("pull"))
        folder.pick("content://b")
        // Until the page has noted the change, a sync goes on with the folder used before.
        assertEquals("content://a", folder.forStep("push"))
        assertEquals("content://a", folder.use())
        assertNull(folder.use())
        for (direction in listOf("push", "delete")) {
            try {
                folder.forStep(direction)
                fail("$direction went to a folder nobody looked at")
            } catch (error: IOException) {
                assertTrue(error.message!!.contains("changed during the sync"))
            }
        }
        assertEquals("content://b", folder.forStep("pull"))
        assertEquals("content://b", folder.forStep("push"))
        preferences.edit().clear().commit()
    }

    /** A storage app whose answers are given, the last one again and again. */
    private class Listing(private val answers: MutableList<Bundle>, private val size: Int = 0) : ContentProvider() {
        override fun onCreate() = true

        override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?): Cursor {
            val cursor = MatrixCursor(arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE))
            cursor.addRow(arrayOf("id", "file", "application/octet-stream"))
            cursor.extras = if (answers.size > 1) answers.removeAt(0) else answers[0]
            return cursor
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            val file = File(context!!.cacheDir, "sync-test-far/large")
            RandomAccessFile(file, "rw").use { it.setLength(size.toLong()) }
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
    }

    private fun folderOf(provider: ContentProvider): FolderRemote {
        provider.attachInfo(context, ProviderInfo().apply { authority = "sync.test" })
        return FolderRemote(ContentResolver.wrap(provider), DocumentsContract.buildTreeDocumentUri("sync.test", "root"), 700)
    }

    @Test
    fun aFolderListThatIsNotWholeIsNeverTakenForAll() {
        val loading = Bundle().apply { putBoolean(DocumentsContract.EXTRA_LOADING, true) }
        val failed = Bundle().apply { putString(DocumentsContract.EXTRA_ERROR, "offline") }
        for (answer in listOf(loading, failed)) {
            try {
                folderOf(Listing(mutableListOf(answer))).list(emptyList())
                fail("An unfinished list was taken for all")
            } catch (error: IOException) {
                assertTrue(error.message!!.startsWith("The sync folder"))
            }
        }
        assertEquals(listOf("file"), folderOf(Listing(mutableListOf(loading, Bundle()))).list(emptyList()).map { it.name })
    }

    @Test
    fun aFileLargerThanASyncFileIsNotCopiedIn() {
        val remote = folderOf(Listing(mutableListOf(Bundle()), SyncTransfer.MAX_UNPACKED_BYTES.toInt() + 1))
        try {
            remote.read(listOf("file"), File(local, "part"))
            fail("A file that is too large was copied in")
        } catch (error: IOException) {
            assertEquals("The sync file is too large", error.message)
        }
    }

    @Test
    fun copiesThroughWebDav() {
        val remote = WebDavRemote(server.url("/dav/files/tester/").toString(), "tester", "pass word")
        copiesInAndOut(
            remote,
            { path, text -> dav.files["/dav/files/tester/" + path.joinToString("/")] = pack(text) },
            { path -> dav.files.containsKey("/dav/files/tester/" + path.joinToString("/")) }
        )
        // Every request carried the login.
        assertTrue(dav.logins.isNotEmpty())
        assertEquals(setOf(okhttp3.Credentials.basic("tester", "pass word", Charsets.UTF_8)), dav.logins)
    }

    @Test
    fun webDavReportsARefusedLoginAndAMissingFolder() {
        dav.refuse = true
        try {
            WebDavRemote(server.url("/dav/").toString(), "tester", "wrong").list(listOf("FraiTube"))
            fail("A refused login must throw")
        } catch (error: IOException) {
            assertEquals("The WebDAV server refused the user name or password", error.message)
        }
        dav.refuse = false
        try {
            WebDavRemote(server.url("/dav/").toString(), "tester", "pass").list(listOf("nowhere"))
            fail("A missing folder must throw")
        } catch (error: IOException) {
            assertEquals("The WebDAV server has no such folder", error.message)
        }
    }

    @Test
    fun webDavAddressesAreChecked() {
        assertNotNull(WebDavRemote.parseAddress("https://example.org/remote.php/dav/files/name"))
        assertNotNull(WebDavRemote.parseAddress(" http://192.168.1.10:8080/dav/ "))
        assertNull(WebDavRemote.parseAddress("ftp://example.org/dav"))
        assertNull(WebDavRemote.parseAddress("https://name:secret@example.org/dav"))
        assertNull(WebDavRemote.parseAddress("https://example.org/dav?x=1"))
        assertNull(WebDavRemote.parseAddress("not an address"))
    }

    @Test
    fun webDavListsAreReadWithFullAddressesAndEncodedNames() {
        val xml = """<?xml version="1.0"?>
            <D:multistatus xmlns:D="DAV:">
              <D:response><D:href>https://example.org/dav/My%20Files/</D:href>
                <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
              <D:response><D:href>/dav/My%20Files/a%2Bb.json.gz</D:href>
                <D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
              <D:response><D:href>/dav/My Files/sub/</D:href>
                <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
            </D:multistatus>"""
        val entries = WebDavRemote.parseList(xml.byteInputStream(), "/dav/My%20Files/")
        assertEquals(listOf("a+b.json.gz" to false, "sub" to true), entries.map { it.name to it.isFolder })
    }

    @Test
    fun thePasswordIsKeptEncrypted() {
        val store = SecretStore(context, SECRET)
        assertFalse(store.has())
        assertEquals("", store.get())
        store.set("pässword 123")
        assertTrue(store.has())
        assertEquals("pässword 123", SecretStore(context, SECRET).get())
        val saved = File(context.filesDir, "$SECRET.secret").readBytes()
        assertFalse(String(saved, Charsets.ISO_8859_1).contains("word 123"))
        store.set("")
        assertFalse(store.has())
    }

    @Test
    fun aDamagedFileIsSkippedAndOtherNamesAreLeftAlone() {
        val remote = DiskRemote(far)
        File(far, "FraiTube/$OTHER").mkdirs()
        File(far, "FraiTube/$OTHER/$FILE_1").writeBytes(pack("one"))
        File(far, "FraiTube/$OTHER/$FILE_2").writeText("cut off, not a gzip file")
        File(far, "FraiTube/$OWN").mkdirs()
        File(far, "FraiTube/$OWN/notes.txt").writeText("not a sync file")
        val transfer = SyncTransfer(local, remote, OWN)

        transfer.pull()
        assertEquals(listOf(FILE_1), File(local, OTHER).list()!!.sorted())

        // The damaged file is repaired on the other computer and arrives on the next run.
        File(far, "FraiTube/$OTHER/$FILE_2").writeBytes(pack("two"))
        transfer.pull()
        assertEquals(listOf(FILE_1, FILE_2), File(local, OTHER).list()!!.sorted())

        File(local, OWN).mkdirs()
        File(local, "$OWN/$FILE_3").writeBytes(pack("mine"))
        transfer.push()
        assertEquals(listOf(FILE_3, "notes.txt"), File(far, "FraiTube/$OWN").list()!!.sorted())
    }

    /** A file shaped as the page writes encrypted ones: the magic text, the length at byte 16, 32 bytes in all, and the locked part. */
    private fun sealed(length: Int): ByteArray =
        java.nio.ByteBuffer.allocate(32 + length).put("FTSYNC2\n".toByteArray()).putInt(16, length).array()

    @Test
    fun encryptedFilesAreCarriedAndCutOffOnesSkipped() {
        val name = "000001700000004-0000.ftsync"
        File(far, "FraiTube/$OTHER").mkdirs()
        File(far, "FraiTube/$OTHER/$name").writeBytes(sealed(500).copyOf(300))
        val transfer = SyncTransfer(local, DiskRemote(far), OWN)
        // The page is told of the file all the same, so it knows that the other devices encrypt.
        assertEquals(mapOf(OTHER to setOf(name)), transfer.pull())
        assertEquals(0, File(local, OTHER).list()!!.size)
        File(far, "FraiTube/$OTHER/$name").writeBytes(sealed(500))
        transfer.pull()
        assertEquals(listOf(name), File(local, OTHER).list()!!.toList())

        File(local, OWN).mkdirs()
        File(local, "$OWN/$name").writeBytes(sealed(500))
        val notice = "000001700000005-0000.ftnote"
        File(local, "$OWN/$notice").writeBytes(sealed(500))
        File(far, "FraiTube/$OTHER/$notice").writeBytes(sealed(500))
        transfer.push()
        transfer.pull()
        assertTrue(File(far, "FraiTube/$OWN/$name").isFile)
        assertTrue(File(far, "FraiTube/$OWN/$notice").isFile)
        assertEquals(listOf(name, notice), File(local, OTHER).list()!!.sorted())
    }

    @Test
    fun onlyTheNamedFilesOfOtherComputersAreDeleted() {
        File(far, "FraiTube/$OTHER").mkdirs()
        File(far, "FraiTube/$OTHER/$FILE_1").writeBytes(pack("one"))
        File(far, "FraiTube/$OTHER/$FILE_2").writeBytes(pack("arrived meanwhile"))
        val transfer = SyncTransfer(local, DiskRemote(far), OWN)
        transfer.delete(mapOf(OTHER to listOf(FILE_1)))
        assertEquals(listOf(FILE_2), File(far, "FraiTube/$OTHER").list()!!.toList())
        for ((id, name) in listOf(OWN to FILE_2, "notes" to FILE_2, "" to FILE_2, OTHER to "notes.txt", OTHER to "")) {
            try {
                transfer.delete(mapOf(id to listOf(name)))
            } catch (error: IllegalArgumentException) {
                // Refused, as it must be.
                continue
            }
            fail("'$name' of '$id' must be refused")
        }
    }

    @Test
    fun theLocalCopyOfAComputerGoneFromTheRemotePlaceIsDropped() {
        File(far, "FraiTube").mkdirs()
        File(local, OTHER).mkdirs()
        File(local, "$OTHER/$FILE_1").writeBytes(pack("old"))
        File(local, OWN).mkdirs()
        File(local, "$OWN/$FILE_1").writeBytes(pack("mine"))

        SyncTransfer(local, DiskRemote(far), OWN).pull()
        assertEquals(listOf(OWN), local.list()!!.sorted())
    }

    @Test
    fun theSyncFolderIsEmptiedOnRequest() {
        val files = SyncFiles(context, FILES_FOLDER)
        files.run("mkdir", "FraiTube/$OWN", "")
        files.run("writeFile", "FraiTube/$OWN/a", "AA==")
        assertEquals("", value(files.run("clear", "", "")))
        assertFalse(File(context.filesDir, FILES_FOLDER).exists())
        assertEquals("", value(files.run("mkdir", "FraiTube", "")))
    }

    @Test
    fun webDavRefusesAListedNameThatWouldLeaveItsFolder() {
        val remote = WebDavRemote(server.url("/dav/files/tester/").toString(), "tester", "pass")
        val climbing = "." + "."
        for (name in listOf(climbing, ".", "a/b", "")) {
            try {
                remote.delete(listOf("FraiTube", OWN, name))
                fail("The name '$name' must be refused")
            } catch (error: IOException) {
                assertEquals("The WebDAV server listed a name that cannot be used", error.message)
            }
        }
    }

    @Test
    fun aWebDavListThatWasCutOffIsRefused() {
        val start = "<D:multistatus xmlns:D=\"DAV:\">"
        val entry = "<D:response><D:href>/dav/a</D:href></D:response>"
        for (xml in listOf(start, start + entry, "$start$entry<D:response><D:href>/dav", "")) {
            try {
                WebDavRemote.parseList(xml.byteInputStream(), "/dav/")
                fail("A list that was cut off was taken for all: $xml")
            } catch (error: org.xmlpull.v1.XmlPullParserException) {
                // Refused, as it must be.
            } catch (error: IOException) {
                // Refused by the parser itself.
            }
        }
        assertEquals(listOf("a"), WebDavRemote.parseList("$start$entry</D:multistatus>".byteInputStream(), "/dav/").map { it.name })
    }

    @Test
    fun webDavListsWithDeclarationsAreRefused() {
        val xml = """<?xml version="1.0"?>
            <!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>
            <D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/&b;</D:href></D:response></D:multistatus>"""
        try {
            WebDavRemote.parseList(xml.byteInputStream(), "/dav/")
            fail("A list that defines its own text must be refused")
        } catch (error: org.xmlpull.v1.XmlPullParserException) {
            // Refused, as it must be.
        }
    }

    @Test
    fun addressesReadDifferentlyByDifferentReadersAreRefused() {
        val climbing = "." + "."
        assertTrue(isPlainAddress(java.net.URL("https://www.youtube.com/watch?v=abc")))
        assertTrue(isPlainAddress(java.net.URL("https://sponsor.ajay.app/api/skipSegments/abcd?x=1")))
        assertFalse(isPlainAddress(java.net.URL("https://evil.example\\x.googlevideo.com/")))
        // Android resolves plain climbing parts when it reads an address, so the segments check sees where it really leads.
        assertFalse(isSegmentsAddress(java.net.URL("https://sponsor.ajay.app/api/skipSegments/$climbing/$climbing/other")))
        assertFalse(isPlainAddress(java.net.URL("https://sponsor.ajay.app/api/skipSegments/%2e%2E/other")))
    }

    @Test
    fun thePasswordGoesOnlyToTheAddressItWasSavedFor() {
        val secret = AddressSecret(SecretStore(context, SECRET))
        assertNull(secret.forAddress("https://one.example/dav/"))
        secret.set(" https://one.example/dav/ ", "pass word")
        assertEquals("pass word", secret.forAddress("https://one.example/dav/"))
        assertNull(secret.forAddress("https://two.example/dav/"))
        assertNull(secret.forAddress("http://one.example/dav/"))
        secret.set("https://one.example/dav/", "")
        assertNull(secret.forAddress("https://one.example/dav/"))
    }

    private fun pack(text: String): ByteArray {
        val bytes = java.io.ByteArrayOutputStream()
        java.util.zip.GZIPOutputStream(bytes).use { it.write(text.toByteArray()) }
        return bytes.toByteArray()
    }

    private fun unpack(file: File): String =
        java.util.zip.GZIPInputStream(file.inputStream()).use { it.readBytes().toString(Charsets.UTF_8) }

    /** A remote place that is a folder on the device, for checking the copy logic by itself. */
    private class DiskRemote(private val root: File) : SyncRemote {
        private fun at(path: List<String>) = File(root, path.joinToString("/"))

        override fun list(folder: List<String>): List<SyncRemote.Entry> =
            (at(folder).listFiles() ?: throw IOException("missing")).map { SyncRemote.Entry(it.name, it.isDirectory) }

        override fun makeFolder(folder: List<String>) {
            at(folder).mkdir()
        }

        override fun read(file: List<String>, target: File) {
            at(file).copyTo(target, overwrite = true)
        }

        override fun write(source: File, file: List<String>) {
            source.copyTo(at(file), overwrite = true)
        }

        override fun rename(file: List<String>, newName: String) {
            at(file).renameTo(File(at(file).parentFile, newName))
        }

        override fun delete(file: List<String>) {
            at(file).delete()
        }
    }

    /** A small WebDAV server kept in memory: folders, files, and the request kinds the app sends. */
    private class DavFiles : Dispatcher() {
        val folders = HashSet<String>(listOf("/dav", "/dav/files", "/dav/files/tester"))
        val files = HashMap<String, ByteArray>()
        val logins = HashSet<String>()
        var refuse = false

        private fun parent(path: String) = path.substringBeforeLast('/')

        @Synchronized
        override fun dispatch(request: RecordedRequest): MockResponse {
            if (refuse) {
                return MockResponse().setResponseCode(401)
            }
            request.getHeader("Authorization")?.let { logins.add(it) }
            val path = request.requestUrl!!.pathSegments.filter { it.isNotEmpty() }.joinToString("/", "/")
            return when (request.method) {
                "PROPFIND" -> {
                    if (path !in folders) {
                        return MockResponse().setResponseCode(404)
                    }
                    val body = StringBuilder("<?xml version=\"1.0\" encoding=\"utf-8\"?><d:multistatus xmlns:d=\"DAV:\">")
                    fun entry(href: String, folder: Boolean) {
                        body.append("<d:response><d:href>").append(href).append("</d:href><d:propstat><d:prop><d:resourcetype>")
                        if (folder) body.append("<d:collection/>")
                        body.append("</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>")
                    }
                    entry("$path/", true)
                    folders.filter { parent(it) == path }.forEach { entry("$it/", true) }
                    files.keys.filter { parent(it) == path }.forEach { entry(it, false) }
                    body.append("</d:multistatus>")
                    MockResponse().setResponseCode(207).setHeader("Content-Type", "application/xml; charset=utf-8").setBody(body.toString())
                }
                "MKCOL" -> when {
                    path in folders -> MockResponse().setResponseCode(405)
                    parent(path) !in folders -> MockResponse().setResponseCode(409)
                    else -> {
                        folders.add(path)
                        MockResponse().setResponseCode(201)
                    }
                }
                "PUT" -> {
                    if (parent(path) !in folders) {
                        return MockResponse().setResponseCode(409)
                    }
                    files[path] = request.body.readByteArray()
                    MockResponse().setResponseCode(201)
                }
                "GET" -> files[path]?.let { MockResponse().setResponseCode(200).setBody(Buffer().write(it)) } ?: MockResponse().setResponseCode(404)
                "DELETE" -> if (files.remove(path) != null) MockResponse().setResponseCode(204) else MockResponse().setResponseCode(404)
                "MOVE" -> {
                    val bytes = files.remove(path) ?: return MockResponse().setResponseCode(404)
                    val target = request.getHeader("Destination")!!.toHttpUrl().pathSegments.joinToString("/", "/")
                    files[target] = bytes
                    MockResponse().setResponseCode(201)
                }
                else -> MockResponse().setResponseCode(405)
            }
        }
    }

    private companion object {
        const val OWN = "11111111-1111-4111-8111-111111111111"
        const val OTHER = "22222222-2222-4222-8222-222222222222"
        const val FILE_1 = "000001700000001-0000.json.gz"
        const val FILE_2 = "000001700000002-0000.json.gz"
        const val FILE_3 = "000001700000003-0000.json.gz"
        const val FILES_FOLDER = "sync-test-files"
        const val SECRET = "test-secret"
    }
}
