package com.jgexpenses.platform

import java.io.File
import java.net.URLEncoder
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/** Encrypts the values that must not be readable from the app's files. */
interface Cipher {
    fun encrypt(plain: ByteArray): ByteArray

    /** Null when the value cannot be read any more, for example because its key is gone. */
    fun decrypt(sealed: ByteArray): ByteArray?
}

/** Key-value storage with one file per key. */
class DeviceStorage(private val directory: File, private val cipher: Cipher) {
    @Synchronized
    fun get(key: String): String? {
        val file = file(key)
        if (!file.exists()) return null
        val bytes = file.readBytes()
        return (if (key in SECRET_KEYS) cipher.decrypt(bytes) else bytes)?.decodeToString()
    }

    @Synchronized
    fun set(key: String, value: String) {
        directory.mkdirs()
        val bytes = value.encodeToByteArray()
        val written = File(directory, "write.tmp")
        written.outputStream().use {
            it.write(if (key in SECRET_KEYS) cipher.encrypt(bytes) else bytes)
            it.fd.sync()
        }
        Files.move(written.toPath(), file(key).toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }

    @Synchronized
    fun remove(key: String) {
        Files.deleteIfExists(file(key).toPath())
    }

    private fun file(key: String) = File(directory, URLEncoder.encode(key, "UTF-8"))

    companion object {
        /** `SESSION_KEY` in `jgexpenses-app-core`. */
        const val SESSION_KEY = "jgexpenses:auth:oidc-session"
        const val COOKIE_KEY = "neon-auth-cookies"
        private val SECRET_KEYS = setOf(SESSION_KEY, COOKIE_KEY)
    }
}
