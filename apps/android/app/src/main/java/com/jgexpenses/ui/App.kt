package com.jgexpenses.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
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
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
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
            else -> CompositionLocalProvider(LocalSnackbars provides remember { SnackbarHostState() }) {
                MainScreen(model, state, workspace, appearance, onAppearance)
            }
        }
    }

    state.failure?.let { message ->
        AlertDialog(
            onDismissRequest = model::dismissFailure,
            confirmButton = { TextButton(model::dismissFailure) { Text("OK") } },
            title = { Text("Something needs your attention") },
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

    val snackbars = LocalSnackbars.current
    LaunchedEffect(state.banner) {
        val banner = state.banner ?: return@LaunchedEffect
        val result = snackbars.showSnackbar(
            banner.message,
            actionLabel = banner.undo?.let { "Undo" },
            withDismissAction = true,
            duration = SnackbarDuration.Long,
        )
        if (result == SnackbarResult.ActionPerformed) banner.undo?.let(model::undo)
        model.close(banner)
    }

    val showsRail = windowWidth() >= RAIL_MIN_WIDTH
    val showsPanes = destination == Destination.Groups && windowWidth() >= PANES_MIN_WIDTH
    val choose = { chosen: Destination ->
        // Choosing the current tab again returns to its first screen.
        if (chosen == destination) openGroupId = null
        destination = chosen
    }
    val addGroup: @Composable () -> Unit = {
        ActionMenu(
            R.drawable.ic_add,
            "Add group",
            "New group" to { sheet = Sheet.NewGroup },
            "Join with invite" to { sheet = Sheet.JoinGroup },
        )
    }
    val groups: @Composable () -> Unit = {
        GroupsScreen(
            workspace.groups,
            openGroupId.takeIf { showsPanes },
            onCreate = { sheet = Sheet.NewGroup },
            onJoin = { sheet = Sheet.JoinGroup },
        ) { openGroupId = it.groupId }
    }

    Row(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
        if (showsRail) DestinationRail(destination, workspace.bankInbox.size, choose)
        if (showsPanes) {
            Scaffold(
                Modifier.width(360.dp),
                topBar = { TopAppBar(title = { BarTitle("Groups") }, actions = { addGroup() }) },
            ) { padding -> Box(Modifier.padding(padding)) { groups() } }
            VerticalDivider()
        }
        Scaffold(
            Modifier.weight(1f),
            topBar = {
                // A name needs the room more than the status does.
                val isTight = windowWidth() / LocalDensity.current.fontScale < TIGHT_WIDTH
                val statusBelow = isTight || group != null && !showsRail
                Column {
                    TopAppBar(
                        title = { BarTitle(group?.name ?: if (showsPanes) "" else destination.label) },
                        navigationIcon = {
                            if (group != null && !showsPanes) {
                                IconButton({ openGroupId = null }) {
                                    Icon(painterResource(R.drawable.ic_back), "Back to groups")
                                }
                            }
                        },
                        actions = {
                            if (!statusBelow) SyncStatusPill(state, model::requestSync)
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
                            } else if (destination == Destination.Groups && !showsPanes) {
                                addGroup()
                            }
                        },
                    )
                    if (statusBelow) {
                        Row(Modifier.padding(horizontal = DesignTokens.spacingXs)) {
                            SyncStatusPill(state, model::requestSync)
                        }
                    }
                }
            },
            snackbarHost = { SnackbarHost(snackbars) },
            bottomBar = {
                if (!showsRail) DestinationBar(destination, workspace.bankInbox.size, choose)
            },
        ) { padding ->
            PullToRefreshBox(
                isRefreshing = state.isSyncing,
                onRefresh = model::requestSync,
                modifier = Modifier.padding(padding).fillMaxSize(),
                contentAlignment = Alignment.TopCenter,
            ) {
                when (destination) {
                    Destination.Groups ->
                        if (group != null) {
                            // A new identity, so one group's filters never carry over to the next.
                            key(group.groupId) {
                                GroupScreen(
                                    model,
                                    group,
                                    isUnreadable = group.groupId in workspace.unreadableGroupIds,
                                    onSettle = { sheet = Sheet.SettleUp },
                                    onSchedules = { sheet = Sheet.Schedules },
                                ) { openEntryId = it.id }
                            }
                        } else if (showsPanes) {
                            if (workspace.groups.isNotEmpty()) {
                                Hint("Choose a group", Modifier.align(Alignment.Center))
                            }
                        } else {
                            groups()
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

private val RAIL_MIN_WIDTH = 600.dp
private val PANES_MIN_WIDTH = 840.dp

/** Below this many dp per unit of font scale, a name and a status do not fit one bar. */
private val TIGHT_WIDTH = 340.dp

@Composable
private fun windowWidth(): Dp =
    with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() }

@Composable
private fun BarTitle(text: String) = Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis)

@Composable
private fun DestinationBar(current: Destination, inboxCount: Int, onChoose: (Destination) -> Unit) =
    NavigationBar {
        Destination.entries.forEach {
            NavigationBarItem(
                selected = it == current,
                onClick = { onChoose(it) },
                icon = { DestinationIcon(it, inboxCount) },
                label = { DestinationLabel(it) },
            )
        }
    }

@Composable
private fun DestinationRail(current: Destination, inboxCount: Int, onChoose: (Destination) -> Unit) =
    NavigationRail {
        Destination.entries.forEach {
            NavigationRailItem(
                selected = it == current,
                onClick = { onChoose(it) },
                icon = { DestinationIcon(it, inboxCount) },
                label = { DestinationLabel(it) },
            )
        }
    }

@Composable
private fun DestinationIcon(destination: Destination, inboxCount: Int) {
    val badge = if (destination == Destination.Inbox) inboxCount else 0
    BadgedBox({ if (badge > 0) Badge { Text("$badge") } }) {
        Icon(painterResource(destination.icon), null)
    }
}

/** Four labels share the width, so past a point larger text would only break them mid-word. */
@Composable
private fun DestinationLabel(destination: Destination) {
    val density = LocalDensity.current
    val capped = Density(density.density, density.fontScale.coerceAtMost(MAX_LABEL_SCALE))
    CompositionLocalProvider(LocalDensity provides capped) { BarTitle(destination.label) }
}

private const val MAX_LABEL_SCALE = 1.2f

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
