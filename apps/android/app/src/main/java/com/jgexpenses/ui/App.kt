package com.jgexpenses.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.jgexpenses.R
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.Workspace

@Composable
fun App(model: AppModel) {
    val state by model.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { model.becameActive() }
    }

    Surface(Modifier.fillMaxSize()) {
        val workspace = state.workspace
        when {
            workspace == null -> Box(contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            workspace.auth.mode == AuthMode.Unauthenticated -> SignInScreen(model, workspace.auth)
            workspace.currentUser.needsDisplayName == true -> CompleteProfileScreen(model)
            else -> MainScreen(model, state, workspace)
        }
    }

    (state.failure ?: state.notice)?.let { message ->
        AlertDialog(
            onDismissRequest = model::dismissMessage,
            confirmButton = { TextButton(model::dismissMessage) { Text("OK") } },
            title = { Text(if (state.failure == null) "Done" else "Something needs your attention") },
            text = { Text(message) },
        )
    }
}

private enum class Destination(val label: String, val icon: Int) {
    Groups("Groups", R.drawable.ic_group),
    AllExpenses("All expenses", R.drawable.ic_list),
    Settings("Settings", R.drawable.ic_settings),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScreen(model: AppModel, state: AppState, workspace: Workspace) {
    var destination by rememberSaveable { mutableStateOf(Destination.Groups) }
    var openGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    var isAdding by rememberSaveable { mutableStateOf(false) }
    var openEntryId by rememberSaveable { mutableStateOf<String?>(null) }

    // Null when nothing is open, and also when the open group has gone.
    val group = workspace.groups.find { it.groupId == openGroupId }
        .takeIf { destination == Destination.Groups }
    BackHandler(enabled = group != null || destination != Destination.Groups) {
        if (group != null) openGroupId = null else destination = Destination.Groups
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(group?.name ?: destination.label) },
                navigationIcon = {
                    if (group != null) {
                        IconButton({ openGroupId = null }) {
                            Icon(painterResource(R.drawable.ic_back), "Back to groups")
                        }
                    }
                },
                actions = {
                    SyncStatusPill(state, model::requestSync)
                    if (group != null) {
                        IconButton({ isAdding = true }) {
                            Icon(painterResource(R.drawable.ic_add), "Add expense")
                        }
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                Destination.entries.forEach {
                    NavigationBarItem(
                        selected = it == destination,
                        onClick = {
                            // Choosing the current tab again returns to its first screen.
                            if (it == destination) openGroupId = null
                            destination = it
                        },
                        icon = { Icon(painterResource(it.icon), null) },
                        label = { Text(it.label) },
                    )
                }
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = state.isSyncing,
            onRefresh = model::requestSync,
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            when (destination) {
                Destination.Groups ->
                    if (group == null) {
                        GroupsScreen(workspace.groups) { openGroupId = it.groupId }
                    } else {
                        GroupScreen(model, group) { openEntryId = it.id }
                    }
                Destination.AllExpenses -> AllExpensesScreen(workspace) { openEntryId = it.id }
                Destination.Settings -> SettingsScreen(model, state, workspace)
            }
        }
    }

    if (isAdding && group != null) ExpenseSheet(model, group) { isAdding = false }
    workspace.entries.find { it.id == openEntryId }?.let {
        EntryDetailSheet(model, it) { openEntryId = null }
    }
}
