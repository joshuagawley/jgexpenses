package com.jgexpenses.platform

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A file ready to send to the server. */
class Upload(val name: String, val mimeType: String, val data: ByteArray)

/** Formats the server reads as they are. */
private val RECEIPT_IMAGES = setOf("image/jpeg", "image/png", "image/webp")

/** Reads a picked receipt, turning photos the server cannot read into JPEG. Null if it is neither. */
suspend fun Context.readReceipt(uri: Uri): Upload? = withContext(Dispatchers.IO) {
    try {
        val data = read(uri)
        if (contentResolver.getType(uri)?.startsWith("text/") == true) {
            return@withContext Upload(nameOf(uri), "text/plain", data)
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
        val type = bounds.outMimeType
        if (type in RECEIPT_IMAGES) return@withContext Upload("receipt", type, data)
        val jpeg = ByteArrayOutputStream()
        decodeImage(data).compress(Bitmap.CompressFormat.JPEG, 80, jpeg)
        Upload("receipt.jpg", "image/jpeg", jpeg.toByteArray())
    } catch (_: IOException) {
        null
    }
}

/** The picture, turned the way it was taken. */
fun decodeImage(data: ByteArray): Bitmap =
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(data))) { decoder, info, _ ->
        // Compressing and drawing both need the pixels in memory.
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val longest = maxOf(info.size.width, info.size.height)
        if (longest > MAX_PIXELS) decoder.setTargetSampleSize((longest + MAX_PIXELS - 1) / MAX_PIXELS)
    }

private const val MAX_PIXELS = 4096

/** A picked text file's name and content. Banks also export in the older Windows encoding. */
suspend fun Context.readText(uri: Uri): Pair<String, String>? = withContext(Dispatchers.IO) {
    try {
        val data = read(uri)
        val text = try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString()
        } catch (_: CharacterCodingException) {
            String(data, Charset.forName("windows-1252"))
        }
        nameOf(uri) to text
    } catch (_: IOException) {
        null
    }
}

suspend fun Context.write(uri: Uri, text: String): Boolean = withContext(Dispatchers.IO) {
    try {
        contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray()) } != null
    } catch (_: IOException) {
        false
    }
}

/** Where the camera app puts the photo it takes. */
fun Context.photoUri(): Uri {
    val file = cacheDir.resolve("photos").apply { mkdirs() }.resolve("receipt.jpg")
    return FileProvider.getUriForFile(this, "$packageName.files", file)
}

private fun Context.read(uri: Uri): ByteArray =
    contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("$uri is empty")

private fun Context.nameOf(uri: Uri): String =
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "file"
