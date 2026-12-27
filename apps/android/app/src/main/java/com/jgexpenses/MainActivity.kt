package com.jgexpenses

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.jgexpenses.model.AppModel
import com.jgexpenses.ui.App
import com.jgexpenses.ui.AppTheme

class MainActivity : ComponentActivity() {
    private val model by viewModels<AppModel> {
        viewModelFactory { initializer { AppModel((application as JGExpensesApp).core) } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val dark = isSystemInDarkTheme()
            LaunchedEffect(dark) {
                enableEdgeToEdge(SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark })
            }
            AppTheme(dark) { App(model) }
        }
    }
}
