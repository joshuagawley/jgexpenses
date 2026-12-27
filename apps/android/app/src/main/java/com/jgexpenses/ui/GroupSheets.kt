package com.jgexpenses.ui

import android.content.Context
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import com.jgexpenses.BuildConfig
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.Group
import com.jgexpenses.model.InGroup
import com.jgexpenses.model.Invite
import com.jgexpenses.model.InviteLink
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Member
import com.jgexpenses.model.MemberRemoved
import com.jgexpenses.model.Operation
import com.jgexpenses.model.SplitwiseImported
import com.jgexpenses.model.SplitwisePreview
import com.jgexpenses.model.countOf
import com.jgexpenses.model.suggestMembers
import com.jgexpenses.platform.readText
import kotlinx.coroutines.launch

internal const val MAX_NAME_LENGTH = 80

@Composable
fun CreateGroupSheet(model: AppModel, onOpen: (String) -> Unit, onClose: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var currency by rememberSaveable { mutableStateOf("GBP") }
    val trimmed = name.trim()
    FormSheet(
        "New group",
        "Create",
        values = listOf(name, currency),
        canSubmit = trimmed.length in 1..MAX_NAME_LENGTH,
        onSubmit = {
            model.update<InGroup>(Operation.CreateGroup(trimmed, currency))?.also { onOpen(it.groupId) } != null
        },
        onClose = onClose,
    ) {
        OutlinedTextField(
            name,
            { name = it },
            Modifier.fillMaxWidth(),
            label = { Text("Group name") },
            placeholder = { Text("Lisbon trip, Flat 4B…") },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
            singleLine = true,
        )
        FormLabel("Base currency")
        Choice(listOf("GBP" to "GBP (£)", "EUR" to "EUR (€)", "USD" to "USD ($)"), currency) { currency = it }
    }
}

@Composable
fun JoinGroupSheet(model: AppModel, onOpen: (String) -> Unit, onClose: () -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    val code = InviteLink.code(text)
    FormSheet(
        "Join group",
        "Join",
        values = text,
        canSubmit = code != null,
        onSubmit = {
            code != null &&
                model.update<InGroup>(Operation.JoinByInvite(code))?.also { onOpen(it.groupId) } != null
        },
        onClose = onClose,
    ) {
        Hint("Paste the invite someone sent you.")
        OutlinedTextField(
            text,
            { text = it },
            Modifier.fillMaxWidth(),
            label = { Text("Invite link or code") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            singleLine = true,
        )
    }
}

@Composable
fun InviteSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var code by rememberSaveable { mutableStateOf<String?>(null) }
    var email by rememberSaveable { mutableStateOf("") }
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

    FullSheet("Invite to ${group.name}", onClose) {
        SectionHeader("Share invite link")
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint("Anyone signed in with this link can join the group for 7 days.")
            code?.let {
                Text(it, fontFamily = FontFamily.Monospace)
                Button({ context.shareInvite(it) }, colors = primaryButtonColors()) { Text("Share link") }
            } ?: Button(
                { run { code = model.load<Invite>(Operation.CreateInvite(group.groupId))?.code } },
                enabled = !isBusy,
                colors = primaryButtonColors(),
            ) { Text("Generate invite link") }
        }
        SectionHeader("Add by email")
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            OutlinedTextField(
                email,
                { email = it },
                Modifier.fillMaxWidth(),
                label = { Text("Email address") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                singleLine = true,
            )
            OutlinedButton(
                {
                    run {
                        val address = email.trim()
                        if (model.perform(Operation.AddMemberByEmail(group.groupId, address))) {
                            email = ""
                            model.announce("$address is now in ${group.name}.")
                        }
                    }
                },
                enabled = !isBusy && "@" in email,
            ) { Text("Add") }
        }
    }
}

private fun Context.shareInvite(code: String) {
    val link = Intent(Intent.ACTION_SEND)
        .setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, InviteLink.url(code, BuildConfig.SERVER_ORIGIN))
    startActivity(Intent.createChooser(link, null))
}

@Composable
fun ManageGroupSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(group.name) }
    var invites by remember { mutableStateOf<List<Invite>?>(null) }
    var removing by remember { mutableStateOf<Member?>(null) }
    var confirmsDelete by remember { mutableStateOf(false) }
    var isImporting by rememberSaveable { mutableStateOf(false) }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val hasPending = group.pendingCount > 0

    LaunchedEffect(group.groupId) {
        invites = model.load<List<Invite>>(Operation.ListInvites(group.groupId)).orEmpty()
    }

    fun run(work: suspend () -> Unit) {
        isBusy = true
        scope.launch {
            work()
            isBusy = false
        }
    }

    FullSheet("Manage ${group.name}", onClose) {
        NameField("Group name", name, group.name, !isBusy, { name = it }) {
            run { model.perform(Operation.RenameGroup(group.groupId, it)) }
        }

        SectionHeader("Members (${group.members.size})")
        group.members.forEach { member ->
            LabeledRow(if (member.isMe) "${member.fullName} (You)" else member.fullName) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NetBalance(member.netMinor, group.baseCurrency, member.isMe)
                    DangerButton(
                        if (member.isMe) "Leave" else "Remove",
                        enabled = !isBusy && !hasPending && member.netMinor == 0L,
                    ) { removing = member }
                }
            }
        }
        Hint(
            if (hasPending) {
                "Sync pending changes before removing anyone."
            } else {
                "Only members who are settled up can leave or be removed."
            },
            Modifier.padding(horizontal = DesignTokens.spacingMd),
        )

        SectionHeader("Active invite links")
        if (invites?.isEmpty() != false) {
            Hint(
                if (invites == null) "Loading…" else "No active invite links.",
                Modifier.padding(horizontal = DesignTokens.spacingMd),
            )
        }
        invites?.forEach { invite ->
            Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Text(invite.code, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Hint("${countOf(invite.useCount, "use")} · Expires ${LedgerDate.of(invite.expiresAt).short}")
                Row {
                    TextButton({ context.shareInvite(invite.code) }) { Text("Share") }
                    DangerButton("Revoke", !isBusy) {
                        run {
                            if (model.send(Operation.RevokeInvite(group.groupId, invite.code))) {
                                invites = invites?.filter { it.code != invite.code }
                            }
                        }
                    }
                }
            }
        }

        SectionHeader("Import from Splitwise")
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint(
                "Bring in the expenses and payments from a Splitwise group export. " +
                    "Rows already in this group are skipped.",
            )
            OutlinedButton({ isImporting = true }) { Text("Import") }
        }

        SectionHeader("Delete group")
        val isBlocked = hasPending || group.members.any { it.netMinor != 0L }
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint(
                if (isBlocked) {
                    "Settle all group balances and sync pending changes before deleting this group."
                } else {
                    "Permanently delete this group, its expenses, and its invite links."
                },
            )
            DangerButton("Delete group", !isBusy && !isBlocked) { confirmsDelete = true }
        }
    }

    if (isImporting) SplitwiseSheet(model, group) { isImporting = false }
    removing?.let { member ->
        ConfirmDialog(
            if (member.isMe) "Leave “${group.name}”?" else "Remove ${member.fullName} from “${group.name}”?",
            if (member.isMe) "Leave group" else "Remove member",
            when {
                !member.isMe -> null
                group.members.size == 1 -> "Since you are the last member, this group will also be deleted."
                else -> "You can only rejoin with a new invite."
            },
            destructive = true,
            onClose = { removing = null },
        ) { run { model.update<MemberRemoved>(Operation.RemoveMember(group.groupId, member.userId)) } }
    }
    if (confirmsDelete) {
        ConfirmDialog(
            "Delete “${group.name}” permanently for all members?",
            "Delete group",
            destructive = true,
            onClose = { confirmsDelete = false },
        ) { run { model.perform(Operation.DeleteGroup(group.groupId)) } }
    }
}

/** A name with a button that saves it once it has changed. */
@Composable
fun NameField(
    label: String,
    value: String,
    saved: String,
    enabled: Boolean,
    onChange: (String) -> Unit,
    onSave: (String) -> Unit,
) = Row(
    Modifier.padding(horizontal = DesignTokens.spacingMd, vertical = DesignTokens.spacingSm),
    verticalAlignment = Alignment.CenterVertically,
) {
    OutlinedTextField(value, onChange, Modifier.weight(1f), label = { Text(label) }, singleLine = true)
    val trimmed = value.trim()
    TextButton(
        { onSave(trimmed) },
        enabled = enabled && trimmed != saved && trimmed.length in 1..MAX_NAME_LENGTH,
    ) { Text("Save") }
}

@Composable
private fun SplitwiseSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var csv by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<SplitwisePreview?>(null) }
    var memberIds by remember { mutableStateOf(emptyList<String?>()) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val files = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val content = context.readText(uri)?.second
            if (content == null) {
                model.fail("That file could not be read.")
                return@launch
            }
            val read = model.load<SplitwisePreview>(Operation.PreviewSplitwise(group.groupId, content))
                ?: return@launch
            csv = content
            preview = read
            memberIds = suggestMembers(read.members, group.members)
        }
    }

    val chosen = memberIds.filterNotNull()
    val shown = preview
    val isComplete = shown != null && chosen.size == shown.members.size && chosen.distinct().size == chosen.size
    FormSheet(
        "Import from Splitwise",
        "Import",
        values = memberIds,
        canSubmit = isComplete && shown.expenses + shown.settlements > 0,
        onSubmit = {
            val result =
                model.update<SplitwiseImported>(Operation.ImportSplitwise(group.groupId, csv, chosen))
            if (result != null) {
                model.announce(result.summary.toString())
                model.requestSync()
            }
            result != null
        },
        onClose = onClose,
    ) {
        Hint("In Splitwise, export the group as a spreadsheet, then choose the CSV file here.")
        OutlinedButton({ files.launch(arrayOf("text/*", "application/*")) }) {
            Text(if (shown == null) "Choose CSV file" else "Choose a different file")
        }
        if (shown == null) return@FormSheet
        FormLabel("Choose who each person in Splitwise is in this group.")
        shown.members.forEachIndexed { index, name ->
            Dropdown(
                name,
                listOf<Pair<String?, String>>(null to "Choose…") + group.members.map { it.userId to it.fullName },
                memberIds.getOrNull(index),
                note = shown.balance(index, group.baseCurrency),
            ) { picked -> memberIds = memberIds.mapIndexed { i, old -> if (i == index) picked else old } }
        }
        if (group.members.size < shown.members.size) {
            Text(
                "The export has ${shown.members.size} people but this group has ${group.members.size}. " +
                    "Invite everyone first, then import.",
                color = LocalLedgerColors.current.pending,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        shown.summary.forEach { Text(it) }
    }
}
