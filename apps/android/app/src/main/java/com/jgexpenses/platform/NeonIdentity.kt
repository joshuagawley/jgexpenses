package com.jgexpenses.platform

import java.io.IOException
import java.net.HttpCookie
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import uniffi.jgexpenses_core_uniffi.MobileIdentityFailure

/**
 * Email sign-in against Neon Auth's HTTP API (Better Auth), which has no Kotlin SDK.
 *
 * The provider's session is a cookie. It is stored encrypted and sent only where it is needed.
 * [origin] is a trusted origin, which the provider requires on writes that carry a cookie.
 */
class NeonIdentity(private val storage: DeviceStorage, private val origin: String) {
    fun sendOtp(authUrl: String, email: String) = signInStep(
        authUrl,
        "/email-otp/send-verification-otp",
        mapOf("email" to email, "type" to "sign-in"),
    )

    fun verifyOtp(authUrl: String, email: String, otp: String) =
        signInStep(authUrl, "/sign-in/email-otp", mapOf("email" to email, "otp" to otp))

    fun token(authUrl: String): String? {
        if (cookies() == null) return null
        val reply = try {
            call(authUrl, "/token", withCookies = true)
        } catch (_: IOException) {
            return null
        }
        if (reply.status != 200) return null
        return field(reply.body, "token")?.takeIf { it.split(".").size == 3 }
    }

    fun signOut(authUrl: String) {
        if (cookies() == null) return
        try {
            call(authUrl, "/sign-out", emptyMap(), withCookies = true)
        } finally {
            // Forgets the session here even if the provider cannot be told.
            storage.remove(DeviceStorage.COOKIE_KEY)
        }
    }

    private fun signInStep(authUrl: String, path: String, body: Map<String, String>) {
        val reply = try {
            call(authUrl, path, body)
        } catch (e: IOException) {
            throw MobileIdentityFailure.Failure(false, null, e.localizedMessage)
        }
        if (reply.status in 200..299) return
        throw MobileIdentityFailure.Failure(
            true,
            field(reply.body, "code"),
            field(reply.body, "message"),
        )
    }

    private fun call(
        authUrl: String,
        path: String,
        body: Map<String, String>? = null,
        withCookies: Boolean = false,
    ): HttpReply {
        val headers = buildMap {
            put("Origin", origin)
            if (withCookies) cookies()?.let { put("Cookie", it) }
        }
        val json = body?.let { fields ->
            buildJsonObject { fields.forEach { (k, v) -> put(k, JsonPrimitive(v)) } }.toString()
        }
        val method = if (body == null) "GET" else "POST"
        val reply = send(method, authUrl.trimEnd('/') + path, headers, json)
        saveCookies(reply.header("Set-Cookie"))
        return reply
    }

    private fun cookies(): String? = storage.get(DeviceStorage.COOKIE_KEY)

    private fun saveCookies(updated: List<String>) {
        if (updated.isEmpty()) return
        val merged = mergeCookies(cookies(), updated)
        if (merged == null) {
            storage.remove(DeviceStorage.COOKIE_KEY)
        } else {
            storage.set(DeviceStorage.COOKIE_KEY, merged)
        }
    }

    private fun field(json: String, name: String): String? = try {
        ((Json.parseToJsonElement(json) as? JsonObject)?.get(name) as? JsonPrimitive)?.contentOrNull
    } catch (_: SerializationException) {
        null
    }
}

/** Applies `Set-Cookie` values to a saved `Cookie` header; expired and empty ones are dropped. */
fun mergeCookies(saved: String?, updated: List<String>): String? {
    val pairs = saved.orEmpty().split("; ").filterTo(mutableListOf()) { it.isNotEmpty() }
    for (cookie in updated.flatMap { HttpCookie.parse("Set-Cookie: $it") }) {
        pairs.removeAll { it.startsWith(cookie.name + "=") }
        if (!cookie.hasExpired() && cookie.value.isNotEmpty()) pairs += "${cookie.name}=${cookie.value}"
    }
    return pairs.joinToString("; ").ifEmpty { null }
}
