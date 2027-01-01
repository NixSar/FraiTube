package io.github.nixsar.fraitube

import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.util.zip.GZIPInputStream

/**
 * The place the phone syncs through: a picked folder or a WebDAV server. Paths are lists of names
 * below that place.
 */
internal interface SyncRemote {
    class Entry(val name: String, val isFolder: Boolean)

    /** What a folder holds. Throws when the folder does not exist. */
    fun list(folder: List<String>): List<Entry>

    /** Makes a folder whose parent exists. Does nothing when it is there already. */
    fun makeFolder(folder: List<String>)

    fun read(file: List<String>, target: File)

    /** Writes a file, replacing one of the same name. */
    fun write(source: File, file: List<String>)

    /** Gives a file a new name in the same folder. */
    fun rename(file: List<String>, newName: String)

    /** Deletes a file. Does nothing when it is gone already. */
    fun delete(file: List<String>)
}

/**
 * Copies sync files between the app's private sync folder and the remote place, as rclone does on the
 * desktop: before the engine runs, the other computers' files come in; afterwards the phone's own
 * files go out. Only this phone ever changes its own folder in the remote place.
 */
internal class SyncTransfer(private val localRoot: File, private val remote: SyncRemote, private val ownId: String) {
    init {
        require(COMPUTER_ID.matches(ownId)) { "Invalid computer ID" }
    }

    /**
     * Brings the local copies of the other computers' folders in step with the remote place. Returns the
     * names of the files listed there for each of them, also of those that could not be fetched.
     */
    fun pull(): Map<String, Set<String>> {
        val listed = mutableMapOf<String, Set<String>>()
        remote.makeFolder(listOf(ROOT))
        val computers = remote.list(listOf(ROOT)).filter { it.isFolder && COMPUTER_ID.matches(it.name) && it.name != ownId }
        // A computer whose folder is gone from the remote place is no longer merged from an old local copy.
        forgetMissing(computers.map { it.name }.toSet())
        for (entry in computers) {
            val folder = File(localRoot, entry.name)
            if (!folder.isDirectory && !folder.mkdirs()) {
                throw IOException("The sync folder could not be written")
            }
            val names = remote.list(listOf(ROOT, entry.name)).filter { !it.isFolder && SYNC_FILE.matches(it.name) }.map { it.name }.toSet()
            listed[entry.name] = names
            for (name in names) {
                val target = File(folder, name)
                if (!target.exists()) {
                    // Fetched under another name first, so the engine never reads half a file.
                    val part = File(folder, "$name.part")
                    try {
                        remote.read(listOf(ROOT, entry.name, name), part)
                    } catch (error: IOException) {
                        // A file that cannot be read now is left for the next run; the others still sync.
                        part.delete()
                        continue
                    }
                    // A cut-off or damaged download is dropped, so the next run fetches it again.
                    if (!isWhole(name, part)) {
                        part.delete()
                        continue
                    }
                    if (!part.renameTo(target)) {
                        part.delete()
                        throw IOException("The sync folder could not be written")
                    }
                }
            }
            for (file in folder.listFiles().orEmpty()) {
                if (file.name !in names) {
                    file.delete()
                }
            }
        }
        return listed
    }

    /** Removes the local copy of every other computer that the remote place no longer lists. */
    private fun forgetMissing(listed: Set<String>) {
        for (folder in localRoot.listFiles().orEmpty()) {
            if (folder.isDirectory && COMPUTER_ID.matches(folder.name) && folder.name != ownId && folder.name !in listed) {
                folder.deleteRecursively()
            }
        }
    }

    /** Brings the phone's folder in the remote place in step with the local one. */
    fun push() {
        val folder = File(localRoot, ownId)
        val names = folder.listFiles().orEmpty().filter { it.isFile && SYNC_FILE.matches(it.name) }.map { it.name }.toSet()
        remote.makeFolder(listOf(ROOT))
        remote.makeFolder(listOf(ROOT, ownId))
        // Only names shaped like sync files, or like one being sent, are ever touched in the remote place.
        val there = remote.list(listOf(ROOT, ownId)).filter(::isOurs).map { it.name }.toSet()
        for (name in names.sorted()) {
            if (name !in there) {
                // Sent under another name first, so no other computer ever reads half a file.
                val part = "$name.tmp"
                remote.write(File(folder, name), listOf(ROOT, ownId, part))
                remote.rename(listOf(ROOT, ownId, part), name)
            }
        }
        for (name in there) {
            if (name !in names) {
                remote.delete(listOf(ROOT, ownId, name))
            }
        }
    }

    /** Deletes sync files of other computers, by computer ID. Call it once the phone's own files have arrived. */
    fun delete(files: Map<String, List<String>>) {
        for ((computerId, names) in files) {
            require(COMPUTER_ID.matches(computerId) && computerId != ownId) { "Invalid computer ID" }
            require(names.all(SYNC_FILE::matches)) { "Not a sync file" }
        }
        for ((computerId, names) in files) {
            for (name in names) {
                remote.delete(listOf(ROOT, computerId, name))
            }
        }
    }

    /** True for a sync file, or one being sent. */
    private fun isOurs(entry: SyncRemote.Entry): Boolean =
        !entry.isFolder && (SYNC_FILE.matches(entry.name) || SYNC_FILE.matches(entry.name.removeSuffix(".tmp")))

    /** True when a fetched file is whole. An encrypted one, or a notice, tells its length in its unlocked start, as the page writes it. */
    private fun isWhole(name: String, file: File): Boolean = if (name.endsWith(READABLE_ENDING)) unpacks(file) else isWholeEncrypted(file)

    private fun isWholeEncrypted(file: File): Boolean = try {
        DataInputStream(file.inputStream()).use { stream ->
            val magic = ByteArray(ENCRYPTED_MAGIC.length)
            stream.readFully(magic)
            stream.readFully(ByteArray(ENCRYPTED_LENGTH_AT - magic.size))
            val length = stream.readInt().toLong()
            String(magic, Charsets.US_ASCII) == ENCRYPTED_MAGIC && length > 0 && file.length() == ENCRYPTED_HEADER_BYTES + length
        }
    } catch (error: IOException) {
        false
    }

    /** True when the file is a whole gzip file, as every readable sync file is. */
    private fun unpacks(file: File): Boolean = try {
        GZIPInputStream(file.inputStream()).use { stream ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) {
                    break
                }
                total += count
                if (total > MAX_UNPACKED_BYTES) {
                    return false
                }
            }
        }
        true
    } catch (error: IOException) {
        false
    }

    companion object {
        /** The largest sync file the engine reads, packed or unpacked, as on the desktop. */
        const val MAX_UNPACKED_BYTES = 64L * 1024 * 1024

        /** The folder inside the sync place that holds one folder per computer, as on the desktop. */
        const val ROOT = "FraiTube"
        val COMPUTER_ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
        private const val READABLE_ENDING = ".json.gz"
        val SYNC_FILE = Regex("^\\d{15}-\\d{4}(\\.json\\.gz|\\.ftsync|\\.ftnote)$")

        /** The unlocked start of an encrypted sync file, as in the page's sync format. */
        private const val ENCRYPTED_MAGIC = "FTSYNC2\n"
        private const val ENCRYPTED_LENGTH_AT = 16
        private const val ENCRYPTED_HEADER_BYTES = 32L
    }
}
