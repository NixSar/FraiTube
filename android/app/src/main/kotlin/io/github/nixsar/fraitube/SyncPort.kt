package io.github.nixsar.fraitube

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.File
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The folder the phone syncs through. One picked anew is used only once the page has noted that the sync
 * place changed, and one sync stays with one folder: nobody has looked yet whether the devices in another
 * one encrypt.
 */
internal class SyncFolder(private val preferences: SharedPreferences) {
    private var picked: String? = null
    private var pulledFrom: String? = null

    /** Holds a folder just picked, which is not used yet. */
    @Synchronized
    fun pick(folder: String) {
        picked = folder
    }

    /** Uses the folder just picked from now on. Returns the one used before when it is another one. */
    @Synchronized
    fun use(): String? {
        val folder = picked ?: return null
        picked = null
        val before = preferences.getString(FOLDER, null)
        preferences.edit().putString(FOLDER, folder).apply()
        return before.takeIf { it != folder }
    }

    /** The folder for one step of a sync. Throws when files would go to another one than they came from. */
    @Synchronized
    fun forStep(direction: String): String {
        val folder = preferences.getString(FOLDER, null) ?: throw IOException("Choose a sync folder")
        if (direction == "pull") {
            pulledFrom = folder
        } else if (folder != pulledFrom) {
            throw IOException("The sync folder was changed during the sync. Sync again.")
        }
        return folder
    }

    private companion object {
        const val FOLDER = "folder"
    }
}

/**
 * The Android side of sync: the private sync folder the engine works in, the folder picker, the saved
 * WebDAV password and sync code, and the copying between the private folder and the place the phone syncs through.
 */
internal class SyncPort(
    private val activity: Activity,
    private val deliver: (callId: String, ok: Boolean, value: String) -> Unit
) {
    val files = SyncFiles(activity)
    private val password = AddressSecret(SecretStore(activity, "webdav"))
    private val code = SecretStore(activity, "sync-code")
    private val folder = SyncFolder(activity.getSharedPreferences("sync", Context.MODE_PRIVATE))
    private var pendingChoice: String? = null

    /**
     * Saves the WebDAV password for one address; an empty password removes it. The password is kept
     * with its address and is only ever sent there. Answers with an empty text, or the error.
     */
    fun setPassword(address: String, secret: String): String = try {
        password.set(address, secret)
        ""
    } catch (error: IOException) {
        error.message ?: "The password could not be saved"
    } catch (error: RuntimeException) {
        "The password could not be saved"
    }

    /** The saved password when it was saved for this address, else null. */
    private fun passwordFor(address: String): String? = try {
        password.forAddress(address)
    } catch (error: RuntimeException) {
        // The key store answering in a way Android does not promise.
        null
    }

    fun hasPassword(address: String): Boolean = passwordFor(address) != null

    /** Saves the sync code; an empty text removes it. Answers with an empty text, or the error. */
    fun setCode(text: String): String = try {
        code.set(text)
        ""
    } catch (error: IOException) {
        "The sync code could not be saved"
    } catch (error: RuntimeException) {
        "The sync code could not be saved"
    }

    /** The saved sync code, or an empty text. The page shows it, so it can be entered on another device. */
    fun getCode(): String = try {
        code.get()
    } catch (error: RuntimeException) {
        // The key store answering in a way Android does not promise.
        ""
    }

    /** Opens the folder picker. Call on the main thread. The answer is the folder's name, or an empty text when none was chosen. */
    fun chooseFolder(callId: String) {
        if (pendingChoice != null) {
            deliver(callId, false, "Another folder is being chosen")
            return
        }
        pendingChoice = callId
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        activity.startActivityForResult(intent, FOLDER_CODE)
    }

    /** Takes the folder picker's answer. True when the result was this picker's. */
    fun onResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != FOLDER_CODE) {
            return false
        }
        val callId = pendingChoice ?: return true
        pendingChoice = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            deliver(callId, true, "")
            return true
        }
        try {
            activity.contentResolver.takePersistableUriPermission(uri, ACCESS)
        } catch (error: SecurityException) {
            deliver(callId, false, "That folder does not allow lasting access")
            return true
        }
        folder.pick(uri.toString())
        deliver(callId, true, folderName(uri))
        return true
    }

    /** Uses the folder just picked from now on, and gives back the access to the one used before. */
    fun useFolder() {
        val before = folder.use() ?: return
        try {
            activity.contentResolver.releasePersistableUriPermission(Uri.parse(before), ACCESS)
        } catch (error: SecurityException) {
            // The access was gone already.
        }
    }

    private fun folderName(tree: Uri): String {
        val document = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        try {
            activity.contentResolver.query(document, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) {
                    return cursor.getString(0)
                }
            }
        } catch (error: RuntimeException) {
            // The app that holds the folder gave no name for it.
        }
        return tree.lastPathSegment ?: "Chosen folder"
    }

    /**
     * Copies sync files in ("pull") or out ("push") in the background, or deletes files of other computers
     * ("delete"). The details are JSON: the mode, "folder" or "webdav", this phone's computer ID, for
     * WebDAV the address and user name, and for "delete" the file names by computer ID. The answer to
     * "pull" is JSON with the names listed at the place by computer ID, otherwise an empty text, or the error.
     */
    fun transfer(callId: String, direction: String, details: String) {
        // Read while the page waits for this call, so a folder it takes into use later is not this sync's.
        val step = runCatching { folder.forStep(direction) }
        Thread {
            val (ok, value) = try {
                val json = JSONObject(details)
                val remote = when (json.getString("mode")) {
                    "folder" -> FolderRemote(activity.contentResolver, Uri.parse(step.getOrThrow()))
                    "webdav" -> {
                        val address = json.getString("address")
                        val user = json.getString("user")
                        // A user name without the password saved for this very address is not sent anywhere.
                        val secret = passwordFor(address)
                            ?: if (user.isEmpty()) "" else throw IOException("Enter the WebDAV password for this address")
                        WebDavRemote(address, user, secret)
                    }
                    else -> throw IOException("Unknown sync mode")
                }
                val transfer = SyncTransfer(File(files.root, SyncTransfer.ROOT), remote, json.getString("computerId"))
                val answer = when (direction) {
                    "pull" -> JSONObject(transfer.pull().mapValues { JSONArray(it.value) }).toString()
                    "push" -> transfer.push().let { "" }
                    "delete" -> transfer.delete(namesByComputer(json.getJSONObject("files"))).let { "" }
                    else -> throw IOException("Unknown sync direction")
                }
                true to answer
            } catch (error: IOException) {
                false to (error.message ?: "The sync place could not be reached")
            } catch (error: JSONException) {
                false to "The sync details are not valid"
            } catch (error: IllegalArgumentException) {
                false to (error.message ?: "The sync details are not valid")
            } catch (error: RuntimeException) {
                // A storage app or the key store answering in a way Android does not promise.
                false to "The sync place answered in an unexpected way (${error.javaClass.simpleName})"
            }
            activity.runOnUiThread { deliver(callId, ok, value) }
        }.start()
    }

    private fun namesByComputer(files: JSONObject): Map<String, List<String>> = files.keys().asSequence().associateWith { id ->
        val names = files.getJSONArray(id)
        List(names.length()) { names.getString(it) }
    }

    private companion object {
        const val FOLDER_CODE = 4103
        const val ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    }
}
