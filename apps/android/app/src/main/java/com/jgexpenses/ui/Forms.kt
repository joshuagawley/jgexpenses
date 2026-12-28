package com.jgexpenses.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.jgexpenses.R
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.LedgerDate
import com.jgexpenses.model.Money
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Says what could not be loaded. Why is in the failure dialog. */
@Composable
fun LoadFailed(text: String, onRetry: () -> Unit) {
    Text(text, Modifier.padding(DesignTokens.spacingMd))
    SectionButton(stringResource(R.string.action_try_again), onClick = onRetry)
}

/** Work that a screen does, disabling its controls meanwhile. */
@Stable
class Work(private val scope: CoroutineScope) {
    var isBusy by mutableStateOf(false)
        private set

    fun launch(work: suspend () -> Unit) {
        isBusy = true
        scope.launch {
            work()
            isBusy = false
        }
    }
}

/** Work that ends with the composition it was started from. */
@Composable
fun rememberWork(): Work {
    val scope = rememberCoroutineScope()
    return remember(scope) { Work(scope) }
}

/** What was just done. Sheets show it too, as they cover the screen that does. */
val LocalSnackbars = staticCompositionLocalOf { SnackbarHostState() }

/** How many sheets are open, to not interrupt what is being entered in one. */
val LocalOpenSheets = staticCompositionLocalOf { mutableIntStateOf(0) }

/** A sheet that shows its whole content at once, without a half-open stop. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FullSheet(
    title: String,
    onClose: () -> Unit,
    /** Asked before a swipe, Back or a tap outside closes the sheet. */
    mayClose: () -> Boolean = { true },
    content: @Composable ColumnScope.() -> Unit,
) {
    val openSheets = LocalOpenSheets.current
    DisposableEffect(openSheets) {
        openSheets.intValue++
        onDispose { openSheets.intValue-- }
    }
    val currentMayClose by rememberUpdatedState(mayClose)
    val sheet = rememberBottomSheetState(
        SheetValue.Hidden,
        setOf(SheetValue.Hidden, SheetValue.Expanded),
        confirmValueChange = { it != SheetValue.Hidden || currentMayClose() },
    )
    ModalBottomSheet(onClose, sheetState = sheet) {
        val scrolling = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
        Column(scrolling.padding(bottom = DesignTokens.spacingMd)) {
            Text(
                title,
                Modifier.padding(horizontal = DesignTokens.spacingMd).padding(bottom = DesignTokens.spacingSm),
                style = MaterialTheme.typography.titleLarge,
            )
            content()
        }
        SnackbarHost(LocalSnackbars.current)
    }
}

/** A form in a sheet that closes once [onSubmit] says it worked, and asks before losing [values]. */
@Composable
fun FormSheet(
    title: String,
    action: String,
    values: Any,
    canSubmit: Boolean,
    onSubmit: suspend () -> Boolean,
    onClose: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val work = rememberWork()
    // As text, so that it outlives the activity being recreated.
    val opened = rememberSaveable { values.toString() }
    var asksToDiscard by rememberSaveable { mutableStateOf(false) }
    val mayClose = {
        val isEdited = values.toString() != opened
        if (isEdited) asksToDiscard = true
        !isEdited && !work.isBusy
    }
    FullSheet(title, onClose, mayClose) {
        Column(
            Modifier.padding(horizontal = DesignTokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm),
        ) {
            content()
            if (asksToDiscard) {
                ConfirmDialog(
                    stringResource(R.string.discard_title),
                    stringResource(R.string.action_discard),
                    cancel = stringResource(R.string.action_keep_editing),
                    destructive = true,
                    onClose = { asksToDiscard = false },
                    onConfirm = onClose,
                )
            }
            Button(
                { work.launch { if (onSubmit()) onClose() } },
                Modifier.fillMaxWidth().padding(top = DesignTokens.spacingMd),
                enabled = canSubmit && !work.isBusy,
                colors = primaryButtonColors(),
            ) { Text(action) }
            TextButton({ if (mayClose()) onClose() }, Modifier.fillMaxWidth(), enabled = !work.isBusy) {
                Text(stringResource(R.string.action_cancel))
            }
        }
    }
}

@Composable
fun AmountField(
    label: String,
    value: String,
    exponent: Int,
    modifier: Modifier = Modifier,
    /** Shown instead of the usual advice when [isError]. */
    note: String? = null,
    isError: Boolean = false,
    onChange: (String) -> Unit,
) {
    val example = if (exponent == 0) "1640" else Money.input(1640, 2)
    val help = note ?: stringResource(R.string.expense_amount_invalid, example).takeIf { isError }
    OutlinedTextField(
        value,
        onChange,
        modifier.fillMaxWidth(),
        label = { Text(label) },
        textStyle = MaterialTheme.typography.bodyLarge.tabular,
        isError = isError,
        supportingText = help?.let { { Text(it) } },
        keyboardOptions = KeyboardOptions(
            keyboardType = if (exponent == 0) KeyboardType.Number else KeyboardType.Decimal,
        ),
        singleLine = true,
    )
}

@Composable
fun FormLabel(text: String) = Text(text, style = MaterialTheme.typography.titleSmall)

@Composable
fun Problem(text: String) =
    Text(text, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)

@Composable
fun Hint(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
    style = MaterialTheme.typography.bodySmall,
)

/** One of a few options, all visible. */
@Composable
fun <T> Choice(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(DesignTokens.spacingSm)) {
        options.forEach { (value, label) ->
            FilterChip(
                value == selected,
                { onSelect(value) },
                { Text(label) },
                leadingIcon = if (value == selected) {
                    { Icon(painterResource(R.drawable.ic_check), null, Modifier.size(FilterChipDefaults.IconSize)) }
                } else {
                    null
                },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = LocalLedgerColors.current.actionPrimary,
                    selectedLabelColor = LocalLedgerColors.current.textInverse,
                    selectedLeadingIconColor = LocalLedgerColors.current.textInverse,
                ),
            )
        }
    }

/** One of many options, behind a menu. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> Dropdown(
    label: String,
    options: List<Pair<T, String>>,
    selected: T,
    modifier: Modifier = Modifier,
    note: String? = null,
    onSelect: (T) -> Unit,
) {
    var isOpen by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(isOpen, { isOpen = it }, modifier) {
        OutlinedTextField(
            options.find { it.first == selected }?.second.orEmpty(),
            {},
            Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),
            readOnly = true,
            label = { Text(label) },
            supportingText = note?.let { { Text(it) } },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(isOpen) },
            singleLine = true,
        )
        DropdownMenu(isOpen, { isOpen = false }, Modifier.exposedDropdownSize()) {
            options.forEach { (value, text) ->
                DropdownMenuItem({ Text(text) }, {
                    onSelect(value)
                    isOpen = false
                })
            }
        }
    }
}

@Composable
fun CheckRow(label: String, checked: Boolean, detail: String? = null, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Checkbox, onValueChange = onChange),
    verticalAlignment = Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f)) {
        Text(label)
        detail?.let { Hint(it) }
    }
    Checkbox(checked, onCheckedChange = null)
}

/** A day as `YYYY-MM-DD`, chosen from a calendar. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateRow(label: String, day: String, onChange: (String) -> Unit) {
    var isPicking by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        TextButton({ isPicking = true }) { Text(LedgerDate.of(day).long) }
    }
    if (!isPicking) return

    // The picker works in UTC midnights, whatever the device's time zone.
    val picker = rememberDatePickerState(
        LocalDate.parse(day).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
    )
    DatePickerDialog(
        onDismissRequest = { isPicking = false },
        confirmButton = {
            TextButton({
                picker.selectedDateMillis?.let {
                    onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString())
                }
                isPicking = false
            }) { Text(stringResource(R.string.action_ok)) }
        },
        dismissButton = { TextButton({ isPicking = false }) { Text(stringResource(R.string.action_cancel)) } },
    ) { DatePicker(picker) }
}

@Composable
fun DangerButton(text: String, enabled: Boolean = true, onClick: () -> Unit) =
    TextButton(onClick, enabled = enabled) {
        Text(text, color = if (enabled) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline)
    }

@Composable
fun ConfirmDialog(
    title: String,
    action: String,
    text: String? = null,
    cancel: String = stringResource(R.string.action_cancel),
    destructive: Boolean = false,
    onClose: () -> Unit,
    onConfirm: () -> Unit,
) =
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = text?.let { { Text(it) } },
        confirmButton = {
            Button(
                onClick = {
                    onClose()
                    onConfirm()
                },
                colors = if (destructive) {
                    ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError,
                    )
                } else {
                    primaryButtonColors()
                },
            ) { Text(action) }
        },
        dismissButton = { TextButton(onClose) { Text(cancel) } },
    )
