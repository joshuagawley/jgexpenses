package com.jgexpenses.model

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import uniffi.jgexpenses_core_uniffi.MobileAppException
import uniffi.jgexpenses_core_uniffi.MobileAppInterface

data class AppState(
    val workspace: Workspace? = null,
    val isSyncing: Boolean = false,
    val isOffline: Boolean = false,
    /** A failure to show the user, cleared when they dismiss it. */
    val failure: String? = null,
) {
    val isSignedIn get() = workspace != null && workspace.auth.mode != AuthMode.Unauthenticated
}

class AppModel(private val app: MobileAppInterface) : ViewModel() {
    private val mutableState = MutableStateFlow(AppState())
    val state: StateFlow<AppState> = mutableState.asStateFlow()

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

    suspend fun sendCode(email: String): Boolean = attempt { execute(Operation.SendEmailOtp(email)) }

    fun dismissFailure() = mutableState.update { it.copy(failure = null) }

    private suspend fun attempt(work: suspend () -> Unit): Boolean = try {
        work()
        true
    } catch (e: MobileAppException.Failed) {
        report(e)
        false
    }

    private suspend fun report(e: MobileAppException.Failed) {
        mutableState.update { it.copy(failure = e.reason) }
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
        app.execute(JSON.encodeToString(Operation.serializer(), operation))
    }

    private suspend fun run(operation: Operation): Workspace = withContext(Dispatchers.Default) {
        JSON.decodeFromString(Workspace.serializer(), execute(operation))
    }

    private companion object {
        val JSON = Json { ignoreUnknownKeys = true }
    }
}
