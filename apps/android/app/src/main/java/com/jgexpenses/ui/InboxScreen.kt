package com.jgexpenses.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.BankTransaction
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Operation
import com.jgexpenses.model.StatementImported
import com.jgexpenses.model.Workspace
import com.jgexpenses.model.message
import com.jgexpenses.platform.readText
import kotlinx.coroutines.launch

/** Bank transactions only you can see, waiting to be split or dismissed. */
@Composable
fun InboxScreen(model: AppModel, workspace: Workspace) {
    var splittingId by rememberSaveable { mutableStateOf<String?>(null) }
    var splitGroupId by rememberSaveable { mutableStateOf<String?>(null) }
    val importing = rememberWork()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val files = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        importing.launch {
            val file = context.readText(uri)
            if (file == null) {
                model.fail(message(R.string.file_unreadable))
            } else {
                model.update<StatementImported>(Operation.ImportBankStatement(file.first, file.second))
                    ?.let { model.announce(it::summary) }
            }
        }
    }

    LazyColumn(
        Modifier.listWidth(),
        contentPadding = PaddingValues(bottom = DesignTokens.spacingLg),
    ) {
        item(key = "header") {
            LedgerCard(Modifier.padding(DesignTokens.spacingMd)) {
                Column(
                    Modifier.padding(DesignTokens.spacingMd),
                    verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSmMd),
                ) {
                    val colors = LocalLedgerColors.current
                    Surface(
                        shape = RoundedCornerShape(DesignTokens.radiusMd),
                        color = colors.bankPrivateBg,
                        border = BorderStroke(1.dp, colors.bankPrivateBorder),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            Modifier.padding(horizontal = DesignTokens.spacingSmMd, vertical = DesignTokens.spacingSm),
                            horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.size(8.dp).background(colors.bankPrivateAccent, CircleShape))
                            Text(
                                stringResource(R.string.inbox_private),
                                color = colors.bankPrivateAccent,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    Hint(
                        stringResource(R.string.inbox_about),
                    )
                    // Files apps label these formats in many ways, so any file can be chosen.
                    Button(
                        { files.launch(arrayOf("*/*")) },
                        enabled = !importing.isBusy,
                        colors = primaryButtonColors(),
                    ) {
                        Text(stringResource(if (importing.isBusy) R.string.action_importing else R.string.inbox_import))
                    }
                }
            }
        }
        if (workspace.bankInbox.isEmpty()) {
            item(key = "empty") {
                LedgerCard(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                    Text(
                        stringResource(R.string.inbox_empty),
                        Modifier.padding(DesignTokens.spacingMd),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        cardItems(workspace.bankInbox, key = { "bank-${it.id}" }) { item ->
            BankRow(
                item,
                workspace.groups,
                onDismiss = { scope.launch { model.dismiss(item) } },
                onSplit = {
                    splittingId = item.id
                    splitGroupId = it.groupId
                },
            )
        }
    }

    val splitting = workspace.bankInbox.find { it.id == splittingId }
    val group = workspace.groups.find { it.groupId == splitGroupId }
    if (splitting != null && group != null) {
        ExpenseSheet(model, group, bank = splitting) { splittingId = null }
    }
}

@Composable
private fun BankRow(
    item: BankTransaction,
    groups: List<Group>,
    onDismiss: () -> Unit,
    onSplit: (Group) -> Unit,
) = Column(Modifier.padding(DesignTokens.spacingMd, DesignTokens.spacingSm)) {
    var isChoosing by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(item.merchant, fontWeight = FontWeight.SemiBold)
            val date = LedgerDate.of(item.isoDate)
            Hint("${date.dayMonth} · ${item.bank}")
        }
        MoneyText(item.amountMinor, item.currency)
    }
    Row(Modifier.fillMaxWidth(), Arrangement.End) {
        val dismissLabel = stringResource(R.string.inbox_not_shared_label, item.merchant)
        val splitLabel = stringResource(R.string.inbox_split_label, item.merchant)
        TextButton(onDismiss, Modifier.semantics { contentDescription = dismissLabel }) {
            Text(stringResource(R.string.inbox_not_shared))
        }
        Box {
            val enabled = groups.isNotEmpty()
            OutlinedButton(
                { groups.singleOrNull()?.let(onSplit) ?: run { isChoosing = true } },
                Modifier.semantics { contentDescription = splitLabel },
                enabled = enabled,
                colors = secondaryButtonColors(),
                border = secondaryButtonBorder(enabled),
            ) { Text(stringResource(R.string.split_title)) }
            DropdownMenu(isChoosing, { isChoosing = false }) {
                groups.forEach {
                    DropdownMenuItem({ Text(it.name) }, {
                        isChoosing = false
                        onSplit(it)
                    })
                }
            }
        }
    }
}
