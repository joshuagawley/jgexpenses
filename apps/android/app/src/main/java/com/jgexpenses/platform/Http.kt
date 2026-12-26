package com.jgexpenses.platform

import java.net.HttpURLConnection
import java.net.URL

class HttpReply(val status: Int, val body: String, private val headers: Map<String?, List<String>>) {
    fun header(name: String): List<String> =
        headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value.orEmpty()
}

/** Sends a request and reads the whole reply. Throws only when no reply arrived. */
fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
        connection.requestMethod = method
        // Sending can carry a photo. Reading does not, and the app works from saved data meanwhile.
        val timeout = if (method == "GET") 15_000 else 30_000
        connection.connectTimeout = timeout
        connection.readTimeout = timeout
        connection.useCaches = false
        if (body != null) connection.setRequestProperty("Content-Type", "application/json")
        headers.forEach(connection::setRequestProperty)
        if (body != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(body.encodeToByteArray()) }
        }
        val status = connection.responseCode
        val stream = if (status >= 400) connection.errorStream else connection.inputStream
        val text = stream?.use { it.readBytes().decodeToString() }.orEmpty()
        return HttpReply(status, text, connection.headerFields)
    } finally {
        connection.disconnect()
    }
}
