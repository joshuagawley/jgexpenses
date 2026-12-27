package com.jgexpenses.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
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

/** Draws a 4.dp leading accent bar in [color], flipping for right-to-left layouts. */
private fun Modifier.leadingEdgeRule(color: Color) = drawBehind {
    val barWidth = 4.dp.toPx()
    val x = if (layoutDirection == LayoutDirection.Rtl) size.width - barWidth else 0f
    drawRect(color = color, topLeft = Offset(x, 0f), size = Size(barWidth, size.height))
}

@Composable
fun GroupsScreen(
    groups: List<Group>,
    /** The group shown beside this list, if one is. */
    openGroupId: String?,
    onCreate: () -> Unit,
    onJoin: () -> Unit,
    onOpen: (Group) -> Unit,
) = LazyColumn(
    Modifier.listWidth(),
    contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
) {
    if (groups.isEmpty()) {
        item(key = "empty") {
            LedgerCard(Modifier.padding(DesignTokens.spacingMd)) {
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                ) {
                    Text(
                        "No groups yet. Create one to start tracking expenses, or join with an invite.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Button(onCreate, colors = primaryButtonColors()) { Text("New group") }
                    TextButton(onJoin) { Text("Join with invite") }
                }
            }
        }
    } else {
        item(key = "groups-card") {
            val selectedBarColor = MaterialTheme.colorScheme.primary
            val selectedContainer = MaterialTheme.colorScheme.secondaryContainer
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                groups.forEachIndexed { index, group ->
                    val isSelected = group.groupId == openGroupId
                    ListItem(
                        supportingContent = if (group.pendingCount > 0) {
                            { UnsyncedNote(group.pendingCount) }
                        } else {
                            null
                        },
                        trailingContent = { NetBalance(group.yourNetMinor, group.baseCurrency, isMe = true) },
                        modifier = Modifier
                            .heightIn(min = 68.dp)
                            .then(if (isSelected) Modifier.leadingEdgeRule(selectedBarColor) else Modifier)
                            .selectable(selected = isSelected) { onOpen(group) },
                        colors = ListItemDefaults.colors(
                            containerColor = if (isSelected) selectedContainer else Color.Transparent,
                        ),
                    ) { Text(group.name, fontWeight = FontWeight.SemiBold) }
                    if (index < groups.lastIndex) HairlineDivider()
                }
            }
        }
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
    var filter by rememberSerializable { mutableStateOf(LedgerFilter()) }
    var choosesFilters by rememberSaveable { mutableStateOf(false) }
    var showsBalances by rememberSaveable { mutableStateOf(false) }
    val shown = remember(group.entries, filter) { filter.matches(group.entries) }
    LazyColumn(
        Modifier.listWidth(),
        contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
    ) {
        // While searching, the results come first.
        if (filter.text.isBlank()) {
            item(key = "hero-balance") {
                val impact = Impact.of(group.yourNetMinor)
                val colors = LocalLedgerColors.current
                val edgeColor = when (impact) {
                    Impact.Credit -> colors.credit
                    Impact.Debt -> colors.debt
                    Impact.Settled -> colors.surfaceBorder
                }
                val canSettle = group.debts().isNotEmpty()
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                    Column(Modifier.fillMaxWidth().leadingEdgeRule(edgeColor).padding(start = 4.dp)) {
                        Column(
                            Modifier.padding(DesignTokens.spacingMd),
                            verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                        ) {
                            if (impact == Impact.Settled) {
                                Text(
                                    "All settled up",
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.Bold,
                                )
                            } else {
                                val label = if (impact == Impact.Credit) "You are owed" else "You owe"
                                Text(
                                    label,
                                    color = colors.of(impact),
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Medium,
                                )
                                MoneyText(
                                    group.yourNetMinor,
                                    group.baseCurrency,
                                    colors.of(impact),
                                    MaterialTheme.typography.headlineLarge,
                                    FontWeight.Bold,
                                )
                            }
                            UnsyncedNote(group.pendingCount)
                            OutlinedButton(
                                onClick = onSettle,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                                enabled = canSettle,
                                colors = secondaryButtonColors(),
                                border = secondaryButtonBorder(canSettle),
                            ) { Text("Settle up") }
                        }
                        HairlineDivider()
                        LabeledRow(
                            "Group balances (${group.members.size})",
                            Modifier.clickable { showsBalances = true },
                        ) {
                            Text(
                                "View all",
                                color = colors.textLink,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        HairlineDivider()
                        LabeledRow("Scheduled", Modifier.clickable(onClick = onSchedules)) {
                            val active = group.activeScheduledCount + group.activeRecurringCount
                            Text(
                                if (active > 0) "$active active" else "Set up",
                                color = colors.textLink,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
            troubles(model, listOf(group), if (isUnreadable) listOf(group) else emptyList())
        }
        ledger(group.entries, shown, filter, { filter = it }, { choosesFilters = true }, showsGroup = false, onOpen)
    }
    if (showsBalances) {
        GroupBalancesSheet(group) { showsBalances = false }
    }
    if (choosesFilters) {
        LedgerFilterSheet(filter, listOf(group), group.entries, { filter = it }) { choosesFilters = false }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GroupBalancesSheet(group: Group, onClose: () -> Unit) {
    val colors = LocalLedgerColors.current
    val ordered = remember(group.members) { group.members.sortedByDescending { it.isMe } }
    ModalBottomSheet(onDismissRequest = onClose) {
        LazyColumn(contentPadding = PaddingValues(bottom = DesignTokens.spacingLg)) {
            item(key = "title") {
                Text(
                    "Group balances",
                    Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm),
                    style = MaterialTheme.typography.titleLarge,
                )
            }
            ordered.forEachIndexed { index, member ->
                item(key = "member-${member.userId}") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSmMd),
                        horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSmMd),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Avatar(member.fullName)
                        Column(
                            Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs),
                        ) {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top,
                            ) {
                                Text(
                                    if (member.isMe) "${member.fullName} (You)" else member.fullName,
                                    Modifier.weight(1f).padding(end = DesignTokens.spacingSm),
                                    fontWeight = FontWeight.SemiBold,
                                )
                                NetBalance(member.netMinor, group.baseCurrency, isMe = member.isMe)
                            }
                            member.breakdown.forEach { line ->
                                val verb = if (member.isMe) {
                                    if (line.direction == Impact.Credit) "You are owed" else "You owe"
                                } else {
                                    if (line.direction == Impact.Credit) "Is owed" else "Owes"
                                }
                                val prep = if (line.direction == Impact.Credit) "by" else "to"
                                val lineColor = if (member.isMe) {
                                    colors.of(line.direction)
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                }
                                Text(
                                    "$verb ${Money.format(line.amountMinor, group.baseCurrency)} $prep ${line.otherName}",
                                    color = lineColor,
                                    style = MaterialTheme.typography.bodySmall.tabular,
                                )
                            }
                        }
                    }
                    if (index < ordered.lastIndex) HairlineDivider()
                }
            }
        }
    }
}

/** Changes the server turned down, and saved copies that could not be read. */
private fun LazyListScope.troubles(model: AppModel, groups: List<Group>, unreadable: List<Group>) {
    if (unreadable.isNotEmpty()) {
        item(key = "unreadable") {
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                Text(
                    "The copy of ${unreadable.joinToString { it.name }} saved on this device could not be read, " +
                        "so it is being reloaded from the server. Changes you had not synced may be missing.",
                    Modifier.padding(DesignTokens.spacingMd),
                    color = LocalLedgerColors.current.pending,
                )
            }
        }
    }
    val failed = groups.flatMap { it.failedItems }
    if (failed.isEmpty()) return
    item(key = "failed-header") { SectionHeader("Could not sync") }
    item(key = "failed-card") {
        LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            failed.forEachIndexed { index, item ->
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
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                ) { Text(if (groups.size > 1) "${item.groupName}: ${item.summary}" else item.summary) }
                if (index < failed.lastIndex) HairlineDivider()
            }
        }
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
    var filter by rememberSerializable { mutableStateOf(LedgerFilter()) }
    var choosesFilters by rememberSaveable { mutableStateOf(false) }
    val entries = remember(workspace) { workspace.entries }
    val shown = remember(entries, filter) { filter.matches(entries) }
    LazyColumn(
        Modifier.listWidth(),
        contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
    ) {
        // While searching, the results come first.
        if (filter.text.isBlank()) {
            item(key = "overall-header") { SectionHeader("Overall balances") }
            item(key = "overall-card") {
                val totals = workspace.totals
                val debts = workspace.groups.flatMap { group -> group.debts().map { group to it } }
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                    if (totals.isEmpty()) {
                        LabeledRow("All settled up across all groups.") {}
                    } else {
                        totals.forEachIndexed { totalIndex, currencyTotal ->
                            val lines = listOf(
                                Triple("You are owed", currencyTotal.owedMinor, Impact.Credit),
                                Triple("You owe", currencyTotal.oweMinor, Impact.Debt),
                            )
                            lines.forEach { (label, minor, impact) ->
                                LabeledRow(label) {
                                    MoneyText(
                                        minor,
                                        currencyTotal.currency,
                                        colors.of(if (minor == 0L) Impact.Settled else impact),
                                    )
                                }
                            }
                            if (totalIndex < totals.lastIndex) HairlineDivider()
                        }
                    }
                    if (debts.isNotEmpty()) {
                        HairlineDivider()
                        debts.forEachIndexed { index, (group, line) ->
                            val owes = if (line.direction == Impact.Debt) "You owe" else "Owes you"
                            ListItem(
                                supportingContent = {
                                    Text(
                                        "$owes ${Money.format(line.amountMinor, group.baseCurrency)} · ${group.name}",
                                        color = colors.of(line.direction),
                                    )
                                },
                                trailingContent = {
                                    OutlinedButton(
                                        { onSettle(group, line) },
                                        colors = secondaryButtonColors(),
                                        border = secondaryButtonBorder(),
                                    ) { Text("Settle") }
                                },
                                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                            ) { Text(line.otherName) }
                            if (index < debts.lastIndex) HairlineDivider()
                        }
                    }
                    if (workspace.totalPendingCount > 0) {
                        HairlineDivider()
                        Column(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                            UnsyncedNote(workspace.totalPendingCount)
                        }
                    }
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

    LazyColumn(
        Modifier.listWidth(),
        contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
    ) {
        item(key = "account") {
            SectionHeader("Account")
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                NameField("Display name", name, user.displayName, !isBusy, { name = it }) {
                    run { model.perform(Operation.UpdateDisplayName(it)) }
                }
                Hint(
                    "Your display name is shown to other members in your shared groups.",
                    Modifier.padding(horizontal = DesignTokens.spacingMd).padding(bottom = DesignTokens.spacingSm),
                )
                HairlineDivider()
                LabeledRow("Email") { Text(user.email) }
            }
            SectionHeader("Sync")
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                LabeledRow("Status") { SyncStatusPill(state, model::requestSync) }
            }
        }
        if (workspace.auth.mode == AuthMode.Dev) {
            item(key = "dev-personas") {
                SectionHeader("Dev persona")
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                    workspace.auth.devUsers.forEachIndexed { index, persona ->
                        TextButton(
                            { scope.launch { model.perform(Operation.SwitchDevUser(persona.userId)) } },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            enabled = persona.userId != user.userId,
                        ) { Text(persona.displayName) }
                        if (index < workspace.auth.devUsers.lastIndex) HairlineDivider()
                    }
                }
            }
        } else {
            item(key = "sign-out") {
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd).padding(top = DesignTokens.spacingLg)) {
                    TextButton(
                        { confirmsSignOut = true },
                        Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) {
                        Text("Sign out", color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
        item(key = "data") {
            SectionHeader("Your data")
            val isBlocked = workspace.totalPendingCount > 0 || workspace.groups.any { it.yourNetMinor != 0L }
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                ) {
                    Hint("Save your profile, shared group ledgers, and bank inbox as JSON.")
                    OutlinedButton(
                        { exporter.launch("jgexpenses-export.json") },
                        enabled = !isBusy,
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(!isBusy),
                    ) {
                        Text("Export data")
                    }
                }
                HairlineDivider()
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs),
                ) {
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
    }

    if (confirmsDelete) {
        ConfirmDialog(
            "Delete your account?",
            "Delete my account",
            "Your profile and private bank inbox will be permanently deleted. Historical expenses you " +
                "participated in will remain in shared groups under “Deleted user”.",
            destructive = true,
            onClose = { confirmsDelete = false },
        ) { run { model.perform(Operation.DeleteAccount) } }
    }

    if (confirmsSignOut) {
        val pending = workspace.totalPendingCount
        ConfirmDialog(
            title = "Sign out of JGExpenses?",
            action = "Sign out",
            text = if (pending == 0) {
                null
            } else {
                "You have $pending unsynced changes. They stay on this device and sync when you sign in again."
            },
            destructive = true,
            onClose = { confirmsSignOut = false },
        ) { scope.launch { model.perform(Operation.SignOut) } }
    }
}
