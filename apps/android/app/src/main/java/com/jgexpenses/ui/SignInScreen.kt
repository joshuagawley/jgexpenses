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
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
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
fun SignInScreen(model: AppModel, auth: AuthState) {
    var email by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var codeSent by rememberSaveable { mutableStateOf(false) }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val address = email.trim()

    fun busy(work: suspend () -> Unit) {
        isBusy = true
        scope.launch {
            work()
            isBusy = false
        }
    }

    FormScreen(
        "JGExpenses",
        if (codeSent) "Enter the 6-digit code sent to $address." else "We will email you a code to sign in with.",
    ) {
        if (codeSent) {
            OutlinedTextField(
                code,
                { code = it },
                Modifier.fillMaxWidth().semantics { contentType = ContentType.SmsOtpCode },
                label = { Text("Verification code") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
            )
            Button(
                {
                    busy {
                        if (model.perform(Operation.VerifyEmailOtp(address, code.trim()))) model.sync()
                    }
                },
                Modifier.fillMaxWidth(),
                enabled = !isBusy && code.trim().length == 6,
                colors = primaryButtonColors(),
            ) { Text(if (isBusy) "Signing in…" else "Verify and sign in") }
            TextButton({ busy { model.sendCode(address) } }, enabled = !isBusy) { Text("Resend code") }
            TextButton({ codeSent = false; code = "" }, enabled = !isBusy) { Text("Use a different email") }
        } else {
            OutlinedTextField(
                email,
                { email = it },
                Modifier.fillMaxWidth().semantics { contentType = ContentType.EmailAddress },
                label = { Text("Email address") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                singleLine = true,
            )
            Button(
                { busy { codeSent = model.sendCode(address) } },
                Modifier.fillMaxWidth(),
                enabled = !isBusy && "@" in address,
                colors = primaryButtonColors(),
            ) { Text(if (isBusy) "Sending code…" else "Send sign-in code") }
        }
        auth.devUsers.forEach { user ->
            TextButton(
                { busy { model.perform(Operation.SwitchDevUser(user.userId)) } },
                enabled = !isBusy,
            ) { Text(user.displayName) }
        }
    }
}

@Composable
fun CompleteProfileScreen(model: AppModel) {
    var name by rememberSaveable { mutableStateOf("") }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    FormScreen(
        "Set your display name",
        "Choose the name other members see when splitting expenses.",
    ) {
        OutlinedTextField(
            name,
            { name = it },
            Modifier.fillMaxWidth(),
            label = { Text("Display name") },
            singleLine = true,
        )
        Button(
            {
                isBusy = true
                scope.launch {
                    model.perform(Operation.UpdateDisplayName(name.trim()))
                    isBusy = false
                }
            },
            Modifier.fillMaxWidth(),
            enabled = !isBusy && name.trim().length in 1..80,
            colors = primaryButtonColors(),
        ) { Text(if (isBusy) "Saving…" else "Continue") }
        TextButton({ scope.launch { model.perform(Operation.SignOut) } }, enabled = !isBusy) {
            Text("Sign out")
        }
    }
}
