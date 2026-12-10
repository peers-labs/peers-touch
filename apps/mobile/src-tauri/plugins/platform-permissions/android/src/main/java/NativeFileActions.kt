package com.peers.touch.mobile.platformpermissions

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Build
import android.provider.DocumentsContract
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class ChatFileProvider : FileProvider()

@InvokeArg
class NativeFileActionArgs {
    lateinit var requestId: String
    lateinit var kind: String
    lateinit var localPath: String
    lateinit var mimeType: String
    var deadlineMs: Long = 0
    var capabilitySequence: Long? = null
    var capabilityControl: Long? = null
}

@InvokeArg
class NativeFileActionCancellationArgs {
    lateinit var requestId: String
}

private data class FileAction(
    val args: NativeFileActionArgs,
    val invoke: Invoke,
    val file: File,
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    val shareSelected: AtomicBoolean = AtomicBoolean(false),
)

/** Platform presentation over Rust-owned disposable files, never Chat cache. */
class NativeFileActions(
    private val activity: Activity,
    private val capabilityPermitted: (Long) -> Boolean,
    private val capabilityLive: (Long) -> Boolean,
    private val currentSequence: () -> Long,
    private val onExportFinished: () -> Unit,
) {
    private var active: FileAction? = null
    private val handler = Handler(Looper.getMainLooper())
    private var timeout: Runnable? = null
    private val cancellations = mutableMapOf<String, Long>()
    private var cancelledAllAt = 0L
    private var shareReceiver: BroadcastReceiver? = null

    fun ownsExportPresentation(): Boolean = synchronized(this) {
        active?.let {
            it.args.kind in listOf("save_copy", "share") && !it.cancelled.get() &&
                System.currentTimeMillis() < it.args.deadlineMs
        } ?: false
    }

    fun execute(invoke: Invoke, launchExport: (Intent) -> Unit) {
        val args = invoke.parseArgs(NativeFileActionArgs::class.java)
        val now = System.currentTimeMillis()
        cancellations.entries.removeAll { it.value + 300_000 <= now }
        if (cancellations.containsKey(args.requestId) ||
            args.deadlineMs <= cancelledAllAt + 300_000) {
            resolve(invoke, args.requestId, "cancelled", "file_action_stale")
            return
        }
        val root = File(activity.cacheDir, "peers-touch-file-handoff").canonicalFile
        val file = File(args.localPath).canonicalFile
        if (args.deadlineMs <= now || args.deadlineMs - now > 300_000 ||
            !file.isFile || !file.path.startsWith(root.path + File.separator) ||
            args.kind !in listOf("preview", "open_external", "save_copy", "share")) {
            resolve(invoke, args.requestId, "failed", "file_action_invalid")
            return
        }
        if (args.kind == "preview") {
            resolve(invoke, args.requestId, "unavailable", "file_preview_unavailable")
            return
        }
        synchronized(this) {
            if (active != null) {
                resolve(invoke, args.requestId, "unavailable", "file_presentation_busy")
                return
            }
            if (args.capabilitySequence != null || args.capabilityControl != null) {
                val owner = activity as? LifecycleOwner
                if (args.kind != "share" || args.capabilitySequence != currentSequence() ||
                    owner?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) != true ||
                    args.capabilityControl == null || !capabilityPermitted(args.capabilityControl!!)) {
                    resolve(invoke, args.requestId, "cancelled", "capability_admission_closed")
                    return
                }
            }
            active = FileAction(args, invoke, file)
        }
        observeControl(args)
        timeout = Runnable {
            if (synchronized(this) { active?.args === args }) {
                cancel(args.requestId, "file_action_expired")
            }
        }
        handler.postDelayed(timeout!!, args.deadlineMs - now)
        val mime = args.mimeType.substringBefore(';').trim().lowercase().let {
            if (it.isEmpty() || it == "application/octet-stream") {
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
                    ?: "application/octet-stream"
            } else when (it) {
                "audio/m4a", "audio/x-m4a" -> "audio/mp4"
                "audio/x-wav" -> "audio/wav"
                else -> it
            }
        }
        try {
            if (args.kind == "save_copy") {
                launchExport(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mime
                    putExtra(Intent.EXTRA_TITLE, file.name)
                })
            } else if (args.kind == "share") {
                val action = synchronized(this) { active } ?: return
                val callbackAction = "${activity.packageName}.fileShare.${args.requestId}"
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(context: Context, intent: Intent) {
                        if (intent.action == callbackAction) action.shareSelected.set(true)
                    }
                }
                shareReceiver = receiver
                if (Build.VERSION.SDK_INT >= 33) {
                    activity.registerReceiver(receiver, IntentFilter(callbackAction), Context.RECEIVER_NOT_EXPORTED)
                } else {
                    activity.registerReceiver(receiver, IntentFilter(callbackAction))
                }
                val callback = PendingIntent.getBroadcast(activity, 0,
                    Intent(callbackAction).setPackage(activity.packageName),
                    PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_ONE_SHOT or
                        if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.chatfiles", file)
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mime
                    putExtra(Intent.EXTRA_STREAM, uri)
                    clipData = ClipData.newRawUri(file.name, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                launchExport(Intent.createChooser(send, null, callback.intentSender))
            } else {
                val uri = FileProvider.getUriForFile(
                    activity, "${activity.packageName}.chatfiles", file,
                )
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, mime)
                    clipData = ClipData.newRawUri(file.name, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                if (intent.resolveActivity(activity.packageManager) == null) {
                    finish("unavailable", "file_application_unavailable")
                } else {
                    activity.startActivity(intent)
                    finish("completed", null)
                }
            }
        } catch (_: Exception) {
            finish("unavailable", "file_application_unavailable")
        }
    }

    private fun observeControl(args: NativeFileActionArgs) {
        val token = args.capabilityControl ?: return
        handler.postDelayed({
            val action = synchronized(this) { active }
            if (action == null || action.args !== args) return@postDelayed
            if (!capabilityLive(token) || System.currentTimeMillis() >= args.deadlineMs) {
                cancel(args.requestId, "capability_admission_closed")
            } else {
                observeControl(args)
            }
        }, 100)
    }

    fun exported(requestId: String, kind: String, result: ActivityResult) {
        val action = synchronized(this) { active }
        if (action == null || action.args.requestId != requestId) {
            // ACTION_CREATE_DOCUMENT may return after Rust revoked the action.
            // Remove only the new document created by this owned picker.
            if (kind == "save_copy" && result.resultCode == Activity.RESULT_OK) {
                result.data?.data?.let { uri ->
                    Thread {
                        discardCreatedDocument(uri)
                    }.start()
                }
            }
            return
        }
        if (action.args.capabilityControl?.let { !capabilityLive(it) } == true) {
            cancel(requestId, "capability_admission_closed")
            return
        }
        if (action.args.kind == "share") {
            // This acknowledges system destination selection, not delivery by
            // another app. Rust retains the bounded external handoff copy.
            finish(if (action.shareSelected.get()) "completed" else "cancelled",
                if (action.shareSelected.get()) "file_share_handed_off" else null)
            return
        }
        if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
            finish("cancelled", null)
            return
        }
        val uri = result.data!!.data!!
        Thread {
            try {
                action.file.inputStream().use { source ->
                    val output = activity.contentResolver.openOutputStream(uri, "w")
                        ?: throw IllegalStateException("export unavailable")
                    output.use { target ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            if (action.cancelled.get() || System.currentTimeMillis() > action.args.deadlineMs) {
                                throw InterruptedException()
                            }
                            val count = source.read(buffer)
                            if (count < 0) break
                            target.write(buffer, 0, count)
                        }
                        target.flush()
                    }
                }
                if (action.cancelled.get() || System.currentTimeMillis() > action.args.deadlineMs) {
                    throw InterruptedException()
                }
                handler.post {
                    if (action.cancelled.get()) {
                        Thread {
                            discardCreatedDocument(uri)
                        }.start()
                    } else {
                        finishFor(action, "completed", null)
                    }
                }
            } catch (_: InterruptedException) {
                discardCreatedDocument(uri)
                handler.post { finishFor(action, "cancelled", null) }
            } catch (_: Exception) {
                discardCreatedDocument(uri)
                handler.post { finishFor(action, "failed", "file_export_failed") }
            }
        }.start()
    }

    private fun discardCreatedDocument(uri: Uri) {
        try {
            if (!DocumentsContract.deleteDocument(activity.contentResolver, uri)) {
                Log.w("ChatFileActions", "Cancelled export document could not be removed")
            }
        } catch (_: Exception) {
            // Do not log the destination URI or provider exception contents.
            Log.w("ChatFileActions", "Cancelled export document cleanup failed")
        }
    }

    fun cancel(requestId: String, reason: String? = null) {
        val now = System.currentTimeMillis()
        cancellations.entries.removeAll { it.value + 300_000 <= now }
        if (requestId.isEmpty() ||
            (!cancellations.containsKey(requestId) && cancellations.size >= 256)) {
            // All retained cancellations precede this issuance watermark.
            // Compact them without rejecting newly issued actions.
            cancelledAllAt = now
            cancellations.clear()
        } else {
            cancellations[requestId] = now
        }
        val action = synchronized(this) {
            active?.takeIf { requestId.isEmpty() || it.args.requestId == requestId }
        } ?: return
        action.cancelled.set(true)
        finishFor(action, "cancelled", reason)
    }

    private fun finishFor(action: FileAction, state: String, reason: String?) {
        synchronized(this) {
            if (active !== action) return
            finish(state, reason)
        }
    }

    private fun finish(state: String, reason: String?) {
        val action = synchronized(this) { active.also { active = null } } ?: return
        timeout?.let { handler.removeCallbacks(it) }
        timeout = null
        shareReceiver?.let { receiver ->
            try {
                activity.unregisterReceiver(receiver)
            } catch (e: Exception) {
                // The receiver may already be unregistered after activity
                // teardown; record it rather than silently swallowing.
                Log.w("ChatFileActions", "Failed to unregister share receiver", e)
            }
        }
        shareReceiver = null
        resolve(action.invoke, action.args.requestId, state, reason)
        if (action.args.kind in listOf("save_copy", "share")) onExportFinished()
    }

    private fun resolve(invoke: Invoke, requestId: String, state: String, reason: String?) {
        invoke.resolve(JSObject().apply {
            put("requestId", requestId)
            put("state", state)
            put("reason", reason)
        })
    }
}
