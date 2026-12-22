package com.jgexpenses.platform

import android.util.Log
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.jgexpenses_core_uniffi.MobileHttpRequest
import uniffi.jgexpenses_core_uniffi.MobileHttpResponse
import uniffi.jgexpenses_core_uniffi.MobilePlatform
import uniffi.jgexpenses_core_uniffi.MobilePlatformException

/** Lends the device's networking, storage and sign-in to the shared Rust app. */
class DevicePlatform(private val origin: String, private val storage: DeviceStorage) : MobilePlatform {
    private val identity = NeonIdentity(storage, origin)

    override suspend fun http(request: MobileHttpRequest) = io {
        val reply = send(request.method, origin + request.path, request.headers, request.body)
        MobileHttpResponse(reply.status.toUShort(), reply.body, reply.header("Retry-After").firstOrNull())
    }

    override suspend fun storageGet(key: String) = io { storage.get(key) }
    override suspend fun storageSet(key: String, value: String) = io { storage.set(key, value) }
    override suspend fun storageRemove(key: String) = io { storage.remove(key) }

    override fun warn(message: String) {
        Log.w("JGExpenses", message)
    }

    override suspend fun identityToken(authUrl: String, forceRefresh: Boolean): String? =
        withContext(Dispatchers.IO) { identity.token(authUrl) }

    override suspend fun identitySendOtp(authUrl: String, email: String) =
        withContext(Dispatchers.IO) { identity.sendOtp(authUrl, email) }

    override suspend fun identityVerifyOtp(authUrl: String, email: String, otp: String) =
        withContext(Dispatchers.IO) { identity.verifyOtp(authUrl, email, otp) }

    override suspend fun identitySignOut(authUrl: String) = io { identity.signOut(authUrl) }

    private suspend fun <T> io(work: () -> T): T = withContext(Dispatchers.IO) {
        try {
            work()
        } catch (e: IOException) {
            throw MobilePlatformException.Failed(e.toString())
        }
    }
}
