package com.jgexpenses.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.runtime.remember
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
import kotlinx.coroutines.delay

@Composable
fun App(model: AppModel, appearance: Appearance, onAppearance: (Appearance) -> Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            model.becameActive()
            while (true) {
                delay(POLL_MILLIS)
                model.poll()
            }
        }
    }

    Surface(Modifier.fillMaxSize()) {
        val workspace = state.workspace
        when {
            workspace == null -> Box(contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            workspace.auth.mode == AuthMode.Unauthenticated -> SignInScreen(model, workspace.auth)
            workspace.currentUser.needsDisplayName == true -> CompleteProfileScreen(model)
            else -> MainScreen(model, state, workspace, appearance, onAppearance)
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

private const val POLL_MILLIS = 30_000L

private enum class Destination(val label: String, val icon: Int) {
    Groups("Groups", R.drawable.ic_group),
    AllExpenses("All expenses", R.drawable.ic_list),
    Inbox("Bank inbox", R.drawable.ic_inbox),
    Settings("Settings", R.drawable.ic_settings),
}

private enum class Sheet { NewGroup, JoinGroup, AddExpense, SettleUp, Schedules, Invite, Manage }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScreen(
    model: AppModel,
    state: AppState,
    workspace: Workspace,
    appearance: Appearance,
    onAppearance: (Appearance) -> Unit,
) {
    var destination by rememberSaveable { mutableStateOf(Destination.Groups) }
    var openGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    var sheet by rememberSaveable { mutableStateOf<Sheet?>(null) }
    // The debt being settled from the overall balances.
    var settlingGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    var settlingUserId by rememberSaveable { mutableStateOf<String?>(null) }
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
                        IconButton({ sheet = Sheet.AddExpense }) {
                            Icon(painterResource(R.drawable.ic_add), "Add expense")
                        }
                        ActionMenu(
                            R.drawable.ic_more,
                            "Group options",
                            "Invite" to { sheet = Sheet.Invite },
                            "Manage group" to { sheet = Sheet.Manage },
                        )
                    } else if (destination == Destination.Groups) {
                        ActionMenu(
                            R.drawable.ic_add,
                            "Add group",
                            "New group" to { sheet = Sheet.NewGroup },
                            "Join with invite" to { sheet = Sheet.JoinGroup },
                        )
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
                        icon = {
                            val badge = if (it == Destination.Inbox) workspace.bankInbox.size else 0
                            BadgedBox({ if (badge > 0) Badge { Text("$badge") } }) {
                                Icon(painterResource(it.icon), null)
                            }
                        },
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
                        GroupsScreen(
                            workspace.groups,
                            onCreate = { sheet = Sheet.NewGroup },
                            onJoin = { sheet = Sheet.JoinGroup },
                        ) { openGroupId = it.groupId }
                    } else {
                        GroupScreen(
                            model,
                            group,
                            isUnreadable = group.groupId in workspace.unreadableGroupIds,
                            onSettle = { sheet = Sheet.SettleUp },
                            onSchedules = { sheet = Sheet.Schedules },
                        ) { openEntryId = it.id }
                    }
                Destination.AllExpenses -> AllExpensesScreen(
                    model,
                    workspace,
                    onSettle = { group, line ->
                        settlingGroupId = group.groupId
                        settlingUserId = line.otherUserId
                    },
                ) { openEntryId = it.id }
                Destination.Inbox -> InboxScreen(model, workspace)
                Destination.Settings -> SettingsScreen(model, state, workspace, appearance, onAppearance)
            }
        }
    }

    val close = { sheet = null }
    val open = { id: String -> openGroupId = id }
    when (sheet) {
        Sheet.NewGroup -> CreateGroupSheet(model, open, close)
        Sheet.JoinGroup -> JoinGroupSheet(model, open, close)
        Sheet.AddExpense -> group?.let { ExpenseSheet(model, it, onClose = close) }
        Sheet.SettleUp -> group?.let { SettleUpSheet(model, it, onClose = close) }
        Sheet.Schedules -> group?.let { SchedulesSheet(model, it, close) }
        Sheet.Invite -> group?.let { InviteSheet(model, it, close) }
        Sheet.Manage -> group?.let { ManageGroupSheet(model, it, close) }
        null -> Unit
    }
    workspace.groups.find { it.groupId == settlingGroupId }?.let {
        SettleUpSheet(model, it, settlingUserId) { settlingGroupId = null }
    }
    workspace.entries.find { it.id == openEntryId }?.let { entry ->
        val itsGroup = workspace.groups.first { it.groupId == entry.groupId }
        EntryDetailSheet(model, entry, itsGroup) { openEntryId = null }
    }
}

/** An icon that opens a menu of [actions]. */
@Composable
private fun ActionMenu(icon: Int, label: String, vararg actions: Pair<String, () -> Unit>) = Box {
    var isOpen by remember { mutableStateOf(false) }
    IconButton({ isOpen = true }) { Icon(painterResource(icon), label) }
    DropdownMenu(isOpen, { isOpen = false }) {
        actions.forEach { (text, act) ->
            DropdownMenuItem({ Text(text) }, {
                isOpen = false
                act()
            })
        }
    }
}
