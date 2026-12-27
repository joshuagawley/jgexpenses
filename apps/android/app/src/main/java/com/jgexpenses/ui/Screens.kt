package com.jgexpenses.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.BreakdownLine
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.LedgerFilter
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Workspace
import com.jgexpenses.model.debts
import com.jgexpenses.platform.write
import kotlinx.coroutines.launch

/** Fills the screen up to a width where names and amounts are still easy to pair up. */
fun Modifier.listWidth() = widthIn(max = 720.dp).fillMaxSize()

@Composable
fun GroupsScreen(
    groups: List<Group>,
    /** The group shown beside this list, if one is. */
    openGroupId: String?,
    onCreate: () -> Unit,
    onJoin: () -> Unit,
    onOpen: (Group) -> Unit,
) = LazyColumn(Modifier.listWidth()) {
    if (groups.isEmpty()) {
        item {
            Column(Modifier.padding(DesignTokens.spacingMd)) {
                Text(
                    "No groups yet. Create one to start tracking expenses, or join with an invite.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Button(onCreate) { Text("New group") }
                TextButton(onJoin) { Text("Join with invite") }
            }
        }
    }
    items(groups, key = { it.groupId }) { group ->
        ListItem(
            supportingContent = if (group.pendingCount > 0) {
                { UnsyncedNote(group.pendingCount) }
            } else {
                null
            },
            trailingContent = { NetBalance(group.yourNetMinor, group.baseCurrency, isMe = true) },
            modifier = Modifier
                .heightIn(min = 68.dp)
                .selectable(selected = group.groupId == openGroupId) { onOpen(group) },
            colors = if (group.groupId == openGroupId) {
                ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
            } else {
                ListItemDefaults.colors()
            },
        ) { Text(group.name, fontWeight = FontWeight.SemiBold) }
        HorizontalDivider()
    }
}

@Composable
fun GroupScreen(
    model: AppModel,
    group: Group,
    isUnreadable: Boolean,
    onSettle: () -> Unit,
    onSchedules: () -> Unit,
    onOpen: (LedgerEntry) -> Unit,
) {
    var filter by rememberForm { LedgerFilter() }
    var choosesFilters by rememberSaveable { mutableStateOf(false) }
    val shown = remember(group.entries, filter) { filter.matches(group.entries) }
    LazyColumn(Modifier.listWidth()) {
        // While searching, the results come first.
        if (filter.text.isBlank()) {
            item {
                val impact = Impact.of(group.yourNetMinor)
                val color = LocalLedgerColors.current.of(impact)
                Column(Modifier.padding(DesignTokens.spacingMd)) {
                    val label = when (impact) {
                        Impact.Credit -> "You are owed"
                        Impact.Debt -> "You owe"
                        Impact.Settled -> "All settled up"
                    }
                    Text(label, color = color)
                    MoneyText(
                        group.yourNetMinor,
                        group.baseCurrency,
                        color,
                        MaterialTheme.typography.headlineLarge,
                        FontWeight.Bold,
                    )
                    UnsyncedNote(group.pendingCount)
                    if (group.debts().isNotEmpty()) Button(onSettle) { Text("Settle up") }
                }
                LabeledRow("Scheduled", Modifier.clickable(onClick = onSchedules)) {
                    val active = group.activeScheduledCount + group.activeRecurringCount
                    Text(if (active > 0) "$active active" else "Set up", color = MaterialTheme.colorScheme.primary)
                }
            }
            items(group.members.filterNot { it.isMe }, key = { "member-${it.userId}" }) {
                LabeledRow(it.name) { NetBalance(it.netMinor, group.baseCurrency, isMe = false) }
                it.breakdown.forEach { line ->
                    val direction = if (line.direction == Impact.Debt) "to" else "from"
                    Hint(
                        "${Money.format(line.amountMinor, group.baseCurrency)} $direction ${line.otherName}",
                        Modifier.padding(horizontal = DesignTokens.spacingMd),
                    )
                }
            }
            troubles(model, listOf(group), if (isUnreadable) listOf(group) else emptyList())
        }
        ledger(group.entries, shown, filter, { filter = it }, { choosesFilters = true }, showsGroup = false, onOpen)
    }
    if (choosesFilters) {
        LedgerFilterSheet(filter, listOf(group), group.entries, { filter = it }) { choosesFilters = false }
    }
}

/** Changes the server turned down, and saved copies that could not be read. */
private fun LazyListScope.troubles(model: AppModel, groups: List<Group>, unreadable: List<Group>) {
    if (unreadable.isNotEmpty()) {
        item {
            Text(
                "The copy of ${unreadable.joinToString { it.name }} saved on this device could not be read, " +
                    "so it is being reloaded from the server. Changes you had not synced may be missing.",
                Modifier.padding(DesignTokens.spacingMd),
                color = LocalLedgerColors.current.pending,
            )
        }
    }
    val failed = groups.flatMap { it.failedItems }
    if (failed.isEmpty()) return
    item { SectionHeader("Could not sync") }
    items(failed, key = { "failed-${it.eventId}" }) { item ->
        val scope = rememberCoroutineScope()
        ListItem(
            supportingContent = { Text(item.reason, color = MaterialTheme.colorScheme.error) },
            trailingContent = {
                TextButton({
                    scope.launch {
                        model.perform(Operation.DismissFailedSync(item.groupId, item.eventId))
                    }
                }) { Text("Dismiss") }
            },
        ) { Text(if (groups.size > 1) "${item.groupName}: ${item.summary}" else item.summary) }
    }
}

@Composable
fun AllExpensesScreen(
    model: AppModel,
    workspace: Workspace,
    onSettle: (Group, BreakdownLine) -> Unit,
    onOpen: (LedgerEntry) -> Unit,
) {
    val colors = LocalLedgerColors.current
    var filter by rememberForm { LedgerFilter() }
    var choosesFilters by rememberSaveable { mutableStateOf(false) }
    val entries = remember(workspace) { workspace.entries }
    val shown = remember(entries, filter) { filter.matches(entries) }
    LazyColumn(Modifier.listWidth()) {
        // While searching, the results come first.
        if (filter.text.isBlank()) {
            item { SectionHeader("Overall balances") }
            val totals = workspace.totals
            if (totals.isEmpty()) {
                item { LabeledRow("All settled up across all groups.") {} }
            }
            items(totals, key = { "total-${it.currency}" }) {
                val lines = listOf(
                    Triple("You are owed", it.owedMinor, Impact.Credit),
                    Triple("You owe", it.oweMinor, Impact.Debt),
                )
                lines.forEach { (label, minor, impact) ->
                    LabeledRow(label) {
                        MoneyText(minor, it.currency, colors.of(if (minor == 0L) Impact.Settled else impact))
                    }
                }
            }
            val debts = workspace.groups.flatMap { group -> group.debts().map { group to it } }
            items(debts, key = { (group, line) -> "debt-${group.groupId}-${line.otherUserId}" }) { (group, line) ->
                val owes = if (line.direction == Impact.Debt) "You owe" else "Owes you"
                ListItem(
                    supportingContent = {
                        Text(
                            "$owes ${Money.format(line.amountMinor, group.baseCurrency)} · ${group.name}",
                            color = colors.of(line.direction),
                        )
                    },
                    trailingContent = { OutlinedButton({ onSettle(group, line) }) { Text("Settle") } },
                ) { Text(line.otherName) }
            }
            item {
                Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                    UnsyncedNote(workspace.totalPendingCount)
                }
            }
            troubles(model, workspace.groups, workspace.groups.filter { it.groupId in workspace.unreadableGroupIds })
        }
        ledger(entries, shown, filter, { filter = it }, { choosesFilters = true }, showsGroup = true, onOpen)
    }
    if (choosesFilters) {
        LedgerFilterSheet(filter, workspace.groups, entries, { filter = it }) { choosesFilters = false }
    }
}

@Composable
fun SettingsScreen(
    model: AppModel,
    state: AppState,
    workspace: Workspace,
    appearance: Appearance,
    onAppearance: (Appearance) -> Unit,
) {
    val user = workspace.currentUser
    var name by rememberSaveable(user) { mutableStateOf(user.displayName) }
    var confirmsSignOut by remember { mutableStateOf(false) }
    var confirmsDelete by remember { mutableStateOf(false) }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun run(work: suspend () -> Unit) {
        isBusy = true
        scope.launch {
            work()
            isBusy = false
        }
    }
    val exporter = rememberLauncherForActivityResult(CreateDocument("application/json")) { uri ->
        if (uri != null) {
            run {
                val json = model.exportAccount() ?: return@run
                if (!context.write(uri, json)) model.fail("The export could not be saved.")
            }
        }
    }

    LazyColumn(Modifier.listWidth()) {
        item {
            SectionHeader("Appearance")
            Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Choice(Appearance.entries.map { it to it.name }, appearance, onAppearance)
            }
            SectionHeader("Account")
            NameField("Display name", name, user.displayName, !isBusy, { name = it }) {
                run { model.perform(Operation.UpdateDisplayName(it)) }
            }
            Hint(
                "Your display name is shown to other members in your shared groups.",
                Modifier.padding(horizontal = DesignTokens.spacingMd),
            )
            LabeledRow("Email") { Text(user.email) }
            SectionHeader("Sync")
            LabeledRow("Status") { SyncStatusPill(state, model::requestSync) }
        }
        if (workspace.auth.mode == AuthMode.Dev) {
            item { SectionHeader("Dev persona") }
            items(workspace.auth.devUsers, key = { it.userId }) { persona ->
                TextButton(
                    { scope.launch { model.perform(Operation.SwitchDevUser(persona.userId)) } },
                    enabled = persona.userId != user.userId,
                ) { Text(persona.displayName) }
            }
        } else {
            item {
                TextButton({ confirmsSignOut = true }, Modifier.fillMaxWidth()) {
                    Text("Sign out", color = MaterialTheme.colorScheme.error)
                }
            }
        }
        item {
            SectionHeader("Your data")
            val isBlocked = workspace.totalPendingCount > 0 || workspace.groups.any { it.yourNetMinor != 0L }
            Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Hint("Save your profile, shared group ledgers, and bank inbox as JSON.")
                OutlinedButton({ exporter.launch("jgexpenses-export.json") }, enabled = !isBusy) {
                    Text("Export data")
                }
                Hint(
                    if (isBlocked) {
                        "Settle all group balances and sync pending changes before deleting your account."
                    } else {
                        "Permanently delete your account and private bank data. " +
                            "Shared expenses stay in their groups, with your name removed."
                    },
                )
                DangerButton("Delete account", !isBusy && !isBlocked) { confirmsDelete = true }
            }
        }
    }

    if (confirmsDelete) {
        ConfirmDialog(
            "Delete your account?",
            "Delete my account",
            "Your profile and private bank inbox will be permanently deleted. Historical expenses you " +
                "participated in will remain in shared groups under “Deleted user”.",
            onClose = { confirmsDelete = false },
        ) { run { model.perform(Operation.DeleteAccount) } }
    }

    if (confirmsSignOut) {
        val pending = workspace.totalPendingCount
        AlertDialog(
            onDismissRequest = { confirmsSignOut = false },
            title = { Text("Sign out of JGExpenses?") },
            text = if (pending == 0) {
                null
            } else {
                { Text("You have $pending unsynced changes. They stay on this device and sync when you sign in again.") }
            },
            confirmButton = {
                Button({
                    confirmsSignOut = false
                    scope.launch { model.perform(Operation.SignOut) }
                }) { Text("Sign out") }
            },
            dismissButton = { TextButton({ confirmsSignOut = false }) { Text("Cancel") } },
        )
    }
}
