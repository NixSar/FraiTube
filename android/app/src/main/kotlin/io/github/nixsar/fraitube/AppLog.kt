package io.github.nixsar.fraitube

import android.content.Context
import java.io.File
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

/**
 * The files of the verbose log, in the "logs" folder of the app's private storage, which no other
 * app can open. The page writes them while Verbose logging is on, under a fixed set of names. What
 * the Android side notes itself waits here until the page takes it into the same file.
 */
internal class AppLog(context: Context) {
    private val folder = File(context.filesDir, FOLDER)

    private fun file(name: String): File {
        require(name in NAMES) { "Not a log file" }
        return File(folder, name)
    }

    /** The size of a file in bytes, 0 when it does not exist. */
    @Synchronized
    fun size(name: String): Int = file(name).let { if (it.isFile) it.length().toInt() else 0 }

    @Synchronized
    fun append(name: String, text: String) {
        folder.mkdirs()
        file(name).appendText(text)
    }

    /** Renames a file, replacing the one already under the new name. Nothing happens when the file does not exist. */
    @Synchronized
    fun rename(from: String, to: String) {
        val source = file(from)
        val target = file(to)
        if (source.isFile) {
            target.delete()
            if (!source.renameTo(target)) {
                throw IOException("The log file could not be renamed")
            }
        }
    }

    @Synchronized
    fun remove(name: String) {
        file(name).delete()
    }

    /** Writes every file of the log into one, the oldest lines first. */
    @Synchronized
    fun copyTo(target: File) {
        target.outputStream().use { output ->
            for (name in NAMES.reversed()) {
                val part = file(name)
                if (part.isFile) {
                    part.inputStream().use { it.copyTo(output) }
                }
            }
        }
    }

    companion object {
        private const val FOLDER = "logs"

        /** The file being written, then the rolled-over ones from the newest, as the page names them. */
        private val NAMES = listOf("fraitube.log", "fraitube.1.log", "fraitube.2.log", "fraitube.3.log")

        /** The most notes kept until the page takes them. */
        private const val MAX_NOTES = 200

        private val notes = ArrayList<JSONObject>()

        /** Whether Verbose logging is on: unknown until the page says so, which a note made before then waits for. */
        private var enabled: Boolean? = null

        /** The page says whether Verbose logging is on. Off drops what was noted. */
        @Synchronized
        fun setEnabled(on: Boolean) {
            enabled = on
            if (!on) {
                notes.clear()
            }
        }

        /** Notes something the Android side saw, for the page to write into the log. Nothing is kept while logging is off. */
        @Synchronized
        fun note(level: String, message: String) {
            if (enabled == false) {
                return
            }
            if (notes.size >= MAX_NOTES) {
                notes.removeAt(0)
            }
            notes.add(JSONObject().put("time", System.currentTimeMillis()).put("level", level).put("message", message))
        }

        /** What was noted since the last call, as a JSON list. */
        @Synchronized
        fun takeNotes(): String {
            val taken = JSONArray(notes)
            notes.clear()
            return taken.toString()
        }
    }
}
