package com.jgexpenses

import android.app.Application
import com.jgexpenses.model.coreLabels
import com.jgexpenses.platform.DevicePlatform
import com.jgexpenses.platform.DeviceStorage
import com.jgexpenses.platform.KeystoreCipher
import uniffi.jgexpenses_core_uniffi.MobileApp

class JGExpensesApp : Application() {
    /** One core per process, so there is only ever one writer of the saved ledgers. */
    val core by lazy {
        val storage = DeviceStorage(filesDir.resolve("storage"), KeystoreCipher())
        MobileApp(DevicePlatform(BuildConfig.SERVER_ORIGIN, storage), coreLabels(resources))
    }
}
