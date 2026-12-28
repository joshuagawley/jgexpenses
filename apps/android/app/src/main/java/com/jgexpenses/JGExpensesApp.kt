package com.jgexpenses

import android.app.Application
import com.jgexpenses.model.coreLabels
import com.jgexpenses.platform.DevicePlatform
import com.jgexpenses.platform.DeviceStorage
import com.jgexpenses.platform.KeystoreCipher
import uniffi.jgexpenses_core_uniffi.MobileApp

class JGExpensesApp : Application() {
    val storage by lazy { DeviceStorage(filesDir.resolve("storage"), KeystoreCipher()) }

    /** One core per process, so there is only ever one writer of the saved ledgers. */
    val core by lazy { MobileApp(DevicePlatform(BuildConfig.SERVER_ORIGIN, storage), coreLabels(resources)) }
}
