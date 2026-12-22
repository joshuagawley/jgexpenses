package com.jgexpenses.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Workspace
import kotlinx.coroutines.launch

@Composable
fun GroupsScreen(groups: List<Group>, onOpen: (Group) -> Unit) = LazyColumn(Modifier.fillMaxSize()) {
    if (groups.isEmpty()) {
        item {
            Text(
                "No groups yet. Create or join a group on the web app and it will appear here.",
                Modifier.padding(DesignTokens.spacingMd),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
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
            modifier = Modifier.heightIn(min = 68.dp).clickable { onOpen(group) },
        ) { Text(group.name, fontWeight = FontWeight.SemiBold) }
        HorizontalDivider()
    }
}

@Composable
fun GroupScreen(model: AppModel, group: Group, onOpen: (LedgerEntry) -> Unit) {
    val scope = rememberCoroutineScope()
    LazyColumn(Modifier.fillMaxSize()) {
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
            }
        }
        items(group.members.filterNot { it.isMe }, key = { "member-${it.userId}" }) {
            LabeledRow(it.name) { NetBalance(it.netMinor, group.baseCurrency, isMe = false) }
        }
        if (group.failedItems.isNotEmpty()) {
            item { SectionHeader("Could not sync") }
            items(group.failedItems, key = { "failed-${it.eventId}" }) { item ->
                ListItem(
                    supportingContent = { Text(item.reason, color = MaterialTheme.colorScheme.error) },
                    trailingContent = {
                        TextButton({
                            scope.launch {
                                model.perform(Operation.DismissFailedSync(item.groupId, item.eventId))
                            }
                        }) { Text("Dismiss") }
                    },
                ) { Text(item.summary) }
            }
        }
        ledger(group.entries, showsGroup = false, onOpen)
    }
}

@Composable
fun AllExpensesScreen(workspace: Workspace, onOpen: (LedgerEntry) -> Unit) {
    val colors = LocalLedgerColors.current
    LazyColumn(Modifier.fillMaxSize()) {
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
        item {
            Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                UnsyncedNote(workspace.totalPendingCount)
            }
        }
        ledger(workspace.entries, showsGroup = true, onOpen)
    }
}

@Composable
fun SettingsScreen(model: AppModel, state: AppState, workspace: Workspace) {
    var confirmsSignOut by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LazyColumn(Modifier.fillMaxSize()) {
        item {
            SectionHeader("Account")
            LabeledRow("Display name") { Text(workspace.currentUser.displayName) }
            LabeledRow("Email") { Text(workspace.currentUser.email) }
            SectionHeader("Sync")
            LabeledRow("Status") { SyncStatusPill(state, model::requestSync) }
        }
        if (workspace.auth.mode == AuthMode.Dev) {
            item { SectionHeader("Dev persona") }
            items(workspace.auth.devUsers, key = { it.userId }) { user ->
                TextButton(
                    { scope.launch { model.perform(Operation.SwitchDevUser(user.userId)) } },
                    enabled = user.userId != workspace.currentUser.userId,
                ) { Text(user.displayName) }
            }
        } else {
            item {
                TextButton({ confirmsSignOut = true }, Modifier.fillMaxWidth()) {
                    Text("Sign out", color = MaterialTheme.colorScheme.error)
                }
            }
        }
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
