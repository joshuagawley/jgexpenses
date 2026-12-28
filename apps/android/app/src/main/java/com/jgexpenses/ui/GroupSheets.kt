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
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import com.jgexpenses.BuildConfig
import com.jgexpenses.R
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
import com.jgexpenses.model.markedName
import com.jgexpenses.model.message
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
        stringResource(R.string.group_new),
        stringResource(R.string.group_create),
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
            label = { Text(stringResource(R.string.group_name)) },
            placeholder = { Text(stringResource(R.string.group_name_example)) },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
            singleLine = true,
        )
        FormLabel(stringResource(R.string.group_base_currency))
        Choice(listOf("GBP" to "GBP (£)", "EUR" to "EUR (€)", "USD" to "USD ($)"), currency) { currency = it }
    }
}

/** [invite] is the code from an invite link that opened the app, if one did. */
@Composable
fun JoinGroupSheet(model: AppModel, invite: String?, onOpen: (String) -> Unit, onClose: () -> Unit) {
    var text by rememberSaveable { mutableStateOf(invite.orEmpty()) }
    val code = InviteLink.code(text)
    FormSheet(
        stringResource(R.string.group_join_title),
        stringResource(R.string.group_join),
        values = text,
        canSubmit = code != null,
        onSubmit = {
            code != null &&
                model.update<InGroup>(Operation.JoinByInvite(code))?.also { onOpen(it.groupId) } != null
        },
        onClose = onClose,
    ) {
        Hint(stringResource(if (invite == null) R.string.group_join_hint else R.string.group_join_invited))
        OutlinedTextField(
            text,
            { text = it },
            Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.group_join_field)) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            singleLine = true,
        )
    }
}

@Composable
fun InviteSheet(model: AppModel, group: Group, onClose: () -> Unit) {
    var code by rememberSaveable { mutableStateOf<String?>(null) }
    var email by rememberSaveable { mutableStateOf("") }
    val work = rememberWork()
    val context = LocalContext.current

    FullSheet(stringResource(R.string.invite_title, group.name), onClose) {
        SectionHeader(stringResource(R.string.invite_share_title))
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint(stringResource(R.string.invite_share_hint))
            code?.let {
                Text(it, fontFamily = FontFamily.Monospace)
                Button({ context.shareInvite(it) }, colors = primaryButtonColors()) {
                    Text(stringResource(R.string.invite_share))
                }
            } ?: Button(
                { work.launch { code = model.load<Invite>(Operation.CreateInvite(group.groupId))?.code } },
                enabled = !work.isBusy,
                colors = primaryButtonColors(),
            ) { Text(stringResource(R.string.invite_generate)) }
        }
        SectionHeader(stringResource(R.string.invite_by_email))
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            OutlinedTextField(
                email,
                { email = it },
                Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.sign_in_email)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                singleLine = true,
            )
            OutlinedButton(
                {
                    work.launch {
                        val address = email.trim()
                        if (model.perform(Operation.AddMemberByEmail(group.groupId, address))) {
                            email = ""
                            model.announce(message(R.string.invite_added, address, group.name))
                        }
                    }
                },
                enabled = !work.isBusy && "@" in email,
            ) { Text(stringResource(R.string.action_add)) }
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
    var isLoadingInvites by remember { mutableStateOf(true) }
    var removing by remember { mutableStateOf<Member?>(null) }
    var confirmsDelete by remember { mutableStateOf(false) }
    var isImporting by rememberSaveable { mutableStateOf(false) }
    val work = rememberWork()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val hasPending = group.pendingCount > 0

    suspend fun loadInvites() {
        isLoadingInvites = true
        invites = model.load<List<Invite>>(Operation.ListInvites(group.groupId))
        isLoadingInvites = false
    }
    LaunchedEffect(group.groupId) { loadInvites() }

    FullSheet(stringResource(R.string.manage_title, group.name), onClose) {
        NameField(stringResource(R.string.group_name), name, group.name, !work.isBusy, { name = it }) {
            work.launch { model.perform(Operation.RenameGroup(group.groupId, it)) }
        }

        SectionHeader(stringResource(R.string.manage_members, group.members.size))
        group.members.forEach { member ->
            LabeledRow(member.markedName(LocalResources.current)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NetBalance(member.netMinor, group.baseCurrency, member.isMe)
                    DangerButton(
                        stringResource(if (member.isMe) R.string.manage_leave else R.string.action_remove),
                        enabled = !work.isBusy && !hasPending && member.netMinor == 0L,
                    ) { removing = member }
                }
            }
        }
        Hint(
            if (hasPending) {
                stringResource(R.string.manage_sync_first)
            } else {
                stringResource(R.string.manage_settled_only)
            },
            Modifier.padding(horizontal = DesignTokens.spacingMd),
        )

        SectionHeader(stringResource(R.string.manage_invites))
        when {
            isLoadingInvites ->
                Hint(stringResource(R.string.loading), Modifier.padding(horizontal = DesignTokens.spacingMd))
            invites == null -> LoadFailed(stringResource(R.string.manage_invites_failed)) {
                scope.launch { loadInvites() }
            }
            invites?.isEmpty() == true ->
                Hint(stringResource(R.string.manage_no_invites), Modifier.padding(horizontal = DesignTokens.spacingMd))
        }
        invites?.forEach { invite ->
            Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
                Text(invite.code, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val expiry = LedgerDate.of(invite.expiresAt).short
                Hint(pluralStringResource(R.plurals.manage_invite_uses, invite.useCount, invite.useCount, expiry))
                Row {
                    TextButton({ context.shareInvite(invite.code) }) { Text(stringResource(R.string.action_share)) }
                    DangerButton(stringResource(R.string.manage_revoke), !work.isBusy) {
                        work.launch {
                            if (model.send(Operation.RevokeInvite(group.groupId, invite.code))) {
                                invites = invites?.filter { it.code != invite.code }
                            }
                        }
                    }
                }
            }
        }

        SectionHeader(stringResource(R.string.splitwise_title))
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint(
                stringResource(R.string.splitwise_about),
            )
            OutlinedButton({ isImporting = true }) { Text(stringResource(R.string.action_import)) }
        }

        SectionHeader(stringResource(R.string.manage_delete))
        val isBlocked = hasPending || group.members.any { it.netMinor != 0L }
        Column(Modifier.padding(horizontal = DesignTokens.spacingMd)) {
            Hint(
                if (isBlocked) {
                    stringResource(R.string.manage_delete_blocked)
                } else {
                    stringResource(R.string.manage_delete_hint)
                },
            )
            DangerButton(stringResource(R.string.manage_delete), !work.isBusy && !isBlocked) { confirmsDelete = true }
        }
    }

    if (isImporting) SplitwiseSheet(model, group) { isImporting = false }
    removing?.let { member ->
        ConfirmDialog(
            if (member.isMe) {
                stringResource(R.string.manage_leave_title, group.name)
            } else {
                stringResource(R.string.manage_remove_title, member.fullName, group.name)
            },
            stringResource(if (member.isMe) R.string.manage_leave_group else R.string.manage_remove_member),
            when {
                !member.isMe -> null
                group.members.size == 1 -> stringResource(R.string.manage_leave_last)
                else -> stringResource(R.string.manage_leave_detail)
            },
            destructive = true,
            onClose = { removing = null },
        ) { work.launch { model.update<MemberRemoved>(Operation.RemoveMember(group.groupId, member.userId)) } }
    }
    if (confirmsDelete) {
        ConfirmDialog(
            stringResource(R.string.manage_delete_title, group.name),
            stringResource(R.string.manage_delete),
            destructive = true,
            onClose = { confirmsDelete = false },
        ) { work.launch { model.perform(Operation.DeleteGroup(group.groupId)) } }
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
    ) { Text(stringResource(R.string.action_save)) }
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
                model.fail(message(R.string.file_unreadable))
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
        stringResource(R.string.splitwise_title),
        stringResource(R.string.action_import),
        values = memberIds,
        canSubmit = isComplete && shown.expenses + shown.settlements > 0,
        onSubmit = {
            val result =
                model.update<SplitwiseImported>(Operation.ImportSplitwise(group.groupId, csv, chosen))
            if (result != null) {
                model.announce(result.summary::announcement)
                model.requestSync()
            }
            result != null
        },
        onClose = onClose,
    ) {
        Hint(stringResource(R.string.splitwise_intro))
        OutlinedButton({ files.launch(arrayOf("text/*", "application/*")) }) {
            Text(stringResource(if (shown == null) R.string.splitwise_choose_file else R.string.splitwise_choose_other))
        }
        if (shown == null) return@FormSheet
        FormLabel(stringResource(R.string.splitwise_match))
        val noOne = null to stringResource(R.string.splitwise_choose_person)
        shown.members.forEachIndexed { index, name ->
            Dropdown(
                name,
                listOf<Pair<String?, String>>(noOne) + group.members.map { it.userId to it.fullName },
                memberIds.getOrNull(index),
                note = shown.balance(LocalResources.current, index, group.baseCurrency),
            ) { picked -> memberIds = memberIds.mapIndexed { i, old -> if (i == index) picked else old } }
        }
        if (group.members.size < shown.members.size) {
            Text(
                stringResource(R.string.splitwise_too_few, shown.members.size, group.members.size),
                color = LocalLedgerColors.current.pending,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        shown.summary(LocalResources.current).forEach { Text(it) }
    }
}
