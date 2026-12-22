package com.jgexpenses

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.jgexpenses.model.AppModel
import com.jgexpenses.ui.App
import com.jgexpenses.ui.AppTheme
import com.jgexpenses.ui.Appearance
import com.jgexpenses.ui.isDark

class MainActivity : ComponentActivity() {
    private val model by viewModels<AppModel> {
        viewModelFactory { initializer { AppModel((application as JGExpensesApp).core) } }
    }

    private companion object {
        const val APPEARANCE = "appearance"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = getPreferences(MODE_PRIVATE)
        setContent {
            var appearance by remember {
                val name = saved.getString(APPEARANCE, null)
                mutableStateOf(Appearance.entries.find { it.name == name } ?: Appearance.System)
            }
            val dark = appearance.isDark()
            // The status bar's icons follow the app's theme, which may not be the system's.
            LaunchedEffect(dark) {
                enableEdgeToEdge(SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark })
            }
            AppTheme(dark) {
                App(model, appearance) {
                    appearance = it
                    saved.edit { putString(APPEARANCE, it.name) }
                }
            }
        }
    }
}
