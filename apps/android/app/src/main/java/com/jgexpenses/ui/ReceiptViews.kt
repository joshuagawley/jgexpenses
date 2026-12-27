package com.jgexpenses.ui

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import com.jgexpenses.design.generated.DesignTokens
import com.jgexpenses.model.AppModel
import com.jgexpenses.model.Group
import com.jgexpenses.model.LedgerEntry
import com.jgexpenses.model.Money
import com.jgexpenses.model.Operation
import com.jgexpenses.model.Receipt
import com.jgexpenses.model.ReceiptForm
import com.jgexpenses.model.ReceiptImage
import com.jgexpenses.platform.Upload
import com.jgexpenses.platform.decodeImage
import com.jgexpenses.platform.photoUri
import com.jgexpenses.platform.readReceipt
import java.io.IOException
import java.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** An expense's receipt: adding one, viewing it and splitting it by item. */
@Composable
fun ReceiptSection(model: AppModel, entry: LedgerEntry, group: Group) {
    var busy by remember { mutableStateOf<String?>(null) }
    var isItemizing by rememberSaveable { mutableStateOf(false) }
    var isViewing by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun run(label: String, work: suspend () -> Unit) {
        busy = label
        scope.launch {
            work()
            busy = null
        }
    }

    val receipt = entry.receipt
    SectionHeader("Receipt")
    receipt?.merchant?.let { LabeledRow("Merchant") { Text(it) } }
    if (receipt?.needsReview == true) {
        Text(
            if (receipt.items.isEmpty()) {
                "Receipt saved. Add its items to split them."
            } else {
                "Assign each item, then apply to update the expense shares."
            },
            Modifier.padding(horizontal = DesignTokens.spacingMd),
            color = LocalLedgerColors.current.pending,
        )
    }
    FlowRow(Modifier.padding(horizontal = DesignTokens.spacingXs)) {
        TextButton({ isItemizing = true }, enabled = busy == null) {
            Text(if (receipt == null) "Enter items by hand" else "Split by item")
        }
        if (receipt != null) {
            TextButton({ isViewing = true }, enabled = busy == null) { Text("View receipt") }
            TextButton(
                {
                    run("Reading receipt…") {
                        model.perform(Operation.ReparseReceipt(entry.groupId, receipt.receiptId))
                    }
                },
                enabled = busy == null,
            ) { Text("Read receipt again") }
        }
        UploadButton(
            if (receipt == null) "Upload receipt" else "Replace receipt",
            enabled = busy == null,
            onUnreadable = { model.fail("Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file.") },
        ) { file ->
            run("Uploading…") {
                // The server can only attach a receipt to an expense it has seen.
                if (entry.unsynced) model.sync()
                val data = Base64.getEncoder().encodeToString(file.data)
                model.perform(
                    Operation.UploadReceipt(entry.groupId, entry.id, file.name, file.mimeType, data),
                )
            }
        }
    }
    busy?.let { Hint(it, Modifier.padding(horizontal = DesignTokens.spacingMd)) }

    if (isItemizing) ItemizeSheet(model, entry, group) { isItemizing = false }
    if (isViewing && receipt != null) ReceiptImageSheet(model, entry.groupId, receipt) { isViewing = false }
}

/** Takes a photo, or picks a photo or file. */
@Composable
private fun UploadButton(
    label: String,
    enabled: Boolean,
    onUnreadable: () -> Unit,
    onRead: (Upload) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isOpen by remember { mutableStateOf(false) }

    fun read(uri: Uri?) {
        if (uri != null) scope.launch { context.readReceipt(uri)?.let(onRead) ?: onUnreadable() }
    }
    val camera = rememberLauncherForActivityResult(TakePicture()) { if (it) read(context.photoUri()) }
    val photos = rememberLauncherForActivityResult(PickVisualMedia(), ::read)
    val files = rememberLauncherForActivityResult(OpenDocument(), ::read)

    Box {
        TextButton({ isOpen = true }, enabled = enabled) { Text(label) }
        DropdownMenu(isOpen, { isOpen = false }) {
            fun choose(work: () -> Unit) = {
                isOpen = false
                try {
                    work()
                } catch (_: ActivityNotFoundException) {
                    // The device has no camera app; the other choices remain.
                }
            }
            DropdownMenuItem({ Text("Take photo") }, choose { camera.launch(context.photoUri()) })
            DropdownMenuItem(
                { Text("Choose photo") },
                choose { photos.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
            )
            DropdownMenuItem({ Text("Choose file") }, choose { files.launch(arrayOf("image/*", "text/plain")) })
        }
    }
}

private sealed interface Shown {
    data class Picture(val image: ImageBitmap) : Shown
    data class Words(val text: String) : Shown
    data object Nothing : Shown
}

@Composable
private fun ReceiptImageSheet(model: AppModel, groupId: String, receipt: Receipt, onClose: () -> Unit) {
    val shown by produceState<Shown?>(null, receipt.receiptId) {
        val loaded = model.load<ReceiptImage>(Operation.LoadReceiptImage(groupId, receipt.receiptId))
        value = withContext(Dispatchers.Default) { loaded?.let(::show) ?: Shown.Nothing }
    }
    FullSheet("Receipt", onClose) {
        when (val shown = shown) {
            null -> CircularProgressIndicator(
                Modifier.align(Alignment.CenterHorizontally).padding(DesignTokens.spacingMd),
            )
            Shown.Nothing -> Text("The receipt could not be loaded.", Modifier.padding(DesignTokens.spacingMd))
            is Shown.Words -> Text(
                shown.text,
                Modifier.padding(DesignTokens.spacingMd),
                fontFamily = FontFamily.Monospace,
            )
            is Shown.Picture -> Image(
                shown.image,
                "Uploaded receipt",
                Modifier.fillMaxWidth().padding(DesignTokens.spacingMd),
                contentScale = ContentScale.FillWidth,
            )
        }
    }
}

private fun show(receipt: ReceiptImage): Shown {
    val data = Base64.getDecoder().decode(receipt.dataBase64)
    if (receipt.contentType.startsWith("text/")) return Shown.Words(String(data))
    return try {
        Shown.Picture(decodeImage(data).asImageBitmap())
    } catch (_: IOException) {
        Shown.Nothing
    }
}

/** Assigns line items to people and applies the split that makes. */
@Composable
private fun ItemizeSheet(model: AppModel, entry: LedgerEntry, group: Group, onClose: () -> Unit) {
    var form by rememberSerializable { mutableStateOf(ReceiptForm.of(entry)) }
    var newName by rememberSaveable { mutableStateOf("") }
    var newPrice by rememberSaveable { mutableStateOf("") }
    val exponent = Money.exponent(entry.currency)
    val result = remember(form, entry) { form.result(entry) }
    val split = result.getOrNull()

    FormSheet(
        "Split by item",
        "Apply item split",
        values = listOf(form, newName, newPrice),
        canSubmit = split != null,
        onSubmit = { split != null && model.change(split.operation) },
        onClose = onClose,
    ) {
        form.items.forEachIndexed { index, item ->
            fun assign(people: Set<String>) {
                val changed = item.copy(assignedTo = people.sorted())
                form = form.copy(items = form.items.mapIndexed { i, old -> if (i == index) changed else old })
            }
            val everyone = group.members.map { it.userId }.toSet()
            val assigned = item.assignedTo.toSet()
            Column {
                CheckRow(item.name, assigned.containsAll(everyone), Money.format(item.totalMinor, entry.currency)) {
                    assign(if (it) everyone else emptySet())
                }
                Column(Modifier.padding(start = DesignTokens.spacingMd)) {
                    group.members.forEach { member ->
                        CheckRow(member.name, member.userId in assigned) {
                            assign(if (it) assigned + member.userId else assigned - member.userId)
                        }
                    }
                }
                DangerButton("Remove ${item.name}") {
                    form = form.copy(items = form.items.filterIndexed { i, _ -> i != index })
                }
                HorizontalDivider()
            }
        }

        FormLabel("Add item")
        OutlinedTextField(
            newName,
            { newName = it },
            Modifier.fillMaxWidth(),
            label = { Text("Item name") },
            singleLine = true,
        )
        AmountField("Item price (${entry.currency})", newPrice, exponent) { newPrice = it }
        val added = form.adding(newName, newPrice, entry, group.members)
        TextButton(
            {
                form = added ?: form
                newName = ""
                newPrice = ""
            },
            enabled = added != null,
        ) { Text("Add item") }

        FormLabel("Tax, tip and discount")
        AmountField("Tax (${entry.currency})", form.tax, exponent) { form = form.copy(tax = it) }
        AmountField("Tip (${entry.currency})", form.tip, exponent) { form = form.copy(tip = it) }
        AmountField("Discount (${entry.currency})", form.discount, exponent) { form = form.copy(discount = it) }

        result.exceptionOrNull()?.message?.let { Problem(it) }
        if (split != null) {
            Column(verticalArrangement = Arrangement.spacedBy(DesignTokens.spacingXs)) {
                FormLabel("Items total ${Money.format(split.totalMinor, entry.currency)}")
                group.members.filter { it.userId in split.shares }.forEach {
                    Hint("${it.name} · ${Money.format(split.shares.getValue(it.userId), entry.baseCurrency)}")
                }
                if (split.totalMinor != entry.amountMinor) {
                    val old = Money.format(entry.amountMinor, entry.currency)
                    Hint("Updates expense total from $old to ${Money.format(split.totalMinor, entry.currency)}.")
                }
            }
        }
    }
}
