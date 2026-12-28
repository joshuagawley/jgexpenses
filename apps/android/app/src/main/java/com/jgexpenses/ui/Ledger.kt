package com.jgexpenses.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.EntryKind
import com.jgexpenses.model.Group
import com.jgexpenses.model.Impact
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.LedgerFilter
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import kotlinx.coroutines.launch

/** Digits of equal width, so amounts line up between rows. */
val TextStyle.tabular get() = copy(fontFeatureSettings = "tnum, lnum")

@Composable
fun MoneyText(
    minor: Long,
    currency: String,
    color: Color = Color.Unspecified,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    weight: FontWeight = FontWeight.SemiBold,
) = Text(Money.format(minor, currency), color = color, style = style.tabular, fontWeight = weight)

/**
 * "You are owed" over the amount, in the colour of its direction. Only your own balances are
 * coloured: what another member owes is no debt of yours, and may even be owed to you.
 */
@Composable
fun isLargeText(): Boolean = LocalDensity.current.fontScale >= LARGE_TEXT_SCALE

/**
 * Lays out [leading] and [trailing] side by side at normal text sizes, stacking them at
 * [LARGE_TEXT_SCALE] and above so names and amounts each keep a full line.
 */
@Composable
fun AdaptiveRow(
    modifier: Modifier = Modifier,
    spacing: Dp = DesignTokens.spacingSm,
    verticalAlignment: Alignment.Vertical = Alignment.Top,
    leading: @Composable () -> Unit,
    trailing: @Composable () -> Unit,
) {
    if (isLargeText()) {
        Column(
            modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs),
        ) {
            leading()
            trailing()
        }
    } else {
        Row(
            modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(spacing),
            verticalAlignment = verticalAlignment,
        ) {
            Box(Modifier.weight(1f)) { leading() }
            trailing()
        }
    }
}

@Composable
fun NetBalance(
    netMinor: Long,
    currency: String,
    isMe: Boolean,
    horizontalAlignment: Alignment.Horizontal = Alignment.End,
) {
    val impact = Impact.of(netMinor)
    val color = if (isMe || impact == Impact.Settled) {
        LocalLedgerColors.current.of(impact)
    } else {
        MaterialTheme.colorScheme.onSurface
    }
    Column(horizontalAlignment = horizontalAlignment) {
        val label = when (impact) {
            Impact.Credit -> stringResource(if (isMe) R.string.balance_you_are_owed else R.string.balance_is_owed)
            Impact.Debt -> stringResource(if (isMe) R.string.balance_you_owe else R.string.balance_owes)
            Impact.Settled -> stringResource(R.string.balance_settled)
        }
        Text(label, color = color, style = MaterialTheme.typography.labelMedium)
        if (impact != Impact.Settled) MoneyText(netMinor, currency, color)
    }
}

@Composable
fun UnsyncedNote(count: Int) {
    if (count == 0) return
    Text(
        pluralStringResource(R.plurals.sync_includes_unsynced, count, count),
        color = LocalLedgerColors.current.pending,
        style = MaterialTheme.typography.bodySmall,
    )
}

@Composable
fun LedgerCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalLedgerColors.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(DesignTokens.radiusLg),
        color = colors.surfaceCard,
        border = BorderStroke(1.dp, colors.surfaceBorder),
    ) {
        Column(content = content)
    }
}

/** One [LedgerCard] around all of [items], made of a list item for each, so only rows on screen are composed. */
fun <T> LazyListScope.cardItems(items: List<T>, key: (T) -> Any, row: @Composable (T) -> Unit) {
    itemsIndexed(items, { _, item -> key(item) }) { index, item ->
        val isFirst = index == 0
        val isLast = index == items.lastIndex
        val top = if (isFirst) DesignTokens.radiusLg else 0.dp
        val bottom = if (isLast) DesignTokens.radiusLg else 0.dp
        val shape = RoundedCornerShape(top, top, bottom, bottom)
        val colors = LocalLedgerColors.current
        Surface(
            Modifier
                .padding(horizontal = DesignTokens.spacingMd)
                .fillMaxWidth()
                .clip(shape)
                .cardBorder(colors.surfaceBorder, isFirst, isLast),
            shape = shape,
            color = colors.surfaceCard,
        ) {
            Column {
                row(item)
                if (!isLast) HairlineDivider()
            }
        }
    }
}

/** The part of a card's border beside one of its rows. The rest falls outside the row, and is clipped. */
private fun Modifier.cardBorder(color: Color, isFirst: Boolean, isLast: Boolean) = drawWithContent {
    drawContent()
    val width = 1.dp.toPx()
    val radius = DesignTokens.radiusLg.toPx()
    val top = if (isFirst) width / 2 else -2 * radius
    val bottom = if (isLast) size.height - width / 2 else size.height + 2 * radius
    drawRoundRect(
        color,
        topLeft = Offset(width / 2, top),
        size = Size(size.width - width, bottom - top),
        cornerRadius = CornerRadius(radius - width / 2),
        style = Stroke(width),
    )
}

@Composable
fun HairlineDivider(modifier: Modifier = Modifier) {
    HorizontalDivider(modifier, thickness = 1.dp, color = LocalLedgerColors.current.surfaceHairline)
}

internal fun initialsOf(name: String): String {
    val parts = name.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
    return when {
        parts.isEmpty() -> "?"
        parts.size == 1 -> parts[0].take(2).uppercase()
        else -> "${parts.first().first()}${parts.last().first()}".uppercase()
    }
}

@Composable
fun Avatar(name: String, modifier: Modifier = Modifier, size: Dp = 36.dp) {
    val colors = LocalLedgerColors.current
    Surface(
        modifier = modifier.size(size),
        shape = CircleShape,
        color = colors.surfaceSubtle,
        border = BorderStroke(1.dp, colors.surfaceBorder),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                initialsOf(name),
                color = colors.textTertiary,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        }
    }
}

@Composable
fun SyncStatusPill(state: AppState, onSync: () -> Unit) {
    val pending = state.workspace?.totalPendingCount ?: 0
    val failed = state.workspace?.totalFailedCount ?: 0
    val showsFailed = failed > 0 && pending == 0 && !state.isSyncing && !state.isOffline
    val label = when {
        state.isSyncing -> stringResource(R.string.sync_syncing)
        state.isOffline && pending > 0 -> stringResource(R.string.sync_offline_unsynced, pending)
        state.isOffline -> stringResource(R.string.sync_offline)
        showsFailed -> stringResource(R.string.sync_failed_count, failed)
        pending > 0 -> stringResource(R.string.sync_unsynced, pending)
        else -> stringResource(R.string.sync_synced)
    }
    val colors = LocalLedgerColors.current
    val (fg, bg, border) = when {
        showsFailed -> Triple(colors.syncError, colors.syncErrorBg, colors.syncErrorBorder)
        state.isOffline || pending > 0 -> Triple(colors.syncPending, colors.syncPendingBg, colors.syncPendingBorder)
        else -> Triple(colors.syncSynced, colors.syncSyncedBg, colors.syncSyncedBorder)
    }
    val syncNowLabel = stringResource(R.string.sync_now)
    Surface(
        onClick = onSync,
        enabled = !state.isSyncing,
        modifier = Modifier.semantics {
            liveRegion = LiveRegionMode.Polite
            if (!state.isSyncing) {
                onClick(label = syncNowLabel, action = { onSync(); true })
            }
        },
        shape = RoundedCornerShape(DesignTokens.radiusPill),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            Modifier.padding(horizontal = DesignTokens.spacingSmMd, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(8.dp).background(fg, CircleShape))
            Text(
                label,
                color = fg,
                style = MaterialTheme.typography.labelMedium.tabular,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        }
    }
}

@Composable
fun SectionHeader(title: String) = Text(
    title,
    style = MaterialTheme.typography.titleSmall,
    modifier = Modifier
        .padding(DesignTokens.spacingMd, DesignTokens.spacingLg, DesignTokens.spacingMd, DesignTokens.spacingSm)
        .semantics { heading() },
)

/** A label and a value at either end of a row. */
@Composable
fun LabeledRow(label: String, modifier: Modifier = Modifier, value: @Composable () -> Unit) = Row(
    modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = DesignTokens.spacingMd),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically,
) {
    Text(label, Modifier.weight(1f, fill = false))
    value()
}

/** The filters over [entries], then month sections of the [shown] ones, already newest first. */
fun LazyListScope.ledger(
    entries: List<LedgerEntry>,
    shown: List<LedgerEntry>,
    filter: LedgerFilter,
    onFilter: (LedgerFilter) -> Unit,
    onChooseFilters: () -> Unit,
    showsGroup: Boolean,
    onOpen: (LedgerEntry) -> Unit,
) {
    if (entries.isNotEmpty()) {
        // The key keeps the keyboard open when the balances above make way for results.
        item(key = "filters") {
            LedgerFilterBar(filter, shown.size, entries.size, onFilter, onChooseFilters)
        }
    }
    if (shown.isEmpty()) {
        item(key = "empty") {
            LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)) {
                Text(
                    if (entries.isEmpty()) {
                        stringResource(R.string.ledger_empty)
                    } else {
                        stringResource(R.string.ledger_no_matches)
                    },
                    Modifier.padding(DesignTokens.spacingMd),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    shown.groupBy { LedgerDate.of(it.isoDate).monthYear }.forEach { (month, inMonth) ->
        item(key = "header-$month") { SectionHeader(month) }
        cardItems(inMonth, key = { "entry-${it.id}" }) { entry ->
            ExpenseRow(entry, showsGroup) { onOpen(entry) }
        }
    }
}

@Composable
private fun ExpenseRow(entry: LedgerEntry, showsGroup: Boolean, onOpen: () -> Unit) {
    val date = LedgerDate.of(entry.isoDate)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    val isLargeText = LocalDensity.current.fontScale >= LARGE_TEXT_SCALE
    val description = @Composable {
        Text(
            entry.title,
            fontWeight = FontWeight.SemiBold,
            maxLines = if (isLargeText) Int.MAX_VALUE else 1,
            overflow = TextOverflow.Ellipsis,
        )
        val detail = entry.detail(LocalResources.current, showsGroup)
        if (detail.isNotEmpty()) Text(detail, color = muted, style = small.tabular)
        if (entry.unsynced) {
            Text(stringResource(R.string.entry_unsynced), color = LocalLedgerColors.current.pending, style = small)
        }
        if (entry.concurrentEditFlagged) {
            Text(stringResource(R.string.entry_check_shares), color = LocalLedgerColors.current.pending, style = small)
        }
    }
    val share = @Composable {
        val isSettlement = entry.kind == EntryKind.Settlement
        val zeroImpact = entry.isZeroImpactExpense
        val impact = if (isSettlement || zeroImpact) Impact.Settled else entry.impactType
        val color = if (zeroImpact) muted else LocalLedgerColors.current.of(impact)
        val label = when {
            isSettlement -> R.string.entry_settled
            zeroImpact && entry.payerIsMe -> R.string.entry_paid_for_self
            zeroImpact -> R.string.entry_not_involved
            else -> impact.label
        }
        Text(stringResource(label), color = color, style = MaterialTheme.typography.labelMedium)
        if (isSettlement) {
            MoneyText(entry.amountMinor, entry.currency, color)
        } else if (!zeroImpact) {
            MoneyText(entry.impactMinor, entry.baseCurrency, color)
        }
    }
    val row = Modifier
        .fillMaxWidth()
        .clickable(onClick = onOpen)
        .heightIn(min = 68.dp)
        .padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm)
    if (isLargeText) {
        // Beside each other, neither the name nor the amount would fit.
        Column(row) {
            Text(date.dayMonth, color = muted, style = small.tabular)
            description()
            share()
        }
        return
    }
    Row(
        row,
        horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSmMd),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.widthIn(min = 32.dp)) {
            Text(date.day, color = muted, style = MaterialTheme.typography.bodyLarge.tabular)
            Text(date.month, color = muted, style = small)
        }
        Column(Modifier.weight(1f)) { description() }
        Column(horizontalAlignment = Alignment.End) { share() }
    }
}

private const val LARGE_TEXT_SCALE = 1.5f

private val LedgerEntry.isZeroImpactExpense
    get() = kind == EntryKind.Expense && (impactType == Impact.Settled || impactMinor == 0L)

private val Impact.label
    get() = if (this == Impact.Credit) R.string.entry_you_lent else R.string.entry_you_borrowed

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EntryDetailSheet(model: AppModel, entry: LedgerEntry, group: Group, onClose: () -> Unit) {
    var confirmsDelete by remember { mutableStateOf(false) }
    var isEditing by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val date = LedgerDate.of(entry.isoDate)

    ModalBottomSheet(onDismissRequest = onClose) {
        LazyColumn {
            item {
                Text(
                    entry.title,
                    Modifier.padding(horizontal = DesignTokens.spacingMd),
                    style = MaterialTheme.typography.titleLarge,
                )
                if (entry.concurrentEditFlagged) {
                    Text(
                        stringResource(R.string.entry_combined_edits),
                        Modifier.padding(horizontal = DesignTokens.spacingMd),
                        color = LocalLedgerColors.current.pending,
                    )
                }
                LabeledRow(stringResource(R.string.entry_date)) { Text(date.long) }
                LabeledRow(stringResource(R.string.entry_group)) { Text(entry.groupName) }
                LabeledRow(stringResource(R.string.entry_paid_by)) { Text(entry.payerName) }
                LabeledRow(stringResource(R.string.entry_total)) { MoneyText(entry.amountMinor, entry.currency) }
                if (entry.currency != entry.baseCurrency) {
                    val label = if (entry.fxIsEstimate) R.string.entry_converted_estimate else R.string.entry_converted
                    LabeledRow(stringResource(label)) {
                        MoneyText(entry.baseAmountMinor, entry.baseCurrency)
                    }
                }
                entry.rateLabel?.let { LabeledRow(stringResource(R.string.entry_exchange_rate)) { Text(it) } }
                if (entry.fxIsEstimate) {
                    Text(
                        stringResource(R.string.entry_estimated_rate_note),
                        Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingXs),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (entry.scheduledSettlementId != null) {
                    LabeledRow(stringResource(R.string.entry_schedule)) {
                        Text(stringResource(R.string.entry_scheduled_settlement))
                    }
                }
                if (entry.recurringExpenseId != null) {
                    LabeledRow(stringResource(R.string.entry_schedule)) {
                        Text(stringResource(R.string.entry_repeating_expense))
                    }
                }
                entry.note?.let { LabeledRow(stringResource(R.string.entry_note)) { Text(it) } }
            }
            if (entry.shares.isNotEmpty()) {
                item {
                    HorizontalDivider()
                    SectionHeader(stringResource(R.string.entry_shares))
                }
                items(entry.shares) { share ->
                    LabeledRow(share.name) { MoneyText(share.amountMinor, entry.baseCurrency) }
                }
                item {
                    if (entry.isZeroImpactExpense) {
                        val label = if (entry.payerIsMe) R.string.entry_paid_for_self else R.string.entry_not_involved
                        Text(
                            stringResource(label),
                            Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    } else {
                        LabeledRow(stringResource(entry.impactType.label)) {
                            val color = LocalLedgerColors.current.of(entry.impactType)
                            MoneyText(entry.impactMinor, entry.baseCurrency, color)
                        }
                    }
                }
            }
            if (entry.kind == EntryKind.Expense) {
                item {
                    HorizontalDivider()
                    ReceiptSection(model, entry, group)
                }
            }
            item {
                HorizontalDivider()
                Row(Modifier.padding(DesignTokens.spacingXs)) {
                    TextButton({ isEditing = true }) { Text(stringResource(R.string.action_edit)) }
                    DangerButton(stringResource(R.string.action_delete)) { confirmsDelete = true }
                }
            }
        }
    }

    if (isEditing) {
        if (entry.kind == EntryKind.Settlement) {
            EditPaymentSheet(model, entry) { isEditing = false }
        } else {
            ExpenseSheet(model, group, entry) { isEditing = false }
        }
    }
    if (confirmsDelete) {
        ConfirmDialog(
            title = stringResource(R.string.entry_delete_title, entry.title),
            action = stringResource(R.string.action_delete),
            text = stringResource(R.string.entry_delete_detail, entry.groupName),
            destructive = true,
            onClose = { confirmsDelete = false },
        ) {
            scope.launch { if (model.change(Operation.delete(entry))) onClose() }
        }
    }
}
