package com.jgexpenses.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.AuthMode
import com.jgexpenses.model.BreakdownLine
import com.jgexpenses.model.CurrencyTotals
import com.jgexpenses.model.FailedItem
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.LedgerFilter
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Workspace
import com.jgexpenses.model.debts
import com.jgexpenses.model.markedName
import com.jgexpenses.model.message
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
    model: AppModel,
    groups: List<Group>,
    totals: List<CurrencyTotals>,
    unreadableGroupIds: List<String>,
    /** The group shown beside this list, if one is. */
    openGroupId: String?,
    onCreate: () -> Unit,
    onJoin: () -> Unit,
    onOpen: (Group) -> Unit,
) = LazyColumn(
    Modifier.listWidth(),
    contentPadding = PaddingValues(bottom = 88.dp),
) {
    troubles(model, groups, groups.filter { it.groupId in unreadableGroupIds })
    if (groups.isEmpty()) {
        item(key = "empty") {
            Box(
                Modifier.fillParentMaxSize().padding(DesignTokens.spacingLg),
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                ) {
                    Box(
                        Modifier
                            .size(56.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.secondaryContainer),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painterResource(R.drawable.ic_group),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(28.dp),
                        )
                    }
                    Text(
                        stringResource(R.string.groups_empty_title),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = DesignTokens.spacingSm),
                    )
                    Text(
                        stringResource(R.string.groups_empty),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(bottom = DesignTokens.spacingSm),
                    )
                    Button(
                        onCreate,
                        colors = primaryButtonColors(),
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.group_new)) }
                    TextButton(
                        onJoin,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(stringResource(R.string.group_join_with_invite)) }
                }
            }
        }
    } else {
        if (groups.size > 1) {
            item(key = "overall-totals-header") {
                SectionHeader(stringResource(R.string.balances_overall))
            }
            item(key = "overall-totals-card") {
                val colors = LocalLedgerColors.current
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingXs)) {
                    if (totals.isEmpty()) {
                        LabeledRow(stringResource(R.string.balance_all_settled_everywhere)) {}
                    } else {
                        totals.forEachIndexed { totalIndex, currencyTotal ->
                            val lines = listOf(
                                Triple(stringResource(R.string.balance_you_are_owed), currencyTotal.owedMinor, Impact.Credit),
                                Triple(stringResource(R.string.balance_you_owe), currencyTotal.oweMinor, Impact.Debt),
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
                }
            }
        }
        item(key = "groups-card") {
            val selectedBarColor = MaterialTheme.colorScheme.primary
            val selectedContainer = MaterialTheme.colorScheme.secondaryContainer
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                groups.forEachIndexed { index, group ->
                    val isSelected = group.groupId == openGroupId
                    val balanceAlignment = if (isLargeText()) Alignment.Start else Alignment.End
                    AdaptiveRow(
                        modifier = Modifier
                            .heightIn(min = 68.dp)
                            .background(if (isSelected) selectedContainer else Color.Transparent)
                            .then(if (isSelected) Modifier.leadingEdgeRule(selectedBarColor) else Modifier)
                            .selectable(selected = isSelected) { onOpen(group) }
                            .padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSmMd),
                        verticalAlignment = Alignment.CenterVertically,
                        leading = {
                            Column {
                                Text(group.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    pluralStringResource(
                                        R.plurals.group_member_count,
                                        group.members.size,
                                        group.members.size,
                                    ),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                                UnsyncedNote(group.pendingCount)
                                if (group.failedItems.isNotEmpty()) {
                                    Text(
                                        stringResource(R.string.sync_failed_count, group.failedItems.size),
                                        color = MaterialTheme.colorScheme.error,
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            }
                        },
                        trailing = {
                            NetBalance(
                                group.yourNetMinor,
                                group.baseCurrency,
                                isMe = true,
                                horizontalAlignment = balanceAlignment,
                            )
                        },
                    )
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
                                    stringResource(R.string.balance_all_settled),
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.Bold,
                                )
                            } else {
                                val isCredit = impact == Impact.Credit
                                Text(
                                    stringResource(
                                        if (isCredit) R.string.balance_you_are_owed else R.string.balance_you_owe,
                                    ),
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
                            if (canSettle) {
                                OutlinedButton(
                                    onClick = onSettle,
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                                    colors = secondaryButtonColors(),
                                    border = secondaryButtonBorder(),
                                ) { Text(stringResource(R.string.settle_title)) }
                            }
                        }
                        HairlineDivider()
                        LabeledRow(
                            stringResource(R.string.balances_count, group.members.size),
                            Modifier.clickable { showsBalances = true },
                        ) {
                            Text(
                                stringResource(R.string.balances_view_all),
                                color = colors.textLink,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        HairlineDivider()
                        LabeledRow(stringResource(R.string.schedules_row_label), Modifier.clickable(onClick = onSchedules)) {
                            val active = group.activeScheduledCount + group.activeRecurringCount
                            Text(
                                if (active > 0) {
                                    stringResource(R.string.schedules_active, active)
                                } else {
                                    stringResource(R.string.schedules_set_up)
                                },
                                color = colors.textLink,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }
        troubles(model, listOf(group), if (isUnreadable) listOf(group) else emptyList())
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
                    stringResource(R.string.balances_title),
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
                            val balanceAlignment = if (isLargeText()) Alignment.Start else Alignment.End
                            AdaptiveRow(
                                leading = {
                                    Text(
                                        member.markedName(LocalResources.current),
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                },
                                trailing = {
                                    NetBalance(
                                        member.netMinor,
                                        group.baseCurrency,
                                        isMe = member.isMe,
                                        horizontalAlignment = balanceAlignment,
                                    )
                                },
                            )
                            member.breakdown.forEach { line ->
                                val isCredit = line.direction == Impact.Credit
                                val sentence = when {
                                    member.isMe && isCredit -> R.string.balance_you_are_owed_by
                                    member.isMe -> R.string.balance_you_owe_to
                                    isCredit -> R.string.balance_is_owed_by
                                    else -> R.string.balance_owes_to
                                }
                                val lineColor = if (member.isMe) {
                                    colors.of(line.direction)
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                }
                                Text(
                                    stringResource(
                                        sentence,
                                        Money.format(line.amountMinor, group.baseCurrency),
                                        line.otherName,
                                    ),
                                    color = lineColor,
                                    style = MaterialTheme.typography.bodySmall.tabular,
                                )
                            }
                        }
                    }
                    if (index < ordered.lastIndex) HairlineDivider()
                }
            }
            item(key = "footer") {
                Column(
                    Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSmMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs),
                ) {
                    Text(
                        stringResource(R.string.balances_simplified_hint),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    UnsyncedNote(group.pendingCount)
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
                    stringResource(R.string.sync_unreadable, unreadable.joinToString { it.name }),
                    Modifier.padding(DesignTokens.spacingMd),
                    color = LocalLedgerColors.current.pending,
                )
            }
        }
    }
    val failed = groups.flatMap { it.failedItems }
    if (failed.isEmpty()) return
    item(key = "failed-header") { SectionHeader(stringResource(R.string.sync_failed_title)) }
    item(key = "failed-card") {
        val scope = rememberCoroutineScope()
        var dismissing by remember { mutableStateOf<FailedItem?>(null) }
        LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            failed.forEachIndexed { index, item ->
                ListItem(
                    supportingContent = {
                        Text(item.reason(LocalResources.current), color = MaterialTheme.colorScheme.error)
                    },
                    trailingContent = {
                        TextButton({ dismissing = item }) { Text(stringResource(R.string.action_dismiss)) }
                    },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                ) { Text(if (groups.size > 1) "${item.groupName}: ${item.summary}" else item.summary) }
                if (index < failed.lastIndex) HairlineDivider()
            }
        }
        dismissing?.let { item ->
            ConfirmDialog(
                title = stringResource(R.string.sync_dismiss_title, item.summary),
                action = stringResource(R.string.action_dismiss),
                text = stringResource(R.string.sync_dismiss_detail),
                destructive = true,
                onClose = { dismissing = null },
            ) {
                scope.launch {
                    model.perform(Operation.DismissFailedSync(item.groupId, item.eventId))
                }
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
        contentPadding = PaddingValues(bottom = 88.dp),
    ) {
        // While searching, the results come first.
        if (filter.text.isBlank()) {
            item(key = "overall-header") { SectionHeader(stringResource(R.string.balances_overall)) }
            item(key = "overall-card") {
                val totals = workspace.totals
                val debts = workspace.groups.flatMap { group -> group.debts().map { group to it } }
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                    if (totals.isEmpty()) {
                        LabeledRow(stringResource(R.string.balance_all_settled_everywhere)) {}
                    } else {
                        totals.forEachIndexed { totalIndex, currencyTotal ->
                            val lines = listOf(
                                Triple(stringResource(R.string.balance_you_are_owed), currencyTotal.owedMinor, Impact.Credit),
                                Triple(stringResource(R.string.balance_you_owe), currencyTotal.oweMinor, Impact.Debt),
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
                            val sentence = if (line.direction == Impact.Debt) {
                                R.string.balance_you_owe_in
                            } else {
                                R.string.balance_owes_you_in
                            }
                            ListItem(
                                supportingContent = {
                                    Text(
                                        stringResource(
                                            sentence,
                                            Money.format(line.amountMinor, group.baseCurrency),
                                            group.name,
                                        ),
                                        color = colors.of(line.direction),
                                        style = MaterialTheme.typography.bodyMedium.tabular,
                                    )
                                },
                                trailingContent = {
                                    OutlinedButton(
                                        { onSettle(group, line) },
                                        colors = secondaryButtonColors(),
                                        border = secondaryButtonBorder(),
                                    ) { Text(stringResource(R.string.settle_one)) }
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
        }
        troubles(model, workspace.groups, workspace.groups.filter { it.groupId in workspace.unreadableGroupIds })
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
    val work = rememberWork()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    val exporter = rememberLauncherForActivityResult(CreateDocument("application/json")) { uri ->
        if (uri != null) {
            work.launch {
                val json = model.exportAccount() ?: return@launch
                if (!context.write(uri, json)) model.fail(message(R.string.settings_export_failed))
            }
        }
    }

    LazyColumn(
        Modifier.listWidth(),
        contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
    ) {
        item(key = "account") {
            SectionHeader(stringResource(R.string.settings_account))
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                NameField(stringResource(R.string.profile_display_name), name, user.displayName, !work.isBusy, { name = it }) {
                    work.launch { model.perform(Operation.UpdateDisplayName(it)) }
                }
                Hint(
                    stringResource(R.string.settings_name_hint),
                    Modifier.padding(horizontal = DesignTokens.spacingMd).padding(bottom = DesignTokens.spacingSm),
                )
                HairlineDivider()
                LabeledRow(stringResource(R.string.settings_email)) { Text(user.email) }
            }
            SectionHeader(stringResource(R.string.settings_sync))
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                LabeledRow(stringResource(R.string.settings_status)) { SyncStatusPill(state, model::requestSync) }
            }
        }
        if (workspace.auth.mode == AuthMode.Dev) {
            item(key = "dev-personas") {
                SectionHeader(stringResource(R.string.settings_dev_persona))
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
                        Text(stringResource(R.string.action_sign_out), color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
        item(key = "data") {
            SectionHeader(stringResource(R.string.settings_data))
            val isBlocked = workspace.totalPendingCount > 0 || workspace.groups.any { it.yourNetMinor != 0L }
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                ) {
                    Hint(stringResource(R.string.settings_export_hint))
                    OutlinedButton(
                        { exporter.launch("jgexpenses-export.json") },
                        enabled = !work.isBusy,
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(!work.isBusy),
                    ) {
                        Text(stringResource(R.string.settings_export))
                    }
                }
                HairlineDivider()
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs),
                ) {
                    Hint(
                        if (isBlocked) {
                            stringResource(R.string.settings_delete_blocked)
                        } else {
                            stringResource(R.string.settings_delete_hint)
                        },
                    )
                    DangerButton(stringResource(R.string.settings_delete), !work.isBusy && !isBlocked) {
                        confirmsDelete = true
                    }
                }
            }
        }
    }

    if (confirmsDelete) {
        ConfirmDialog(
            stringResource(R.string.settings_delete_title),
            stringResource(R.string.settings_delete_confirm),
            stringResource(R.string.settings_delete_detail),
            destructive = true,
            onClose = { confirmsDelete = false },
        ) { work.launch { model.perform(Operation.DeleteAccount) } }
    }

    if (confirmsSignOut) {
        val pending = workspace.totalPendingCount
        ConfirmDialog(
            title = stringResource(R.string.sign_out_title),
            action = stringResource(R.string.action_sign_out),
            text = if (pending == 0) {
                null
            } else {
                pluralStringResource(R.plurals.sign_out_unsynced, pending, pending)
            },
            destructive = true,
            onClose = { confirmsSignOut = false },
        ) { scope.launch { model.perform(Operation.SignOut) } }
    }
}
