package com.jgexpenses.model

import android.content.res.Resources
import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.jgexpenses.R
import com.jgexpenses.platform.DeviceStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer
import uniffi.jgexpenses_core_uniffi.MobileAppException
import uniffi.jgexpenses_core_uniffi.MobileAppInterface

/** Text that is worded when it is shown, in the language of the screen that shows it. */
typealias Message = (Resources) -> String

/** The text [id], with [args] for the values in it. */
fun message(@StringRes id: Int, vararg args: Any): Message =
    { if (args.isEmpty()) it.getString(id) else it.getString(id, *args) }

data class AppState(
    val workspace: Workspace? = null,
    val isSyncing: Boolean = false,
    val isOffline: Boolean = false,
    /** A failure to show the user, cleared when they dismiss it. */
    val failure: Message? = null,
    /** Something just done, shown for a few seconds without getting in the way. */
    val banner: Banner? = null,
    /** The code from an invite link that was opened, kept until the user joins or declines. */
    val pendingInvite: String? = null,
) {
    val isSignedIn get() = workspace != null && workspace.auth.mode != AuthMode.Unauthenticated
}

/** Says what was done, with the operation that takes it back if there is one. */
class Banner(val message: Message, val undo: Operation? = null)

class AppModel(private val app: MobileAppInterface, private val storage: DeviceStorage) : ViewModel() {
    private val mutableState = MutableStateFlow(AppState(pendingInvite = storage.get(INVITE_KEY)))
    val state: StateFlow<AppState> = mutableState.asStateFlow()

    /**
     * Takes a link that opened the app. The invite is saved, because signing in means leaving for
     * the email with the code, and the app may not be running by the time the user is back.
     */
    fun open(link: String) {
        val code = InviteLink.code(link) ?: return
        storage.set(INVITE_KEY, code)
        mutableState.update { it.copy(pendingInvite = code) }
    }

    fun closeInvite() {
        storage.remove(INVITE_KEY)
        mutableState.update { it.copy(pendingInvite = null) }
    }

    /** Shows what is saved on the device, then syncs. Runs whenever the app comes to the front. */
    suspend fun becameActive() {
        if (!state.value.isSignedIn) perform(Operation.LoadWorkspace)
        sync()
    }

    /** Being offline is a normal state here, so it is shown as such and not as a failure. */
    suspend fun sync() {
        if (state.value.isSyncing || !state.value.isSignedIn) return
        mutableState.update { it.copy(isSyncing = true) }
        try {
            val workspace = run(Operation.SyncAllGroups)
            mutableState.update { it.copy(workspace = workspace, isOffline = false) }
        } catch (e: MobileAppException.Failed) {
            if (e.kind == "NetworkError") {
                mutableState.update { it.copy(isOffline = true) }
            } else {
                report(e)
            }
        } finally {
            mutableState.update { it.copy(isSyncing = false) }
        }
    }

    /** Picks up other members' changes while the app is open. The next poll covers a failure. */
    suspend fun poll() {
        val state = state.value
        if (state.isSyncing || !state.isSignedIn || state.workspace?.currentUser?.needsDisplayName == true) return
        if (state.isOffline || state.workspace?.totalPendingCount != 0) return sync()
        try {
            val workspace = run(Operation.RefreshWorkspace)
            mutableState.update { it.copy(workspace = workspace) }
        } catch (_: MobileAppException.Failed) {
        }
    }

    fun requestSync() {
        viewModelScope.launch { sync() }
    }

    /** Runs an operation that returns the workspace, and says whether it worked. */
    suspend fun perform(operation: Operation): Boolean = attempt {
        val workspace = run(operation)
        mutableState.update { it.copy(workspace = workspace) }
    }

    /** Saves a ledger change on the device, then sends it without making the caller wait. */
    suspend fun change(operation: Operation): Boolean = perform(operation).also { if (it) requestSync() }

    /** Runs an operation whose result also carries the workspace. */
    suspend inline fun <reified T : WorkspaceResult> update(operation: Operation): T? =
        load<T>(operation)?.also { show(it.workspace) }

    /** Runs an operation that returns something other than the workspace. */
    suspend inline fun <reified T> load(operation: Operation): T? = load(operation, serializer<T>())

    suspend fun <T> load(operation: Operation, result: DeserializationStrategy<T>): T? {
        var loaded: T? = null
        attempt { loaded = decode(result, execute(operation)) }
        return loaded
    }

    /** The official rate for a day. Without one the expense keeps an estimate, so failing is fine. */
    suspend fun dayRate(query: Operation.LoadDayRate): DayRate? = try {
        decode(DayRate.serializer().nullable, execute(query))
    } catch (_: MobileAppException.Failed) {
        null
    }

    /** Everything the server holds about the user, as JSON. */
    suspend fun exportAccount(): String? {
        var json: String? = null
        attempt { json = execute(Operation.ExportAccountData) }
        return json
    }

    /** Runs an operation that returns nothing, and says whether it worked. */
    suspend fun send(operation: Operation): Boolean = attempt { execute(operation) }

    /** Takes a transaction out of the inbox, with a chance to put it back. */
    suspend fun dismiss(item: BankTransaction) {
        if (!perform(Operation.DismissBankTransaction(item.id))) return
        val banner = Banner(
            message(R.string.inbox_marked_not_shared, item.merchant),
            Operation.RestoreBankTransaction(item.id),
        )
        mutableState.update { it.copy(banner = banner) }
    }

    /** Clears [banner] unless another has replaced it. */
    fun close(banner: Banner) = mutableState.update { if (it.banner === banner) it.copy(banner = null) else it }

    fun undo(operation: Operation) {
        viewModelScope.launch { perform(operation) }
    }

    suspend fun sendCode(email: String): Boolean = send(Operation.SendEmailOtp(email))

    fun show(workspace: Workspace) = mutableState.update { it.copy(workspace = workspace) }

    fun fail(message: Message) = mutableState.update { it.copy(failure = message) }

    /** Says that something worked, without asking for an answer. */
    fun announce(message: Message) = mutableState.update { it.copy(banner = Banner(message)) }

    fun dismissFailure() = mutableState.update { it.copy(failure = null) }

    private suspend fun attempt(work: suspend () -> Unit): Boolean = try {
        work()
        true
    } catch (e: MobileAppException.Failed) {
        report(e)
        false
    }

    private suspend fun report(e: MobileAppException.Failed) {
        mutableState.update { it.copy(failure = e.problem::text) }
        val expired = e.kind == "UnauthenticatedError"
        if (expired && state.value.workspace?.auth?.mode == AuthMode.Oidc) {
            try {
                val workspace = run(Operation.SignOut)
                mutableState.update { it.copy(workspace = workspace) }
            } catch (_: MobileAppException.Failed) {
                // The user already has the original failure.
            }
        }
    }

    private suspend fun execute(operation: Operation): String = withContext(Dispatchers.Default) {
        app.execute(CoreJson.encodeToString(Operation.serializer(), operation))
    }

    private suspend fun run(operation: Operation): Workspace =
        decode(Workspace.serializer(), execute(operation))

    private suspend fun <T> decode(result: DeserializationStrategy<T>, json: String): T =
        withContext(Dispatchers.Default) { CoreJson.decodeFromString(result, json) }

    private companion object {
        const val INVITE_KEY = "pending-invite"
    }
}

/** Reads and writes the core's JSON. */
val CoreJson = Json { ignoreUnknownKeys = true }
