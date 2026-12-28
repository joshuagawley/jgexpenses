package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.AppState
import com.jgexpenses.model.AuthState
import com.jgexpenses.model.Operation
import kotlinx.coroutines.launch

@Composable
private fun FormScreen(title: String, description: String, content: @Composable ColumnScope.() -> Unit) =
    Column(
        Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(DesignTokens.spacingLg),
        verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingMd),
    ) {
        Text(title, style = MaterialTheme.typography.headlineLarge)
        Text(description, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }

@Composable
fun SignInScreen(model: AppModel, state: AppState, auth: AuthState) {
    var email by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var codeSent by rememberSaveable { mutableStateOf(false) }
    val work = rememberWork()
    val address = email.trim()

    FormScreen(
        stringResource(R.string.app_name),
        if (codeSent) stringResource(R.string.sign_in_code_sent, address) else stringResource(R.string.sign_in_intro),
    ) {
        if (state.pendingInvite != null) Text(stringResource(R.string.sign_in_invited))
        if (codeSent) {
            OutlinedTextField(
                code,
                { code = it },
                Modifier.fillMaxWidth().semantics { contentType = ContentType.SmsOtpCode },
                label = { Text(stringResource(R.string.sign_in_code)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
            )
            Button(
                {
                    work.launch {
                        if (model.perform(Operation.VerifyEmailOtp(address, code.trim()))) model.sync()
                    }
                },
                Modifier.fillMaxWidth(),
                enabled = !work.isBusy && code.trim().length == 6,
                colors = primaryButtonColors(),
            ) { Text(stringResource(if (work.isBusy) R.string.sign_in_verifying else R.string.sign_in_verify)) }
            TextButton({ work.launch { model.sendCode(address) } }, enabled = !work.isBusy) {
                Text(stringResource(R.string.sign_in_resend))
            }
            TextButton({ codeSent = false; code = "" }, enabled = !work.isBusy) {
                Text(stringResource(R.string.sign_in_change_email))
            }
        } else {
            OutlinedTextField(
                email,
                { email = it },
                Modifier.fillMaxWidth().semantics { contentType = ContentType.EmailAddress },
                label = { Text(stringResource(R.string.sign_in_email)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                singleLine = true,
            )
            Button(
                { work.launch { codeSent = model.sendCode(address) } },
                Modifier.fillMaxWidth(),
                enabled = !work.isBusy && "@" in address,
                colors = primaryButtonColors(),
            ) { Text(stringResource(if (work.isBusy) R.string.sign_in_sending else R.string.sign_in_send)) }
        }
        auth.devUsers.forEach { user ->
            TextButton(
                { work.launch { model.perform(Operation.SwitchDevUser(user.userId)) } },
                enabled = !work.isBusy,
            ) { Text(user.displayName) }
        }
    }
}

@Composable
fun CompleteProfileScreen(model: AppModel) {
    var name by rememberSaveable { mutableStateOf("") }
    val work = rememberWork()
    val scope = rememberCoroutineScope()

    FormScreen(
        stringResource(R.string.profile_title),
        stringResource(R.string.profile_intro),
    ) {
        OutlinedTextField(
            name,
            { name = it },
            Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.profile_display_name)) },
            singleLine = true,
        )
        Button(
            {
                work.launch {
                    model.perform(Operation.UpdateDisplayName(name.trim()))
                }
            },
            Modifier.fillMaxWidth(),
            enabled = !work.isBusy && name.trim().length in 1..80,
            colors = primaryButtonColors(),
        ) { Text(stringResource(if (work.isBusy) R.string.action_saving else R.string.action_continue)) }
        TextButton({ scope.launch { model.perform(Operation.SignOut) } }, enabled = !work.isBusy) {
            Text(stringResource(R.string.action_sign_out))
        }
    }
}
