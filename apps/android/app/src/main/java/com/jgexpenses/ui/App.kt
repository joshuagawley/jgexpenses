package com.jgexpenses.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import android.content.Context
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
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
import kotlinx.coroutines.flow.first

@Composable
fun App(model: AppModel) {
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
            workspace.auth.mode == AuthMode.Unauthenticated -> SignInScreen(model, state, workspace.auth)
            workspace.currentUser.needsDisplayName == true -> CompleteProfileScreen(model)
            else -> CompositionLocalProvider(
                LocalSnackbars provides remember { SnackbarHostState() },
                LocalOpenSheets provides remember { mutableIntStateOf(0) },
            ) {
                MainScreen(model, state, workspace)
            }
        }
    }

    state.failure?.let { message ->
        AlertDialog(
            onDismissRequest = model::dismissFailure,
            confirmButton = { TextButton(model::dismissFailure) { Text(stringResource(R.string.action_ok)) } },
            title = { Text(stringResource(R.string.failure_title)) },
            text = { Text(message(LocalResources.current)) },
        )
    }
}

private const val POLL_MILLIS = 30_000L

private enum class Destination(@param:StringRes val label: Int, @param:StringRes val title: Int, val icon: Int) {
    Groups(R.string.nav_groups, R.string.nav_groups, R.drawable.ic_group),
    AllExpenses(R.string.nav_activity, R.string.nav_all_expenses, R.drawable.ic_list),
    Inbox(R.string.nav_inbox, R.string.nav_bank_inbox, R.drawable.ic_inbox),
    Settings(R.string.nav_settings, R.string.nav_settings, R.drawable.ic_settings),
}

private enum class Sheet { NewGroup, JoinGroup, AddExpense, SettleUp, Schedules, Invite, Manage }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScreen(
    model: AppModel,
    state: AppState,
    workspace: Workspace,
) {
    var destination by rememberSaveable { mutableStateOf(Destination.Groups) }
    var openGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    var sheet by rememberSaveable { mutableStateOf<Sheet?>(null) }
    var expenseGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    var choosingExpenseGroup by rememberSaveable { mutableStateOf(false) }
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

    // An invite waits for an open form, which may hold something not saved yet.
    val openSheets = LocalOpenSheets.current
    LaunchedEffect(state.pendingInvite) {
        if (state.pendingInvite == null || sheet == Sheet.JoinGroup) return@LaunchedEffect
        snapshotFlow { openSheets.intValue }.first { it == 0 }
        openEntryId = null
        sheet = Sheet.JoinGroup
    }

    val snackbars = LocalSnackbars.current
    val resources = LocalResources.current
    LaunchedEffect(state.banner) {
        val banner = state.banner ?: return@LaunchedEffect
        val result = snackbars.showSnackbar(
            banner.message(resources),
            actionLabel = banner.undo?.let { resources.getString(R.string.action_undo) },
            withDismissAction = true,
            duration = SnackbarDuration.Long,
        )
        if (result == SnackbarResult.ActionPerformed) banner.undo?.let(model::undo)
        model.close(banner)
    }

    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("jgexpenses_ui", Context.MODE_PRIVATE) }
    var lastUsedGroupId by rememberSaveable {
        mutableStateOf(prefs.getString("lastUsedGroupId", null))
    }
    LaunchedEffect(openGroupId, workspace.groups) {
        if (openGroupId != null && workspace.groups.any { it.groupId == openGroupId }) {
            if (lastUsedGroupId != openGroupId) {
                lastUsedGroupId = openGroupId
                prefs.edit().putString("lastUsedGroupId", openGroupId).apply()
            }
        }
    }
    LaunchedEffect(workspace.groups.map { it.groupId }) {
        val ids = workspace.groups.map { it.groupId }
        if (openGroupId != null && openGroupId !in ids) {
            if (lastUsedGroupId == openGroupId) {
                lastUsedGroupId = null
                prefs.edit().remove("lastUsedGroupId").apply()
            }
            openGroupId = null
        }
    }

    val showsRail = windowWidth() >= RAIL_MIN_WIDTH
    val showsPanes =
        destination == Destination.Groups && windowWidth() >= PANES_MIN_WIDTH && workspace.groups.isNotEmpty()
    LaunchedEffect(showsPanes, workspace.groups, openGroupId) {
        if (showsPanes && openGroupId == null && workspace.groups.isNotEmpty()) {
            val target = workspace.groups.find { it.groupId == lastUsedGroupId } ?: workspace.groups.first()
            openGroupId = target.groupId
        }
    }
    val choose = { chosen: Destination ->
        // Choosing the current tab again returns to its first screen.
        if (chosen == destination && !showsPanes) openGroupId = null
        destination = chosen
    }
    val addGroup: @Composable () -> Unit = {
        ActionMenu(
            R.drawable.ic_add,
            stringResource(R.string.group_add),
            stringResource(R.string.group_new) to { sheet = Sheet.NewGroup },
            stringResource(R.string.group_join_with_invite) to { sheet = Sheet.JoinGroup },
        )
    }
    val showAddExpenseFab = workspace.groups.isNotEmpty() &&
        (destination == Destination.Groups || destination == Destination.AllExpenses)
    val groups: @Composable () -> Unit = {
        GroupsScreen(
            model,
            workspace.groups,
            workspace.totals,
            workspace.unreadableGroupIds,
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
                topBar = {
                    TopAppBar(
                        title = { BarTitle(stringResource(R.string.nav_groups)) },
                        actions = { addGroup() },
                    )
                },
            ) { padding -> Box(Modifier.padding(padding)) { groups() } }
            VerticalDivider()
        }
        Scaffold(
            Modifier.weight(1f),
            topBar = {
                // A name needs the room more than the status does.
                val isTight = windowWidth() / LocalDensity.current.fontScale < TIGHT_WIDTH
                val hasLongStatus =
                    state.isOffline || workspace.totalPendingCount > 0 || workspace.totalFailedCount > 0
                val statusBelow = isTight || hasLongStatus || group != null && !showsRail
                Column {
                    TopAppBar(
                        title = { BarTitle(group?.name ?: if (showsPanes) "" else stringResource(destination.title)) },
                        navigationIcon = {
                            if (group != null && !showsPanes) {
                                IconButton({ openGroupId = null }) {
                                    Icon(
                                        painterResource(R.drawable.ic_back),
                                        stringResource(R.string.nav_back_to_groups),
                                    )
                                }
                            }
                        },
                        actions = {
                            if (!statusBelow) SyncStatusPill(state, model::requestSync)
                            if (group != null) {
                                ActionMenu(
                                    R.drawable.ic_more,
                                    stringResource(R.string.group_options),
                                    stringResource(R.string.group_invite) to { sheet = Sheet.Invite },
                                    stringResource(R.string.group_manage) to { sheet = Sheet.Manage },
                                )
                            } else if (destination == Destination.Groups && !showsPanes) {
                                addGroup()
                            }
                        },
                    )
                    if (statusBelow) {
                        Row(
                            Modifier.padding(
                                horizontal = DesignTokens.spacingMd,
                                vertical = DesignTokens.spacingXs,
                            ),
                        ) {
                            SyncStatusPill(state, model::requestSync)
                        }
                    }
                }
            },
            floatingActionButton = {
                if (showAddExpenseFab) {
                    FloatingActionButton(
                        onClick = {
                            when {
                                group != null -> {
                                    expenseGroupId = group.groupId
                                    sheet = Sheet.AddExpense
                                }
                                workspace.groups.size == 1 -> {
                                    expenseGroupId = workspace.groups.first().groupId
                                    sheet = Sheet.AddExpense
                                }
                                else -> choosingExpenseGroup = true
                            }
                        },
                        containerColor = LocalLedgerColors.current.actionPrimary,
                        contentColor = LocalLedgerColors.current.textInverse,
                    ) {
                        Icon(
                            painterResource(R.drawable.ic_add),
                            contentDescription = stringResource(R.string.expense_add_title),
                        )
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
                                Hint(stringResource(R.string.group_choose), Modifier.align(Alignment.Center))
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
                    Destination.Settings -> SettingsScreen(model, state, workspace)
                }
            }
        }
    }

    val close = { sheet = null }
    val open = { id: String -> openGroupId = id }
    when (sheet) {
        Sheet.NewGroup -> CreateGroupSheet(model, open, close)
        // A new identity, so that another link opened meanwhile replaces the code.
        Sheet.JoinGroup -> key(state.pendingInvite) {
            JoinGroupSheet(
                model,
                state.pendingInvite,
                onOpen = {
                    destination = Destination.Groups
                    open(it)
                },
                onClose = {
                    close()
                    model.closeInvite()
                },
            )
        }
        Sheet.AddExpense -> (workspace.groups.find { it.groupId == expenseGroupId } ?: group)?.let {
            ExpenseSheet(
                model,
                it,
                onClose = {
                    expenseGroupId = null
                    close()
                },
            )
        }
        Sheet.SettleUp -> group?.let { SettleUpSheet(model, it, onClose = close) }
        Sheet.Schedules -> group?.let { SchedulesSheet(model, it, close) }
        Sheet.Invite -> group?.let { InviteSheet(model, it, close) }
        Sheet.Manage -> group?.let { ManageGroupSheet(model, it, close) }
        null -> Unit
    }
    if (choosingExpenseGroup) {
        AlertDialog(
            onDismissRequest = { choosingExpenseGroup = false },
            title = { Text(stringResource(R.string.group_choose)) },
            text = {
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
                    workspace.groups.forEach { candidate ->
                        ListItem(
                            supportingContent = {
                                Text(
                                    pluralStringResource(
                                        R.plurals.group_member_count,
                                        candidate.members.size,
                                        candidate.members.size,
                                    ),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            },
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                            modifier = Modifier.clickable {
                                expenseGroupId = candidate.groupId
                                choosingExpenseGroup = false
                                sheet = Sheet.AddExpense
                            },
                        ) { Text(candidate.name) }
                    }
                }
            },
            confirmButton = {
                TextButton({ choosingExpenseGroup = false }) {
                    Text(stringResource(R.string.action_cancel))
                }
            },
        )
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
private val TIGHT_WIDTH = 400.dp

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
    val colors = LocalLedgerColors.current
    BadgedBox({
        if (badge > 0) {
            Badge(containerColor = colors.bankPrivateBg, contentColor = colors.bankPrivateAccent) {
                Text("$badge")
            }
        }
    }) {
        Icon(painterResource(destination.icon), null)
    }
}

@Composable
private fun DestinationLabel(destination: Destination) = BarTitle(stringResource(destination.label))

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
